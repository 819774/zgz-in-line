// ZGZ InLine - app principal
// mapa (Leaflet) + avisos en tiempo real (Supabase)

const C = window.ZGZ_CONFIG;
const sb = (C.supabaseUrl && C.supabaseKey) ? supabase.createClient(C.supabaseUrl, C.supabaseKey) : null;

// pesos de cada tipo de vegetación (0 = no arde casi, 1 = arde mucho)
const PESO_VEG = { pinar: 1, mixto: 0.85, matorral: 0.8, cultivo_secano: 0.45, ribera: 0.2 };
const NOMBRE_VEG = { pinar: "Pinar", mixto: "Bosque mixto", matorral: "Matorral", cultivo_secano: "Cultivo de secano", ribera: "Ribera" };
const NOMBRE_TIPO = { maleza: "Maleza", vertedero: "Vertedero", acceso: "Acceso cortado", otro: "Otro" };

let tramos = [];        // features de linea.geojson
let incendios = [];     // features de incendios.geojson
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
function colorIndice(v) { return v >= 65 ? "#c8371d" : v >= 40 ? "#d99a00" : "#4f7a3a"; }

// ---------- mapa ----------
const mapa = L.map("mapa").setView(C.centro, C.zoom);
const base = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, attribution: "© OpenStreetMap"
}).addTo(mapa);
const orto = L.tileLayer.wms("https://www.ign.es/wms-inspire/pnoa-ma", {
  layers: "OI.OrthoimageCoverage", format: "image/jpeg", attribution: "PNOA © IGN"
});
const extras = {};
(C.wmsIgear.capas || []).forEach(c => {
  extras[c.nombre + " (IGEAR)"] = L.tileLayer.wms(C.wmsIgear.url, {
    layers: c.layers, format: "image/png", transparent: true, opacity: 0.6, attribution: "IGEAR"
  });
});

const capaIncendios = L.layerGroup().addTo(mapa);
const capaLinea = L.geoJSON(null, {
  style: f => ({ color: colorIndice(indice(f)), weight: 8, opacity: 0.9, lineCap: "round" }),
  onEachFeature: (f, l) => l.on("click", () => verTramo(f, l))
}).addTo(mapa);
const capaAvisos = L.layerGroup().addTo(mapa);
let marcaSitio = null;

L.control.layers(
  { "Mapa": base, "Ortofoto PNOA": orto },
  Object.assign({ "La Línea": capaLinea, "Incendios": capaIncendios, "Avisos": capaAvisos }, extras)
).addTo(mapa);

// ---------- índice InLine ----------
function avisosAbiertosDe(id) {
  return avisos.filter(a => a.tramo_id === id && a.estado === "abierto").length;
}
function partes(f) {
  const p = f.properties;
  return {
    susc: (p.susceptibilidad - 1) / 4,
    veg: PESO_VEG[p.vegetacion] ?? 0.5,
    hist: Math.min(p.incendios_previos / 3, 1),
    vec: Math.min(avisosAbiertosDe(p.id) / 3, 1)
  };
}
function indice(f) {
  const x = partes(f);
  return Math.round(100 * (0.4 * x.susc + 0.3 * x.veg + 0.2 * x.hist + 0.1 * x.vec));
}

// tramo más cercano a un punto (por vértices, suficiente a esta escala)
function tramoCercano(latlng) {
  let mejor = null, dmin = Infinity;
  tramos.forEach(f => {
    const g = f.geometry;
    const lineas = g.type === "MultiLineString" ? g.coordinates : [g.coordinates];
    lineas.flat().forEach(([lng, lat]) => {
      const d = mapa.distance(latlng, [lat, lng]);
      if (d < dmin) { dmin = d; mejor = f; }
    });
  });
  return dmin < 1500 ? mejor : null;
}

// ---------- LA LÍNEA ----------
let capaSeleccionada = null;
function verTramo(f, capa) {
  if (capaSeleccionada) capaSeleccionada.setStyle({ weight: 8 });
  capaSeleccionada = capa; capa.setStyle({ weight: 13 });
  const p = f.properties, x = partes(f), v = indice(f);
  $("#fichaTramo").className = "ficha";
  $("#fichaTramo").style.borderLeftColor = colorIndice(v);
  $("#fichaTramo").innerHTML = `
    <h4>${esc(p.id)} · ${esc(p.nombre)}</h4>
    <span class="nota" style="color:${colorIndice(v)}">${v}</span><span> /100</span>
    <table>
      <tr><td>Susceptibilidad IGEAR (1–5)</td><td>${p.susceptibilidad}</td></tr>
      <tr><td>Vegetación SIOSE</td><td>${esc(NOMBRE_VEG[p.vegetacion] || p.vegetacion)}</td></tr>
      <tr><td>Incendios previos cerca</td><td>${p.incendios_previos}</td></tr>
      <tr><td>Avisos abiertos</td><td>${avisosAbiertosDe(p.id)}</td></tr>
      <tr><td>Longitud</td><td>${(p.longitud_m / 1000).toFixed(2)} km</td></tr>
    </table>`;
  if (pestana !== "linea") cambiarPestana("linea");
}

