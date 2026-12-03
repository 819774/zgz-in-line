// ZGZ InLine - app principal
// mapa (Leaflet) + avisos en tiempo real (Supabase)

const C = window.ZGZ_CONFIG;
const sb = (C.supabaseUrl && C.supabaseKey) ? supabase.createClient(C.supabaseUrl, C.supabaseKey) : null;

// pesos de cada tipo de vegetación (0 = no arde casi, 1 = arde mucho)
const PESO_VEG = { pinar: 1, mixto: 0.85, matorral: 0.8, mixto_veg: 0.7, frondosas: 0.6, quemado: 0.55, pastizal: 0.5 };
const NOMBRE_VEG = { pinar: "Pinar", mixto: "Bosque mixto", matorral: "Matorral", mixto_veg: "Matorral y pasto", frondosas: "Arbolado de ribera", quemado: "Zona quemada", pastizal: "Pastizal" };
// cuánto se expone según lo que hay construido al lado
const PESO_EDIF = { urbanizacion: 1, casco: 0.8, huerta: 0.7, equipamiento: 0.6, industrial: 0.5 };
const NOMBRE_EDIF = { urbanizacion: "Urbanización", casco: "Casco urbano", huerta: "Casas de huerta", equipamiento: "Equipamientos", industrial: "Industrial" };
const NOMBRE_TIPO = { maleza: "Maleza", vertedero: "Vertedero", acceso: "Acceso cortado", otro: "Otro" };

let tramos = [];        // features de linea.geojson
let quemado = [];       // zonas quemadas SIOSE (quemado.geojson)
let stats = null;       // estadisticas.json
let avisos = [];        // filas de la tabla avisos
let sitioElegido = null;
let pestana = "linea";

// ---------- utilidades ----------
const $ = (s) => document.querySelector(s);
function esc(t) { // los avisos los escribe cualquiera, así que siempre escapamos
  return String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.hidden = true, 4000);
}
function colorIndice(v) { return v >= 65 ? "#c8371d" : v >= 52 ? "#d99a00" : "#4f7a3a"; }

// ---------- mapa ----------
const mapa = L.map("mapa").setView(C.centro, C.zoom);
const base = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, attribution: "© OpenStreetMap"
}).addTo(mapa);
const orto = L.tileLayer.wms("https://www.ign.es/wms-inspire/pnoa-ma", {
  layers: "OI.OrthoimageCoverage", format: "image/jpeg", attribution: "PNOA © IGN"
});
const extras = {}, wms = {};
(C.wmsIgear.capas || []).forEach(c => {
  wms[c.id] = extras[c.nombre + " (IGEAR)"] = L.tileLayer.wms(C.wmsIgear.url, {
    layers: c.layers, format: "image/png", transparent: true, opacity: 0.7, attribution: "IGEAR · Gobierno de Aragón"
  });
});

const capaIncendios = L.layerGroup().addTo(mapa);
const estiloTramo = f => { const c = colorIndice(indice(f)); return { color: c, fillColor: c, weight: 1, fillOpacity: 0.8 }; };
const capaLinea = L.geoJSON(null, {
  style: estiloTramo,
  onEachFeature: (f, l) => l.on("click", () => verTramo(f, l))
}).addTo(mapa);
const capaAvisos = L.layerGroup().addTo(mapa);
let marcaSitio = null;

L.control.layers(
  { "Mapa": base, "Ortofoto PNOA": orto },
  Object.assign({ "La Línea": capaLinea, "Zonas quemadas (SIOSE)": capaIncendios, "Avisos": capaAvisos }, extras)
).addTo(mapa);

// ---------- índice InLine ----------
function avisosAbiertosDe(id) {
  return avisos.filter(a => a.tramo_id === id && a.estado === "abierto").length;
}
function partes(f) {
  const p = f.properties;
  return {
    veg: PESO_VEG[p.vegetacion] ?? 0.6,
    franja: Math.min(p.franja_ha / 5, 1),
    edif: PESO_EDIF[p.edificado] ?? 0.7,
    viento: (p.susceptibilidad - 1) / 4,
    vec: Math.min(avisosAbiertosDe(p.id) / 3, 1)
  };
}
// índice = 40% vegetación + 20% ha de franja + 15% edificación (SIOSE) + 15% viento (IGEAR) + 10% avisos
function indice(f) {
  const x = partes(f);
  return Math.round(100 * (0.4 * x.veg + 0.2 * x.franja + 0.15 * x.edif + 0.15 * x.viento + 0.1 * x.vec));
}

