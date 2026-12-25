import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryEntryIdOf } from '../data/libraryLayerIds.js';
import { LIBRARY_ENTRIES } from '../library/catalog.js';
import { createOmnibar } from '../ui/omnibarRows.js';
import { PILOT_LAYER_GROUPS, PILOT_LIBRARY_ENTRIES } from './layerGroups.js';
import { layerWords, PLAIN_LAYER_IDS, plainLayerName } from './layerNames.js';

test('every library entry the dashboard lists exists and has one group', () => {
  const known = new Set(LIBRARY_ENTRIES.map(({ id }) => id));
  const grouped = PILOT_LAYER_GROUPS.flatMap(({ ids }) => ids)
    .map(libraryEntryIdOf)
    .filter(Boolean);
  assert.deepEqual([...grouped].sort(), [...PILOT_LIBRARY_ENTRIES].sort());
  assert.deepEqual(
    PILOT_LIBRARY_ENTRIES.filter((id) => !known.has(id)),
    [],
  );
});

test('plain layer names are for listed layers, one each', () => {
  const grouped = new Set(PILOT_LAYER_GROUPS.flatMap(({ ids }) => ids));
  assert.deepEqual(
    PLAIN_LAYER_IDS.filter((id) => !grouped.has(id)),
    [],
  );
  for (const id of ['WAHIS', 'GDACS', ...PILOT_LIBRARY_ENTRIES])
    assert.ok(plainLayerName(id.length > 5 ? `lib-${id}` : id), id);
  const names = PLAIN_LAYER_IDS.map(plainLayerName);
  assert.equal(new Set(names).size, names.length);
});

test('the main search finds health layers by everyday words', () => {
  const omnibar = createOmnibar({
    layers: LIBRARY_ENTRIES.filter(({ id }) =>
      PILOT_LIBRARY_ENTRIES.includes(id),
    ).map(({ id, title }) => ({
      id: `lib-${id}`,
      name: title,
      enabled: false,
      plainName: plainLayerName(`lib-${id}`),
      words: layerWords(`lib-${id}`),
    })),
  });
  const first = (text) => {
    const { rows, defaultIndex } = omnibar.rows(text, { places: [] });
    return rows[defaultIndex];
  };
  for (const [text, id] of [
    ['vulnerable', 'lib-cdc-svi-2022-county'],
    ['hospitals', 'lib-hrsa-cms-hospitals'],
    ['nursing homes', 'lib-hrsa-cms-nursing-homes'],
    ['flood', 'lib-nws-river-flood-gauges'],
    ['fire stations', 'lib-usgs-fire-ems-stations'],
    ['emergency room', 'lib-hrsa-cms-hospitals'],
    ['kidney', 'lib-fema-dialysis-centers'],
    ['sewage', 'lib-epa-wastewater-plants'],
    ['smoke', 'lib-noaa-wildfire-smoke'],
    ['flu', 'lib-cdc-respiratory-ed-visits'],
    ['hospital beds', 'lib-cdc-hospital-beds-state'],
    ['tornado', 'lib-nws-severe-alerts'],
    ['drinking water', 'lib-epa-water-systems'],
    ['evacuation', 'lib-fema-open-shelters'],
    ['disaster declaration', 'lib-fema-disaster-declarations'],
    ['road closures', 'lib-usdot-work-zones'],
    ['clinics', 'lib-hrsa-health-centers'],
    ['limited English', 'lib-census-emergency-context-county'],
    ['storm damage', 'lib-noaa-storm-reports'],
    ['farms', 'lib-usda-farms-county'],
    ['schools', 'lib-nces-public-schools'],
    ['preschools', 'lib-ohs-head-start-centers'],
    ['universities', 'lib-nces-colleges'],
    ['water treatment plants', 'lib-epa-wastewater-plants'],
    ['flood zones', 'lib-fema-flood-zones'],
    ['potential shelters', 'lib-fema-potential-shelters'],
    ['prisons', 'lib-hifld-prisons'],
    ['public housing', 'lib-hud-public-housing'],
    ['subsidized housing', 'lib-hud-assisted-housing'],
    ['doctor shortage', 'lib-hrsa-primary-care-shortage'],
    ['superfund sites', 'lib-epa-superfund-sites'],
    ['airport delays', 'lib-faa-airport-status'],
    ['border crossings', 'lib-cbp-border-waits'],
    ['nuclear plants', 'lib-nrc-reactor-status'],
    ['drawbridge', 'lib-uscg-bridge-closures'],
    ['recovery centers', 'lib-fema-recovery-centers'],
  ])
    assert.equal(first(text)?.id, id, text);
  assert.equal(first('US'), undefined);
  // Places that hold one of these words stay places.
  for (const text of ['Grady Memorial Hospital', 'Flood County', 'Hot Springs'])
    assert.equal(first(text)?.kind, 'place', text);
});
