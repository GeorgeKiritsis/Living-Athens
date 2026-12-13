/** Uniforms shared by reference across custom materials. */
import * as THREE from 'three';

export const shared = {
  /** Acropolis centre x, z, plateau radius, plateau top y; and its night floodlight strength */
  uAcro: { value: new THREE.Vector4(0, 0, 1, 0) },
  uAcroGlow: { value: 0 },
  /** last frame's scene depth, so the underground layer only shows where nothing stands in front of it */
  uSceneDepth: { value: null as THREE.Texture | null },
  uDepthRes: { value: new THREE.Vector2(1, 1) },
  uLamps: { value: 0 },
  uTime: { value: 0 },
};

/** Discard fragments hidden behind the city (buildings, the rock), using last frame's scene depth. */
export function occludedByScene(mat: THREE.Material) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uSceneDepth = shared.uSceneDepth;
    sh.uniforms.uDepthRes = shared.uDepthRes;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uSceneDepth; uniform vec2 uDepthRes;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        { float sd = texture2D(uSceneDepth, gl_FragCoord.xy / uDepthRes).x; if (gl_FragCoord.z > sd + 0.00002) discard; }`);
  };
  mat.customProgramCacheKey = () => 'occluded';
}
