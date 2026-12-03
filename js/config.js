// Configuración de ZGZ InLine
// Rellenad las dos claves de Supabase (Project Settings > API).
// La "anon key" es pública por diseño, se puede subir a GitHub sin problema.
window.ZGZ_CONFIG = {
  supabaseUrl: "https://cqvbxnjgmplmvqgkqqrj.supabase.co",
  supabaseKey: "sb_publishable_Lm2s9PZ-_uae6FPaTJvVRQ_sH12DL3f",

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
    url: "https://icearagon.aragon.es/geoserver/ows",
    capas: [
      // { nombre: "Susceptibilidad incendios", layers: "PONER_NOMBRE_CAPA" },
    ]
  }
};
