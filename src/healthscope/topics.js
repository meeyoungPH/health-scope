export const EVENT_TOPICS = Object.freeze([
  {
    id: 'geology',
    label: 'Geology',
    color: '#EECC66',
    path: 'M3 7h18M3 19h18m-9-12-3 4 5 2-4 6',
  },
  {
    id: 'weather',
    label: 'Weather & climate',
    color: '#4477AA',
    path: 'M5 14a3 3 0 1 1 1-5.8A5 5 0 0 1 15.8 9 2.5 2.5 0 1 1 18 14H5Zm3 3-1.5 3m6-3L11 20m6-3-1.5 3',
  },
  {
    id: 'infections',
    label: 'Infections',
    color: '#AA3377',
    path: 'M12 7.25a4.75 4.75 0 1 1 0 9.5 4.75 4.75 0 0 1 0-9.5Zm0 0V3m0 13.75V21M7.25 12H3m13.75 0H21M10.5 3h3m-3 18h3M3 10.5v3m18-3v3M8.6 8.6 6 6m9.4 9.4L18 18m0-12-2.6 2.6M8.6 15.4 6 18',
  },
  {
    id: 'transport',
    label: 'Transport',
    color: '#66CCEE',
    path: 'M12 3v16m0-8 8 5v2l-8-2-8 2v-2l8-5Zm-3 9 3-2 3 2',
  },
  {
    id: 'other',
    label: 'Other events',
    color: '#BBBBBB',
    path: 'M12 4 20 12 12 20 4 12 12 4Zm0 4v4m0 4h.1',
  },
]);

const [geology, weather, infections, transport, other] = EVENT_TOPICS;
const geologyPattern =
  /\b(?:earthquakes?|seismic|tsunamis?|volcan\w*|landslides?)\b/i;
const weatherPattern =
  /\b(?:droughts?|flood\w*|cyclones?|hurricanes?|typhoons?|tornad\w*|storm\w*|wildfires?|fires?|heatwaves?|heat waves?|snow\w*|blizzards?|lightning|weather|climate)\b/i;
const transportPattern =
  /\b(?:transport|aviation|flights?|aircraft|rail\w*|ships?|shipwrecks?|vessels?|maritime|traffic|roads?)\b/i;
const infectionPattern =
  /\b(?:andes virus|influenza|chikungunya|cholera|covid(?:-19)?|dengue|diphtheria|ebola|hepatitis|hantavirus|lassa|leptospirosis|malaria|marburg|measles|meningococcal|mers|mpox|nipah|oropouche|pertussis|plague|polio\w*|rabies|rubella|sars|screwworm|tuberculosis|typhoid|west nile|yellow fever|zika)\b/i;

export function eventTopic(record) {
  if (record?.source === 'WAHIS') return infections;
  const type = record?.type ?? record?.title ?? '';
  if (infectionPattern.test(type)) return infections;
  if (geologyPattern.test(type)) return geology;
  if (weatherPattern.test(type)) return weather;
  if (transportPattern.test(type)) return transport;
  return other;
}

const symbols = [
  [/earthquake|seismic/i, 'Earthquake', geology.path],
  [
    /tsunami/i,
    'Tsunami',
    'M3 18c4 0 4-3 8-3s4 3 9 3M4 13h3c0-5 6-9 12-8-4 2-5 5-2 7l3 1',
  ],
  [/volcan/i, 'Volcano', 'M3 20l6-10h6l6 10H3ZM10 7l-2-3m4 3V3m2 4 2-3'],
  [
    /drought/i,
    'Drought',
    'M3 17h18m-8 0-3 2 2 2m-2-12a3 3 0 1 0 6 0 3 3 0 0 0-6 0Zm3-6v1m0 10v1M7 9h1m10 0h1',
  ],
  [
    /flood/i,
    'Flood',
    'M4 9l5-4 5 4v4H5V9m-2 7c3 0 3-2 6-2s3 2 6 2 3-2 6-2m-18 6c3 0 3-2 6-2s3 2 6 2 3-2 6-2',
  ],
  [
    /cyclone|hurricane|typhoon/i,
    'Cyclone',
    'M21 5c-1 3-5 3-8 2-5-1-8 1-8 5a7 7 0 0 0 7 7m-9 0c1-3 5-3 8-2 5 1 8-1 8-5a7 7 0 0 0-7-7m0 5a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  ],
  [
    /wildfire|fire perimeter/i,
    'Wildfire',
    'M12 3c0 5 5 6 6 10 2 5-3 8-6 8s-7-3-7-7c0-2 1-4 2-5 0 4 3 4 4 1 1-2 1-4 1-7Z',
  ],
  [
    /screwworm/i,
    'Screwworm',
    'M9 4c-4 2-4 5-1 7l6 3c3 2 3 4 0 6m-6-9 3-3m-1 4 3-3m0 5 3-3m-1 5 3-2',
  ],
  [
    /vessel|maritime|ship/i,
    'Vessel',
    'M4 14l8-3 8 3-3 5H7l-3-5Zm3-2V8h10v4m-5-4V4M3 21h18',
  ],
  [
    /rail|train/i,
    'Rail',
    'M7 20l2-3m8 3-2-3M8 4h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 7h12m-8 3h.1m3.9 0h.1',
  ],
  [/flight|aviation|aircraft/i, 'Flight', transport.path],
  [/traffic|road/i, 'Road', 'M4 20 8 4m12 16L16 4m-4 1v3m0 3v3m0 3v3'],
].map(([pattern, title, path]) => ({
  pattern,
  glyph: { ...eventTopic({ title }), label: title, path },
}));

export function eventGlyph(record) {
  const topic = eventTopic(record);
  const type = record?.type ?? record?.title ?? '';
  return (
    symbols.find(
      ({ pattern, glyph }) => glyph.id === topic.id && pattern.test(type),
    )?.glyph ?? topic
  );
}

export const EVENT_KEY_GLYPHS = [
  ...symbols.map(({ glyph }) => glyph),
  weather,
  infections,
  other,
];
