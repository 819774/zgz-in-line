# ZGZ InLine · la primera línea contra el fuego

Aragón Open Data Day · Datatón de incendios forestales

## Qué es

Muchos de los incendios más peligrosos empiezan o llegan donde **el monte toca las casas** (interfaz urbano‑forestal). ZGZ InLine dibuja esa línea en un municipio de Aragón, le pone una **nota de riesgo por tramos** y deja que **vecinos y ayuntamiento la vigilen en tiempo real**.

- **La Línea**: tramos de la frontera casas–vegetación coloreados con el índice InLine (0–100).
- **La Memoria**: incendios por año con deslizador y play, más la gráfica del municipio.
- **La Guardia**: cualquier vecino manda desde el móvil un aviso (maleza, vertedero, acceso cortado) con foto y ubicación. Se asigna solo al tramo más cercano.
- **Ayuntamiento**: ranking de tramos que hay que desbrozar primero y gestión de avisos (marcar como resuelto).

**Índice InLine** = 40 % tipo de vegetación + 20 % hectáreas de franja + 15 % tipo de edificación (SIOSE 2014) + 15 % susceptibilidad por viento (IGEAR) + 10 % avisos abiertos de vecinos.
Rojo ≥ 65 · amarillo 52–64 · verde < 52. Cada aviso de un vecino sube la nota del tramo en directo.

## Resultados en Zuera (datos reales)

- 36 tramos y unas 91 ha de vegetación a menos de 100 m de casas (franja de protección).
- Peor tramo: casco urbano noroeste junto a pinar.
- Susceptibilidad por viento (IGEAR) en toda la franja: clase 3, media.
- IAEST: en 2008 ardieron 2.144,72 ha en Zuera, el 86 % de todo lo quemado en Aragón ese año (2.484,65 ha).
- IGN 2001–2021: Zaragoza es la provincia aragonesa con más superficie afectada (33.462 ha, frente a 13.694 de Teruel y 13.102 de Huesca).

## Datos utilizados

| Fuente | Fichero | Uso |
|---|---|---|
| CNIG · SIOSE 2014 Aragón (GeoPackage) · https://centrodedescargas.cnig.es/CentroDescargas/siose | `SIOSE_Aragon_2014.gpkg` | Edificado (111, 112, 113, 130, 140, 150) y vegetación (311, 312, 313, 320, 330, 340, 353) → franja y tramos. Código 353 → zonas quemadas |
| IGEAR · Mapa de susceptibilidad de riesgos 1:50.000 · https://opendata.aragon.es/datos/catalogo/dataset/mapa-de-susceptibilidad-de-riesgos-escala-1-50000 | `T0212_VientosDis.shp` (Vientos.shp.zip) | Clase de viento 1–5 de cada tramo |
| IAEST · tabla 141201A03 · https://servicios3.aragon.es/iaeaxi/tabla.do?path=/14/12/01/&file=141201A03.px&type=pcaxis&L=0 | `IAEST_ARAGON_Y_ZUERA.xls` | Siniestros y hectáreas 1995–2025, Zuera y Aragón |
| IGN/CNIG · ANE mapa 18672, incendios forestales 2001–2021 · https://centrodedescargas.cnig.es/CentroDescargas/busquedaRedirigida.do?ruta=PUBLICACION_CNIG_DATOS_VARIOS/aneTematico/Espana_Incendios-forestales.-Superficie-afectada_2001-2021_mapa_18672_spa.zip | `Incendios forestales. Superficie afectada.siane.xls` | Superficie afectada por provincias aragonesas |
| IGEAR · Geoserver · https://icearagon.aragon.es/geoserver/web/ | WMS | Capas oficiales opcionales en el mapa (`js/config.js`) |
| IGN · Ortofoto PNOA · https://www.ign.es/wms-inspire/pnoa-ma | WMS | Fondo de ortofoto |

Licencias: CC BY 4.0 (IGEAR, Aragón Open Data) y licencia IGN compatible con CC BY 4.0 (obra derivada de SIOSE y de los mapas temáticos del ANE, © IGN/CNIG).

## Estructura

```
index.html                 la web
css/estilo.css             estilos
js/config.js               claves de Supabase, municipio, capas WMS
js/app.js                  mapa, índice, avisos en tiempo real
datos/linea.geojson        tramos de la franja (MultiPolygon, rejilla 20 m)
datos/quemado.geojson      zonas quemadas de SIOSE (código 353)
datos/estadisticas.json    IAEST (Zuera y Aragón) + IGN por provincias
supabase/schema.sql        tabla de avisos, permisos, realtime y bucket de fotos
notebook/procesar_datos.py procesado de los datos abiertos -> /datos
```

## Desplegar (gratis: Supabase + GitHub)

**1. Supabase**
1. https://supabase.com → *New project* (plan Free). Apuntad la contraseña.
2. Menú *SQL Editor* → *New query* → pegar todo `supabase/schema.sql` → *Run*.
3. *Project Settings → API*: copiar **Project URL** y **anon public key**.
4. Pegarlas en `js/config.js` (`supabaseUrl` y `supabaseKey`).

**2. GitHub Pages**
1. https://github.com/new → repo público, p. ej. `zgz-inline`.
2. *Add file → Upload files* → arrastrar el **contenido** de la carpeta (que `index.html` quede en la raíz) → *Commit*.
3. *Settings → Pages* → Source: *Deploy from a branch* → Branch `main`, carpeta `/ (root)` → *Save*.
4. En 1–2 minutos: `https://USUARIO.github.io/zgz-inline/`.

**3. Probar**
- Abrir la URL en el portátil y en un móvil.
- Mandar un aviso desde el móvil: tiene que aparecer en el portátil al momento.
- Botón **QR** de arriba a la derecha: abre el QR que lleva directo a La Guardia.

**4. Volver a generar los datos (opcional)**
Los ficheros de `/datos` ya están generados con los datos reales. Para repetirlo o cambiar de municipio:
1. Poner los 4 ficheros de la tabla anterior en `notebook/datos_crudos/`.
2. `pip install numpy scipy pillow xlrd`
3. `cd notebook && python procesar_datos.py` (tarda unos segundos). Para otro municipio, cambiar `MUNICIPIO` y `CENTRO` arriba del script.

## Tecnología

HTML + CSS + JavaScript sin frameworks · Leaflet · Supabase (Postgres, Realtime, Storage) · GitHub Pages · Python (numpy, scipy, Pillow) para el procesado, sin necesidad de GDAL.
Uso de IA: asistente de IA como apoyo para programar la web y el procesado de datos.

## Seguridad (versión demo)

La anon key de Supabase es pública por diseño. Para la demo cualquiera puede crear y resolver avisos. En una versión real, "resolver" iría con login del ayuntamiento.