// vale para líneas y polígonos: saca todos los vértices
function vertices(g) {
  const out = [];
  (function rec(c) { if (typeof c[0] === "number") out.push(c); else c.forEach(rec); })(g.coordinates);
  return out;
}

// tramo más cercano a un punto (por vértices, suficiente a esta escala)
function tramoCercano(latlng) {
  let mejor = null, dmin = Infinity;
  tramos.forEach(f => {
    vertices(f.geometry).forEach(([lng, lat]) => {
      const d = mapa.distance(latlng, [lat, lng]);
      if (d < dmin) { dmin = d; mejor = f; }
    });
  });
  return dmin < 800 ? mejor : null;
}

// ---------- LA LÍNEA ----------
let capaSeleccionada = null;
function verTramo(f, capa) {
  if (capaSeleccionada) capaSeleccionada.setStyle({ weight: 1, color: estiloTramo(capaSeleccionada.feature).color });
  capaSeleccionada = capa; capa.setStyle({ weight: 4, color: "#1f1e1b" });
  const p = f.properties, v = indice(f);
  $("#fichaTramo").className = "ficha";
  $("#fichaTramo").style.borderLeftColor = colorIndice(v);
  $("#fichaTramo").innerHTML = `
    <h4>${esc(p.id)} · ${esc(p.nombre)}</h4>
    <span class="nota" style="color:${colorIndice(v)}">${v}</span><span> /100</span>
    <table>
      <tr><td>Vegetación (SIOSE)</td><td>${esc(NOMBRE_VEG[p.vegetacion] || p.vegetacion)}</td></tr>
      <tr><td>Franja a menos de 100 m de casas</td><td>${p.franja_ha.toFixed(2)} ha</td></tr>
      <tr><td>Junto a (SIOSE)</td><td>${esc(NOMBRE_EDIF[p.edificado] || p.edificado)}</td></tr>
      <tr><td>Susceptibilidad viento IGEAR (1–5)</td><td>${p.susceptibilidad}</td></tr>
      <tr><td>Avisos abiertos</td><td>${avisosAbiertosDe(p.id)}</td></tr>
      <tr><td>Distancia al centro</td><td>${(p.dist_casco_m / 1000).toFixed(1)} km</td></tr>
    </table>`;
  if (pestana !== "linea") cambiarPestana("linea");
}

function pintarCifrasLinea() {
  const ha = tramos.reduce((s, f) => s + f.properties.franja_ha, 0);
  const haRojo = tramos.filter(f => indice(f) >= 65).reduce((s, f) => s + f.properties.franja_ha, 0);
  $("#cifrasLinea").innerHTML = `
    <div><strong>${ha.toFixed(0)}</strong><span>ha de franja</span></div>
    <div><strong style="color:var(--rojo)">${haRojo.toFixed(0)}</strong><span>ha en rojo</span></div>
    <div><strong>${tramos.length}</strong><span>tramos</span></div>`;
}

// ---------- LA MEMORIA ----------
let serie = "zuera";
const fmt = (n, d = 0) => n == null ? "sin dato" : n.toLocaleString("es-ES", { maximumFractionDigits: d, minimumFractionDigits: d });

function pintarQuemado() {
  capaIncendios.clearLayers();
  L.geoJSON({ type: "FeatureCollection", features: quemado }, {
    style: { color: "#5b2a14", fillColor: "#8a3b17", weight: 1, fillOpacity: 0.45 }
  }).bindTooltip(l => `Desarbolado por incendios (SIOSE 2014) · ${l.feature.properties.hectareas} ha`).addTo(capaIncendios);
  // encuadramos el pueblo y las zonas quemadas a la vez
  const caja = capaLinea.getBounds();
  capaIncendios.eachLayer(g => caja.extend(g.getBounds()));
  if (caja.isValid()) mapa.fitBounds(caja, { padding: [20, 20] });
}

