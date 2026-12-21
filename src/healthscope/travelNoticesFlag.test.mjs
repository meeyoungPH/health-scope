import assert from 'node:assert/strict';
import test from 'node:test';
import { travelNoticeFlag } from './travelNoticesFlag.js';
import { LEVELS } from './travelNoticesModel.js';

function luminance(hex) {
  const channels = hex
    .slice(1)
    .match(/../g)
    .map((byte) => {
      const channel = parseInt(byte, 16) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

test('CDC flags use four distinguishable numerals and governed fills with text contrast', () => {
  const numerals = new Set();
  for (const [level, { color }] of Object.entries(LEVELS)) {
    const flag = travelNoticeFlag(level);
    assert.strictEqual(flag, travelNoticeFlag(Number(level)));
    const { svg } = flag.image;
    assert.match(svg, /M4 2v22/);
    assert.match(svg, /M4 2h17v16H4z/);
    assert.ok(svg.includes(`fill="${color}"`));
    const [, path, stroke] = svg.match(
      /<path d="([^"]+)" fill="none" stroke="(#[A-F0-9]+)" stroke-width="1.75"/,
    );
    numerals.add(path);
    const [bright, dark] = [luminance(stroke), luminance(color)].sort(
      (a, b) => b - a,
    );
    assert.ok((bright + 0.05) / (dark + 0.05) >= 4.5);
  }
  assert.equal(numerals.size, 4);
});

test('grouped flag displays a neutral count badge and retains the same pole position', () => {
  const single = travelNoticeFlag(4, 1);
  const pair = travelNoticeFlag(4, 2);
  const dozen = travelNoticeFlag(4, 12);
  assert.deepEqual(single.size, [24, 26]);
  assert.doesNotMatch(single.image.svg, /<rect|<text/);
  assert.match(pair.image.svg, /<rect[^>]+rx="5"[^>]+fill="#FFFFFF"/);
  assert.match(pair.image.svg, /fill="#101820"[^>]*>×2<\/text>/);
  assert.match(dozen.image.svg, />×12<\/text>/);
  assert.ok(dozen.size[0] > pair.size[0]);

  const originalPaths = single.image.svg.match(/<path[^>]*>/g);
  for (const flag of [single, pair, dozen]) {
    const [width, height] = flag.size;
    assert.ok(flag.image.svg.includes(`viewBox="0 0 ${width} ${height}"`));
    assert.deepEqual(flag.image.svg.match(/<path[^>]*>/g), originalPaths);
    assert.equal(flag.pixelOffset.x - width / 2 + 4, 0);
    assert.equal(flag.pixelOffset.y, 0);
    assert.equal(height, 26);
  }
  assert.ok(
    (luminance('#FFFFFF') + 0.05) / (luminance('#101820') + 0.05) >= 4.5,
  );
});

test('invalid levels and counts cannot supply SVG markup', () => {
  for (const level of ['constructor', '<script/>', 0, 5, null, undefined]) {
    assert.equal(travelNoticeFlag(level, 2), undefined);
  }
  const single = travelNoticeFlag(2);
  for (const count of [
    0,
    -2,
    1.5,
    NaN,
    Infinity,
    null,
    '2',
    '2</text><script/>',
  ]) {
    assert.strictEqual(travelNoticeFlag(2, count), single);
  }
});
