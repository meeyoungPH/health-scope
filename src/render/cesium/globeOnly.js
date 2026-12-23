/**
 * @module render/cesium/globeOnly
 * @description Primitives placed by a model matrix draw on the globe alone:
 * Cesium draws a `Primitive` with one in 3D only, and in any other mode (a
 * flat map, or the change to or from one) throws, which stops the map.
 */
import * as Cesium from 'cesium';

/**
 * Make `primitive` sit out the frames of a flat map, and draw again once the
 * globe is back.
 * @template {{update: (frameState: object) => void}} T
 * @param {T} primitive
 * @returns {T} `primitive`.
 */
export function globeOnly(primitive) {
  const update = primitive.update;
  primitive.update = function (frameState) {
    if (frameState.mode !== Cesium.SceneMode.SCENE3D) return undefined;
    return update.call(this, frameState);
  };
  return primitive;
}

/**
 * Make `primitive` draw without its model matrix off the globe: for one whose
 * matrix only raises it, which a flat map does not show.
 * @template {{update: (frameState: object) => void, modelMatrix: object}} T
 * @param {T} primitive
 * @returns {T} `primitive`.
 */
export function unraisedOffGlobe(primitive) {
  const update = primitive.update;
  primitive.update = function (frameState) {
    if (frameState.mode === Cesium.SceneMode.SCENE3D)
      return update.call(this, frameState);
    const raised = this.modelMatrix;
    this.modelMatrix = Cesium.Matrix4.IDENTITY;
    try {
      return update.call(this, frameState);
    } finally {
      this.modelMatrix = raised;
    }
  };
  return primitive;
}