function pintarIncendios(anio) {
  $("#txtAnio").textContent = anio;
  if (!stats) return;
  const fila = stats.iaest.datos.find(d => d.anio === anio);
  if (!fila) { $("#resumenAnio").textContent = ""; return; }
  const z = fila.zuera || {}, a = fila.aragon || {};
  const prov = fila.provisional ? " <small>(provisional)</small>" : "";
  if (a.ha == null) {
    $("#resumenAnio").innerHTML = `${anio}: sin dato en el IAEST.`;
  } else {
    const pct = a.ha ? (100 * (z.ha || 0) / a.ha) : 0;
    $("#resumenAnio").innerHTML = `<div class="${pct > 20 ? "destacado" : ""}">
      <b>${anio}</b>${prov} · Zuera: <b>${fmt(z.siniestros)}</b> incendios, <b>${fmt(z.ha, 2)} ha</b>.<br>
      Aragón: ${fmt(a.siniestros)} incendios, ${fmt(a.ha, 0)} ha.
      ${pct >= 1 ? `<br>Zuera fue el <b>${fmt(pct, 0)} %</b> de lo quemado en Aragón.` : ""}</div>`;
  }
  pintarGrafica(anio);
}

// gráfica de barras hecha a mano, sin librerías
function pintarGrafica(anioSel) {
  const d = stats.iaest.datos, W = 340, H = 160, pb = 18;
  const val = x => (x[serie] && x[serie].ha) || 0;
  const max = Math.max(...d.map(val)) || 1, bw = W / d.length;
  let barras = "";
  d.forEach((x, i) => {
    const h = (val(x) / max) * (H - pb - 10);
    const sel = x.anio === anioSel;
    barras += `<rect x="${i * bw + 1}" y="${H - pb - h}" width="${bw - 2}" height="${Math.max(h, 0.5)}" fill="${sel ? "#e2571e" : "#b8ad98"}"><title>${x.anio}: ${fmt(val(x), 2)} ha</title></rect>`;
    if (x.anio % 5 === 0) barras += `<text x="${i * bw + bw / 2}" y="${H - 4}" font-size="10" text-anchor="middle" fill="#6d6a62">${x.anio}</text>`;
  });
  $("#grafica").innerHTML = `<svg viewBox="0 0 ${W} ${H}"><text x="0" y="10" font-size="10" fill="#6d6a62">ha quemadas · ${serie === "zuera" ? "Zuera" : "Aragón"} (máx ${fmt(max, 0)})</text><line x1="0" x2="${W}" y1="${H - pb}" y2="${H - pb}" stroke="#1f1e1b"/>${barras}</svg>`;
  $("#fuenteStats").textContent = "Fuente: " + stats.iaest.fuente + ". 2012 sin dato; 2024-2025 provisionales.";
}

// cifras clave, calculadas aquí mismo a partir del IAEST y del IGN (nada escrito a mano)
function pintarClaves() {
  if (!stats) return;
  const ok = stats.iaest.datos.filter(d => d.aragon && d.aragon.ha != null);
  const haA = ok.reduce((s, d) => s + d.aragon.ha, 0);
  const sinA = ok.reduce((s, d) => s + d.aragon.siniestros, 0);
  const haZ = ok.reduce((s, d) => s + (d.zuera?.ha || 0), 0);
  const peor = ok.reduce((a, b) => (b.aragon.ha > a.aragon.ha ? b : a));
  const top2 = [...ok].sort((a, b) => (b.zuera?.ha || 0) - (a.zuera?.ha || 0)).slice(0, 2);
  const haTop2 = top2.reduce((s, d) => s + d.zuera.ha, 0);
  const pv = stats.ign?.provincias, totIGN = pv ? Object.values(pv).reduce((s, p) => s + p.total, 0) : 0;
  const a0 = ok[0].anio, a1 = ok[ok.length - 1].anio;
  $("#claves").innerHTML = `
    <div><strong>${fmt(sinA)}</strong><span>incendios forestales en Aragón (${a0}–${a1}, ${ok.length} años con dato): ${fmt(sinA / ok.length / 365, 1)} al día</span></div>
    <div><strong>${fmt(haA)} ha</strong><span>quemadas en Aragón. Peor año: ${peor.anio}, ${fmt(peor.aragon.ha)} ha</span></div>
    <div><strong>${fmt(100 * haZ / haA, 1)} %</strong><span>de todo lo quemado en Aragón fue en Zuera (${fmt(haZ)} ha)</span></div>
    <div><strong>${fmt(100 * haTop2 / haZ, 1)} %</strong><span>de lo quemado en Zuera fue en solo dos años: ${top2.map(d => d.anio).sort().join(" y ")}</span></div>
    ${pv ? `<div style="grid-column:1/3"><strong>${fmt(100 * pv.Zaragoza.total / totIGN, 1)} %</strong><span>de la superficie quemada en Aragón entre 2001 y 2021 estaba en la provincia de Zaragoza (IGN)</span></div>` : ""}`;
}

