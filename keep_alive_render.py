"""Mantiene despierto un servicio gratuito en Render haciendo ping periódico a /health.

Render suspende los Web Services gratuitos tras 15 minutos sin tráfico HTTP.
Este script envía una petición GET ligera a /health cada 10 minutos (600 s).

Uso:
    python keep_alive_render.py --url https://tu-app.onrender.com
    python keep_alive_render.py --url https://tu-app.onrender.com --interval 600
"""

from __future__ import annotations

import argparse
import os
import time
import urllib.error
import urllib.request
from datetime import datetime


def ping_health(health_url: str, timeout_sec: float = 45.0) -> tuple[int, int, str]:
    start = time.perf_counter()
    req = urllib.request.Request(
        health_url,
        headers={"User-Agent": "LinkPulse-KeepAlive/1.0"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            elapsed_ms = int((time.perf_counter() - start) * 1000)
            return resp.status, elapsed_ms, "OK"
    except urllib.error.HTTPError as exc:
        elapsed_ms = int((time.perf_counter() - start) * 1000)
        return exc.code, elapsed_ms, f"HTTP {exc.code}"
    except Exception as exc:
        elapsed_ms = int((time.perf_counter() - start) * 1000)
        return 0, elapsed_ms, str(exc)


def main() -> int:
    parser = argparse.ArgumentParser(description="Keep-alive para Render Free Web Service.")
    parser.add_argument(
        "--url",
        default=os.getenv("RENDER_APP_URL", "").strip(),
        help="URL base de tu app en Render (ej. https://linkpulse-web.onrender.com)",
    )
    parser.add_argument(
        "--interval",
        type=int,
        default=600,
        help="Segundos entre cada ping (default: 600 = 10 minutos, menor a 15 min)",
    )
    args = parser.parse_args()

    base_url = args.url.strip().rstrip("/")
    if not base_url:
        base_url = input("Pega la URL de tu app en Render (ej. https://linkpulse-web.onrender.com): ").strip().rstrip("/")

    if not base_url.startswith(("http://", "https://")):
        print("[Error] La URL debe empezar con http:// o https://")
        return 1

    health_url = base_url if base_url.endswith("/health") else f"{base_url}/health"
    interval = max(60, args.interval)

    print(f"[KeepAlive] Monitoreando {health_url} cada {interval}s (Ctrl+C para detener).")
    try:
        while True:
            now = datetime.now().strftime("%H:%M:%S")
            status, ms, detail = ping_health(health_url)
            print(f"[{now}] GET {health_url} -> status={status} ({ms} ms) [{detail}]")
            time.sleep(interval)
    except KeyboardInterrupt:
        print("\n[KeepAlive] Detenido por el usuario.")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
