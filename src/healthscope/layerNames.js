/**
 * Layer names and search words for someone who has never seen HealthScope:
 * what the layer shows first, the source's name in brackets after it. A layer
 * not listed keeps its own name. A word typed whole in the main search puts
 * its layer before places, so the name's own key words are listed too.
 */
const LAYERS = {
  WAHIS: {
    name: 'Animal disease outbreaks (WAHIS)',
    words:
      'illness, infection, epidemic, bird flu, avian influenza, rabies, zoonotic, zoonoses, one health, livestock, poultry, WOAH',
  },
  GDACS: {
    name: 'Global disaster alerts (GDACS)',
    words:
      'emergency, hazard, drought, flood, earthquake, cyclone, hurricane, volcano, wildfire',
  },
  'lib-fema-disaster-declarations': {
    name: 'US disaster declarations, past 6 months (FEMA)',
    words:
      'disaster declaration, declared disaster, federal disaster, major disaster, emergency declaration, federal aid, public assistance, individual assistance',
  },
  'lib-cdc-respiratory-ed-visits': {
    name: 'Flu, COVID-19 and RSV emergency visits by US county (CDC)',
    words:
      'flu, influenza, covid, covid-19, rsv, respiratory, respiratory illness, er visits, emergency visits, syndromic, NSSP',
  },
  'lib-cdc-hospital-beds-state': {
    name: 'Hospital beds in use by US state (CDC)',
    words:
      'hospital capacity, hospital beds, bed occupancy, occupancy, ICU, intensive care, surge, NHSN',
  },
  'lib-hrsa-cms-hospitals': {
    name: 'US hospitals (Medicare-certified)',
    words:
      'hospitals, health care, healthcare, medical center, emergency room, emergency department, beds, clinic, CMS, HRSA',
  },
  'lib-hrsa-health-centers': {
    name: 'US community health centers (HRSA)',
    words:
      'community health centers, health centers, clinics, free clinic, sliding scale, uninsured, primary care, FQHC',
  },
  'lib-census-emergency-context-county': {
    name: 'People who may need extra help, by US county (Census)',
    words:
      'vehicle, no vehicle, no car, limited English, language, uninsured, no internet, older adults, functional needs, access needs, sociodemographics, ACS',
  },
  'lib-fema-open-shelters': {
    name: 'Open emergency shelters (FEMA & Red Cross)',
    words:
      'shelters, emergency shelters, evacuation, evacuees, displaced, housing, mass care',
  },
  'lib-fema-recovery-centers': {
    name: 'Disaster recovery centers in operation (FEMA)',
    words:
      'recovery centers, disaster recovery center, DRC, disaster assistance, FEMA help, survivors',
  },
  'lib-hrsa-cms-nursing-homes': {
    name: 'US nursing homes (Medicare & Medicaid)',
    words:
      'nursing homes, health care, healthcare, elderly, seniors, older adults, long-term care, skilled nursing, CMS',
  },
  'lib-fema-dialysis-centers': {
    name: 'US dialysis centers (Sep 2025)',
    words: 'dialysis, health care, healthcare, kidney, renal, clinic, FEMA',
  },
  'lib-cdc-svi-2022-county': {
    name: 'Social vulnerability by US county (CDC SVI 2022)',
    words:
      'social vulnerability, vulnerable, at risk, poverty, income, equity, disability, demographics, census, population, elderly',
  },
  'lib-hhs-empower-county': {
    name: 'Medicare patients who need powered devices (HHS emPOWER)',
    words:
      'vulnerable, at risk, power outage, electricity, oxygen, ventilator, medical equipment, elderly',
  },
  'lib-noaa-storm-reports': {
    name: 'US storm damage reports, past week (NOAA)',
    words: 'storm damage, storm reports, damage, injuries, deaths',
  },
  'lib-ohs-head-start-centers': {
    name: 'Preschools: US Head Start centers (HHS)',
    words:
      'preschools, preschool, pre-k, head start, early head start, child care, childcare, day care, daycare, infants, toddlers, young children',
  },
  'lib-nces-public-schools': {
    name: 'US public schools (NCES)',
    words:
      'schools, school, public schools, elementary school, middle school, high school, kindergarten, students, children, K-12, education',
  },
  'lib-nces-private-schools': {
    name: 'US private schools (NCES)',
    words: 'private schools, religious schools, independent schools',
  },
  'lib-nces-colleges': {
    name: 'US universities, colleges and trade schools (NCES)',
    words:
      'universities, university, colleges, college, campus, higher education, trade schools, postsecondary',
  },
  'lib-usda-farms-county': {
    name: 'Farms and livestock by US county (USDA 2022)',
    words:
      'farms, farm, farming, agriculture, livestock, cattle, cows, dairy, hogs, pigs, chickens, turkeys, poultry farms',
  },
  'lib-epa-superfund-sites': {
    name: 'US Superfund hazardous waste sites (EPA)',
    words:
      'superfund, superfund sites, superfund site, hazardous waste, toxic waste, contaminated sites, contamination, chemicals, national priorities list, NPL, cleanup sites',
  },
  'lib-fema-flood-zones': {
    name: 'US flood zones, long-term risk (FEMA)',
    words:
      'flood zones, flood zone, floodplain, flood risk, flood map, flood insurance, NFHL',
  },
  'lib-fema-potential-shelters': {
    name: 'Places that could open as shelters, US (FEMA)',
    words:
      'potential shelters, possible shelters, shelter sites, closed shelters, shelter capacity, warming centers, cooling centers',
  },
  'lib-hifld-prisons': {
    name: 'US jails and prisons, 2020 list (Homeland Security)',
    words:
      'jails, jail, prisons, prison, correctional facilities, corrections, detention, inmates, incarcerated',
  },
  'lib-hud-public-housing': {
    name: 'US public housing (HUD)',
    words: 'public housing, low income housing, housing authority, projects',
  },
  'lib-hud-assisted-housing': {
    name: 'US subsidized apartments (HUD)',
    words:
      'subsidized housing, affordable housing, section 8, senior housing, assisted housing, apartments',
  },
  'lib-hrsa-primary-care-shortage': {
    name: 'US areas short of primary care doctors (HRSA)',
    words:
      'shortage areas, doctor shortage, health care shortage, primary care shortage, HPSA, underserved, access to care',
  },
  'lib-usdm-drought': {
    name: 'US drought conditions (US Drought Monitor)',
    words: 'drought, dry, water shortage, water supply shortage',
  },
  earthquakes: {
    name: 'Earthquakes, last 24 hours',
    words: 'quakes, seismic, disaster',
  },
  'local-firms': {
    name: 'Active fires seen by satellite (NASA)',
    words: 'wildfires, burning, hotspots, FIRMS',
  },
  'fire-perimeters': {
    name: 'US wildfire perimeters',
    words: 'wildfires, burned area, NIFC',
  },
  'lib-wfigs-incident-locations': {
    name: 'US active wildfire incidents (NIFC)',
    words: 'wildfires, burning, WFIGS',
  },
  'rocket-launches': {
    name: 'Space launches and missions',
    words: 'rockets, NASA',
  },
  'cdc-travel-notices': {
    name: 'CDC travel health notices',
    words:
      'travel health, travel notices, traveler, travel advisory, travel warning, disease, outbreak, vaccine',
  },
  'weather-cyclones': {
    name: 'Hurricanes and tropical cyclones',
    words: 'storms, typhoons, advisories, disaster',
  },
  'lib-nws-heatrisk-today': {
    name: 'US heat health risk today (NWS HeatRisk)',
    words: 'heat, heat wave, hot, temperature, weather, extreme heat',
  },
  'gnss-integrity': {
    name: 'GPS signal quality (GNSS)',
    words: 'navigation, interference, jamming',
  },
  'drone-airspace': {
    name: 'Prohibited & restricted airspace',
    words: 'no-fly zones, drones',
  },
  'air-quality': {
    name: 'Air quality (Canada)',
    words: 'air quality, pollution, AQHI',
  },
  'lib-epa-airnow-aqi': {
    name: 'US air quality now (EPA AirNow)',
    words: 'air quality, pollution, AQI, ozone, particulate, PM2.5',
  },
  'lib-nws-river-flood-gauges': {
    name: 'US rivers near or above flood stage (NWS)',
    words: 'flood, floods, rivers, flooding, water level, gauges, high water',
  },
  'lib-epa-radnet-monitors': {
    name: 'US radiation monitor locations (EPA RadNet)',
    words: 'radiation, nuclear, radiological',
  },
  'lib-nws-severe-alerts': {
    name: 'US severe weather warnings and watches (NWS)',
    words:
      'weather alerts, weather warnings, tornado, winter storm, blizzard, snow storm, flash flood, extreme heat warning, extreme cold',
  },
  'lib-noaa-wildfire-smoke': {
    name: 'Wildfire smoke seen by satellite (NOAA)',
    words: 'smoke, wildfire smoke, haze, plume, HMS',
  },
  'weather-radar': {
    name: 'Rain radar',
    words: 'weather, precipitation, storms, snow',
  },
  'weather-satellite': { name: 'Satellite clouds', words: 'weather' },
  'weather-lightning': {
    name: 'Lightning density',
    words: 'weather, storms, thunder',
  },
  wind: { name: 'Wind', words: 'weather' },
  flights: { name: 'Live flights', words: 'planes, aircraft, air travel' },
  military: { name: 'Military flights', words: 'planes, aircraft' },
  'local-adsb': {
    name: 'Aircraft heard by your own receiver (ADS-B)',
    words: 'planes, flights',
  },
  'ais-live-vessels': {
    name: 'Live ships (AIS)',
    words: 'vessels, boats, cruise, cargo',
  },
  transit: { name: 'Public transit', words: 'buses, trains, subway' },
  rail: { name: 'Live trains', words: 'rail, railroad' },
  cctv: {
    name: 'Public cameras (CCTV)',
    words: 'webcams, traffic cameras, video',
  },
  'lib-epa-water-systems': {
    name: 'US drinking water systems (EPA)',
    words:
      'drinking water, water system, water supply, water utility, tap water, public water, boil water, water treatment plants, water treatment',
  },
  'lib-epa-wastewater-plants': {
    name: 'US wastewater treatment plants (EPA)',
    words:
      'wastewater, sewage, sewer, sanitation, sewage treatment, water treatment plants, water treatment',
  },
  'lib-faa-airport-status': {
    name: 'US airport closures and delays now (FAA)',
    words:
      'airport delays, airport closures, flight delays, ground stop, ground delay, air travel, travel, transportation status',
  },
  'lib-cbp-border-waits': {
    name: 'Border crossings: open or closed, and waits (CBP)',
    words:
      'border, border crossings, border wait times, ports of entry, Canada, Mexico, customs',
  },
  'lib-nrc-reactor-status': {
    name: 'US nuclear reactors: latest daily power level (NRC)',
    words:
      'nuclear, nuclear power, reactors, nuclear plants, energy, electricity, radiation',
  },
  'lib-uscg-bridge-closures': {
    name: 'Bridges closed to boats and ships (Coast Guard)',
    words:
      'bridge closures, drawbridge, waterways, maritime, shipping, navigation, vessels',
  },
  'lib-faa-airports-heliports': {
    name: 'US airports and medical heliports (FAA)',
    words: 'airports, heliports, helipad, helicopter, air ambulance, medevac',
  },
  'lib-usgs-fire-ems-stations': {
    name: 'US fire stations (USGS)',
    words:
      'fire stations, fire department, firefighters, first responders, emergency',
  },
  'lib-usdot-work-zones': {
    name: 'Road closures and work zones, 21 US states (US DOT)',
    words:
      'road closures, closed roads, road closed, road work, construction, detour, highway, lane closures, work zones, WZDx',
  },
  'fra-rail-lines': { name: 'US rail lines (FRA)', words: 'trains, railroad' },
  'fra-rail-yards': { name: 'US rail yards (FRA)', words: 'trains, railroad' },
  'alpr-cameras': { name: 'License plate cameras (ALPR)', words: 'police' },
  'military-installations': {
    name: 'Military sites',
    words: 'military bases, installations',
  },
  'lib-eia-power-plants': {
    name: 'Large power plants, US',
    words: 'electricity, energy, generation, 100 MW',
  },
  'lib-wri-global-power-plants': {
    name: 'Large power plants, worldwide (2021 list)',
    words: 'electricity, energy, generation, global',
  },
  'local-datacenters': { name: 'Data centers', words: 'servers, internet' },
  'telegeography-submarine-cables': {
    name: 'Undersea internet cables',
    words: 'submarine cables, telecom',
  },
  'local-dams': { name: 'Dams', words: 'reservoir, flood' },
  'sea-marks': { name: 'Buoys and sea marks', words: 'navigation, lighthouse' },
  'ski-pistes': { name: 'Ski runs', words: 'pistes' },
  'state-boundaries': {
    name: 'Country boundaries (State Department)',
    words: 'borders, nations',
  },
};

const has = (id) => Object.hasOwn(LAYERS, id);

/** The plain name of a layer, or undefined where its own name stands. */
export const plainLayerName = (id) => (has(id) ? LAYERS[id].name : undefined);

/** Everyday words and phrases that find a layer, lower case. */
export const layerWords = (id) =>
  has(id) ? LAYERS[id].words.toLowerCase().split(', ') : [];

/** Every layer id named here. */
export const PLAIN_LAYER_IDS = Object.freeze(Object.keys(LAYERS));
