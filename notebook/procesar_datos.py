# %% [markdown]
# # ZGZ InLine · procesado de datos
# Saca la "línea" (frontera casas–vegetación) de un municipio y le pone
# los datos de cada fuente. Sale todo a ../datos/ para que lo lea la web.
#
# Se puede abrir como notebook en VS Code / Jupyter (celdas con # %%)
# o ejecutar tal cual:  python procesar_datos.py
#
# pip install geopandas shapely pandas
#
# OJO: los nombres de campos y códigos marcados con AJUSTAR dependen de
# cómo vengan los ficheros descargados. Miradlos antes con QGIS o con
# gdf.columns / gdf[campo].unique().

# %%
import json
import geopandas as gpd
import pandas as pd
from shapely.ops import unary_union, substring
from shapely.geometry import LineString, MultiLineString

CRS = 25830  # ETRS89 UTM 30N, metros

MUNICIPIO = "Zuera"
CRUDOS = "datos_crudos/"
SALIDA = "../datos/"

# Límites municipales (p. ej. WFS del Geoserver de IGEAR exportado a gpkg/shp)
RUTA_MUNIS = CRUDOS + "municipios_aragon.gpkg"
CAMPO_MUNI = "NOMBRE"                       # AJUSTAR

# SIOSE (CNIG) recortado a Aragón
RUTA_SIOSE = CRUDOS + "siose_aragon.gpkg"
CAMPO_USO = "CODIIGE"                       # AJUSTAR: campo de cobertura/uso
URBANO = [101, 102, 103, 104]               # AJUSTAR: casco, ensanche, discontinuo, urbanizaciones...
VEGETACION = {                              # AJUSTAR: código -> tipo que entiende la web
    312: "pinar", 313: "mixto", 311: "mixto",
    320: "matorral", 330: "matorral",
    211: "cultivo_secano",
    316: "ribera",
}

# Mapa de susceptibilidad de riesgos 1:50.000 (IGEAR) - capa de incendios
RUTA_SUSC = CRUDOS + "susceptibilidad_incendios.gpkg"
CAMPO_SUSC = "SUSCEPTIB"                    # AJUSTAR
CLASES_SUSC = {"Muy baja": 1, "Baja": 2, "Media": 3, "Alta": 4, "Muy alta": 5}  # AJUSTAR

# Incendios 2001-2021 (IGN/CNIG). Si el zip trae vector, ponedlo aquí.
RUTA_INC = CRUDOS + "incendios_2001_2021.gpkg"  # o .shp
CAMPO_ANIO = "ANIO"                         # AJUSTAR
CAMPO_HA = "SUPERFICIE"                     # AJUSTAR

# Estadística IAEST 141201A03 descargada en CSV desde la propia web
RUTA_IAEST = CRUDOS + "141201A03.csv"

FRANJA = 100      # metros alrededor de lo urbano que miramos
TRAMO = 400       # longitud de cada tramo en metros

# %% municipio y SIOSE
munis = gpd.read_file(RUTA_MUNIS).to_crs(CRS)
muni = munis[munis[CAMPO_MUNI].str.upper() == MUNICIPIO.upper()]
assert len(muni), "No encuentro el municipio, revisa CAMPO_MUNI"
zona = muni.geometry.iloc[0].buffer(500)

siose = gpd.read_file(RUTA_SIOSE, mask=gpd.GeoSeries([zona], crs=CRS)).to_crs(CRS)
siose = siose[siose.intersects(zona)]
urbano = unary_union(siose[siose[CAMPO_USO].isin(URBANO)].geometry)
veg = siose[siose[CAMPO_USO].isin(VEGETACION.keys())].copy()
veg["tipo"] = veg[CAMPO_USO].map(VEGETACION)
print("polígonos urbanos/vegetación:", len(siose[siose[CAMPO_USO].isin(URBANO)]), len(veg))

# %% la línea: borde de lo urbano que tiene vegetación a menos de FRANJA m
borde = urbano.boundary
cerca_veg = unary_union(veg[veg["tipo"] != "cultivo_secano"].geometry).buffer(FRANJA)
linea = borde.intersection(cerca_veg)

