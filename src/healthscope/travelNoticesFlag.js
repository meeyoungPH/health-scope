import { CASING, INK, symbolImage, symbolNumber } from './iconArt.js';
import { LEVELS } from './travelNoticesModel.js';

const FLAG_WIDTH = 28;
const FLAG_HEIGHT = 32;
const POLE_X = 4;
const BADGE_X = 26;

function makeFlag(level, badge = '', width = FLAG_WIDTH) {
  const { color } = LEVELS[level];
  const ink = level === '1' || level === '4' ? CASING : INK;
  return {
    image: symbolImage(
      width,
      FLAG_HEIGHT,
      `<path d="M4 4v25" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>` +
        `<rect x="1" y="1" width="26" height="21" rx="4" fill="${INK}"/>` +
        `<path d="M4 4v25" stroke="${CASING}" stroke-width="3.5" stroke-linecap="round"/>` +
        `<rect x="3" y="3" width="22" height="17" rx="2.5" fill="${color}" stroke="${CASING}" stroke-width="2"/>` +
        symbolNumber(level, 14, 16.5, 14, ink) +
        badge,
    ),
    size: [width, FLAG_HEIGHT],
    // The renderer anchors the bottom center. Move it right to keep the pole fixed.
    pixelOffset: { x: width / 2 - POLE_X, y: 0 },
  };
}

const singleFlags = new Map(
  Object.keys(LEVELS).map((level) => [level, makeFlag(level)]),
);

export function travelNoticeFlag(level, count) {
  if (typeof level !== 'number' && typeof level !== 'string') return undefined;
  const levelKey = String(level);
  const singleFlag = singleFlags.get(levelKey);
  if (!singleFlag || !Number.isSafeInteger(count) || count < 2) {
    return singleFlag;
  }

  const badgeWidth = 14 + 8 * String(count).length;
  const badge =
    `<rect x="${BADGE_X}" y="2" width="${badgeWidth}" height="19" rx="9.5" fill="${INK}" stroke="${CASING}" stroke-width="1.5"/>` +
    symbolNumber(`×${count}`, BADGE_X + badgeWidth / 2, 15.75, 12, CASING);
  return makeFlag(levelKey, badge, BADGE_X + badgeWidth + 1);
}