// zoom rápido
$("#btnZuera").addEventListener("click", () => {
  if (tramos.length) mapa.fitBounds(capaLinea.getBounds(), { padding: [30, 30] }); else mapa.setView(C.centro, C.zoom);
});
$("#btnAragon").addEventListener("click", () => mapa.fitBounds([[39.85, -2.17], [42.93, 0.77]]));

$("#chkPerimetros").addEventListener("change", e => {
  if (!wms.perimetros) return;
  if (e.target.checked) {
    wms.perimetros.addTo(mapa);
    mapa.setView(C.centro, 9);
    toast("Perímetros oficiales de incendios (IGEAR). Acércate para verlos con detalle.");
  } else mapa.removeLayer(wms.perimetros);
});

// ---------- DATOS: gráficas hechas a mano en SVG ----------
function barras(el, filas, opts = {}) {
  const W = 340, H = opts.alto || 150, pb = 18, pt = 14;
  const max = Math.max(...filas.map(f => f.v)) || 1, bw = W / filas.length;
  let svg = "";
  filas.forEach((f, i) => {
    const h = (f.v / max) * (H - pb - pt);
    svg += `<rect x="${i * bw + 1}" y="${H - pb - h}" width="${Math.max(bw - 2, 1)}" height="${Math.max(h, 0.5)}" fill="${f.color || "#b8ad98"}"><title>${f.k}: ${f.t}</title></rect>`;
    if (f.marca) svg += `<text x="${i * bw + bw / 2}" y="${H - pb - h - 3}" font-size="9" text-anchor="middle" fill="#1f1e1b" font-weight="700">${f.marca}</text>`;
    if (opts.etiquetas ? opts.etiquetas(f, i) : f.k % 5 === 0)
      svg += `<text x="${i * bw + bw / 2}" y="${H - 4}" font-size="10" text-anchor="middle" fill="#6d6a62">${f.k}</text>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}"><line x1="0" x2="${W}" y1="${H - pb}" y2="${H - pb}" stroke="#1f1e1b"/>${svg}</svg>`;
}

function pintarDatos() {
  if (!stats) return;
  const d = stats.iaest.datos.filter(x => x.aragon && x.aragon.ha != null);
  const top = [...d].sort((a, b) => b.aragon.ha - a.aragon.ha).slice(0, 2).map(x => x.anio);
  barras($("#gAragon"), d.map(x => ({ k: x.anio, v: x.aragon.ha, t: fmt(x.aragon.ha) + " ha",
    color: top.includes(x.anio) ? "#c8371d" : "#b8ad98", marca: top.includes(x.anio) ? fmt(x.aragon.ha) : "" })));
  barras($("#gPeso"), d.map(x => {
    const p = 100 * (x.zuera?.ha || 0) / x.aragon.ha;
    return { k: x.anio, v: p, t: fmt(p, 1) + " %", color: p > 50 ? "#e2571e" : "#b8ad98", marca: p > 50 ? fmt(p, 0) + "%" : "" };
  }));
  const maxS = d.reduce((a, b) => (b.aragon.siniestros > a.aragon.siniestros ? b : a)).anio;
  barras($("#gSiniestros"), d.map(x => ({ k: x.anio, v: x.aragon.siniestros, t: fmt(x.aragon.siniestros) + " incendios",
    color: x.anio === maxS ? "#c8371d" : "#1f1e1b", marca: x.anio === maxS ? fmt(x.aragon.siniestros) : "" })));
  const pv = stats.ign?.provincias;
  if (pv) {
    const filas = [];
    Object.entries(pv).forEach(([n, p]) => {
      filas.push({ k: n, v: p.arbolada, t: fmt(p.arbolada) + " ha arbolada", color: "#4f7a3a", marca: fmt(p.arbolada) });
      filas.push({ k: "", v: p.desarbolada, t: fmt(p.desarbolada) + " ha no arbolada", color: "#d99a00", marca: fmt(p.desarbolada) });
    });
    barras($("#gProv"), filas, { alto: 150, etiquetas: (f) => f.k !== "" });
  }
  // las mismas tarjetas que en la Memoria
  pintarClaves();
  $("#clavesDatos").innerHTML = $("#claves").innerHTML;
}

function pintarProvincias() {
  if (!stats?.ign) return;
  const pv = stats.ign.provincias, max = Math.max(...Object.values(pv).map(p => p.total));
  $("#provincias").innerHTML = Object.entries(pv).sort((a, b) => b[1].total - a[1].total).map(([n, p]) =>
    `<div><span>${esc(n)}</span><i style="width:${(140 * p.total / max).toFixed(0)}px"></i><b>${fmt(p.total, 0)}</b> ha</div>`).join("");
  $("#fuenteIGN").textContent = "Fuente: " + stats.ign.fuente;
}

document.querySelectorAll("[data-serie]").forEach(b => b.addEventListener("click", () => {
  serie = b.dataset.serie;
  document.querySelectorAll("[data-serie]").forEach(x => x.classList.toggle("activo", x === b));
  pintarGrafica(+$("#sliderAnio").value);
}));

let reloj = null;
$("#sliderAnio").addEventListener("input", e => pintarIncendios(+e.target.value));
$("#btnPlay").addEventListener("click", () => {
  if (reloj) { clearInterval(reloj); reloj = null; $("#btnPlay").textContent = "▶"; return; }
  const s = $("#sliderAnio");
  if (+s.value >= +s.max) s.value = s.min;
  $("#btnPlay").textContent = "❚❚";
  reloj = setInterval(() => {
    s.value = +s.value + 1;
    pintarIncendios(+s.value);
    if (+s.value >= +s.max) { clearInterval(reloj); reloj = null; $("#btnPlay").textContent = "▶"; }
  }, 650);
});

// ---------- avisos en el mapa ----------
function iconoAviso(nuevo) {
  return L.divIcon({ className: "", html: `<div class="pin-aviso${nuevo ? " nuevo" : ""}"></div>`, iconSize: [16, 16] });
}
function pintarAvisos(idNuevo) {
  capaAvisos.clearLayers();
  avisos.filter(a => a.estado === "abierto").forEach(a => {
    const foto = a.foto_url ? `<br><img src="${esc(a.foto_url)}" style="width:160px;margin-top:4px">` : "";
    L.marker([a.lat, a.lng], { icon: iconoAviso(a.id === idNuevo) })
      .bindPopup(`<b>${esc(NOMBRE_TIPO[a.tipo] || a.tipo)}</b><br>${esc(a.descripcion)}${foto}`)
      .addTo(capaAvisos);
  });
}

function refrescarTodo(idNuevo) {
  capaLinea.setStyle(estiloTramo);
  pintarCifrasLinea();
  pintarAvisos(idNuevo);
  pintarAyto();
}

// ---------- LA GUARDIA ----------
function ponerSitio(latlng) {
  sitioElegido = latlng;
  if (marcaSitio) marcaSitio.setLatLng(latlng);
  else marcaSitio = L.marker(latlng, { icon: L.divIcon({ className: "", html: '<div class="pin-sitio"></div>', iconSize: [14, 14] }) }).addTo(mapa);
  const t = tramoCercano(latlng);
  $("#txtDonde").textContent = t ? `Cerca de ${t.properties.id} · ${t.properties.nombre}` : `${latlng.lat.toFixed(4)}, ${latlng.lng.toFixed(4)}`;
}
mapa.on("click", e => { if (pestana === "guardia") ponerSitio(e.latlng); });

$("#btnGPS").addEventListener("click", () => {
  if (!navigator.geolocation) return toast("Este móvil no deja usar la ubicación");
  $("#txtDonde").textContent = "buscando…";
  navigator.geolocation.getCurrentPosition(
    p => { const ll = L.latLng(p.coords.latitude, p.coords.longitude); ponerSitio(ll); mapa.setView(ll, 15); },
    () => { $("#txtDonde").textContent = "no se pudo, toca el mapa"; },
    { enableHighAccuracy: true, timeout: 8000 }
  );
});

$("#formAviso").addEventListener("submit", async e => {
  e.preventDefault();
  if (!sitioElegido) return toast("Falta decir dónde: usa tu ubicación o toca el mapa");
  const btn = $("#btnEnviar"); btn.disabled = true;
  $("#estadoEnvio").textContent = "Enviando…";
  const t = tramoCercano(sitioElegido);
  const fila = {
    tipo: document.querySelector("input[name=tipo]:checked").value,
    descripcion: $("#desc").value.trim().slice(0, 140),
    lat: sitioElegido.lat, lng: sitioElegido.lng,
    tramo_id: t ? t.properties.id : null,
    estado: "abierto"
  };
  try {
    const archivo = $("#foto").files[0];
    if (sb) {
      if (archivo) {
        const ruta = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
        const up = await sb.storage.from("fotos").upload(ruta, await reducirFoto(archivo), { contentType: "image/jpeg" });
        if (up.error) throw up.error;
        fila.foto_url = sb.storage.from("fotos").getPublicUrl(ruta).data.publicUrl;
      }
      const { error } = await sb.from("avisos").insert(fila);
      if (error) throw error;
      // el aviso nos vuelve por el canal realtime, no hace falta pintarlo aquí
    } else {
      modoLocal.guardar(fila);
    }
    $("#estadoEnvio").textContent = "Aviso enviado. Gracias por vigilar la línea.";
    e.target.reset();
  } catch (err) {
    console.error(err);
    $("#estadoEnvio").textContent = "No se ha podido enviar: " + (err.message || err);
  }
  btn.disabled = false;
});

// las fotos del móvil pesan mucho, las bajamos a 1000px antes de subirlas
function reducirFoto(file) {
  return new Promise(res => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1000 / Math.max(img.width, img.height));
      const cv = document.createElement("canvas");
      cv.width = img.width * k; cv.height = img.height * k;
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      cv.toBlob(b => res(b || file), "image/jpeg", 0.75);
    };
    img.onerror = () => res(file);
    img.src = URL.createObjectURL(file);
  });
}

