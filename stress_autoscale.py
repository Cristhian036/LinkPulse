"""Prueba de estrés con autoescalado horizontal en vivo para Docker Desktop.

Uso:
    python stress_autoscale.py
    python stress_autoscale.py --requests 60 --concurrency 12 --max-workers 5
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
COMPOSE_FILE = ROOT_DIR / "docker" / "docker-compose.yml"


def find_docker() -> str:
    docker_cmd = shutil.which("docker")
    if not docker_cmd:
        raise RuntimeError("Docker no está instalado o no está en el PATH.")
    info = subprocess.run(
        [docker_cmd, "info", "--format", "{{.ServerVersion}}"],
        capture_output=True,
        text=True,
    )
    if info.returncode != 0:
        raise RuntimeError("Docker Desktop no está encendido. Ábrelo primero.")
    return docker_cmd


def find_npm() -> str:
    candidates = ["npm.cmd", "npm"] if os.name == "nt" else ["npm"]
    for cmd in candidates:
        found = shutil.which(cmd)
        if found:
            return found
    raise RuntimeError("No se encontró npm en el PATH.")


def compose_cmd(docker_cmd: str, *extra: str) -> list[str]:
    return [docker_cmd, "compose", "-f", str(COMPOSE_FILE), "--profile", "demo", *extra]


def scale_workers(docker_cmd: str, replicas: int) -> None:
    subprocess.run(
        compose_cmd(
            docker_cmd,
            "up",
            "-d",
            "--no-recreate",
            "--scale",
            f"scanner-worker={replicas}",
        ),
        cwd=COMPOSE_FILE.parent,
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def get_redis_queue_depth(docker_cmd: str) -> int:
    res = subprocess.run(
        compose_cmd(docker_cmd, "exec", "-T", "redis", "redis-cli", "LLEN", "linkpulse:queue:jobs"),
        cwd=COMPOSE_FILE.parent,
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        return 0
    try:
        return max(0, int(res.stdout.strip()))
    except ValueError:
        return 0


def get_running_workers(docker_cmd: str) -> list[str]:
    res = subprocess.run(
        compose_cmd(docker_cmd, "ps", "--filter", "status=running", "--format", "{{.Name}}", "scanner-worker"),
        cwd=COMPOSE_FILE.parent,
        capture_output=True,
        text=True,
    )
    return sorted([line.strip() for line in res.stdout.splitlines() if line.strip()])


def is_server_healthy(base_url: str) -> bool:
    try:
        with urllib.request.urlopen(f"{base_url}/health", timeout=2) as resp:
            return resp.status == 200
    except Exception:
        return False


def ensure_backend(base_url: str, port: int) -> subprocess.Popen | None:
    if is_server_healthy(base_url):
        print(f"[OK] Servidor LinkPulse ya está activo en {base_url}")
        return None

    npm_cmd = find_npm()
    env = os.environ.copy()
    env["PORT"] = str(port)
    env.setdefault("REDIS_URL", "redis://127.0.0.1:6379/0")
    env.setdefault("PROMETHEUS_URL", "http://localhost:9090")
    env.setdefault("GRAFANA_URL", "http://localhost:3001")

    print(f"[Inicio] Levantando servidor LinkPulse en {base_url} con Redis activo...")
    creationflags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    proc = subprocess.Popen(
        [npm_cmd, "run", "dev"],
        cwd=ROOT_DIR,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )

    deadline = time.monotonic() + 30.0
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError("El servidor LinkPulse se cerró antes de responder.")
        if is_server_healthy(base_url):
            print(f"[OK] Servidor listo en {base_url}")
            return proc
        time.sleep(0.5)

    raise RuntimeError("Tiempo de espera agotado esperando /health del servidor LinkPulse.")


def send_scan_request(base_url: str, idx: int) -> tuple[int, str]:
    payload = json.dumps({
        "url": f"http://demo-site/?stress={idx}&ts={int(time.time() * 1000)}",
        "max_links": 50,
        "scan_mode": "full",
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url}/api/scans",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, ""
    except urllib.error.HTTPError as exc:
        return exc.code, str(exc)
    except Exception as exc:
        return 0, str(exc)


def main() -> int:
    parser = argparse.ArgumentParser(description="Prueba de estrés + autoescalado horizontal en Docker.")
    parser.add_argument("--port", type=int, default=3000, help="Puerto del servidor LinkPulse (default: 3000)")
    parser.add_argument("--requests", type=int, default=50, help="Cantidad de escaneos a enviar (default: 50)")
    parser.add_argument("--concurrency", type=int, default=10, help="Peticiones simultáneas (default: 10)")
    parser.add_argument("--min-workers", type=int, default=1, help="Workers iniciales (default: 1)")
    parser.add_argument("--max-workers", type=int, default=5, help="Máximo de workers en Docker (default: 5)")
    parser.add_argument("--jobs-per-worker", type=int, default=5, help="Trabajos en cola por cada worker extra (default: 5)")
    args = parser.parse_args()

    base_url = f"http://127.0.0.1:{args.port}"
    docker_cmd = find_docker()

    print("[1/3] Levantando Docker (Redis, demo-site, Prometheus, Grafana) con 1 scanner-worker...")
    scale_workers(docker_cmd, args.min_workers)
    time.sleep(2)

    server_proc = ensure_backend(base_url, args.port)
    stop_monitor = threading.Event()
    stats = {"sent": 0, "accepted": 0, "errors": 0}

    def run_stress() -> None:
        print(f"\n[2/3] Enviando {args.requests} escaneos ({args.concurrency} en paralelo)...")
        with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
            futures = [pool.submit(send_scan_request, base_url, i) for i in range(1, args.requests + 1)]
            for fut in as_completed(futures):
                status, _ = fut.result()
                stats["sent"] += 1
                if status in (200, 202):
                    stats["accepted"] += 1
                else:
                    stats["errors"] += 1
                time.sleep(0.05)

    try:
        stress_thread = threading.Thread(target=run_stress, daemon=True)
        stress_thread.start()

        print("[3/3] Autoescalador activo — abre Docker Desktop -> Containers para ver los workers crearse:\n")
        current_target = args.min_workers
        empty_ticks = 0
        start_time = time.monotonic()

        while not stop_monitor.is_set():
            queue_depth = get_redis_queue_depth(docker_cmd)
            running = get_running_workers(docker_cmd)

            if queue_depth > 0:
                empty_ticks = 0
                desired = min(args.max_workers, max(args.min_workers, 1 + (queue_depth // args.jobs_per_worker)))
            else:
                empty_ticks += 1
                desired = args.min_workers if empty_ticks >= 4 else current_target

            action = "estable"
            if desired > current_target:
                action = f"ESCALANDO ▲ {current_target} -> {desired}"
                current_target = desired
                scale_workers(docker_cmd, current_target)
            elif desired < current_target:
                action = f"REDUCIENDO ▼ {current_target} -> {desired}"
                current_target = desired
                scale_workers(docker_cmd, current_target)

            elapsed = int(time.monotonic() - start_time)
            print(
                f"[t={elapsed:03d}s] Enviadas={stats['sent']:02d}/{args.requests} "
                f"(OK={stats['accepted']}, Err={stats['errors']}) | "
                f"Cola Redis={queue_depth:02d} | Workers activos={len(running)} ({', '.join(running)}) | {action}"
            )

            if not stress_thread.is_alive() and queue_depth == 0 and empty_ticks >= 5 and current_target == args.min_workers:
                print("\n[Listo] Prueba de estrés terminada, cola vacía y escala restaurada a 1 worker.")
                break

            time.sleep(1.5)

        return 0
    except KeyboardInterrupt:
        print("\n[Interrumpido] Restaurando a 1 worker...")
        scale_workers(docker_cmd, args.min_workers)
        return 0
    finally:
        stop_monitor.set()
        if server_proc is not None:
            if os.name == "nt":
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(server_proc.pid)], capture_output=True)
            else:
                server_proc.terminate()


if __name__ == "__main__":
    raise SystemExit(main())
