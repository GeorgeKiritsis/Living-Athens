import * as THREE from 'three';
import { dataUrl, fetchPack } from './pack.ts';
import { shared } from './uniforms.ts';

/** Height grid + two draped ground textures (whole map, and a sharper one for the centre). */
export class Terrain {
  n = 0; ext = 0; step = 1; h!: Float32Array;
  group = new THREE.Group();

  static async load(renderer: THREE.WebGLRenderer, meta: any) {
    const t = new Terrain();
    const pack = await fetchPack('terrain.bin.gz');
    t.n = pack.meta.n; t.ext = pack.meta.ext; t.step = pack.meta.step;
    const raw = pack.arrays.h as Int16Array;
    t.h = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) t.h[i] = raw[i] / 10;
    const aniso = renderer.capabilities.getMaxAnisotropy();
    const tex = (name: string) => new Promise<THREE.Texture>((res, rej) => new THREE.TextureLoader().load(dataUrl(name), (x) => {
      x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = aniso; x.generateMipmaps = true; x.minFilter = THREE.LinearMipmapLinearFilter; res(x);
    }, undefined, rej));
    const [far, core] = await Promise.all([tex('ground_far.png'), tex('ground_core.png')]);
    t.group.add(t.mesh(t.ext, 2, far, 0));
    const c = t.mesh(meta.ground.core, 1, core, 0.15);
    c.renderOrder = 1;
    t.group.add(c);
    t.group.name = 'terrain';
    return t;
  }

  /** Bilinear height at a world position. */
  heightAt(x: number, z: number): number {
    const fx = Math.min(this.n - 1.001, Math.max(0, (x + this.ext) / this.step));
    const fz = Math.min(this.n - 1.001, Math.max(0, (z + this.ext) / this.step));
    const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz, n = this.n, h = this.h;
    const a = h[iz * n + ix], b = h[iz * n + ix + 1], c = h[(iz + 1) * n + ix], d = h[(iz + 1) * n + ix + 1];
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }

  private mesh(half: number, stride: number, map: THREE.Texture, lift: number) {
    const cells = Math.round((2 * half) / (this.step * stride));
    const m = cells + 1;
    const pos = new Float32Array(m * m * 3), uv = new Float32Array(m * m * 2);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const x = -half + (i * 2 * half) / cells, z = -half + (j * 2 * half) / cells, k = j * m + i;
      pos[k * 3] = x; pos[k * 3 + 1] = this.heightAt(x, z) + lift; pos[k * 3 + 2] = z;
      uv[k * 2] = i / cells; uv[k * 2 + 1] = 1 - j / cells;
    }
    const idx = new Uint32Array(cells * cells * 6);
    let p = 0;
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
      const a = j * m + i, b = a + 1, c = a + m, d = c + 1;
      idx.set([a, c, b, b, c, d], p); p += 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ map, polygonOffset: lift > 0, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const edge = this.ext;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uLamps = shared.uLamps;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vXZ;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vXZ; uniform float uLamps;')
        // streets glow at night: the baked map draws roads and squares as its lightest, least saturated pixels
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float lo = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
          float road = smoothstep(0.74, 0.86, lo);
          totalEmissiveRadiance += vec3(1.0, 0.58, 0.26) * road * uLamps * 0.3;`)
        // the map fades into the haze at its edge instead of stopping in mid-air
        .replace('#include <fog_fragment>', `#include <fog_fragment>
          #ifdef USE_FOG
          float e = max(abs(vXZ.x), abs(vXZ.y));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(${(edge - 4200).toFixed(1)}, ${(edge - 150).toFixed(1)}, e));
          #endif`);
    };
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    return mesh;
  }
}
