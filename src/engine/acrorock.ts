import * as THREE from 'three';
import { RELIEF } from './terrain.ts';
import { shared } from './uniforms.ts';

/*
 * The Acropolis rock as a real 3D cliff, wrapped around the plateau the bake carves into the terrain.
 *
 *  - Formation: fortification walls on the rim (Kimonian south wall, north wall), then a limestone face that
 *    falls steeply with vertical fractures, ledges and buttresses, flaring into scree where it meets the slope.
 *    Cliff height follows the real ground around the rock; the west end (Propylaia) is left as a ramp.
 *  - Texture: done in the shader from world position: ashlar courses on the walls, grey-ochre limestone with
 *    darker weathering streaks running down from ledges, crevices in shadow, a little green on ledges.
 *  - Light: faceted (flat-shaded) so the sun picks out every fracture; at night floodlights at the foot light
 *    it warm and bright from below, fading towards the top.
 */

// --- small deterministic value noise ------------------------------------------------------------
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
const fbm = (x: number, y: number) => vnoise(x, y) * 0.55 + vnoise(x * 2.1 + 5.2, y * 2.1 + 1.3) * 0.28 + vnoise(x * 4.3 + 9.1, y * 4.3 + 7.7) * 0.17;

export function buildRock(edge: number[], topReal: number, heightAt: (x: number, z: number) => number) {
  const top = topReal * RELIEF;
  // ---- the rim, smoothed (Chaikin) and resampled every ~2 m
  let ring: [number, number][] = [];
  for (let i = 0; i < edge.length; i += 2) ring.push([edge[i], edge[i + 1]]);
  for (let it = 0; it < 2; it++) {
    const o: [number, number][] = [];
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
      o.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    ring = o;
  }
  const pts: [number, number][] = [];
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 2));
    for (let k = 0; k < n; k++) pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  const N = pts.length;
  let area = 0, cx = 0, cz = 0;
  for (let i = 0; i < N; i++) { const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % N]; area += ax * bz - bx * az; cx += ax / N; cz += az / N; }
  // pick the normal sign that points away from the centre
  let dot = 0;
  for (let i = 0; i < N; i += 7) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % N], tx = bx - ax, tz = bz - az;
    dot += tz * (ax - cx) - tx * (az - cz);
  }
  const sgn = dot > 0 ? 1 : -1;
  void area;
  // arc length along the rim, for noise that runs around the rock
  const arc = new Float32Array(N);
  for (let i = 1; i < N; i++) arc[i] = arc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);

  // ---- rows of the face, top to bottom: v = 0 parapet .. 1 below the ground
  const ROWS = 3; // parapet, wall top, wall foot (buried in the steep band)
  const pos: number[] = [], vv: number[] = [], band: number[] = [];
  const keep: boolean[] = [];
  const WALL = 7 * RELIEF; // walls and their foundations above the bare rock
  for (let i = 0; i < N; i++) {
    const [x0, z0] = pts[i];
    // outward normal (averaged over neighbours so it doesn't jitter)
    const [px, pz] = pts[(i - 2 + N) % N], [qx, qz] = pts[(i + 2) % N];
    const tx = qx - px, tz = qz - pz, tl = Math.hypot(tx, tz) || 1;
    const nx = (sgn * tz) / tl, nz = (-sgn * tx) / tl;
    // the west approach stays a ramp (the bake makes it one too)
    const ang = Math.atan2(z0 - cz, x0 - cx);
    const west = Math.min(1, Math.max(0, (Math.cos(ang - Math.PI) - 0.965) / 0.02));
    keep.push(west < 0.5);
    const s = arc[i];
    // how far out the face meets the ground: march until a ~72° face line drops below the terrain
    const wallBase = top - WALL;
    let foot = 4;
    for (let d = 3; d < 70; d += 1.5) { foot = d; if (wallBase - heightAt(x0 + nx * d, z0 + nz * d) <= 3.1 * d - 6) break; }
    const ground = heightAt(x0 + nx * foot, z0 + nz * foot);
    // buttresses and bays: the face bulges and recedes along the rim
    const bulge = (fbm(s * 0.045, 3.1) - 0.5) * 7;
    for (let k = 0; k <= ROWS; k++) {
      const v = k / ROWS;
      let y: number, out: number, b: number;
      if (k <= 2) {
        // parapet and wall: vertical, slight batter
        y = [top + 1.6 * RELIEF, top - 0.2, top - 16][k];
        out = [0.0, 0.2, 0.6][k];
        b = 0;
      } else {
        const t = (k - 2) / (ROWS - 2); // 0 wall foot .. 1 below ground
        const e = Math.pow(t, 1.35);
        y = wallBase + (ground - 3 - wallBase) * e;
        // steep face that flares into scree at the bottom
        out = 0.9 + foot * (0.55 * t + 0.45 * t * t * t) + bulge * Math.sin(Math.PI * Math.min(1, t * 1.2));
        // vertical fractures: strong variation along the rim, weak with height; ledges every few metres
        const frac = (fbm(s * 0.32, y * 0.035) - 0.5) * 4.2;
        const ledge = Math.max(0, Math.sin(y * 0.19 + fbm(s * 0.05, 0) * 6)) * 1.6;
        out += (frac + ledge) * Math.sin(Math.PI * Math.min(1, t * 1.1));
        y += (fbm(s * 0.21 + 7, y * 0.05) - 0.5) * 3 * (1 - t);
        // the bake carves its own (smooth) cliff ~6 m out: stay in front of it so it never shows through
        out = Math.max(out, 1.5 + 3 * Math.min(1, t * 3));
        b = 1;
      }
      const fx = x0 + nx * out, fz = z0 + nz * out;
      if (k > 2) y = Math.max(y, heightAt(fx, fz) + 0.4);
      pos.push(fx, y, fz);
      vv.push(v);
      band.push(b);
    }
  }
  const R = ROWS + 1;
  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    if (!keep[i] || !keep[j]) continue;
    for (let k = 0; k < ROWS; k++) {
      const a = i * R + k, b2 = j * R + k;
      if (sgn > 0) idx.push(a, a + 1, b2, b2, a + 1, b2 + 1); else idx.push(a, b2, a + 1, b2, b2 + 1, a + 1);
    }
  }
  // the top of the walls (a walkway ring) so the parapet doesn't look paper-thin
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aV', new THREE.Float32BufferAttribute(vv, 1));
  g.setAttribute('aBand', new THREE.Float32BufferAttribute(band, 1));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.93, metalness: 0, flatShading: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uLamps = shared.uAcroGlow;
    sh.uniforms.uTop = { value: top };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aV; attribute float aBand; varying float vV; varying float vBand; varying vec3 vRW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvV = aV; vBand = aBand; vRW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vV; varying float vBand; varying vec3 vRW; uniform float uLamps; uniform float uTop;
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
        float fb(vec2 p){ return n2(p) * 0.55 + n2(p * 2.1 + 3.7) * 0.28 + n2(p * 4.5 + 9.2) * 0.17; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          // horizontal coordinate around the rock, so streaks run vertically on every side
          vec2 hz = vec2(vRW.x + vRW.z, vRW.y);
          // ---- walls: pale ashlar in courses, blocks staggered
          float course = floor(vRW.y / 0.95);
          float joint = smoothstep(0.06, 0.0, abs(fract(vRW.y / 0.95) - 0.5) - 0.44)
                      + smoothstep(0.05, 0.0, abs(fract((vRW.x + vRW.z) / 1.7 + course * 0.5) - 0.5) - 0.46);
          vec3 wall = vec3(0.84, 0.77, 0.64) * (0.9 + 0.12 * h2(vec2(course, floor((vRW.x + vRW.z) / 1.7 + course * 0.5))));
          wall *= 1.0 - 0.3 * clamp(joint, 0.0, 1.0);
          // ---- limestone: grey-ochre, layered, with dark weathering streaks running down from ledges
          float layer = fb(vec2(hz.x * 0.02, vRW.y * 0.22));
          vec3 lime = mix(vec3(0.62, 0.53, 0.41), vec3(0.80, 0.73, 0.61), layer);
          lime = mix(lime, vec3(0.62, 0.60, 0.56), smoothstep(0.55, 0.8, fb(hz * vec2(0.08, 0.02))) * 0.6); // grey patches
          float streak = smoothstep(0.55, 0.85, fb(vec2(hz.x * 0.35, vRW.y * 0.012)));
          lime *= 1.0 - 0.38 * streak;
          lime = mix(lime, vec3(0.55, 0.50, 0.42), smoothstep(0.62, 0.9, fb(hz * 0.9)) * 0.45); // pitting
          // a little green where the face lies back (ledges) and towards the foot
          vec3 nW = normalize(cross(dFdx(vRW), dFdy(vRW)));
          float ledge = smoothstep(0.35, 0.75, nW.y);
          lime = mix(lime, vec3(0.52, 0.56, 0.36), ledge * 0.55 + smoothstep(0.75, 1.0, vV) * 0.35);
          // crevices: faces turned away from the outward direction sit in shadow
          diffuseColor.rgb = mix(wall, lime, vBand);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          // floodlights at the foot light the whole face, a little less on the parapet and where it meets the slope
          float glow = (1.0 - 0.35 * smoothstep(0.1, 0.0, vV)) * (1.0 - smoothstep(0.82, 1.0, vV));
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.68, 0.36) * glow * uLamps * 0.75;
        }`);
  };
  const mesh = new THREE.Mesh(flat, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = 'acropolis-rock';
  return mesh;
}
