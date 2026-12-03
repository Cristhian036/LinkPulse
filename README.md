# LinkPulse

Plataforma web SaaS para el monitoreo de enlaces rotos, vigencia de certificados SSL/TLS, cabeceras HTTP de seguridad y observabilidad en tiempo real.

## Requisitos previos

- **Node.js** (v18 o superior)
- **PostgreSQL** (opcional para persistencia completa)

## Ejecución rápida (recomendada)

Con Python 3 instalado, basta con ejecutar:

```bash
python start.py
```

Esto crea `.env` si falta, instala dependencias si no existe `node_modules`, inicia el servidor y abre `http://localhost:3000`.

Opciones útiles:
- `python start.py --docker` — levanta también Redis, PostgreSQL y workers con Docker Compose.
- `python start.py --port 3001` — usa otro puerto.
- `python start.py --no-browser` — inicia sin abrir el navegador.
- `python start.py --stop` — detiene el servidor que esté corriendo en el puerto.

## Ejecución manual

1. Instala las dependencias:
   ```bash
   npm install
   ```
2. Configura tus variables de entorno copiando `.env.example` a `.env.local` (opcional para integración con Telegram, Prometheus y Grafana).
3. Inicia el servidor en modo desarrollo:
   ```bash
   npm run dev
   ```
