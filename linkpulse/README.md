# LinkPulse — Plataforma Cloud SaaS de Monitoreo de Enlaces, SSL y Observabilidad

MVP open-source basado en arquitectura **Producer–Worker desacoplada** con aislamiento de redes Docker (`public_net` + `internal_net` con `internal: true`), caché temporal en Redis, persistencia en PostgreSQL y observabilidad completa con Prometheus, cAdvisor, Redis Exporter y Grafana.

## 1. Preparación e Inicio con 2 Workers Escalados

```bash
cd linkpulse
cp .env.example .env

# Construir imágenes y levantar todo el stack con 2 réplicas de scanner-worker
docker compose up -d --build --scale scanner-worker=2

# Verificar estado y healthchecks de todos los contenedores
docker compose ps
```

Accesos locales una vez levantado el stack:
- **Interfaz Web y API Gateway (vía Nginx)**: `http://localhost`
- **Healthcheck API**: `http://localhost/health`
- **Métricas Prometheus (API)**: `http://localhost/metrics`
- **Prometheus UI**: `http://localhost:9090`
- **Grafana Dashboard**: `http://localhost:3000` (Usuario: `admin` / Clave: `linkpulse_admin`)

## 2. Probar Escaneo con `http://demo-site` y una URL HTTPS Real

### Prueba sin internet (sitio interno Docker)
```bash
curl -s -X POST http://localhost/api/scans \
  -H "Content-Type: application/json" \
  -d '{"url":"http://demo-site"}' | jq
```
Copia el `job_id` devuelto (`HTTP 202 Accepted`) y consulta el resultado completo:
```bash
curl -s http://localhost/api/scans/<JOB_ID> | jq
# Descargar reporte CSV:
curl -s -o reporte.csv http://localhost/api/scans/<JOB_ID>/csv
```

### Prueba con sitio HTTPS real (inspección TLS en puerto 443 + cabeceras)
```bash
curl -s -X POST http://localhost/api/scans \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}' | jq
```

### Verificar filtro anti-SSRF (bloqueo de IPs privadas)
```bash
curl -i -X POST http://localhost/api/scans \
  -H "Content-Type: application/json" \
  -d '{"url":"http://169.254.169.254/latest/meta-data/"}'
# Debe responder HTTP 400 Bad Request
```

## 3. Verificar Logs de `Cache MISS` vs `Cache HIT`

Ejecuta dos veces el mismo escaneo dentro de la ventana de 5 minutos (TTL 300s):

```bash
# Primera llamada -> Cache MISS (HTTP 202, procesado por scanner-worker)
curl -i -X POST http://localhost/api/scans \
  -H "Content-Type: application/json" \
  -d '{"url":"http://demo-site"}'

# Espera ~2 segundos y repite la misma llamada -> Cache HIT (HTTP 200 inmediato desde Redis)
curl -i -X POST http://localhost/api/scans \
  -H "Content-Type: application/json" \
  -d '{"url":"http://demo-site"}'

# Inspeccionar los logs de api-gateway para ver Cache MISS y Cache HIT:
docker compose logs -f api-gateway | grep -E "Cache (HIT|MISS)"
```

## 4. Simular la Caída de `scanner-worker-1` (Tolerancia a Fallas)

Con el stack levantado mediante `--scale scanner-worker=2`, detén la primera réplica y verifica que los nuevos escaneos continúan procesándose sin interrupción en `scanner-worker-2`:

```bash
# 1. Identificar el nombre exacto de la réplica 1 y detenerla
docker compose stop --index=1 scanner-worker

# 2. Limpiar caché de Redis para forzar ejecución en worker
docker compose exec redis redis-cli FLUSHDB

# 3. Lanzar un nuevo escaneo y comprobar en logs que scanner-worker-2 toma el trabajo
curl -s -X POST http://localhost/api/scans \
  -H "Content-Type: application/json" \
  -d '{"url":"http://demo-site"}' | jq

docker compose logs --tail=20 scanner-worker

# 4. Verificar en Prometheus (http://localhost:9090/targets) que la caída genera alerta up == 0
# 5. Recuperar la réplica 1
docker compose up -d --scale scanner-worker=2
```

## 5. Conectar Alertas de Grafana hacia Telegram

Grafana incluye provisionadas dos reglas críticas en `grafana/provisioning/alerting/alert-rules.yml`:
1. **Caída de Servicio (`up == 0`)**
2. **Certificado SSL por Expirar (`linkpulse_ssl_days_remaining < 15`)**

Para recibir notificaciones directamente en Telegram:
1. Habla con `@BotFather` en Telegram, ejecuta `/newbot` y copia tu **Bot Token**.
2. Obtén tu `chat_id` escribiendo a tu bot y consultando:
   `https://api.telegram.org/bot<TU_BOT_TOKEN>/getUpdates`
3. Opciones de configuración:
   - **Opción A (Contact Point nativo de Telegram en Grafana)**: En `grafana/provisioning/alerting/contact-points.yml`, cambia `type: webhook` por `type: telegram` con `bottoken: ${TELEGRAM_BOT_TOKEN}` y `chatid: "${TELEGRAM_CHAT_ID}"`.
   - **Opción B (Webhook genérico / Discord)**: Actualiza `ALERT_WEBHOOK_URL` en tu archivo `.env` con la URL de tu Webhook de Discord o bot proxy de Telegram y reinicia Grafana:
     ```bash
     docker compose up -d --force-recreate grafana
     ```