// ---------- AYUNTAMIENTO ----------
function pintarAyto() {
  const orden = [...tramos].sort((a, b) => indice(b) - indice(a));
  const abiertos = avisos.filter(a => a.estado === "abierto");
  const resueltos = avisos.filter(a => a.estado === "resuelto").length;
  $("#cifrasAyto").innerHTML = `
    <div><strong style="color:var(--rojo)">${orden.filter(f => indice(f) >= 65).length}</strong><span>tramos en rojo</span></div>
    <div><strong>${abiertos.length}</strong><span>avisos abiertos</span></div>
    <div><strong style="color:var(--verde)">${resueltos}</strong><span>resueltos</span></div>`;

  $("#ranking").innerHTML = orden.slice(0, 5).map(f => {
    const v = indice(f), p = f.properties;
    return `<li data-id="${esc(p.id)}"><span class="pill" style="background:${colorIndice(v)}">${v}</span>
      <b>${esc(p.id)}</b> ${esc(p.nombre)}<br><small>${p.franja_ha.toFixed(1)} ha a desbrozar · ${avisosAbiertosDe(p.id)} avisos</small></li>`;
  }).join("");

  $("#listaAvisos").innerHTML = abiertos.length ? abiertos.slice(0, 30).map(a => `
    <li>${a.foto_url ? `<img src="${esc(a.foto_url)}" alt="">` : ""}
      <div><b>${esc(NOMBRE_TIPO[a.tipo] || a.tipo)}</b> ${a.tramo_id ? "· " + esc(a.tramo_id) : ""}<br>
      ${esc(a.descripcion)}<br><span class="meta">${new Date(a.created_at).toLocaleString("es-ES")}</span></div>
      <button class="btn" data-resolver="${a.id}">Resuelto</button></li>`).join("")
    : "<li>No hay avisos abiertos.</li>";
}

