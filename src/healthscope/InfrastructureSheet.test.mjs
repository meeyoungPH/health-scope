import '../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, nextTick } from 'vue';
import { applicationPinia } from '../ui/vueRuntime.js';
import InfrastructureSheet from './InfrastructureSheet.vue';

const settle = async () => {
  for (let turn = 0; turn < 4; turn++)
    await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
};
function mount(t, props) {
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(InfrastructureSheet, {
    backLabel: 'All threats',
    ...props,
  });
  app.use(applicationPinia());
  app.mount(host);
  t.after(() => {
    app.unmount();
    host.remove();
  });
  return () => host.textContent.replace(/\s+/g, ' ');
}

test('the whole country shows what is known to be working, and what is not known', async (t) => {
  const asked = [];
  const text = mount(t, {
    facts: {
      async read(area, { ids, publish }) {
        asked.push([area.kind, ids]);
        publish({
          lines: [
            {
              id: 'airports-now',
              title: '2 airports closed or delayed',
              detail: ['A; B'],
              source: 'FAA',
              at: Date.now(),
            },
          ],
          none: [{ id: 'recovery', text: '' }],
          gaps: [],
          failed: [{ id: 'border', text: '' }],
          waiting: 0,
        });
      },
    },
    shortages: async () => ({ count: 231, updatedAt: '2026-12-24' }),
  });
  await settle();
  assert.equal(asked[0][0], 'nation');
  assert.match(
    text(),
    /2 airports closed or delayed\. A; B\. FAA, updated just now/,
  );
  assert.match(text(), /waits ?Could not be read just now\. CBP/);
  assert.match(text(), /in operation ?None listed here\. FEMA/);
  assert.match(
    text(),
    /231 listed for the whole country, not by place\. FDA, updated Dec 24/,
  );
  assert.match(text(), /Power outages are not shown/);
  assert.match(text(), /Communications.*Status not available/);
});

test('other countries get no status that covers the United States only', async (t) => {
  let read = false;
  const text = mount(t, {
    abroad: true,
    facts: { read: async () => (read = true) },
    shortages: async () => (read = true),
  });
  await settle();
  assert.equal(read, false);
  assert.doesNotMatch(text(), /FAA|FDA|CBP/);
  assert.match(text(), /No connected source outside the US/);
});
