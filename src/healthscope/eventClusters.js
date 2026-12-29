import { clusterScreenPoints } from '../geo/screenCluster.js';
import {
  CASING,
  INK,
  glyphColor,
  symbolImage,
  symbolNumber,
} from './iconArt.js';

const MARKER_DIAMETER_PX = 30;
const CLUSTER_PADDING_PX = 40;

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

/** A topic's disc, centered on `(x, y)`. */
const topicDisc = (topic, x, y, radius) =>
  `<circle cx="${x}" cy="${y}" r="${radius}" fill="${topic.color}"/>` +
  `<path d="${topic.path}" transform="translate(${x - 9.6} ${y - 9.6}) scale(.8)" fill="none" stroke="${glyphColor(topic)}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>`;

/** Use the same glyphs as the map key and event rows. */
export function eventMarkerIcon(marker, selected) {
  const { glyph = marker.topic, count } = marker;
  const height = 32;
  const width = count
    ? Math.max(height, (glyph ? 40 : 18) + String(count).length * 8)
    : height;
  // Past events only. Every open WAHIS event is unconfirmed, which the
  // details and the key say in words.
  const past = marker.historical || marker.activityState === 'historical';
  const line = selected ? 3 : 2;
  const inset = 1 + line / 2;
  const casing =
    `<rect x="${inset}" y="${inset}" width="${width - 2 * inset}" height="${height - 2 * inset}" rx="${height / 2 - inset}"` +
    ` fill="none" stroke="${CASING}" stroke-width="${line}"${past ? ' stroke-dasharray="5 3"' : ''}/>`;
  const content =
    `<rect width="${width}" height="${height}" rx="${height / 2}" fill="${INK}"/>` +
    (glyph ? topicDisc(glyph, 16, 16, count ? 11.5 : 13) : '') +
    casing +
    (count
      ? symbolNumber(
          count,
          glyph ? (width + 24) / 2 : width / 2,
          20.75,
          14,
          CASING,
        )
      : '');
  return {
    image: symbolImage(width, height, content),
    size: [width, height],
    scale: selected ? 1.2 : 1,
  };
}
