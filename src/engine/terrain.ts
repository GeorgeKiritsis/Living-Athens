import * as THREE from 'three';
import { dataUrl, fetchPack } from './pack.ts';
import { shared } from './uniforms.ts';

/** Relief is exaggerated so the hills read from above as they do from the street (as in ThreadAI); building heights stay real. */
export const RELIEF = 1.6;

/** Height grid + two draped ground textures (whole map, and a sharper one for the centre). */
export class Terrain {
  n = 0; ext = 0; step = 1; h!: Float32Array;
  /** finer grid over the centre (5 m), used inside its square */
  fine: { n: number; ext: number; step: number; h: Float32Array } | null = null;
  group = new THREE.Group();

  static async load(renderer: THREE.WebGLRenderer, meta: any) {
    const t = new Terrain();
    const pack = await fetchPack('terrain.bin.gz');
    t.n = pack.meta.n; t.ext = pack.meta.ext; t.step = pack.meta.step;
    const raw = pack.arrays.h as Int16Array;
    t.h = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) t.h[i] = (raw[i] / 10) * RELIEF;
    try {
      const fp = await fetchPack('terrain_core.bin.gz');
      const fr = fp.arrays.h as Int16Array, fh = new Float32Array(fr.length);
      for (let i = 0; i < fr.length; i++) fh[i] = (fr[i] / 10) * RELIEF;
      t.fine = { n: fp.meta.n, ext: fp.meta.ext, step: fp.meta.step, h: fh };
    } catch (e) { console.info('no fine terrain', e); }
    const aniso = renderer.capabilities.getMaxAnisotropy();
    const tex = (name: string) => new Promise<THREE.Texture>((res, rej) => new THREE.TextureLoader().load(dataUrl(name), (x) => {
      x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = aniso; x.generateMipmaps = true; x.minFilter = THREE.LinearMipmapLinearFilter; res(x);
    }, undefined, rej));
    const [far, core] = await Promise.all([tex('ground_far.png'), tex('ground_core.png')]);
    t.group.add(t.mesh(t.ext, 2, far, 0));
    // the centre at the fine grid's resolution, so slopes and summits stay sharp up close
    const c = t.mesh(meta.ground.core, t.fine ? t.fine.step / t.step : 1, core, 0.15);
    c.renderOrder = 1;
    t.group.add(c);
    t.group.name = 'terrain';
    return t;
  }

  /** Scene height for a real elevation in metres. */
  static Y = (h: number) => h * RELIEF;

  /** Bilinear (scene) height at a world position. */
  heightAt(x: number, z: number): number {
    const f = this.fine;
    if (f && Math.abs(x) < f.ext && Math.abs(z) < f.ext) return sample(f.h, f.n, f.ext, f.step, x, z);
    return sample(this.h, this.n, this.ext, this.step, x, z);
  }

  private mesh(half: number, stride: number, map: THREE.Texture, lift: number) {
    const cells = Math.round((2 * half) / (this.step * stride));
    const m = cells + 1;
    const pos = new Float32Array(m * m * 3), uv = new Float32Array(m * m * 2);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const x = -half + (i * 2 * half) / cells, z = -half + (j * 2 * half) / cells, k = j * m + i;
      // the coarse map sinks out of sight under the detailed centre, so its 40 m facets never poke through
      const under = lift === 0 && this.fine && Math.max(Math.abs(x), Math.abs(z)) < this.fine.ext - 60 ? 6 : 0;
      pos[k * 3] = x; pos[k * 3 + 1] = this.heightAt(x, z) + lift - under; pos[k * 3 + 2] = z;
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
    const mat = new THREE.MeshStandardMaterial({ map, emissive: '#000000', roughness: 1, metalness: 0, polygonOffset: lift === 0, polygonOffsetFactor: 2, polygonOffsetUnits: 4 });
    const edge = this.ext;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uAcro = shared.uAcro; sh.uniforms.uAcroGlow = shared.uAcroGlow;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vXZ; varying float vY; varying vec3 vWP; varying vec3 vWN;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vXZ = vWP.xz; vY = vWP.y; vWN = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vXZ; varying float vY; varying vec3 vWP; varying vec3 vWN; uniform vec4 uAcro; uniform float uAcroGlow;')
        // on the Acropolis rock the map texture (paths, stretched pixels on the cliffs) gives way to plain stone
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            float ad0 = length(vXZ - uAcro.xy);
            vec3 wn = normalize(vWN);
            float steep = 1.0 - abs(wn.y);
            // stone only on the plateau and the cliff faces; the gentler slopes keep the map (trees, paths, grass)
            float near = smoothstep(uAcro.z + 120.0, uAcro.z + 60.0, ad0);
            float onTop = smoothstep(uAcro.w - 4.0, uAcro.w - 1.0, vY);
            float onCliff = smoothstep(0.22, 0.45, steep) * smoothstep(uAcro.w - 80.0, uAcro.w - 50.0, vY);
            float onRock = near * max(onTop, onCliff);
            float strata = 0.5 + 0.5 * sin(vY * 0.55 + sin(vXZ.x * 0.05) * 1.5 + cos(vXZ.y * 0.04));
            float mott = 0.5 + 0.5 * sin(vXZ.x * 0.13 + sin(vXZ.y * 0.09) * 2.0) * cos(vXZ.y * 0.11 - vXZ.x * 0.04);
            float grain = fract(sin(dot(floor(vXZ * 0.7), vec2(12.9898, 78.233))) * 43758.5453);
            vec3 top = mix(vec3(0.78, 0.73, 0.63), vec3(0.84, 0.79, 0.69), mott) * (0.96 + 0.06 * grain);
            vec3 cliff = mix(vec3(0.66, 0.57, 0.44), vec3(0.54, 0.46, 0.35), strata) * (0.9 + 0.2 * grain);
            vec3 stone = mix(top, cliff, onCliff * (1.0 - onTop));
            diffuseColor.rgb = mix(diffuseColor.rgb, stone, onRock);
          }`)
        // the Acropolis rock floodlit at night: warm light on the cliffs, strongest just under the rim
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float ad = length(vXZ - uAcro.xy);
          float band = smoothstep(uAcro.z + 110.0, uAcro.z + 20.0, ad) * smoothstep(uAcro.w - 95.0, uAcro.w - 20.0, vY);
          vec3 wnG = normalize(vWN);
          float rockG = mix(0.25, 1.0, smoothstep(0.1, 0.6, 1.0 - abs(wnG.y)));
          totalEmissiveRadiance += vec3(1.0, 0.66, 0.32) * diffuseColor.rgb * band * rockG * uAcroGlow * mix(0.4, 0.75, smoothstep(uAcro.w - 50.0, uAcro.w - 6.0, vY)) + diffuseColor.rgb * vec3(1.0, 0.66, 0.32) * uAcroGlow * 0.28 * smoothstep(uAcro.z + 20.0, uAcro.z - 10.0, ad) * smoothstep(uAcro.w - 2.5, uAcro.w - 0.5, vY);`)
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

function sample(h: Float32Array, n: number, ext: number, step: number, x: number, z: number) {
  const fx = Math.min(n - 1.001, Math.max(0, (x + ext) / step)), fz = Math.min(n - 1.001, Math.max(0, (z + ext) / step));
  const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz;
  const a = h[iz * n + ix], b = h[iz * n + ix + 1], c = h[(iz + 1) * n + ix], d = h[(iz + 1) * n + ix + 1];
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
