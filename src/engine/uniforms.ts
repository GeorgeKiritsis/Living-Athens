/** Uniforms shared by reference across custom materials. */
import * as THREE from 'three';

export const shared = {
  /** Acropolis centre x, z, plateau radius, plateau top y; and its night floodlight strength */
  uAcro: { value: new THREE.Vector4(0, 0, 1, 0) },
  uAcroGlow: { value: 0 },
  uLamps: { value: 0 },
  uTime: { value: 0 },
};
