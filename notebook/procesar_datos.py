# %% [markdown]
# # ZGZ InLine · procesado de datos abiertos (Zuera)
#
# Entrada (carpeta datos_crudos/):
#  - SIOSE_Aragon_2014.gpkg                 (CNIG · SIOSE 2014, Aragón)
#  - T0212_VientosDis.shp/.dbf              (IGEAR · susceptibilidad por vientos)
#  - IAEST_ARAGON_Y_ZUERA.xls               (IAEST · tabla 141201A03, Aragón y Zuera)
#  - Incendios forestales. Superficie afectada.siane.xls  (IGN/CNIG · ANE 2001-2021)
#
# Salida (../datos/): linea.geojson, quemado.geojson, estadisticas.json
#
# Solo usa numpy, scipy, Pillow y xlrd (sin GDAL ni geopandas).
# Idea: pasamos todo a una rejilla de 20 m y trabajamos con máscaras.

# %%
import json, math, sqlite3, struct, sys
from pathlib import Path as P
import numpy as np
from scipy import ndimage
from PIL import Image, ImageDraw
import xlrd

CRUDOS = P(sys.argv[1] if len(sys.argv) > 1 else "datos_crudos")
SALIDA = P(sys.argv[2] if len(sys.argv) > 2 else "../datos")
SALIDA.mkdir(parents=True, exist_ok=True)

MUNICIPIO = "Zuera"
CENTRO = (41.8685, -0.7895)      # lat, lon del casco
RADIO = 6500                     # m alrededor del casco que analizamos
CELDA = 20                       # m
FRANJA = 100                     # m de franja de protección alrededor de lo edificado
TESELA = 500                     # m, tamaño de cada tramo
RADIO_QUEMADO = 20000            # m, para buscar zonas quemadas en SIOSE

# Códigos SIOSE (CODIIGE)
EDIFICADO = {111: "casco", 112: "casco", 113: "urbanizacion", 130: "industrial",
             140: "equipamiento", 150: "huerta"}
VEGETACION = {312: "pinar", 313: "mixto", 311: "frondosas", 330: "matorral",
              340: "mixto_veg", 320: "pastizal", 353: "quemado"}

# %% UTM huso 30 <-> lat/lon (ETRS89 ~ WGS84)
A, F = 6378137.0, 1 / 298.257222101
E2 = F * (2 - F); EP2 = E2 / (1 - E2); K0 = 0.9996; LON0 = math.radians(-3)

def a_utm(lat, lon):
    la, lo = math.radians(lat), math.radians(lon)
    n = A / math.sqrt(1 - E2 * math.sin(la) ** 2)
    t = math.tan(la) ** 2; c = EP2 * math.cos(la) ** 2; a = math.cos(la) * (lo - LON0)
    m = A * ((1 - E2 / 4 - 3 * E2**2 / 64 - 5 * E2**3 / 256) * la
             - (3 * E2 / 8 + 3 * E2**2 / 32 + 45 * E2**3 / 1024) * math.sin(2 * la)
             + (15 * E2**2 / 256 + 45 * E2**3 / 1024) * math.sin(4 * la)
             - (35 * E2**3 / 3072) * math.sin(6 * la))
    x = K0 * n * (a + (1 - t + c) * a**3 / 6 + (5 - 18 * t + t * t + 72 * c - 58 * EP2) * a**5 / 120) + 500000
    y = K0 * (m + n * math.tan(la) * (a * a / 2 + (5 - t + 9 * c + 4 * c * c) * a**4 / 24
                                       + (61 - 58 * t + t * t + 600 * c - 330 * EP2) * a**6 / 720))
    return x, y

