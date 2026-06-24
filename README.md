# Scraper de Jurisprudencia — PJ Perú

Scraper en TypeScript que extrae resoluciones del portal de jurisprudencia del Poder Judicial del Perú ([jurisprudencia.pj.gob.pe](https://jurisprudencia.pj.gob.pe/jurisprudenciaweb/faces/page/resultado.xhtml)) usando únicamente peticiones HTTP (`axios`) y parsing HTML (`cheerio`), sin automatización de navegador.

> ⚠️ **Nota importante sobre la conexión:** El portal del Poder Judicial de Perú cuenta con restricciones geográficas. Para ejecutar este scraper con éxito fuera de Perú, es estrictamente necesario tener una VPN conectada a un servidor peruano. De lo contrario, las peticiones HTTP iniciales (`initSession`) resultarán en un timeout o bloqueo por parte del firewall del Estado.

## Inicio rápido

```bash
npm install
cp .env.example .env   # opcional: ajustar MAX_DOCUMENTS para prueba
npm run build
npm start
```

## Requisitos

- Node.js 18 o superior
- npm

## Instalación

Sigue los pasos de [Inicio rápido](#inicio-rápido). Si aún no tienes `.env`, copia `.env.example` antes de ejecutar.

## Configuración

Copia `.env.example` a `.env` y ajusta las variables según necesites:

| Variable | Descripción | Valor por defecto |
|----------|-------------|-------------------|
| `PDF_OUTPUT_DIR` | Carpeta donde se guardan los PDFs | `sources/pdf-scrapper` |
| `OUTPUT_JSON_PATH` | Ruta del JSON con los datos extraídos | `resultados.json` |
| `MAX_DOCUMENTS` | Límite de documentos a procesar (`0` = sin límite) | `0` |
| `FAILED_OUTPUT_PATH` | Ruta del JSON con documentos fallidos | `fallidos.json` |
| `MAX_RETRIES` | Reintentos ante errores 429/5xx | `3` |
| `RETRY_BASE_DELAY_MS` | Delay base para backoff exponencial (ms) | `1000` |

Para pruebas rápidas, usa `MAX_DOCUMENTS=3` o un valor pequeño antes de ejecutar el scraper completo.

## Ejecución

Búsqueda con término opcional (argumentos de línea de comandos):

```bash
npm start -- "homicidio culposo"
```

Sin argumentos, el scraper ejecuta la búsqueda general (equivalente a hacer clic en "Buscar" sin texto).

## Reanudación

Si `OUTPUT_JSON_PATH` ya existe con registros previos, el scraper **reanuda automáticamente**:

- Carga los documentos ya guardados y omite esos UUIDs (sin volver a abrir el modal ni descargar el PDF).
- Los PDFs existentes en `PDF_OUTPUT_DIR` no se vuelven a descargar.
- `MAX_DOCUMENTS` cuenta el **total acumulado** (previos + nuevos). Por ejemplo, con 20 guardados y `MAX_DOCUMENTS=33`, solo procesa 13 nuevos.
- Los documentos que fallaron en una corrida anterior (`FAILED_OUTPUT_PATH`) se reintentan al encontrarlos de nuevo.
- El progreso se guarda **después de cada documento**, no solo al final.

Para empezar de cero, borra o renombra el JSON de salida (y opcionalmente la carpeta de PDFs).

## Salidas

- **JSON de resultados** (`OUTPUT_JSON_PATH`): registros procesados con campos del modal y ruta al PDF.
- **PDFs** (`PDF_OUTPUT_DIR`): un archivo `{nroexp}.pdf` por documento.
- **JSON de fallidos** (`FAILED_OUTPUT_PATH`): solo se genera si hubo errores parciales (uuid, motivo, intentos).

## Resiliencia ante rate limiting (HTTP 429)

Cada descarga de PDF en `src/scraper/downloader.ts` se ejecuta dentro de `withExponentialBackoff` (`src/utils/backoff.ts`). Si el servidor responde con un error transitorio, el scraper espera y reintenta en lugar de fallar de inmediato.

**Cuándo reintenta**

- HTTP 429 (Too Many Requests)
- HTTP 5xx: 500, 502, 503, 504
- Errores de red: `ECONNRESET`, `ETIMEDOUT`, `ECONNABORTED`

**Cómo calcula la espera**

- **429 con header `Retry-After`**: respeta el valor indicado por el servidor (+ jitter aleatorio de ~250 ms).
- **Resto de errores reintentables**: backoff exponencial con la fórmula `RETRY_BASE_DELAY_MS × 2^intento` (+ jitter ~250 ms). Con los valores por defecto, las esperas aproximadas son 1 s, 2 s y 4 s.

**Configuración**

| Variable | Efecto | Default |
|----------|--------|---------|
| `MAX_RETRIES` | Número máximo de reintentos por descarga | `3` |
| `RETRY_BASE_DELAY_MS` | Delay base del backoff exponencial (ms) | `1000` |

**Comportamiento ante fallo definitivo**

Si se agotan los reintentos, el documento se registra en `fallidos.json` y el scraper continúa con el siguiente. Un fallo parcial no detiene el proceso completo.

**Log en runtime**

```
Reintento 1/3 para uuid=abc-123 (status=429). Esperando 1023ms...
```

**Medida preventiva**

Además del backoff reactivo, el scraper aplica un delay aleatorio de 2–4 segundos entre cada documento y entre páginas para reducir la frecuencia de respuestas 429.

Las peticiones HTTP del cliente JSF (`src/client/api.ts`) usan el mismo helper de backoff para sesión, búsqueda, modal y paginación.

## Arquitectura

```
src/
├── index.ts           # Orquestación del flujo principal
├── config.ts          # Variables de entorno
├── client/
│   ├── api.ts         # Sesión, búsqueda, modal y paginación (JSF/RichFaces)
│   ├── client.ts      # Cliente axios con cookie jar
│   └── constants.ts   # URLs y headers
├── scraper/
│   ├── parser.ts      # Parsing de resultados y campos del modal
│   └── downloader.ts  # Descarga de PDFs con reintentos
├── utils/
│   ├── backoff.ts     # Backoff exponencial y manejo de 429
│   └── checkpoint.ts  # Carga/guardado atómico para reanudación
└── types/
    └── record.ts      # Tipos TypeScript
```

## Otras garantías

- Reanudación automática al reiniciar si ya existe el JSON de resultados (ver [Reanudación](#reanudación)).
- Guardado incremental después de cada documento procesado.
- PDFs ya descargados no se vuelven a solicitar al servidor.
