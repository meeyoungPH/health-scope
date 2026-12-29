import '../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, nextTick } from 'vue';
import { bindRenderer } from '../render/rendererOf.js';
import { inputFor } from '../input/dispatcher.js';
import {
  describeLinkedFeature,
  installLinkedFeatures,
} from './linkedFeatures.js';
import {
  linkedFeaturesState as state,
  geometryExtent,
} from './linkedFeaturesState.js';
import ItemAnswer from './ItemAnswer.vue';
import LinkedFeatures from './LinkedFeatures.vue';

test('descriptors respect enabled layers, overlay data and imported-file lifecycle', () => {
  let enabled = true;
  const dm = {
    isEnabled: () => enabled,
    layers: new Map([
      [
        'source',
        {
          module: {
            describeHealthScopePick: (hit) =>
              hit?.overlay
                ? { id: 'x', title: 'Report', source: 'Official' }
                : null,
          },
        },
      ],
    ]),
  };
  assert.equal(describeLinkedFeature({ overlay: {} }, {}, dm).title, 'Report');
  enabled = false;
  assert.equal(describeLinkedFeature({ overlay: {} }, {}, dm), null);
  let current = true;
  const hit = {
    set: 'geo-import:1:pins',
    id: 'p1',
    meta: {
      healthScopeFeature: {
        title: 'Local point',
        isCurrent: () => current,
      },
    },
  };
  assert.equal(describeLinkedFeature(hit, {}, dm).title, 'Local point');
  current = false;
  assert.equal(describeLinkedFeature(hit, {}, dm), null);
  assert.equal(
    geometryExtent([
      [
        [null, 1],
        [NaN, 4],
      ],
    ]),
    null,
  );
});

test('interactive preview survives gap and focused action; refresh updates same-id descriptor and Escape dismisses', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const viewer = {},
    pointer = new Map();
  const canvas = document.createElement('canvas');
  let hit = { id: 'a', set: 'source' },
    version = 1,
    enabled = true,
    opens = 0;
  const unbind = bindRenderer(viewer, {
    canvas,
    input: {
      on(type, fn) {
        pointer.set(type, fn);
        return () => pointer.delete(type);
      },
      claimPointer: () => ({ release() {} }),
      isPointerFree: () => true,
    },
    camera: { on: () => () => {} },
    query: { pick: () => hit, drillPick: () => [] },
  });
  const dm = {
    isEnabled: () => enabled,
    layers: new Map([
      [
        'source',
        {
          module: {
            describeHealthScopePick: (picked) =>
              picked?.id === 'a'
                ? {
                    id: 'a',
                    title: `Version ${version}`,
                    source: 'Test source',
                    open: () => opens++,
                  }
                : null,
          },
        },
      ],
    ]),
  };
  const dispose = installLinkedFeatures(viewer, dm);
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(LinkedFeatures);
  app.mount(host);
  t.after(() => {
    app.unmount();
    host.remove();
    dispose();
    inputFor(viewer).destroy();
    unbind();
  });
  const move = () =>
    pointer.get('move')({ position: { x: 20, y: 30 }, modifiers: {} });
  move();
  t.mock.timers.tick(120);
  await nextTick();
  const button = document.querySelector('.hs-feature-popover button');
  assert.ok(button);
  button.focus();
  hit = null;
  move();
  t.mock.timers.tick(500);
  await nextTick();
  assert.equal(state.hover.descriptor.title, 'Version 1');
  version = 2;
  t.mock.timers.tick(500);
  await nextTick();
  assert.equal(state.hover.descriptor.title, 'Version 2');
  button.click();
  assert.equal(opens, 1);
  assert.equal(state.hover, null);
  hit = { id: 'a', set: 'source' };
  move();
  t.mock.timers.tick(120);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(state.hover, null);
  move();
  t.mock.timers.tick(120);
  enabled = false;
  t.mock.timers.tick(500);
  assert.equal(state.hover, null);
});

test('an item’s answer escapes untrusted text, drops unsafe links, and moves the map only when asked', async (t) => {
  let zooms = 0;
  state.selected = {
    title: '<script>bad</script>',
    source: 'Test',
    url: 'javascript:alert(1)',
    extent: { west: 1, east: 2, south: 3, north: 4 },
    facts: [{ label: 'Unknown', value: null }],
  };
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(ItemAnswer, { focusExtent: () => zooms++ });
  app.mount(host);
  t.after(() => {
    app.unmount();
    host.remove();
    state.selected = null;
  });
  await nextTick();
  await nextTick();
  assert.equal(document.activeElement.id, 'hs-item-title');
  assert.equal(host.querySelector('script'), null);
  assert.equal(host.querySelector('a'), null);
  assert.equal(zooms, 0);
  const show = () =>
    [...host.querySelectorAll('button')]
      .find((item) => item.textContent === 'Show on the map')
      .click();
  show();
  assert.equal(zooms, 1);
  state.selected = { ...state.selected, getExtent: () => null };
  await nextTick();
  show();
  assert.equal(
    zooms,
    1,
    'a missing current location does not reuse the old extent',
  );
});

test('rich point preview renders escaped source facts and keeps its details action', async (t) => {
  let opened;
  const descriptor = {
    title: 'Flood',
    source: 'GDACS',
    previewFacts: [
      { label: 'Location', value: '<script>untrusted</script>' },
      { label: 'Representative point', value: 'Lat 1, lon 2' },
      { label: 'Event date', value: '2026-12-04 00:00:00' },
      { label: 'Source modified', value: '2026-12-05 04:30:00' },
      { label: 'Event alert level', value: 'Orange' },
      { label: 'Event alert score', value: 'Score unknown' },
    ],
  };
  state.hover = { x: innerWidth - 20, y: innerHeight - 20, descriptor };
  state.open = (value) => {
    opened = value.title;
  };
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(LinkedFeatures);
  app.mount(host);
  t.after(() => {
    app.unmount();
    host.remove();
    state.hover = null;
    state.open = null;
  });
  const popup = document.querySelector('.hs-feature-popover');
  assert.equal(popup.style.bottom, '32px');
  assert.equal(popup.querySelector('script'), null);
  assert.deepEqual(
    [...popup.querySelectorAll('dd')].map((item) => item.textContent),
    descriptor.previewFacts.map(({ value }) => value),
  );
  popup.querySelector('button').click();
  assert.equal(opened, 'Flood');
});
