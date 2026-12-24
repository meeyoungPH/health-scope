/**
 * Infrastructure by FEMA's eight community lifelines. A row says where things
 * are; `status` says whether HealthScope can tell if they are working. Listed
 * is never shown as working: without a status source, that is what it says.
 *
 * `fact` counts a row in the area on screen. `world` rows cover other
 * countries too.
 */
const UNKNOWN = 'Status not available';

export const LIFELINES = Object.freeze([
  {
    id: 'safety',
    label: 'Safety and Security',
    rows: [
      {
        layer: 'lib-usgs-fire-ems-stations',
        title: 'Fire stations',
        source: 'USGS. Newer stations may be missing',
        fact: 'fire',
      },
    ],
    status: { text: UNKNOWN },
  },
  {
    id: 'food',
    label: 'Food, Hydration, Shelter',
    rows: [
      {
        layer: 'lib-fema-open-shelters',
        title: 'Open shelters',
        source: 'FEMA and Red Cross',
        fact: 'shelters',
      },
      {
        layer: 'lib-fema-potential-shelters',
        title: 'Possible shelters, not open now',
        source: 'FEMA',
      },
    ],
    status: {
      known: true,
      text: 'Status: shelters open now. Nothing on food or drinking water supply',
    },
  },
  {
    id: 'health',
    label: 'Health and Medical',
    rows: [
      {
        layer: 'lib-hrsa-cms-hospitals',
        title: 'Hospitals',
        source: 'HRSA and CMS list, Medicare-certified',
        fact: 'hospitals',
      },
      {
        layer: 'lib-cdc-hospital-beds-state',
        title: 'Hospital beds in use, by state',
        source: 'CDC, weekly',
        fact: 'beds',
      },
      {
        layer: 'lib-fema-dialysis-centers',
        title: 'Dialysis centers',
        source: 'FEMA',
      },
    ],
    status: {
      known: true,
      text: 'Status: beds in use for whole states only. No status for single hospitals',
    },
  },
  {
    id: 'energy',
    label: 'Energy',
    rows: [
      {
        layer: 'lib-eia-power-plants',
        title: 'Large power plants',
        source: 'EIA, 100 MW or more',
        fact: 'power',
      },
      {
        layer: 'lib-wri-global-power-plants',
        title: 'Large power plants worldwide',
        source: 'World Resources Institute, 2021 list',
        world: true,
        // The EIA list is newer and complete for the US.
        abroadOnly: true,
      },
    ],
    status: { text: `${UNKNOWN}. Power outages are not shown` },
  },
  {
    id: 'communications',
    label: 'Communications',
    rows: [
      {
        layer: 'telegeography-submarine-cables',
        title: 'Undersea cables',
        source: 'TeleGeography',
        world: true,
      },
    ],
    status: { text: UNKNOWN },
  },
  {
    id: 'transportation',
    label: 'Transportation',
    rows: [
      {
        layer: 'lib-faa-airports-heliports',
        title: 'Airports and medical heliports',
        source: 'FAA',
        fact: 'airports',
      },
      {
        layer: 'flights',
        title: 'Aircraft in the air now',
        source: 'Live positions, not airport status',
        world: true,
      },
      {
        layer: 'lib-usdot-work-zones',
        title: 'Road work under way',
        source: 'US DOT, from the 21 states that publish it',
      },
      {
        layer: 'fra-rail-lines',
        title: 'Rail lines',
        source: 'Federal Railroad Administration',
      },
    ],
    status: {
      known: true,
      text: 'Status: road work only. No status for airports, rail or closed roads',
    },
  },
  {
    id: 'hazmat',
    label: 'Hazardous Materials',
    rows: [
      {
        layer: 'lib-epa-superfund-sites',
        title: 'Priority hazardous waste sites',
        source: 'EPA National Priorities List',
        fact: 'superfund',
      },
    ],
    status: { text: UNKNOWN },
  },
  {
    id: 'water',
    label: 'Water Systems',
    rows: [
      {
        layer: 'lib-epa-water-systems',
        title: 'Community water systems',
        source: 'EPA',
        fact: 'water',
      },
      {
        layer: 'lib-epa-wastewater-plants',
        title: 'Sewage treatment plants',
        source: 'EPA',
        fact: 'wastewater',
      },
    ],
    status: { text: UNKNOWN },
  },
]);

export const LIFELINE_FACTS = Object.freeze(
  LIFELINES.flatMap(({ rows }) => rows.flatMap(({ fact }) => fact ?? [])),
);

/** The status of a lifeline outside the US, where no status source reaches. */
export const NO_STATUS_ABROAD = 'Status not available';
