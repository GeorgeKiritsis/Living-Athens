import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Procedural low-poly vehicles, all built along +x (length), y up. White base so instance colours tint them. */
const clean = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
const shade = (g: THREE.BufferGeometry, k: number) => {
  const n = g.attributes.position.count, c = new Float32Array(n * 3).fill(k);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
};

export function aircraftGeometry() {
  const body = new THREE.CylinderGeometry(1.9, 1.9, 38, 10).rotateZ(Math.PI / 2);
  const nose = new THREE.SphereGeometry(1.9, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(-Math.PI / 2).translate(19, 0, 0);
  const wing = new THREE.BoxGeometry(6, 0.5, 35).translate(1, -0.6, 0);
  const tail = new THREE.BoxGeometry(4, 0.4, 12).translate(-16.5, 0.6, 0);
  const fin = new THREE.BoxGeometry(5, 7, 0.4).translate(-16.5, 4, 0);
  const engines = [-6.5, 6.5].map((z) => new THREE.CylinderGeometry(1.1, 1.1, 4.5, 8).rotateZ(Math.PI / 2).translate(3, -2, z));
  return mergeGeometries([
    shade(clean(body), 1), shade(clean(nose), 1), shade(clean(wing), 0.86), shade(clean(tail), 0.9), shade(clean(fin), 0.75),
    ...engines.map((e) => shade(clean(e), 0.55)),
  ])!;
}

export function busGeometry(len = 12) {
  const body = new THREE.BoxGeometry(len, 2.7, 2.5).translate(0, 1.75, 0);
  const glass = new THREE.BoxGeometry(len - 0.6, 0.9, 2.56).translate(0, 2.25, 0);
  const roof = new THREE.BoxGeometry(len * 0.5, 0.3, 1.6).translate(0, 3.25, 0);
  return mergeGeometries([shade(clean(body), 1), shade(clean(glass), 0.35), shade(clean(roof), 0.9)])!;
}

export function trainGeometry(cars: number, carLen: number) {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < cars; i++) {
    const x = (i - (cars - 1) / 2) * (carLen + 0.8);
    parts.push(shade(clean(new THREE.BoxGeometry(carLen, 3.0, 2.8).translate(x, 2.0, 0)), 1));
    parts.push(shade(clean(new THREE.BoxGeometry(carLen - 1, 0.8, 2.86).translate(x, 2.5, 0)), 0.4));
  }
  return mergeGeometries(parts)!;
}

/** Instanced batch of one vehicle model with per-instance colour. */
export class Batch {
  mesh: THREE.InstancedMesh;
  ids: string[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();

  constructor(geo: THREE.BufferGeometry, max: number, opts: { transparent?: boolean; opacity?: number; emissive?: number } = {}) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: !!opts.transparent, opacity: opts.opacity ?? 1, emissive: opts.emissive ?? 0x000000, depthWrite: !opts.transparent });
    // let the emissive glow take the instance colour (line colours stay recognisable at night)
    mat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= diffuseColor.rgb;'); };
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = !opts.transparent;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color());
  }

  begin() { this.mesh.count = 0; this.ids.length = 0; }

  /** heading: degrees clockwise from north; pitch in radians (nose up positive) */
  push(id: string, x: number, y: number, z: number, heading: number, scale: number, color: THREE.Color, pitch = 0, bank = 0) {
    const i = this.mesh.count;
    if (i >= this.mesh.instanceMatrix.count) return;
    // model faces +x; heading 0 = north = -z
    this.e.set(bank, -(heading - 90) * Math.PI / 180, pitch, 'YZX');
    this.q.setFromEuler(this.e);
    this.s.set(scale, scale, scale);
    this.m.compose(new THREE.Vector3(x, y, z), this.q, this.s);
    this.mesh.setMatrixAt(i, this.m);
    this.mesh.setColorAt(i, color);
    this.ids[i] = id;
    this.mesh.count = i + 1;
  }

  end() {
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
