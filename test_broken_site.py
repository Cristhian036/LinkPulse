"""Servidor de prueba con enlaces rotos para probar escaneos, monitores y alertas de Telegram.

Uso local:
    python test_broken_site.py
    python test_broken_site.py --port 8090

Para exponerlo a Render y probar caídas al apagarlo (Ctrl+C):
    1. Ejecuta: python test_broken_site.py
    2. En otra terminal abre un túnel temporal, por ejemplo:
       ssh -R 80:localhost:8090 nokey@localhost.run
       (o con cloudflared: cloudflared tunnel --url http://localhost:8090)
    3. Pega la URL pública del túnel en LinkPulse (Escáner o Monitores).
    4. Presiona Ctrl+C aquí para "tumbar" la página y recibir la alerta en Telegram.
"""

from __future__ import annotations

import argparse
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HTML_HOME = """<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Sitio de Prueba LinkPulse</title>
</head>
<body>
  <h1>Sitio de prueba con enlaces rotos</h1>
  <p>Esta página sirve para probar escaneos, monitores y alertas de Telegram.</p>
  <ul>
    <li><a href="/ok">Enlace válido 1 (200 OK)</a></li>
    <li><a href="/about">Enlace válido 2 (200 OK)</a></li>
    <li><a href="/broken-404">Enlace roto 404 (Not Found)</a></li>
    <li><a href="/error-500">Enlace con error 500 (Server Error)</a></li>
    <li><a href="/deprecated-410">Enlace eliminado 410 (Gone)</a></li>
  </ul>
  <img src="/img-ok.svg" alt="Imagen válida" />
  <img src="/missing-image.png" alt="Imagen rota 404" />
</body>
</html>
"""

SVG_OK = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="16" fill="#1D9E75"/></svg>'


class BrokenTestHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]

        if path in ("/", "/index.html"):
            self._send(200, "text/html; charset=utf-8", HTML_HOME.encode("utf-8"))
        elif path in ("/ok", "/about"):
            self._send(200, "text/html; charset=utf-8", b"<h1>Pagina OK</h1>")
        elif path == "/img-ok.svg":
            self._send(200, "image/svg+xml", SVG_OK.encode("utf-8"))
        elif path in ("/broken-404", "/missing-image.png"):
            self._send(404, "text/plain; charset=utf-8", b"404 Not Found (enlace roto de prueba)")
        elif path == "/error-500":
            self._send(500, "text/plain; charset=utf-8", b"500 Internal Server Error (fallo simulado)")
        elif path == "/deprecated-410":
            self._send(410, "text/plain; charset=utf-8", b"410 Gone (recurso eliminado)")
        else:
            self._send(404, "text/plain; charset=utf-8", b"404 Not Found")

    def do_HEAD(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html", "/ok", "/about", "/img-ok.svg"):
            self.send_response(200)
        elif path == "/error-500":
            self.send_response(500)
        elif path == "/deprecated-410":
            self.send_response(410)
        else:
            self.send_response(404)
        self.end_headers()

    def _send(self, code: int, content_type: str, body: bytes) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main() -> int:
    parser = argparse.ArgumentParser(description="Servidor de prueba con enlaces rotos para LinkPulse.")
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.getenv("PORT", "8090")),
        help="Puerto HTTP donde escuchar (default: 8090 o $PORT)",
    )
    args = parser.parse_args()

    server = ThreadingHTTPServer(("0.0.0.0", args.port), BrokenTestHandler)
    print(f"[TestSite] Página de prueba activa en http://127.0.0.1:{args.port}")
    print("[TestSite] Incluye enlaces válidos (200) y rotos (404, 500, 410).")
    print("[TestSite] Presiona Ctrl+C para apagarla y simular una caída total.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[TestSite] Servidor apagado (caída simulada).")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
