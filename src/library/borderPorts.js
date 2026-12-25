/**
 * Where each land border port that CBP reports wait times for is. CBP's own
 * feed names ports without positions, so these come from the US DOT Bureau of
 * Transportation Statistics' border crossing data (data.bts.gov, keg4-3bc2,
 * October 2026), which gives one point per port, not per bridge. BTS has no
 * Fort Hancock; its point is FEMA's (gis.fema.gov, Partner/BorderPorts_CBP).
 */
const PORTS = {
  '0104': ['Jackman, Maine', -70.396722, 45.805661],
  '0106': ['Houlton, Maine', -67.781288, 46.134879],
  '0109': ['Madawaska, Maine', -68.328684, 47.360052],
  '0115': ['Calais, Maine', -67.275381, 45.188548],
  '0209': ['Derby Line, Vermont', -72.099279, 45.005739],
  '0211': ['Norton, Vermont', -71.793219, 45.010771],
  '0212': ['Highgate Springs, Vermont', -73.085037, 45.015414],
  '0701': ['Ogdensburg, New York', -75.45775, 44.73309],
  '0704': ['Massena, New York', -74.739722, 44.990556],
  '0708': ['Alexandria Bay, New York', -75.983592, 44.347229],
  '0712': ['Champlain, New York', -73.452663, 45.008833],
  '0901': ['Buffalo and Niagara Falls, New York', -79.055847, 43.09549],
  2301: ['Brownsville, Texas', -97.40067, 25.95155],
  2302: ['Del Rio, Texas', -100.927612, 29.326784],
  2303: ['Eagle Pass, Texas', -100.511977, 28.705483],
  2304: ['Laredo, Texas', -99.507412, 27.499561],
  2305: ['Hidalgo and Pharr, Texas', -98.271092, 26.095032],
  2307: ['Rio Grande City, Texas', -98.802513, 26.365761],
  2309: ['Progreso, Texas', -97.949958, 26.062133],
  2310: ['Roma, Texas', -99.018981, 26.403928],
  2401: ['Ysleta, Texas', -106.33545, 31.673126],
  2402: ['El Paso, Texas', -106.451188, 31.764363],
  2403: ['Presidio, Texas', -104.394907, 29.561827],
  2404: ['Tornillo, Texas', -106.142669, 31.435334],
  2406: ['Columbus, New Mexico', -107.627948, 31.783742],
  2408: ['Santa Teresa, New Mexico', -106.679437, 31.783939],
  2445: ['Fort Hancock, Texas', -105.8545, 31.2732],
  2502: ['Andrade, California', -114.72832, 32.718143],
  2503: ['Calexico, California', -115.388018, 32.673389],
  2504: ['San Ysidro, California', -117.028761, 32.542528],
  2505: ['Tecate, California', -116.626216, 32.576428],
  2506: ['Otay Mesa, California', -116.938538, 32.55033],
  2582: ['Cross Border Xpress, California', -116.974462, 32.54834],
  2601: ['Douglas, Arizona', -109.560344, 31.334043],
  2602: ['Lukeville, Arizona', -112.817077, 31.880195],
  2603: ['Naco, Arizona', -109.948413, 31.334084],
  2604: ['Nogales, Arizona', -110.942516, 31.332839],
  2608: ['San Luis, Arizona', -114.782222, 32.485],
  3004: ['Blaine, Washington', -122.748884, 48.994045],
  3009: ['Sumas, Washington', -122.264805, 49.002388],
  3017: ['Point Roberts, Washington', -123.068056, 49.002056],
  3023: ['Lynden, Washington', -122.485027, 49.002277],
  3310: ['Sweetgrass, Montana', -111.959611, 48.998388],
  3401: ['Pembina, North Dakota', -97.237036, 49.000453],
  3604: ['International Falls, Minnesota', -93.401355, 48.6078],
  3801: ['Detroit, Michigan', -83.047924, 42.331685],
  3802: ['Port Huron, Michigan', -82.423611, 42.998611],
  3803: ['Sault Ste. Marie, Michigan', -84.360833, 46.508611],
};

/** CBP crossing numbers that do not begin with their port's own code. */
const CROSSINGS = {
  l01901: '0109',
  l24501: '2445',
  202401: '2402',
  240203: '2401',
  250409: '2582',
  300403: '3017',
  380001: '3801',
  380002: '3801',
};
const PREFIXES = { 5355: '2301' };

/**
 * The port a CBP crossing number belongs to.
 * @param {unknown} number
 * @returns {{ code: string, name: string, coordinates: number[] }|null}
 */
export function borderPort(number) {
  const id = String(number ?? '')
    .trim()
    .toLowerCase();
  const prefix = id.slice(0, 4);
  const code = CROSSINGS[id] ?? PREFIXES[prefix] ?? prefix;
  if (!Object.hasOwn(PORTS, code)) return null;
  const [name, lon, lat] = PORTS[code];
  return { code, name, coordinates: [lon, lat] };
}
