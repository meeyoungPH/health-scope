/** What a symbol on the map says of itself, in the order it is read. */
import { polygonsContain } from '../data/adminBoundaries.js';
import { libraryEntryIdOf } from '../data/libraryLayerIds.js';
import { libraryEntry } from '../library/catalog.js';
import { factFigure, factLabel, factValue } from '../ui/stores/entityCard.js';

const AIRPORT_STATUS = 'lib-faa-airport-status';
/** Told by the answer's title, its lead or its foot. */
const TOLD = new Set(['status', 'updated', 'reason']);

/** "SAN FRANCISCO INTL" as FAA writes it, in words read at a glance. */
const airportTitle = (title) =>
  title
    .toLowerCase()
    .replace(/(^|[\s/(-])\p{L}/gu, (letter) => letter.toUpperCase())
    .replace(/\bIntl\b/g, 'International')
    .replace(/\(([a-z]{3,4})\)/gi, (code) => code.toUpperCase());

/** "Average 1 hour, longest 3 hours" as two figures. */
function delayFigures(text) {
  const [, average, most] = /^Average (.+), longest (.+)$/.exec(text) ?? [];
  return average
    ? [
        { number: average, label: 'average' },
        { number: most, label: 'longest' },
      ]
    : null;
}

/** An item picked from a layer, from the entity card's own model. */
export function aboutEntity(card, layerSource = '') {
  const facts = card.facts ?? [];
  const find = (field) => facts.find((fact) => fact.field === field);
  const airport = card.layerId === AIRPORT_STATUS;
  const detail = airport && find('detail');
  const delay = detail && delayFigures(detail.value);
  const lead = (card.headline ?? []).map(find).filter(Boolean).slice(0, 3);
  const told = new Set([...TOLD, ...lead.map(({ field }) => field)]);
  if (delay) told.add('detail');
  const updated = find('updated');
  const entry = libraryEntry(libraryEntryIdOf(card.layerId));
  const said = (fact) => ({ label: factLabel(fact), value: factValue(fact) });
  return {
    title: airport ? airportTitle(card.title) : card.title,
    state: find('status') ? factValue(find('status')) : '',
    figuresLabel: delay ? 'Delay now' : '',
    figures:
      delay ??
      lead.map((fact) => {
        const { number, unit } = factFigure(fact);
        return {
          number: [number, unit].filter(Boolean).join(' '),
          label: factLabel(fact),
        };
      }),
    text: '',
    facts: [
      ...(find('reason') ? [said(find('reason'))] : []),
      ...facts
        .filter(
          ({ field, value }) =>
            !told.has(field) &&
            // The title says which airport, and the map where.
            !(
              airport && ['airport', 'code', 'city', 'state'].includes(field)
            ) &&
            value,
        )
        .map(said),
    ],
    links: (card.links ?? []).map(({ label, href }) => ({ label, href })),
    url: entry?.attribution?.url ?? '',
    source: entry?.provider ?? (layerSource || card.layerName),
    when: updated
      ? updated.value === 'Unknown'
        ? 'update time unknown'
        : `updated ${factValue(updated)}`
      : '',
  };
}

const webUrl = (value) => {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
};

/** A feature described by its own layer, or by an imported file. */
export const aboutFeature = (feature) => ({
  title: feature.title,
  state: '',
  figures: [],
  text: feature.description ?? '',
  facts: (feature.facts ?? []).map(({ label, value }) => ({
    label,
    value: value ?? 'Unknown',
  })),
  links: [],
  url: webUrl(feature.url),
  source: feature.source ?? '',
  when: '',
});

/** The names of the weather alerts in force at a point. */
export function alertsAt(alerts, lat, lon) {
  return [
    ...new Set(
      alerts
        .filter(({ geometry }) =>
          polygonsContain(
            geometry?.type === 'Polygon'
              ? [geometry.coordinates]
              : (geometry?.coordinates ?? []),
            lat,
            lon,
          ),
        )
        .map(({ properties }) => properties.Event),
    ),
  ];
}