function pintarCifrasLinea() {
  const rojos = tramos.filter(f => indice(f) >= 65);
  const km = tramos.reduce((s, f) => s + f.properties.longitud_m, 0) / 1000;
  const kmRojo = rojos.reduce((s, f) => s + f.properties.longitud_m, 0) / 1000;
  $("#cifrasLinea").innerHTML = `
    <div><strong>${km.toFixed(1)}</strong><span>km de línea</span></div>
    <div><strong style="color:var(--rojo)">${kmRojo.toFixed(1)}</strong><span>km en rojo</span></div>
    <div><strong>${tramos.length}</strong><span>tramos</span></div>`;
}

// ---------- LA MEMORIA ----------
function pintarIncendios(anio) {
  capaIncendios.clearLayers();
  incendios.filter(f => f.properties.anio <= anio).forEach(f => {
    const esteAnio = f.properties.anio === anio;
    L.geoJSON(f, {
      style: {
        color: esteAnio ? "#e2571e" : "#5b2a14",
        fillColor: esteAnio ? "#e2571e" : "#5b2a14",
        weight: esteAnio ? 2 : 1,
        fillOpacity: esteAnio ? 0.55 : 0.18
      }
    }).bindTooltip(`${f.properties.anio} · ${f.properties.hectareas} ha`).addTo(capaIncendios);
  });
  $("#txtAnio").textContent = anio;
  const fila = stats?.datos.find(d => d.anio === anio);
  $("#resumenAnio").innerHTML = fila
    ? `En <b>${anio}</b>: <b>${fila.incendios}</b> incendios y <b>${fila.hectareas.toLocaleString("es-ES")}</b> ha quemadas en Aragón.`
    : "";
  pintarGrafica(anio);
}

// gráfica de barras hecha a mano, sin librerías
function pintarGrafica(anioSel) {
  if (!stats) return;
  const d = stats.datos, W = 340, H = 150, pb = 18, max = Math.max(...d.map(x => x.hectareas));
  const bw = W / d.length;
  let barras = "";
  d.forEach((x, i) => {
    const h = (x.hectareas / max) * (H - pb - 8);
    const sel = x.anio === anioSel;
    barras += `<rect x="${i * bw + 1}" y="${H - pb - h}" width="${bw - 2}" height="${h}" fill="${sel ? "#e2571e" : "#b8ad98"}"><title>${x.anio}: ${x.hectareas} ha</title></rect>`;
    if (x.anio % 5 === 0 || x.anio === d[0].anio) barras += `<text x="${i * bw + bw / 2}" y="${H - 4}" font-size="10" text-anchor="middle" fill="#6d6a62">${x.anio}</text>`;
  });
  $("#grafica").innerHTML = `<svg viewBox="0 0 ${W} ${H}"><line x1="0" x2="${W}" y1="${H - pb}" y2="${H - pb}" stroke="#1f1e1b"/>${barras}</svg>`;
  $("#fuenteStats").textContent = "Hectáreas quemadas por año · " + stats.fuente + (stats.ejemplo ? " (EJEMPLO)" : "");
}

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
  capaLinea.setStyle(f => ({ color: colorIndice(indice(f)) }));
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
      <b>${esc(p.id)}</b> ${esc(p.nombre)}<br><small>${(p.longitud_m / 1000).toFixed(2)} km · ${avisosAbiertosDe(p.id)} avisos</small></li>`;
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
  if (t === "memoria") { pintarIncendios(+$("#sliderAnio").value); }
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
    const [l, inc, st] = await Promise.all([
      cargar("datos/linea.geojson"),
      cargar("datos/incendios.geojson").catch(() => ({ features: [] })),
      cargar("datos/estadisticas.json").catch(() => null)
    ]);
    tramos = l.features; incendios = inc.features; stats = st;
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
