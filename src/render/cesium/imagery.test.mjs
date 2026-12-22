import test from 'node:test';
import assert from 'node:assert/strict';
import { providerFor } from './imagery.js';

test('escaped braces in a tile template stay escaped in the request', () => {
  const requested = [];
  const provider = providerFor({
    kind: 'xyz',
    url: 'https://example.org/export?bbox={westProjected}&f=image&rule=%7B%22a%22%3A%22b%22%7D',
  });
  const Resource = provider._resource.constructor;
  const fetchImage = Resource.prototype.fetchImage;
  Resource.prototype.fetchImage = function () {
    requested.push(this.url);
    return Promise.resolve({});
  };
  try {
    provider.requestImage(0, 0, 1);
  } finally {
    Resource.prototype.fetchImage = fetchImage;
  }
  assert.match(requested[0], /rule=%7B%22a%22%3A%22b%22%7D$/);
  assert.match(requested[0], /bbox=-20037508/);
});
