import { LEVELS } from './travelNoticesModel.js';

const NUMERAL_PATHS = {
  1: 'M10 8l3-2v8m-3 0h6',
  2: 'M10 8c0-3 6-3 6 0 0 2-6 4-6 6h6',
  3: 'M10 6h6l-3 4c5-1 4 5-3 4',
  4: 'M15 14V6l-5 5h6',
};

const FLAG_WIDTH = 24;
const FLAG_HEIGHT = 26;
const POLE_X = 4;
const BADGE_X = 24;

function makeFlag(level, badge = '', width = FLAG_WIDTH) {
  const { color } = LEVELS[level];
  const ink = level === '1' || level === '4' ? '#FFFFFF' : '#101820';
  return {
    image: {
      svg:
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${FLAG_HEIGHT}" viewBox="0 0 ${width} ${FLAG_HEIGHT}">` +
        '<path d="M4 2v22" stroke="#101820" stroke-width="4" stroke-linecap="round"/>' +
        '<path d="M4 2v22" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/>' +
        `<path d="M4 2h17v16H4z" fill="${color}" stroke="#101820" stroke-width="3"/>` +
        '<path d="M4 2h17v16H4z" fill="none" stroke="#FFFFFF" stroke-width="1.25"/>' +
        `<path d="${NUMERAL_PATHS[level]}" fill="none" stroke="${ink}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>` +
        badge +
        '</svg>',
    },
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

  const badgeWidth = 13 + 8 * String(count).length;
  const badge =
    `<rect x="${BADGE_X}" y="2" width="${badgeWidth}" height="16" rx="5" fill="#FFFFFF" stroke="#101820" stroke-width="1.25"/>` +
    `<text x="${BADGE_X + badgeWidth / 2}" y="14" text-anchor="middle" fill="#101820" font-family="Arial, sans-serif" font-size="12" font-weight="700">×${count}</text>`;
  return makeFlag(levelKey, badge, BADGE_X + badgeWidth + 1);
}
