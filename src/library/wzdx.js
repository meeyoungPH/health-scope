/**
 * Road work and closures from the US DOT's Work Zone Data Feed Registry
 * (format `wzdx`). The registry lists each road agency's own live feed; an
 * entry names the feeds it reads and the host each must be on, so the registry
 * supplies an address (some carry a public access token) but can never send
 * the app to another host. Feeds follow the Work Zone Data Exchange, versions
 * 3 and 4, or its successor for connected work zones.
 */
import { libraryUpstreamUrl } from './manifest.js';

/** A feed that has not been rewritten for this long says nothing about now. */
const DEAD_FEED_MS = 3 * 24 * 60 * 60_000;
const LANES_REDUCED = new Set([
  'alternating-one-way',
  'flagging',
  'temporary-traffic-signal',
]);
const OVER = new Set(['completed', 'cancelled']);

const list = (value) => (Array.isArray(value) ? value : []);

/**
 * The address of each feed an entry reads. A feed the registry no longer
 * lists as open and keyless, or has moved to another host, has none.
 * @param {unknown} registry The registry's rows.
 * @param {Array<{ name: string, host: string, area: string }>} feeds
 * @returns {Array<{ area: string, url: string|null }>}
 */
export function wzdxFeedUrls(registry, feeds) {
  const rows = new Map(list(registry).map((row) => [row?.feedname, row]));
  return feeds.map(({ name, host, area }) => {
    const row = rows.get(name);
    const url = libraryUpstreamUrl(row?.url?.url ?? row?.url);
    const open = row?.active === true && row.needapikey !== true;
    return { area, url: open && url?.host === host ? url.href : null };
  });
}

/** What the work does to traffic, or null when every lane stays open. */
function impactOf(value) {
  if (value === 'all-lanes-closed') return 'closed';
  if (value?.startsWith?.('some-lanes-closed') || LANES_REDUCED.has(value))
    return 'reduced';
  if (value?.startsWith?.('all-lanes-open')) return null;
  return 'unstated';
}

/** The middle of the drawn road, so a long work zone is one dot. */
function middle(geometry) {
  const { type, coordinates } = geometry ?? {};
  const path =
    type === 'Point'
      ? [coordinates]
      : type === 'MultiLineString'
        ? list(coordinates).flat()
        : list(coordinates);
  const position = path[Math.floor((path.length - 1) / 2)];
  return list(position).slice(0, 2);
}

/**
 * The work zones in one feed that are under way and may slow or stop traffic.
 * @param {object} feed
 * @param {{ area: string, now: number }} context
 * @returns {object[]} Point features.
 */
export function wzdxCandidates(feed, { area, now }) {
  if (!Array.isArray(feed?.features)) throw new Error('not a work zone feed');
  const published = (feed.feed_info ?? feed.road_event_feed_info)?.update_date;
  if (now - Date.parse(published) > DEAD_FEED_MS)
    throw new Error('work zone feed is out of date');
  const features = [];
  for (const { geometry, properties } of feed.features) {
    if (!properties) continue;
    // Version 3 had no core_details.
    const core = properties.core_details ?? properties;
    const impact = impactOf(properties.vehicle_impact);
    const { start_date: starts, end_date: ends } = properties;
    if (
      core.event_type !== 'work-zone' ||
      !impact ||
      OVER.has(properties.event_status) ||
      !(Date.parse(starts) <= now) ||
      Date.parse(ends) < now
    )
      continue;
    const direction = core.direction;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: middle(geometry) },
      properties: {
        road: list(core.road_names).filter(Boolean).join(', ') || 'Road work',
        impact,
        description: core.description ?? '',
        direction: direction === 'unknown' ? '' : (direction ?? ''),
        from: properties.beginning_cross_street ?? '',
        to: properties.ending_cross_street ?? '',
        starts,
        ends: ends ?? '',
        reporter: area,
        updated: core.update_date ?? published ?? '',
      },
    });
  }
  return features;
}
