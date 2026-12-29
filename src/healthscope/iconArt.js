/**
 * What the dashboard's symbols share, on the map and in its lists: one
 * filled disc with a drawn glyph, and one drawing density.
 */

export const INK = '#101820';
export const CASING = '#FFFFFF';
/** Topics light enough that their glyph is drawn dark on them. */
const LIGHT_TOPICS = new Set(['geology', 'transport', 'other']);

/** The color a topic's glyph is drawn in, readable on the topic's own. */
export const glyphColor = ({ id }) => (LIGHT_TOPICS.has(id) ? INK : CASING);

/** Sharper than this the eye sees no gain and the map only draws slower. */
const MAX_DENSITY = 2;

/** Screen pixels to draw for each CSS pixel. */
export function screenDensity(ratio = globalThis.devicePixelRatio) {
  return Number.isFinite(ratio) ? Math.min(MAX_DENSITY, Math.max(1, ratio)) : 1;
}

/**
 * A map symbol as an SVG image. The map keeps it as pixels and places it
 * between them, so it is drawn at twice the pixels it covers.
 * @param {number} width in CSS pixels, as is `height`
 */
export function symbolImage(width, height, content) {
  const drawn = Math.ceil(2 * screenDensity());
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width * drawn}" height="${height * drawn}" viewBox="0 0 ${width} ${height}">${content}</svg>`,
  };
}

/** A number in a symbol, centered on `x`. */
export const symbolNumber = (text, x, y, size, color) =>
  `<text x="${x}" y="${y}" text-anchor="middle" fill="${color}" font-family="'Segoe UI',Inter,Arial,sans-serif" font-size="${size}" font-weight="700">${text}</text>`;
