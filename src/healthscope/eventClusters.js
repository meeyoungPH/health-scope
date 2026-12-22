import { clusterScreenPoints } from '../geo/screenCluster.js';

const MARKER_DIAMETER_PX = 26;
const CLUSTER_PADDING_PX = 36;
const INK = '#101820';
const CASING = '#FFFFFF';

/** WAHIS identifies individual outbreaks; GDACS keeps its existing event grain. */
export function markerChoiceId(marker) {
  return marker.source === 'WAHIS' && marker.outbreakId
    ? marker.id
    : marker.key;
}

/** Group the source points visible in this viewport. Keep each record identity. */
export function clusterEventPoints(
  markers,
  { width, height, project, isOccluded },
) {
  const byId = new Map();
  const points = [];
  for (const marker of markers) {
    if (isOccluded(marker.position)) continue;
    const screen = project(marker.position);
    if (
      !screen ||
      !Number.isFinite(screen.x) ||
      !Number.isFinite(screen.y) ||
      !(screen.x >= 0 && screen.y >= 0 && screen.x < width && screen.y < height)
    )
      continue;
    byId.set(marker.id, marker);
    points.push({
      id: marker.id,
      position: marker.position,
      screen,
      pixelSize: MARKER_DIAMETER_PX,
    });
  }

  // Keep a stable seed order. Cluster membership depends on this view alone.
  points.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const { clusters, single } = clusterScreenPoints({
    points,
    pixelRange: CLUSTER_PADDING_PX,
    minimumClusterSize: 2,
    viewHeight: height,
    eyeHeight: 0,
    project,
    isOccluded,
  });

  return [
    ...single.map((id) => byId.get(id)),
    ...clusters.flatMap(({ ids }) => {
      const anchor = byId.get(ids[0]);
      const members = [
        anchor,
        ...ids
          .slice(1)
          .sort()
          .map((id) => byId.get(id)),
      ];
      const choices = new Map();
      const counts = new Map();
      for (const member of members) {
        const id = markerChoiceId(member);
        if (choices.has(id)) continue;
        choices.set(id, member);
        const { topic } = member;
        if (!counts.has(topic.id)) counts.set(topic.id, { topic, count: 0 });
        counts.get(topic.id).count++;
      }
      if (choices.size === 1) return members;
      const outbreakCount = [...choices.values()].filter(
        (item) => item.outbreakId,
      ).length;

      return {
        id: `cluster:${anchor.id}`,
        kind: 'cluster',
        // Keep the icon on the visible globe, including across the date line.
        pos: anchor.pos,
        position: anchor.position,
        count: choices.size,
        outbreakCount,
        eventCount: new Set([...choices.values()].map(({ key }) => key)).size,
        historical: [...choices.values()].every(
          (item) => item.activityState === 'historical',
        ),
        unconfirmed: [...choices.values()].some(
          (item) => item.activityState === 'uncertain',
        ),
        topic: counts.size === 1 ? anchor.topic : null,
        counts: [...counts.values()],
        choices: [...choices.values()],
      };
    }),
  ];
}

function topicGlyph(topic, x) {
  return (
    `<circle cx="${x + 12}" cy="14" r="10" fill="${INK}" stroke="${topic.color}" stroke-width="2.5"/>` +
    `<path d="${topic.path}" transform="translate(${x + 3.6} 5.6) scale(.7)" fill="none" stroke="${CASING}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

/** Use the same glyphs as the map key and event rows. */
export function eventMarkerIcon(marker, selected) {
  const { glyph = marker.topic, count } = marker;
  const height = 28;
  const width = count ? (glyph ? 35 : 17) + String(count).length * 9 : 28;
  const dash =
    marker.historical || marker.activityState === 'historical'
      ? ' stroke-dasharray="3 2"'
      : marker.unconfirmed || marker.activityState === 'uncertain'
        ? ' stroke-dasharray="1 2"'
        : '';
  const badge =
    `<rect x="2" y="2" width="${width - 4}" height="24" rx="12" fill="${INK}" stroke="${INK}" stroke-width="4"/>` +
    `<rect x="2" y="2" width="${width - 4}" height="24" rx="12" fill="none" stroke="${CASING}" stroke-width="${selected ? 3 : 1.5}"${dash}/>`;
  const content =
    (glyph ? topicGlyph(glyph, 2) : '') +
    (count
      ? `<text x="${glyph ? (width + 23) / 2 : width / 2}" y="18.5" text-anchor="middle" fill="${CASING}" font-family="Arial,sans-serif" font-size="${glyph ? 12 : 14}" font-weight="700">${count}</text>`
      : '');
  return {
    image: {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${badge}${content}</svg>`,
    },
    size: [width, height],
    scale: selected ? 1.12 : 1,
  };
}
