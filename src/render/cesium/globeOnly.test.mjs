import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import test from 'node:test';
import { globeOnly, unraisedOffGlobe } from './globeOnly.js';

const { SCENE2D, SCENE3D } = Cesium.SceneMode;

function recording() {
  const seen = [];
  const modelMatrix = Cesium.Matrix4.fromUniformScale(1.01);
  return {
    seen,
    modelMatrix,
    update({ mode }) {
      seen.push([mode, this.modelMatrix]);
      if (this.fail) throw new Error('no');
    },
  };
}

test('a globe-only primitive draws on the globe and sits out a flat map', () => {
  const primitive = globeOnly(recording());
  for (const mode of [SCENE3D, SCENE2D, SCENE3D]) primitive.update({ mode });
  assert.deepEqual(
    primitive.seen.map(([mode]) => mode),
    [SCENE3D, SCENE3D],
  );
});

test('a raised primitive draws unraised on a flat map and keeps its matrix', () => {
  const primitive = unraisedOffGlobe(recording());
  const raised = primitive.modelMatrix;
  primitive.update({ mode: SCENE2D });
  assert.equal(primitive.modelMatrix, raised);
  primitive.update({ mode: SCENE3D });
  assert.deepEqual(
    primitive.seen.map(([, matrix]) => matrix),
    [Cesium.Matrix4.IDENTITY, raised],
  );
  primitive.fail = true;
  assert.throws(() => primitive.update({ mode: SCENE2D }), /no/);
  assert.equal(primitive.modelMatrix, raised, 'kept when the draw fails');
});
