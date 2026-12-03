# ZGZ InLine

**La primera línea contra el fuego.** Mapa de la frontera entre casas y monte en Aragón, con nota de riesgo por tramos y avisos de vecinos en tiempo real.

Aragón Open Data Day · Datatón de incendios forestales

## Qué hace

- **La Línea**: tramos de la interfaz urbano‑forestal coloreados con el índice InLine (0–100).
- **La Memoria**: incendios 2001–2021 con deslizador de años y gráfica del IAEST.
- **La Guardia**: cualquier vecino manda un aviso con foto y ubicación desde el móvil.
- **Ayuntamiento**: ranking de tramos que hay que desbrozar primero y gestión de avisos.

Índice InLine = 40 % susceptibilidad (IGEAR) + 30 % vegetación (SIOSE) + 20 % incendios previos (IGN) + 10 % avisos abiertos.

## Datos

| Fuente | Uso |
|---|---|
| SIOSE (CNIG) | Polígonos urbanos y de vegetación → se calcula la línea |
| Mapa de susceptibilidad de riesgos 1:50.000 (IGEAR) | Nota de peligro de cada tramo |
| Incendios forestales 2001‑2021 (IGN/CNIG) | Histórico y nº de incendios cerca de cada tramo |
| Estadística de incendios 141201A03 (IAEST) | Gráfica anual de incendios y hectáreas |
| Geoserver IGEAR (WMS) | Capas oficiales encima del mapa |


## Datos reales

`notebook/procesar_datos.py` genera `datos/linea.geojson`, `datos/incendios.geojson` y `datos/estadisticas.json`. Poned los ficheros descargados en `notebook/datos_crudos/`, ajustad los campos marcados con `AJUSTAR` y ejecutad. Después, `datosEjemplo: false` en `config.js`.

## Tecnología

HTML + CSS + JavaScript sin frameworks · Leaflet · Supabase (Postgres + Realtime + Storage) · GitHub Pages · Python/GeoPandas para el procesado.