def a_latlon(x, y):
    x = np.asarray(x, float) - 500000; y = np.asarray(y, float)
    m = y / K0; mu = m / (A * (1 - E2 / 4 - 3 * E2**2 / 64 - 5 * E2**3 / 256))
    e1 = (1 - math.sqrt(1 - E2)) / (1 + math.sqrt(1 - E2))
    p = (mu + (3 * e1 / 2 - 27 * e1**3 / 32) * np.sin(2 * mu) + (21 * e1**2 / 16 - 55 * e1**4 / 32) * np.sin(4 * mu)
         + (151 * e1**3 / 96) * np.sin(6 * mu))
    n1 = A / np.sqrt(1 - E2 * np.sin(p) ** 2); t1 = np.tan(p) ** 2; c1 = EP2 * np.cos(p) ** 2
    r1 = A * (1 - E2) / (1 - E2 * np.sin(p) ** 2) ** 1.5; d = x / (n1 * K0)
    lat = p - (n1 * np.tan(p) / r1) * (d * d / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * EP2) * d**4 / 24
                                       + (61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * EP2 - 3 * c1 * c1) * d**6 / 720)
    lon = LON0 + (d - (1 + 2 * t1 + c1) * d**3 / 6 + (5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * EP2 + 24 * t1 * t1) * d**5 / 120) / np.cos(p)
    return np.degrees(lat), np.degrees(lon)

# %% rejilla
CX, CY = a_utm(*CENTRO)
X0, Y0 = CX - RADIO, CY - RADIO
NC = int(2 * RADIO / CELDA)
xs = X0 + (np.arange(NC) + 0.5) * CELDA
ys = Y0 + (np.arange(NC) + 0.5) * CELDA
print(f"centro UTM {CX:.0f},{CY:.0f} · rejilla {NC}x{NC}")

def rasterizar(anillos, valor, rejilla):
    """anillos: lista de arrays Nx2 en UTM. El primero exterior, el resto agujeros.
    Se pinta con PIL (relleno por líneas de barrido), mucho más rápido que punto a punto."""
    todos = np.vstack(anillos)
    if todos[:, 0].max() < X0 or todos[:, 0].min() > X0 + NC * CELDA or \
       todos[:, 1].max() < Y0 or todos[:, 1].min() > Y0 + NC * CELDA:
        return
    img = Image.new("1", (NC, NC), 0)
    d = ImageDraw.Draw(img)
    for k, a in enumerate(anillos):
        px = (a[:, 0] - X0) / CELDA
        py = (a[:, 1] - Y0) / CELDA
        pts = list(zip(px.tolist(), py.tolist()))
        if len(pts) >= 3:
            d.polygon(pts, fill=1 if k == 0 else 0)
    m = np.array(img, dtype=bool)  # fila = y creciente, igual que la rejilla
    rejilla[m] = valor

# %% lector de geometrías GeoPackage (WKB)
def wkb_poligonos(b):
    flags = b[3]; env = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(flags >> 1) & 7]
    return _wkb(memoryview(b)[8 + env:], 0)[0]

