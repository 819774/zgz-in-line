// Configuración de ZGZ InLine
// Rellenad las dos claves de Supabase (Project Settings > API).
// La "anon key" es pública por diseño, se puede subir a GitHub sin problema.
window.ZGZ_CONFIG = {
  supabaseUrl: "https://cqvbxnjgmplmvqgkqqrj.supabase.co",
  supabaseKey: "sb_publishable_Lm2s9PZ-_uae6FPaTJvVRQ_sH12DL3f",   // publishable key (pública)

  // municipio de la demo
  municipio: "Zuera",
  centro: [41.8685, -0.7895],
  zoom: 13,

  // poned false cuando cambiéis los ficheros de /datos por los reales
  datosEjemplo: false,

  // capas WMS del Geoserver de IGEAR (icearagon).
  // Los nombres de capa se miran en:
  // https://icearagon.aragon.es/geoserver/ows?service=WMS&request=GetCapabilities
  wmsIgear: {
    url: "https://icearagon.aragon.es/geoserver/VISOR2D/wms",
    capas: [
      { id: "perimetros", nombre: "Perímetros de incendios forestales", layers: "VISOR2D:Perimetros_activos" },
      { id: "riesgo", nombre: "Clasificación del riesgo de incendio forestal", layers: "VISOR2D:zar_incendio" },
      { id: "forestal", nombre: "Mapa forestal", layers: "VISOR2D:mapa_forestal" }
    ]
  }
};
