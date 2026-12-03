"""Script de inicio todo-en-uno para LinkPulse con verificación de estado."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
DOCKER_COMPOSE_FILE = ROOT_DIR / "docker" / "docker-compose.yml"


def find_npm() -> str:
    """Devuelve el ejecutable de npm compatible con el sistema operativo."""
    candidates = ["npm.cmd", "npm"] if os.name == "nt" else ["npm"]
    for cmd in candidates:
        found = shutil.which(cmd)
        if found:
            return found
    raise RuntimeError(
        "No se encontró 'npm' en el PATH. Instala Node.js (v18 o superior) e inténtalo de nuevo."
    )


def ensure_env_file() -> str:
    """Crea .env desde .env.example si aún no existe ningún archivo de entorno."""
    env_file = ROOT_DIR / ".env"
    env_local = ROOT_DIR / ".env.local"
    example = ROOT_DIR / ".env.example"
    if env_local.exists():
        return ".env.local"
    if env_file.exists():
        return ".env"
    if example.exists():
        shutil.copyfile(example, env_file)
        return ".env (creado desde .env.example)"
    return "sin archivo .env"


def read_env_value(key: str) -> str | None:
    """Lee una variable desde el entorno actual o desde .env.local / .env."""
    if os.environ.get(key):
        return os.environ[key]
    for candidate in (ROOT_DIR / ".env.local", ROOT_DIR / ".env"):
        if not candidate.exists():
            continue
        for raw_line in candidate.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == key:
                return v.strip().strip('"').strip("'")
    return None


def ensure_dependencies(npm_cmd: str) -> str:
    """Instala dependencias Node.js si no existe node_modules."""
    node_modules = ROOT_DIR / "node_modules"
    if not node_modules.exists():
        print("      Instalando dependencias (npm install --legacy-peer-deps)...")
        subprocess.run([npm_cmd, "install", "--legacy-peer-deps"], cwd=ROOT_DIR, check=True)
        return "instaladas"
    return "OK (node_modules listo)"


def ensure_docker_services() -> list[str]:
    """Verifica que Docker esté activo y levanta los contenedores obligatorios."""
    docker_cmd = shutil.which("docker")
    if not docker_cmd:
        raise RuntimeError(
            "Docker no está instalado o no está en el PATH. LinkPulse requiere Docker para iniciar."
        )

    if not DOCKER_COMPOSE_FILE.exists():
        raise RuntimeError(f"No se encontró {DOCKER_COMPOSE_FILE}.")

    info = subprocess.run(
        [docker_cmd, "info", "--format", "{{.ServerVersion}}"],
        capture_output=True,
        text=True,
    )
    if info.returncode != 0:
        raise RuntimeError(
            "Docker Desktop está apagado o no responde. Ábrelo y vuelve a ejecutar python start.py."
        )

    print("      Levantando contenedores Docker (Redis, scanner-worker, Prometheus, Grafana)...")
    subprocess.run(
        [docker_cmd, "compose", "-f", str(DOCKER_COMPOSE_FILE), "up", "-d"],
        cwd=DOCKER_COMPOSE_FILE.parent,
        check=True,
    )

    deadline = time.monotonic() + 20.0
    while time.monotonic() < deadline:
        if is_port_in_use(6379):
            break
        time.sleep(0.5)
    if not is_port_in_use(6379):
        raise RuntimeError("Redis en Docker (puerto 6379) no respondió a tiempo.")

    ps = subprocess.run(
        [docker_cmd, "compose", "-f", str(DOCKER_COMPOSE_FILE), "ps", "--format", "{{.Service}}: {{.State}}"],
        cwd=DOCKER_COMPOSE_FILE.parent,
        capture_output=True,
        text=True,
    )
    lines = [line.strip() for line in ps.stdout.splitlines() if line.strip()]
    return [f"Docker ({line})" for line in lines] or ["Docker: contenedores iniciados"]


def stop_server_on_port(port: int) -> bool:
    """Detiene cualquier proceso escuchando en el puerto indicado."""
    if os.name == "nt":
        ps_cmd = (
            f"Get-NetTCPConnection -LocalPort {port} -State Listen -ErrorAction SilentlyContinue "
            "| Select-Object -ExpandProperty OwningProcess -Unique"
        )
        res = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_cmd],
            capture_output=True,
            text=True,
        )
        pids = [line.strip() for line in res.stdout.splitlines() if line.strip().isdigit()]
        if not pids:
            return False
        for pid in pids:
            subprocess.run(["taskkill", "/F", "/T", "/PID", pid], capture_output=True)
        return True

    res = subprocess.run(["lsof", "-ti", f"tcp:{port}"], capture_output=True, text=True)
    pids = [line.strip() for line in res.stdout.splitlines() if line.strip().isdigit()]
    if not pids:
        return False
    for pid in pids:
        os.kill(int(pid), signal.SIGTERM)
    return True


def is_port_in_use(port: int) -> bool:
    """Comprueba si algún proceso ya está escuchando en el puerto (IPv4 o IPv6)."""
    for family, host in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        try:
            with socket.socket(family, socket.SOCK_STREAM) as sock:
                sock.settimeout(0.4)
                if sock.connect_ex((host, port)) == 0:
                    return True
        except OSError:
            continue
    return False


def find_available_port(start_port: int) -> int:
    """Busca el siguiente puerto libre a partir de start_port."""
    port = start_port
    while is_port_in_use(port) and port < start_port + 50:
        port += 1
    return port


def fetch_json(url: str) -> dict | None:
    """Obtiene y decodifica JSON de una URL HTTP."""
    try:
        with urllib.request.urlopen(url, timeout=3.0) as resp:
            if resp.status < 500:
                return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError):
        return None
    return None


def check_http_ok(url: str) -> bool:
    """Verifica que una ruta HTTP responda con código 2xx/3xx."""
    try:
        with urllib.request.urlopen(url, timeout=4.0) as resp:
            return 200 <= resp.status < 400
    except (urllib.error.URLError, TimeoutError, ConnectionError):
        return False


def wait_for_health(health_url: str, proc: subprocess.Popen[bytes], timeout_sec: float = 35.0) -> dict | None:
    """Espera a que /health responda y devuelve su payload JSON."""
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            return None
        data = fetch_json(health_url)
        if data is not None:
            return data
        time.sleep(0.5)
    return None


def print_status_summary(app_url: str, health: dict | None, front_ok: bool) -> None:
    """Imprime un resumen claro del estado de Back, BD, Redis, Workers y Front."""
    sql_host = read_env_value("SQL_HOST") or "localhost:5432"
    deps = (health or {}).get("dependencies", {})
    pg_status = deps.get("postgres", "desconocido")
    redis_status = deps.get("redis", "desconocido")
    workers_up = (health or {}).get("workers_up", "?")
    workers_total = (health or {}).get("workers_total", "?")

    if pg_status == "up":
        pg_tag, pg_detail = "OK", f"up (conectado a {sql_host})"
    elif pg_status == "not-configured":
        pg_tag, pg_detail = "INFO", "sin PostgreSQL local (modo en memoria; configura SQL_HOST o usa --docker)"
    else:
        pg_tag, pg_detail = "WARN", f"{pg_status} (sin conexión a {sql_host})"

    print("\n================ ESTADO DE LINKPULSE ================")
    print(f"  [OK]   Backend (Express) : UP en {app_url}")
    print(f"  [{pg_tag:<4}] Base de datos (PG)  : {pg_detail}")
    print(f"  [{'OK' if redis_status == 'up' else 'INFO':<4}] Cola / Caché Redis  : {redis_status}")
    print(f"  [OK]   Workers           : {workers_up}/{workers_total} activos")
    print(f"  [{'OK' if front_ok else 'WARN':<4}] Frontend (Vite)   : {'UP en ' + app_url if front_ok else 'aún compilando'}")
    print("=====================================================")
    print("  Presiona Ctrl + C para detener el servidor.\n")


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(line_buffering=True)
    parser = argparse.ArgumentParser(description="Inicia la plataforma LinkPulse de forma sencilla.")
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("PORT", "3000")),
        help="Puerto HTTP del servidor (por defecto: 3000).",
    )
    parser.add_argument(
        "--docker",
        action="store_true",
        help="Inicia también los servicios Docker (Redis, PostgreSQL y workers).",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="No abrir automáticamente el navegador al iniciar.",
    )
    parser.add_argument(
        "--stop",
        action="store_true",
        help="Detiene el servidor que esté corriendo en el puerto indicado.",
    )
    args = parser.parse_args()

    app_url = f"http://localhost:{args.port}"
    probe_url = f"http://127.0.0.1:{args.port}"
    health_url = f"{probe_url}/health"

    if args.stop:
        stopped = stop_server_on_port(args.port)
        if stopped:
            print(f"[LinkPulse] Servidor en el puerto {args.port} detenido.")
        else:
            print(f"[LinkPulse] No había ningún servidor escuchando en el puerto {args.port}.")
        if args.docker and DOCKER_COMPOSE_FILE.exists():
            docker_cmd = shutil.which("docker")
            if docker_cmd:
                subprocess.run(
                    [docker_cmd, "compose", "-f", str(DOCKER_COMPOSE_FILE), "down"],
                    cwd=DOCKER_COMPOSE_FILE.parent,
                    check=False,
                )
        return 0

    existing_health = fetch_json(health_url)
    if existing_health is not None and "dependencies" in existing_health:
        print(f"[LinkPulse] El servidor ya está activo en {app_url}.")
        print_status_summary(app_url, existing_health, check_http_ok(f"{probe_url}/"))
        if not args.no_browser:
            webbrowser.open(app_url)
        return 0

    if is_port_in_use(args.port):
        alt_port = find_available_port(args.port + 1)
        print(f"[LinkPulse] El puerto {args.port} está ocupado por otro proceso; usando puerto {alt_port}.")
        args.port = alt_port
        app_url = f"http://localhost:{args.port}"
        probe_url = f"http://127.0.0.1:{args.port}"
        health_url = f"{probe_url}/health"

    print("[1/4] Verificando entorno y dependencias...")
    try:
        npm_cmd = find_npm()
        env_status = ensure_env_file()
        deps_status = ensure_dependencies(npm_cmd)
        print(f"      Entorno: {env_status} | Dependencias: {deps_status}")

        print("[2/4] Verificando e iniciando Docker (obligatorio)...")
        for line in ensure_docker_services():
            print(f"      {line}")
    except (RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"[Error] {exc}", file=sys.stderr)
        return 1

    env = os.environ.copy()
    env["PORT"] = str(args.port)
    if not read_env_value("REDIS_URL"):
        env["REDIS_URL"] = "redis://127.0.0.1:6379/0"
    if not read_env_value("PROMETHEUS_URL"):
        env["PROMETHEUS_URL"] = "http://localhost:9090"
    if not read_env_value("GRAFANA_URL"):
        env["GRAFANA_URL"] = "http://localhost:3001"

    print(f"[3/4] Iniciando Backend (back/server.ts) en {app_url} ...")
    creationflags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    proc = subprocess.Popen(
        [npm_cmd, "run", "dev"],
        cwd=ROOT_DIR,
        env=env,
        creationflags=creationflags,
    )

    try:
        health = wait_for_health(health_url, proc)
        if health is not None:
            print("[4/4] Verificando Frontend (front/ + Vite) y conexiones...")
            front_ok = check_http_ok(f"{probe_url}/") and check_http_ok(f"{probe_url}/main.tsx")
            print_status_summary(app_url, health, front_ok)
            if not args.no_browser:
                webbrowser.open(app_url)
        else:
            if proc.poll() is not None:
                print("[Error] El servidor se detuvo inesperadamente.", file=sys.stderr)
                return proc.returncode or 1
            print(f"[LinkPulse] Servidor iniciando; abre {app_url} manualmente si no responde aún.")

        while proc.poll() is None:
            time.sleep(0.3)
        return proc.returncode or 0
    except KeyboardInterrupt:
        print("\n[LinkPulse] Deteniendo servidor...")
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
            )
        else:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