$("#ranking").addEventListener("click", e => {
  const li = e.target.closest("li"); if (!li) return;
  capaLinea.eachLayer(l => {
    if (l.feature.properties.id === li.dataset.id) { mapa.fitBounds(l.getBounds(), { maxZoom: 15 }); verTramo(l.feature, l); }
  });
});
$("#listaAvisos").addEventListener("click", async e => {
  const id = e.target.dataset.resolver; if (!id) return;
  if (sb) {
    const { error } = await sb.from("avisos").update({ estado: "resuelto" }).eq("id", id);
    if (error) toast("Error: " + error.message);
  } else modoLocal.resolver(+id);
});

// ---------- datos en tiempo real ----------
function entraAviso(a, esNuevo) {
  const i = avisos.findIndex(x => x.id === a.id);
  if (i >= 0) avisos[i] = a; else avisos.unshift(a);
  refrescarTodo(esNuevo ? a.id : null);
  if (esNuevo) toast(`Nuevo aviso: ${NOMBRE_TIPO[a.tipo] || a.tipo}${a.tramo_id ? " en " + a.tramo_id : ""}`);
}

async function arrancarSupabase() {
  const { data, error } = await sb.from("avisos").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) { console.error(error); toast("No conecta con Supabase, revisa config.js"); return; }
  avisos = data; refrescarTodo();
  sb.channel("avisos-vivo")
    .on("postgres_changes", { event: "*", schema: "public", table: "avisos" }, ({ eventType, new: fila }) => {
      if (eventType === "INSERT") entraAviso(fila, true);
      if (eventType === "UPDATE") entraAviso(fila, false);
    })
    .subscribe();
}

