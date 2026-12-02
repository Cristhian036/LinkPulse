# LinkPulse

Plataforma web SaaS para el monitoreo de enlaces rotos, vigencia de certificados SSL/TLS, cabeceras HTTP de seguridad y observabilidad en tiempo real.

## Requisitos previos

- **Node.js** (v18 o superior)
- **PostgreSQL** (opcional para persistencia completa)

## Ejecución local

1. Instala las dependencias:
   ```bash
   npm install
   ```
2. Configura tus variables de entorno copiando `.env.example` a `.env.local` (opcional para integración con Telegram, Prometheus y Grafana).
3. Inicia el servidor en modo desarrollo:
   ```bash
   npm run dev
   ```