def trocear(geom, largo):
    lineas = list(geom.geoms) if hasattr(geom, "geoms") else [geom]
    for l in lineas:
        if not isinstance(l, LineString) or l.length < 30:
            continue
        d = 0
        while d < l.length:
            yield substring(l, d, min(d + largo, l.length))
            d += largo

tramos = gpd.GeoDataFrame(geometry=list(trocear(linea, TRAMO)), crs=CRS)
tramos["id"] = [f"T{i+1:02d}" for i in range(len(tramos))]
tramos["longitud_m"] = tramos.length.round().astype(int)
print("tramos:", len(tramos))

# %% vegetación dominante junto a cada tramo
def veg_dominante(g):
    b = g.buffer(FRANJA)
    trozo = veg[veg.intersects(b)].copy()
    if trozo.empty:
        return "matorral"
    trozo["area"] = trozo.intersection(b).area
    return trozo.groupby("tipo")["area"].sum().idxmax()

tramos["vegetacion"] = tramos.geometry.apply(veg_dominante)

# %% susceptibilidad IGEAR (la peor clase a menos de 200 m)
susc = gpd.read_file(RUTA_SUSC, mask=gpd.GeoSeries([zona], crs=CRS)).to_crs(CRS)
susc["clase"] = susc[CAMPO_SUSC].map(CLASES_SUSC).fillna(pd.to_numeric(susc[CAMPO_SUSC], errors="coerce"))
def peor_clase(g):
    m = susc[susc.intersects(g.buffer(200))]["clase"].max()
    return 1 if pd.isna(m) else int(m)

tramos["susceptibilidad"] = tramos.geometry.apply(peor_clase)

# %% incendios previos (a menos de 2 km del tramo)
try:
    inc = gpd.read_file(RUTA_INC).to_crs(CRS)
    inc = inc[inc.intersects(zona.buffer(10000))]
    tramos["incendios_previos"] = tramos.geometry.apply(lambda g: int(inc.intersects(g.buffer(2000)).sum()))
    inc_out = inc.rename(columns={CAMPO_ANIO: "anio", CAMPO_HA: "hectareas"})[["anio", "hectareas", "geometry"]]
    inc_out["anio"] = inc_out["anio"].astype(int)
    inc_out.to_crs(4326).to_file(SALIDA + "incendios.geojson", driver="GeoJSON")
except Exception as e:
    print("Sin incendios en vector:", e)
    tramos["incendios_previos"] = 0

# %% nombre legible de cada tramo
tramos["nombre"] = tramos["vegetacion"].map(
    {"pinar": "junto a pinar", "mixto": "junto a bosque", "matorral": "junto a matorral",
     "cultivo_secano": "junto a secano", "ribera": "junto a ribera"})

cols = ["id", "nombre", "susceptibilidad", "vegetacion", "incendios_previos", "longitud_m", "geometry"]
tramos[cols].to_crs(4326).to_file(SALIDA + "linea.geojson", driver="GeoJSON")
print("linea.geojson escrito")

# %% estadísticas IAEST -> estadisticas.json
# Descargad la tabla en CSV y ajustad los nombres de columna
try:
    df = pd.read_csv(RUTA_IAEST, sep=None, engine="python", encoding="latin-1")
    print(df.head())
    COL_ANIO, COL_NUM, COL_HA = "Año", "Número de incendios", "Superficie total (ha)"  # AJUSTAR
    datos = [{"anio": int(r[COL_ANIO]), "incendios": int(r[COL_NUM]), "hectareas": round(float(r[COL_HA]))}
             for _, r in df.iterrows()]
    json.dump({"fuente": "IAEST tabla 141201A03", "ejemplo": False, "datos": sorted(datos, key=lambda d: d["anio"])},
              open(SALIDA + "estadisticas.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("estadisticas.json escrito")
except Exception as e:
    print("Revisa el CSV del IAEST:", e)