def _wkb(b, o):
    bo = "<" if b[o] == 1 else ">"; t = struct.unpack_from(bo + "I", b, o + 1)[0]; o += 5
    dims = 3 if (t // 1000 in (1, 2) or t & 0x80000000) else 2
    t = (t & 0xFFFF) % 1000
    if t == 3:
        nr = struct.unpack_from(bo + "I", b, o)[0]; o += 4; anillos = []
        for _ in range(nr):
            n = struct.unpack_from(bo + "I", b, o)[0]; o += 4
            arr = np.frombuffer(b, dtype=bo + "f8", count=n * dims, offset=o).reshape(n, dims)[:, :2]
            o += 8 * n * dims; anillos.append(arr.copy())
        return [anillos], o
    if t == 6:
        n = struct.unpack_from(bo + "I", b, o)[0]; o += 4; polis = []
        for _ in range(n):
            p, o = _wkb(b, o); polis += p
        return polis, o
    raise ValueError(f"tipo WKB {t}")

# %% SIOSE: edificado y vegetación
siose = sqlite3.connect(CRUDOS / "SIOSE_Aragon_2014.gpkg")
def siose_en(x1, y1, x2, y2):
    q = """SELECT p.CODIIGE, p.geom FROM T_POLIGONOS p JOIN rtree_T_POLIGONOS_geom r ON p.id = r.id
           WHERE r.maxx >= ? AND r.minx <= ? AND r.maxy >= ? AND r.miny <= ?"""
    return siose.execute(q, (x1, x2, y1, y2))

uso = np.zeros((NC, NC), np.int16)
n = 0
for cod, g in siose_en(X0, Y0, X0 + 2 * RADIO, Y0 + 2 * RADIO):
    for anillos in wkb_poligonos(g):
        rasterizar(anillos, cod, uso)
    n += 1
print("polígonos SIOSE en la ventana:", n)

edif = np.isin(uso, list(EDIFICADO))
veg = np.isin(uso, list(VEGETACION))

# %% la franja: vegetación a menos de FRANJA m de lo edificado
r = FRANJA // CELDA
yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
disco = xx**2 + yy**2 <= r * r
cerca = ndimage.binary_dilation(edif, structure=disco)
franja = veg & cerca
print("ha de franja:", franja.sum() * CELDA * CELDA / 1e4)

# %% viento (IGEAR) en la misma rejilla
def leer_shp(ruta_shp, bbox):
    """Devuelve (indice_registro, anillos) de los polígonos que tocan bbox."""
    with open(ruta_shp, "rb") as f:
        f.seek(100)
        i = 0
        while True:
            cab = f.read(8)
            if len(cab) < 8: break
            largo = struct.unpack(">i", cab[4:])[0] * 2
            rec = f.read(largo); i += 1
            tipo = struct.unpack_from("<i", rec)[0]
            if tipo not in (5, 15, 25): continue
            xmin, ymin, xmax, ymax = struct.unpack_from("<4d", rec, 4)
            if xmax < bbox[0] or xmin > bbox[2] or ymax < bbox[1] or ymin > bbox[3]: continue
            npar, npts = struct.unpack_from("<2i", rec, 36)
            partes = list(struct.unpack_from(f"<{npar}i", rec, 44)) + [npts]
            pts = np.frombuffer(rec, "<f8", npts * 2, 44 + 4 * npar).reshape(npts, 2)
            yield i - 1, [pts[partes[k]:partes[k + 1]] for k in range(npar)]

def leer_dbf(ruta):
    with open(ruta, "rb") as f:
        h = f.read(32); n = struct.unpack("<I", h[4:8])[0]; hl, rl = struct.unpack("<HH", h[8:12])
        campos = []
        while True:
            d = f.read(32)
            if d[0] == 0x0D: break
            campos.append((d[:11].split(b"\0")[0].decode(), d[16]))
        f.seek(hl); filas = []
        for _ in range(n):
            reg = f.read(rl); pos = 1; fila = {}
            for nom, l in campos:
                fila[nom] = reg[pos:pos + l].decode("latin-1").strip(); pos += l
            filas.append(fila)
    return filas

viento_dbf = leer_dbf(CRUDOS / "T0212_VientosDis.dbf")
viento = np.zeros((NC, NC), np.int8)
for i, anillos in leer_shp(CRUDOS / "T0212_VientosDis.shp", (X0, Y0, X0 + 2 * RADIO, Y0 + 2 * RADIO)):
    rasterizar(anillos, int(viento_dbf[i]["GRIDCODE"]), viento)
print("clases de viento en la zona:", np.unique(viento, return_counts=True))

# %% zonas quemadas en SIOSE (353 = temporalmente desarbolado por incendios)
quemado_feats, quemado_pts = [], []
for cod, g in siose_en(CX - RADIO_QUEMADO, CY - RADIO_QUEMADO, CX + RADIO_QUEMADO, CY + RADIO_QUEMADO):
    if cod != 353: continue
    for anillos in wkb_poligonos(g):
        ext = anillos[0]
        area = abs(np.dot(ext[:-1, 0], ext[1:, 1]) - np.dot(ext[1:, 0], ext[:-1, 1])) / 2 / 1e4
        coords = []
        for a in anillos:
            a = a[:: max(1, len(a) // 400)]  # simplificamos un poco para la web
            la, lo = a_latlon(a[:, 0], a[:, 1])
            ring = np.round(np.column_stack([lo, la]), 5).tolist()
            if ring[0] != ring[-1]: ring.append(ring[0])
            coords.append(ring)
        quemado_feats.append({"type": "Feature", "properties": {"hectareas": round(area, 1)},
                              "geometry": {"type": "Polygon", "coordinates": coords}})
        quemado_pts.append((ext[:, 0].mean(), ext[:, 1].mean(), area))
print("polígonos quemados SIOSE:", len(quemado_feats), "ha:", round(sum(p[2] for p in quemado_pts)))

# %% tramos: cortamos la franja en teselas de TESELA m
PESO_VEG = {"pinar": 1, "mixto": 0.85, "matorral": 0.8, "mixto_veg": 0.7, "frondosas": 0.6, "quemado": 0.55, "pastizal": 0.5}
RUMBOS = ["este", "noreste", "norte", "noroeste", "oeste", "suroeste", "sur", "sureste"]
NOM_VEG = {"pinar": "pinar", "mixto": "bosque mixto", "matorral": "matorral", "mixto_veg": "matorral y pasto",
           "frondosas": "arbolado de ribera", "quemado": "zona quemada", "pastizal": "pastizal"}
NOM_EDIF = {"casco": "casco urbano", "urbanizacion": "urbanización", "industrial": "zona industrial",
            "equipamiento": "equipamientos", "huerta": "casas de huerta"}

paso = TESELA // CELDA
etiquetas = np.zeros((NC, NC), np.int32)
tramos = []
for tj in range(0, NC, paso):
    for ti in range(0, NC, paso):
        m = franja[tj:tj + paso, ti:ti + paso]
        if m.sum() * CELDA * CELDA / 1e4 < 0.6:  # menos de 0,6 ha no merece tramo
            continue
        sub_uso = uso[tj:tj + paso, ti:ti + paso]
        cods, cuentas = np.unique(sub_uso[m], return_counts=True)
        vegs = {}
        for c, k in zip(cods, cuentas):
            vegs[VEGETACION[int(c)]] = vegs.get(VEGETACION[int(c)], 0) + k
        veg_dom = max(vegs, key=vegs.get)
        # edificado más cercano dentro de la tesela ampliada
        ss = uso[max(0, tj - r):tj + paso + r, max(0, ti - r):ti + paso + r]
        ed = [EDIFICADO[int(c)] for c in ss[np.isin(ss, list(EDIFICADO))]]
        edif_dom = max(set(ed), key=ed.count) if ed else "casco"
        v = viento[tj:tj + paso, ti:ti + paso][m]
        v = v[v > 0]
        susc = round(float(v.mean()), 1) if len(v) else 3.0  # media de la clase de viento (1-5)
        jj, ii = np.nonzero(m)
        mx = xs[ti + ii].mean(); my = ys[tj + jj].mean()
        q_ha = sum(a for (qx, qy, a) in quemado_pts if math.hypot(qx - mx, qy - my) < 2000)
        ang = math.degrees(math.atan2(my - CY, mx - CX)) % 360
        rumbo = RUMBOS[int(((ang + 22.5) % 360) // 45)]
        dist = math.hypot(mx - CX, my - CY)
        tramos.append(dict(tj=tj, ti=ti, mascara=m, veg=veg_dom, edif=edif_dom, susc=susc,
                           quemado_ha=round(q_ha, 1), ha=round(m.sum() * CELDA * CELDA / 1e4, 2),
                           rumbo=rumbo, dist=dist, mx=mx, my=my))

# orden: por distancia al casco, para que T01 sea lo más cercano
tramos.sort(key=lambda t: t["dist"])
print("tramos:", len(tramos))

# %% geometría de cada tramo: rectángulos por filas (run-length) -> MultiPolygon lat/lon
def a_poligonos(t):
    polis = []
    m = t["mascara"]
    for fj in range(m.shape[0]):
        fila = m[fj]; k = 0
        while k < len(fila):
            if fila[k]:
                k0 = k
                while k < len(fila) and fila[k]: k += 1
                x1 = X0 + (t["ti"] + k0) * CELDA; x2 = X0 + (t["ti"] + k) * CELDA
                y1 = Y0 + (t["tj"] + fj) * CELDA; y2 = y1 + CELDA
                la, lo = a_latlon([x1, x2, x2, x1, x1], [y1, y1, y2, y2, y1])
                polis.append([np.round(np.column_stack([lo, la]), 6).tolist()])
            else:
                k += 1
    return polis

feats = []
for n_, t in enumerate(tramos, 1):
    tid = f"T{n_:02d}"
    nombre = f"{NOM_EDIF[t['edif']].capitalize()} {t['rumbo']} · {NOM_VEG[t['veg']]}"
    if t["dist"] < 400: nombre = f"{NOM_EDIF[t['edif']].capitalize()} · {NOM_VEG[t['veg']]}"
    feats.append({"type": "Feature",
                  "properties": {"id": tid, "nombre": nombre, "susceptibilidad": t["susc"],
                                 "vegetacion": t["veg"], "edificado": t["edif"],
                                 "quemado_ha": t["quemado_ha"], "franja_ha": t["ha"],
                                 "dist_casco_m": round(t["dist"])},
                  "geometry": {"type": "MultiPolygon", "coordinates": a_poligonos(t)}})

meta = {"municipio": MUNICIPIO, "centro": CENTRO, "celda_m": CELDA, "franja_m": FRANJA,
        "fuentes": ["CNIG SIOSE 2014 Aragón", "IGEAR Susceptibilidad por vientos 1:50.000"]}
json.dump({"type": "FeatureCollection", "meta": meta, "features": feats},
          open(SALIDA / "linea.geojson", "w"), ensure_ascii=False, separators=(",", ":"))
json.dump({"type": "FeatureCollection", "meta": {"fuente": "CNIG SIOSE 2014 · código 353"}, "features": quemado_feats},
          open(SALIDA / "quemado.geojson", "w"), ensure_ascii=False, separators=(",", ":"))

# %% estadísticas: IAEST (Aragón y Zuera) + IGN ANE (provincias 2001-2021)
def num(v):
    return float(v) if isinstance(v, (int, float)) else None

hoja = xlrd.open_workbook(CRUDOS / "IAEST_ARAGON_Y_ZUERA.xls").sheet_by_index(0)
serie, anio = {}, None
for i in range(hoja.nrows):
    a, *vals = hoja.row_values(i)
    a = str(a).strip()
    if a[:4].isdigit() and len(a) <= 7:
        anio = int(a[:4]); prov = "(P)" in a
        serie[anio] = {"anio": anio, "provisional": prov}
    elif anio and a in ("Aragón", "50298 Zuera"):
        k = "aragon" if a == "Aragón" else "zuera"
        serie[anio][k] = {"siniestros": num(vals[0]), "ha": num(vals[1]),
                          "ha_arbolada": num(vals[2]), "ha_no_arbolada": num(vals[3])}

ign = {}
libro = xlrd.open_workbook(CRUDOS / "Incendios forestales. Superficie afectada.siane.xls")
for h in libro.sheets():
    nombre = h.cell_value(1, 1).replace("Incendios_forestales_superficie_afectada_", "")
    for i in range(1, h.nrows):
        if h.cell_value(i, 3) in ("Huesca", "Teruel", "Zaragoza"):
            ign.setdefault(h.cell_value(i, 3), {})[nombre] = h.cell_value(i, 4)

json.dump({"municipio": MUNICIPIO,
           "iaest": {"fuente": "IAEST · tabla 141201A03", "datos": [serie[k] for k in sorted(serie)]},
           "ign": {"fuente": "IGN/CNIG · ANE mapa 18672 · 2001-2021 (ha)", "provincias": ign}},
          open(SALIDA / "estadisticas.json", "w"), ensure_ascii=False, indent=1)
print("hecho:", [p.name for p in SALIDA.iterdir()])
