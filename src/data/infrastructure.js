import { createLocalGeoJsonLayer } from './localGeojsonCore.js';
import { INFRASTRUCTURE_DATA_URLS } from '../sources/infrastructureData.js';

/**
 * Create fresh datacenter and dam layers without starting or loading them.
 * @param {object} services Caller-owned context, overlay and render operations.
 * @returns {object[]} Included layers in the order Datacenters, Dams.
 */
export function createInfrastructureLayers(
  services,
  omittedLayers = new Set(),
) {
  const layers = [
    {
      id: 'local-datacenters',
      url: INFRASTRUCTURE_DATA_URLS['local-datacenters'],
      name: 'Datacenters',
      color: '#00ffff', // Cyan
      icon: '▣',
      source: 'Local',
      osmDerived: true,
      labels: true,
      labelMax: 700,
      labelGridPx: 138,
    },
    {
      id: 'local-dams',
      url: INFRASTRUCTURE_DATA_URLS['local-dams'],
      name: 'Dams',
      color: '#0088ff', // Blue
      icon: '▰',
      source: 'OpenStreetMap / OpenInfraMap',
      osmDerived: true,
      labels: true,
      labelMax: 900,
      labelGridPx: 132,
    },
  ];
  return layers
    .filter(({ id }) => !omittedLayers.has(id))
    .map((layer) => createLocalGeoJsonLayer(layer, services));
}
