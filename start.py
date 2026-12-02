"""Script de inicio todo-en-uno para LinkPulse."""

from __future__ import annotations

import argparse
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
PORT = int(os.environ.get("PORT", "3000"))
APP_URL = f"http://localhost:{PORT}"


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


def ensure_env_file() -> None:
    """Crea .env desde .env.example si aún no existe ningún archivo de entorno."""
    env_file = ROOT_DIR / ".env"
    env_local = ROOT_DIR / ".env.local"
    example = ROOT_DIR / ".env.example"
    if not env_file.exists() and not env_local.exists() and example.exists():
        shutil.copyfile(example, env_file)
        print("[LinkPulse] Se creó '.env' a partir de '.env.example'.")


def ensure_dependencies(npm_cmd: str) -> None:
    """Instala dependencias Node.js si no existe node_modules."""
    node_modules = ROOT_DIR / "node_modules"
    if not node_modules.exists():
        print("[LinkPulse] Instalando dependencias (npm install --legacy-peer-deps)...")
        subprocess.run([npm_cmd, "install", "--legacy-peer-deps"], cwd=ROOT_DIR, check=True)


def wait_for_server(url: str, proc: subprocess.Popen[bytes], timeout_sec: float = 30.0) -> bool:
    """Espera a que el servidor responda HTTP antes de abrir el navegador."""
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            return False
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status < 500:
                    return True
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(0.5)
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="Inicia la plataforma LinkPulse.")
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="No abrir automáticamente el navegador al iniciar.",
    )
    args = parser.parse_args()

    try:
        npm_cmd = find_npm()
        ensure_env_file()
        ensure_dependencies(npm_cmd)
    except (RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"[Error] {exc}", file=sys.stderr)
        return 1

    print(f"[LinkPulse] Iniciando servidor en {APP_URL} ...")
    creationflags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    proc = subprocess.Popen(
        [npm_cmd, "run", "dev"],
        cwd=ROOT_DIR,
        creationflags=creationflags,
    )

    try:
        if wait_for_server(APP_URL, proc):
            print(f"[LinkPulse] Servidor activo en {APP_URL}")
            if not args.no_browser:
                webbrowser.open(APP_URL)
        else:
            if proc.poll() is not None:
                print("[Error] El servidor se detuvo inesperadamente.", file=sys.stderr)
                return proc.returncode or 1
            print(f"[LinkPulse] Servidor iniciando; abre {APP_URL} manualmente si no responde aún.")

        return proc.wait()
    except KeyboardInterrupt:
        print("\n[LinkPulse] Deteniendo servidor...")
        if os.name == "nt":
            proc.send_signal(signal.CTRL_BREAK_EVENT)
        else:
            proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
