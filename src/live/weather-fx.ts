import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { shared } from '../engine/uniforms.ts';

const SPAN = 14000;

/** Cloud deck from Open-Meteo cloud cover, rain streaks where the RainViewer radar shows precipitation. */
export class WeatherFx {
  group = new THREE.Group();
  cloud = 0;
  /** 0..1 rain over the map from the radar tile, falls back to Open-Meteo precipitation */
  rain = 0;
  windX = 0; windZ = 0;
  radarGrid: Float32Array | null = null; // 32×32 intensity over the map
  private clouds: THREE.InstancedMesh;
  private cloudSeeds: { x: number; z: number; y: number; s: number; k: number }[] = [];
  private drops: THREE.LineSegments;
  private dropPos: Float32Array;
  private NDROPS = 9000;
  enabled = true;
  night = 0;

  constructor() {
    // ThreadAI's low-poly clouds: a row of flattened, flat-shaded puffs
    const puffs: THREE.BufferGeometry[] = [];
    const h = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    const n = 6;
    for (let k = 0; k < n; k++) {
      const r = 0.34 + h(k * 13) * 0.4;
      const g = new THREE.IcosahedronGeometry(1, 1);
      g.scale(r, r * 0.62, r).translate((k - n / 2) * 0.42 + h(k * 3) * 0.3, h(k * 7) * 0.22, (h(k * 5) - 0.5) * 0.7);
      g.deleteAttribute('uv');
      puffs.push(g);
    }
    const cg = mergeGeometries(puffs)!;
    const cm = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true, transparent: true, opacity: 0.94 });
    this.clouds = new THREE.InstancedMesh(cg, cm, 260);
    this.clouds.count = 0;
    this.clouds.frustumCulled = false;
    this.clouds.castShadow = true;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) this.cloudSeeds.push({ x: (rnd() - 0.5) * 2 * SPAN, z: (rnd() - 0.5) * 2 * SPAN, y: 1700 + rnd() * 700, s: 260 + rnd() * 420, k: rnd() });

    this.dropPos = new Float32Array(this.NDROPS * 6);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(this.dropPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.drops = new THREE.LineSegments(dg, new THREE.LineBasicMaterial({ color: 0xbfd0e0, transparent: true, opacity: 0.5, fog: true }));
    this.drops.frustumCulled = false;
    this.drops.visible = false;
    this.group.add(this.clouds, this.drops);
  }

  setWeather(cloud: number, precip: number, windMps: number, windDirDeg: number) {
    this.cloud = cloud;
    // wind direction is where it comes FROM; clouds move the other way
    const a = ((windDirDeg + 180) * Math.PI) / 180;
    this.windX = Math.sin(a) * windMps; this.windZ = -Math.cos(a) * windMps;
    if (!this.radarGrid) this.rain = Math.min(1, precip / 4);
  }

  /** Decode the radar PNG (colour scheme with transparency) into an intensity grid over the map. */
  async setRadar(url: string, bbox: [number, number, number, number], toLatLon: (x: number, z: number) => [number, number]) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, cv.width, cv.height).data;
    const N = 32, grid = new Float32Array(N * N);
    const [w, s, e, n] = bbox;
    const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
    let sum = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      // grid cell centre in map metres → lat/lon via the inverse used by the caller
      const x = -SPAN + ((i + 0.5) / N) * 2 * SPAN, z = -SPAN + ((j + 0.5) / N) * 2 * SPAN;
      const [lat, lon] = toLatLon(x, z);
      const u = (lon - w) / (e - w), v = (merc(n) - merc(lat)) / (merc(n) - merc(s));
      const ix = Math.floor(u * cv.width), iy = Math.floor(v * cv.height);
      if (ix < 0 || iy < 0 || ix >= cv.width || iy >= cv.height) continue;
      const a = px[(iy * cv.width + ix) * 4 + 3] / 255;
      grid[j * N + i] = a;
      sum += a;
    }
    this.radarGrid = grid;
    this.rain = Math.min(1, (sum / (N * N)) * 2.5);
  }

  private rainAt(x: number, z: number) {
    if (!this.radarGrid) return this.rain;
    const N = 32, i = Math.floor(((x + SPAN) / (2 * SPAN)) * N), j = Math.floor(((z + SPAN) / (2 * SPAN)) * N);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    return this.radarGrid[j * N + i];
  }

  tick(dt: number, camTarget: THREE.Vector3, sunCol: THREE.Color) {
    this.group.visible = this.enabled;
    if (!this.enabled) return;
    // clouds: show as many as the cover asks for, drifting with the wind and wrapping around the map
    const want = Math.round(this.cloud * this.cloud * 220 + (this.rain > 0.05 ? 40 : 0));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const tt = shared.uTime.value;
    let c = 0;
    for (const cs of this.cloudSeeds) {
      if (c >= want) break;
      const x = wrap(cs.x + this.windX * tt * 1.0), z = wrap(cs.z + this.windZ * tt * 1.0);
      v.set(x, cs.y, z);
      sc.set(cs.s * (1.2 + cs.k), cs.s * (1 + this.rain * 0.4), cs.s);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), cs.k * 6.28);
      m.compose(v, q, sc);
      this.clouds.setMatrixAt(c++, m);
    }
    this.clouds.count = c;
    this.clouds.instanceMatrix.needsUpdate = true;
    const mat = this.clouds.material as THREE.MeshStandardMaterial;
    // white by day, slate at night, greyer under rain
    mat.color.set('#ffffff').lerp(new THREE.Color('#8a949e'), this.rain * 0.6).lerp(new THREE.Color('#2c3a55'), this.night);

    // rain: streaks in a box around what the camera looks at, only where the radar has echoes
    const rainy = this.rain > 0.02;
    this.drops.visible = rainy;
    if (!rainy) return;
    const P = this.dropPos, box = 1800, fall = 9 * dt * 60;
    for (let i = 0; i < this.NDROPS; i++) {
      const o = i * 6;
      let x = P[o], y = P[o + 1], z = P[o + 2];
      y -= fall * (0.8 + (i % 7) * 0.05);
      if (y < camTarget.y - 50 || Math.abs(x - camTarget.x) > box || Math.abs(z - camTarget.z) > box || P[o + 4] === 0) {
        x = camTarget.x + (Math.random() - 0.5) * 2 * box;
        z = camTarget.z + (Math.random() - 0.5) * 2 * box;
        y = camTarget.y + 200 + Math.random() * 900;
        if (Math.random() > this.rainAt(x, z) * 1.4 + 0.05) y = -1e5; // no echo here: park it out of sight
      }
      P[o] = x; P[o + 1] = y; P[o + 2] = z;
      P[o + 3] = x - this.windX * 0.6; P[o + 4] = y + 14; P[o + 5] = z - this.windZ * 0.6;
    }
    this.drops.geometry.attributes.position.needsUpdate = true;
  }
}

const wrap = (v: number) => ((((v + SPAN) % (2 * SPAN)) + 2 * SPAN) % (2 * SPAN)) - SPAN;