// sin Supabase: guardamos en el navegador y sincronizamos entre pestañas (para probar)
const modoLocal = {
  canal: ("BroadcastChannel" in window) ? new BroadcastChannel("zgz-inline") : null,
  leer() { try { return JSON.parse(localStorage.getItem("zgz-avisos") || "[]"); } catch { return []; } },
  escribir(l) { try { localStorage.setItem("zgz-avisos", JSON.stringify(l)); } catch { } },
  guardar(fila) {
    const a = { ...fila, id: Date.now(), created_at: new Date().toISOString() };
    this.escribir([a, ...this.leer()]);
    entraAviso(a, true);
    this.canal?.postMessage(a);
  },
  resolver(id) {
    const l = this.leer(); const a = l.find(x => x.id === id); if (!a) return;
    a.estado = "resuelto"; this.escribir(l); entraAviso(a, false); this.canal?.postMessage(a);
  },
  arrancar() {
    avisos = this.leer(); refrescarTodo();
    if (this.canal) this.canal.onmessage = ev => entraAviso(ev.data, ev.data.estado === "abierto");
  }
};

// ---------- pestañas ----------
function cambiarPestana(t) {
  pestana = t;
  document.querySelectorAll("#pestanas button").forEach(b => b.classList.toggle("activa", b.dataset.tab === t));
  document.querySelectorAll(".panel section").forEach(s => s.classList.toggle("activo", s.dataset.panel === t));
  if (t === "datos") { pintarDatos(); mapa.fitBounds([[39.85, -2.17], [42.93, 0.77]]); }
  if (t === "memoria") { pintarQuemado(); pintarClaves(); pintarIncendios(+$("#sliderAnio").value); pintarProvincias(); }
  else if (!reloj) capaIncendios.clearLayers();
  if (t !== "guardia" && marcaSitio) { mapa.removeLayer(marcaSitio); marcaSitio = null; sitioElegido = null; }
  setTimeout(() => mapa.invalidateSize(), 50);
}
$("#pestanas").addEventListener("click", e => { if (e.target.dataset.tab) cambiarPestana(e.target.dataset.tab); });

// ---------- QR para la demo ----------
$("#btnQR").addEventListener("click", () => {
  const url = location.origin + location.pathname + "?guardia";
  $("#qr").innerHTML = "";
  new QRCode($("#qr"), { text: url, width: 300, height: 300 });
  $("#urlQR").textContent = url;
  $("#capaQR").hidden = false;
});
$("#cerrarQR").addEventListener("click", () => $("#capaQR").hidden = true);

// ---------- arranque ----------
async function cargar(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("No se encuentra " + url);
  return r.json();
}
(async function () {
  try {
    const [l, q, st] = await Promise.all([
      cargar("datos/linea.geojson"),
      cargar("datos/quemado.geojson").catch(() => ({ features: [] })),
      cargar("datos/estadisticas.json").catch(() => null)
    ]);
    tramos = l.features; quemado = q.features; stats = st;
    capaLinea.addData(l);
    if (tramos.length) mapa.fitBounds(capaLinea.getBounds(), { padding: [30, 30] });
  } catch (err) {
    console.error(err);
    toast("Error cargando datos: " + err.message);
  }
  $("#avisoEjemplo").hidden = !C.datosEjemplo;
  pintarCifrasLinea();
  pintarAyto();
  if (sb) arrancarSupabase(); else modoLocal.arrancar();
  if (location.search.includes("guardia")) cambiarPestana("guardia");
})();
