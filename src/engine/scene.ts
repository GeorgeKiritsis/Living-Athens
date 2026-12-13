import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { skyAt, type SkyState, type Weather } from './sky.ts';
import { shared } from './uniforms.ts';

export interface View { target: [number, number, number]; dist: number; polar: number; azimuth: number }

/**
 * Renderer, camera, light and post-processing. The look (neutral tone mapping, bright hemisphere fill, warm sun,
 * ambient occlusion by day and bloom by night, sky gradient, linear fog) follows ThreadAI's landing city;
 * the sun itself sits where the real sun is.
 */
const C = {
  skyDay: ['#6F93B4', '#B9CAD3', '#E2E4DF'], skyNight: ['#030814', '#0B1A33', '#2A3550'],
  fog: '#D9DAD2', fogN: '#0F1B2E',
  hemiSky: '#ffffff', hemiSkyN: '#6f86bf', hemiGround: '#cfc4b0', hemiGroundN: '#0a1120',
  sun: '#ffecd2', sunN: '#9db4ff',
};

export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  /** drawn after ambient occlusion so AO never smears small bright things (nav lights) */
  overlay = new THREE.Scene();
  /** the metro below the streets: rendered on its own, then shown through a frosted, blurred ground */
  underground = new THREE.Scene();
  xray = 1;
  private underRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  private frost: ShaderPass | null = null;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  sun = new THREE.DirectionalLight(C.sun, 2.8);
  hemi = new THREE.HemisphereLight(C.hemiSky, C.hemiGround, 1.8);
  sky!: SkyState;
  /** 0 = day, 1 = night (from the sun's altitude) */
  night = 0;
  weather: Weather = { cloud: 0.2, precip: 0 };
  timeOffset = 0; // ms added to now (tour / time preview)
  high: boolean;
  private composer: EffectComposer | null = null;
  private ao: GTAOPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private skyCanvas = document.createElement('canvas');
  private skyTex: THREE.CanvasTexture;
  private stars: THREE.Points;
  private fly: { from: View; to: View; t0: number; dur: number } | null = null;
  private tickers: ((dt: number, now: number) => void)[] = [];
  private last = performance.now();
  private frames = 0;
  private slow = 0;
  private ratio: number;
  fps = 0;

  constructor(public canvas: HTMLCanvasElement, quality: 'high' | 'low') {
    this.high = quality === 'high';
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
    this.ratio = Math.min(devicePixelRatio, this.high ? 1.5 : 1);
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = this.high;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // the city never moves: the shadow map is refreshed every few frames instead of every frame
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    this.camera = new THREE.PerspectiveCamera(30, 1, 10, 60000);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.07, rotateSpeed: 0.5, screenSpacePanning: false, minDistance: 80, maxDistance: 6500, maxPolarAngle: Math.PI / 2 - 0.1, zoomToCursor: true });
    this.controls.addEventListener('start', () => { this.fly = null; this.spin = null; this.onUserMove?.(); });

    // sky: a vertical gradient, blue overhead to a pale horizon, deepening to navy at night
    this.skyCanvas.width = 2; this.skyCanvas.height = 512;
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = this.skyTex;
    this.scene.fog = new THREE.Fog(C.fog, 2000, 4600);

    this.scene.add(this.hemi, this.sun, this.sun.target);
    if (this.high) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(4096, 4096);
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.6;
      Object.assign(this.sun.shadow.camera, { left: -1600, right: 1600, top: 1600, bottom: -1600, near: 10, far: 9000 });
    }
    this.stars = makeStars();
    this.scene.add(this.stars);

    if (this.high) {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, stencilBuffer: true });
      rt.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type);
      rt.depthTexture.format = THREE.DepthStencilFormat;
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.ao = new GTAOPass(this.scene, this.camera, 1, 1);
      this.ao.updateGtaoMaterial({ radius: 14, distanceExponent: 1.4, thickness: 6, scale: 1.2, samples: 8 });
      this.ao.blendIntensity = 0.8;
      this.composer.addPass(this.ao);
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0, 0.3, 0.92);
      this.bloom.enabled = false;
      this.composer.addPass(this.bloom);
      this.frost = new ShaderPass(FROST);
      this.frost.uniforms.tUnder.value = this.underRT.texture;
      this.composer.addPass(this.frost);
      const marks = new RenderPass(this.overlay, this.camera);
      marks.clear = false;
      this.composer.addPass(marks);
      this.composer.addPass(new OutputPass());
    }
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    // a third of the resolution: the upscale itself is part of the blur
    const pr = this.renderer.getPixelRatio();
    this.underRT.setSize(Math.max(1, Math.round((w * pr) / 3)), Math.max(1, Math.round((h * pr) / 3)));
    this.frost?.uniforms.uTexel.value.set(1 / this.underRT.width, 1 / this.underRT.height);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1 ? 48 : 30;
    this.camera.updateProjectionMatrix();
  }

  onTick(f: (dt: number, now: number) => void) { this.tickers.push(f); }

  now() { return Date.now() + this.timeOffset; }

  private drawSky(n: number, warm: THREE.Color) {
    const g = this.skyCanvas.getContext('2d')!, grad = g.createLinearGradient(0, 0, 0, 512), c = new THREE.Color();
    [0, 0.6, 1].forEach((stop, i) => {
      c.set(C.skyDay[i]).lerp(new THREE.Color(C.skyNight[i]), n);
      // the horizon picks up the colour of a low sun at dawn and dusk
      if (i === 2) c.lerp(warm, this.twilight * 0.45);
      grad.addColorStop(stop, '#' + c.getHexString());
    });
    g.fillStyle = grad;
    g.fillRect(0, 0, 2, 512);
    this.skyTex.needsUpdate = true;
  }

  private twilight = 0;

  updateSky() {
    const k = (this.sky = skyAt(this.now(), this.weather));
    const n = THREE.MathUtils.smoothstep(-k.sunAlt, -6, 8); // 0 with the sun above 6°, 1 once it is 8° below
    this.night = n;
    this.twilight = Math.max(0, 1 - Math.abs(k.sunAlt - 1) / 9) * (1 - n * 0.6);
    const overcast = THREE.MathUtils.smoothstep(this.weather.cloud, 0.55, 1);
    const warm = new THREE.Color(1.0, 0.62, 0.38);
    this.drawSky(n, warm);
    (this.scene.fog as THREE.Fog).color.set(C.fog).lerp(new THREE.Color(C.fogN), n).lerp(new THREE.Color('#b9c2cc'), overcast * (1 - n) * 0.6);
    this.hemi.intensity = THREE.MathUtils.lerp(1.8, 0.32, n) * (1 - overcast * 0.15);
    this.hemi.color.set(C.hemiSky).lerp(new THREE.Color(C.hemiSkyN), n);
    this.hemi.groundColor.set(C.hemiGround).lerp(new THREE.Color(C.hemiGroundN), n);
    this.sun.intensity = THREE.MathUtils.lerp(2.8, 0.38, n) * (1 - overcast * 0.7);
    this.sun.color.set(C.sun).lerp(warm, this.twilight * 0.7).lerp(new THREE.Color(C.sunN), n);
    // by night the "sun" light is the moon, from where the moon is (or overhead-ish if it's down)
    this.sunDir.copy(n > 0.5 ? (k.moonDir.y > 0.15 ? k.moonDir : new THREE.Vector3(-0.3, 0.8, 0.4).normalize()) : k.sunDir);
    const lit = THREE.MathUtils.smoothstep(n, 0.25, 1);
    shared.uLamps.value = lit;
    (this.stars.material as THREE.PointsMaterial).opacity = lit;
    this.stars.visible = lit > 0.01;
    if (this.bloom) { this.bloom.strength = 0.5 * lit; this.bloom.enabled = lit > 0.01; }
    if (this.ao) this.ao.enabled = n < 0.6 && (this.quality === 'auto' || this.quality === 'high'); // AO hardly reads at night
    this.renderer.shadowMap.needsUpdate = true;
  }

  sunDir = new THREE.Vector3(0.4, 0.7, 0.3);
  /** keep the fog at least this far out (long shots, e.g. following a plane towards the city) */
  fogMin = 0;
  onUserMove?: () => void;
  /** ground height, set once the terrain loads; the camera never goes below it */
  groundAt: (x: number, z: number) => number = () => 0;
  /** the camera's look-at point stays over the map, the camera itself within a ring around it */
  bounds = { target: 5200, camera: 9500 };
  /** scripted shots (video) may leave the bounds */
  unbounded = false;

  private clampCamera() {
    const c = this.controls, tg = c.target, cam = this.camera.position, b = this.bounds;
    const before = tg.clone();
    tg.x = THREE.MathUtils.clamp(tg.x, -b.target, b.target);
    tg.z = THREE.MathUtils.clamp(tg.z, -b.target, b.target);
    cam.add(tg.clone().sub(before));
    const r = Math.hypot(cam.x, cam.z);
    if (r > b.camera) { const k = b.camera / r; const dx = cam.x * k - cam.x, dz = cam.z * k - cam.z; cam.x += dx; cam.z += dz; }
    const floor = this.groundAt(cam.x, cam.z) + 25;
    if (cam.y < floor) cam.y = floor;
    tg.y = Math.max(tg.y, this.groundAt(tg.x, tg.z) - 5);
  }

  getView(): View {
    const c = this.controls, off = this.camera.position.clone().sub(c.target), sph = new THREE.Spherical().setFromVector3(off);
    return { target: c.target.toArray() as [number, number, number], dist: sph.radius, polar: sph.phi, azimuth: sph.theta };
  }

  setView(v: View) {
    this.controls.target.set(...v.target);
    this.camera.position.setFromSpherical(new THREE.Spherical(v.dist, v.polar, v.azimuth)).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
  }

  /** after arriving, optionally circle the target once, slowly (a "spectate" turn) */
  private spin: { left: number } | null = null;
  flyTo(to: View, dur = 2600, orbit = false) {
    this.fly = { from: this.getView(), to, t0: performance.now(), dur };
    this.spin = orbit ? { left: Math.PI * 2 } : null;
  }
  stopOrbit() { this.spin = null; }
  /** ambient mode: a slow endless turn around the view */
  ambient = false;
  quality: 'auto' | 'high' | 'medium' | 'low' | 'lightest' = 'auto';
  setQuality(q: Engine['quality']) {
    this.quality = q;
    const pr = { auto: this.high ? 1.5 : 1, high: 1.75, medium: 1.1, low: 0.85, lightest: 0.65 }[q];
    this.ratio = Math.min(devicePixelRatio, pr);
    this.renderer.setPixelRatio(this.ratio);
    this.composer?.setPixelRatio(this.ratio);
    const heavy = q === 'auto' || q === 'high' || q === 'medium';
    this.sun.castShadow = this.high && heavy;
    if (this.ao) this.ao.enabled = heavy && q !== 'medium' && this.night < 0.6;
    this.resize();
    this.renderer.shadowMap.needsUpdate = true;
  }
  info() {
    const gl = this.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'WebGL';
    const c = this.renderer.domElement;
    return `${gpu} · ${this.quality} · ${c.width}×${c.height} · ${Math.round(this.fps)} fps`;
  }

  frame = () => {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.fps = this.fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05;
    shared.uTime.value = now / 1000;
    if (this.fly) {
      const f = this.fly, t = Math.min(1, (now - f.t0) / f.dur), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      let da = f.to.azimuth - f.from.azimuth;
      if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
      const lerp = (a: number, b: number) => a + (b - a) * e;
      const arc = Math.sin(Math.PI * e) * Math.min(f.from.dist, f.to.dist) * 0.35;
      this.setView({
        target: [0, 1, 2].map((i) => lerp(f.from.target[i], f.to.target[i])) as [number, number, number],
        dist: Math.exp(lerp(Math.log(f.from.dist), Math.log(f.to.dist))) + arc,
        polar: lerp(f.from.polar, f.to.polar), azimuth: f.from.azimuth + da * e,
      });
      if (t >= 1) this.fly = null;
    } else {
      if (this.ambient && !this.spin) {
        const v = this.getView();
        this.setView({ ...v, azimuth: v.azimuth + 0.025 * dt });
      }
      if (this.spin) {
        // one full turn in about 48 s, easing in and out
        const step = (Math.PI * 2 / 48) * dt * Math.min(1, this.spin.left / 0.6, (Math.PI * 2 - this.spin.left + 0.15) / 0.6);
        const v = this.getView();
        this.setView({ ...v, azimuth: v.azimuth + step });
        this.spin.left -= step;
        if (this.spin.left <= 0.002) this.spin = null;
      }
      this.controls.update();
      if (!this.unbounded) this.clampCamera();
    }

    // fog and shadows scale with how far out the camera is (ThreadAI's 2000..4600 m at an 1800 m view)
    const tgt = this.controls.target, dist = this.camera.position.distanceTo(tgt);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = Math.max(1400, dist * 1.1, this.fogMin);
    fog.far = fog.near + Math.max(2600, dist * 1.5);
    if (this.high) {
      const half = THREE.MathUtils.clamp(dist * 0.95, 500, 3200), sc = this.sun.shadow.camera;
      if (Math.abs(sc.right - half) > 1) { Object.assign(sc, { left: -half, right: half, top: half, bottom: -half }); sc.updateProjectionMatrix(); this.renderer.shadowMap.needsUpdate = true; }
      const texel = (2 * half) / 4096, snap = (v: number) => Math.round(v / texel) * texel;
      const tp = this.sun.target.position;
      if (Math.abs(tp.x - snap(tgt.x)) > texel * 8 || Math.abs(tp.z - snap(tgt.z)) > texel * 8) this.renderer.shadowMap.needsUpdate = true;
      tp.set(snap(tgt.x), tgt.y, snap(tgt.z));
      this.sun.position.copy(tp).addScaledVector(this.sunDir, 6000);
      // moving things (vehicles, clouds) cast shadows too, so refresh a few times a second
      if (++this.frames % 8 === 0) this.renderer.shadowMap.needsUpdate = true;
    }
    this.stars.position.copy(this.camera.position);
    for (const f of this.tickers) f(dt, now);

    // adaptive resolution: if frames stay slow, render fewer pixels rather than stutter
    this.slow = this.slow * 0.95 + (dt > 1 / 40 ? 1 : 0) * 0.05;
    if (this.slow > 0.6 && this.ratio > 0.7 && now > 8000) {
      this.ratio = Math.max(0.7, this.ratio - 0.15);
      this.renderer.setPixelRatio(this.ratio);
      this.composer?.setPixelRatio(this.ratio);
      this.resize();
      this.slow = 0;
    }
    if (this.composer) {
      const r = this.renderer, prev = r.getClearAlpha(), prevC = r.getClearColor(new THREE.Color());
      r.setRenderTarget(this.underRT);
      r.setClearColor(0x000000, 0);
      r.clear();
      if (this.xray > 0 && shared.uSceneDepth.value) r.render(this.underground, this.camera);
      r.setRenderTarget(null);
      r.setClearColor(prevC, prev);
      this.frost!.uniforms.uAmount.value = this.xray;
      const target = this.composer.readBuffer; // the main RenderPass draws here this frame
      this.composer.render();
      shared.uSceneDepth.value = target.depthTexture;
      shared.uDepthRes.value.set(this.underRT.width, this.underRT.height); // sampled from the smaller underground target
    }
    else {
      this.renderer.render(this.scene, this.camera);
      this.renderer.autoClear = false;
      this.renderer.render(this.underground, this.camera);
      this.renderer.autoClear = true;
      this.renderer.autoClear = false;
      this.renderer.render(this.overlay, this.camera);
      this.renderer.autoClear = true;
    }
    requestAnimationFrame(this.frame);
  };
}

function makeStars() {
  const p: number[] = [], c: number[] = [];
  const h = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  for (let i = 0; i < 1600; i++) {
    const a = h(i * 1.3) * Math.PI * 2, e = 0.08 + Math.pow(h(i * 2.7), 0.7) * 1.3;
    p.push(Math.cos(a) * Math.cos(e) * 40000, Math.sin(e) * 40000, Math.sin(a) * Math.cos(e) * 40000);
    const b = 0.4 + h(i * 3.9) * 0.6;
    c.push(b, b, b * (0.9 + h(i) * 0.2));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, fog: false, depthWrite: false }));
  m.visible = false;
  m.frustumCulled = false;
  return m;
}

/**
 * Frosted ground: around anything in the underground layer the picture is blurred (as if the ground were
 * frosted glass) and the blurred underground shows through it, a little darker at its edges.
 */
const FROST = {
  uniforms: { tDiffuse: { value: null }, tUnder: { value: null as THREE.Texture | null }, uTexel: { value: new THREE.Vector2(1, 1) }, uAmount: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse, tUnder; uniform vec2 uTexel; uniform float uAmount; varying vec2 vUv;
    vec4 blurUnder(vec2 uv, float r) {
      vec4 s = vec4(0.0); float w = 0.0;
      for (int i = -3; i <= 3; i++) for (int j = -3; j <= 3; j++) {
        float k = exp(-float(i * i + j * j) / 6.0);
        s += texture2D(tUnder, uv + vec2(float(i), float(j)) * uTexel * r) * k; w += k;
      }
      return s / w;
    }
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec4 near = blurUnder(vUv, 1.0);
      vec4 halo = blurUnder(vUv, 4.0);
      float frost = clamp(halo.a * 4.0, 0.0, 1.0) * uAmount;
      // blur the city picture itself inside the frosted halo
      vec2 px = uTexel / 3.0;
      vec3 soft = vec3(0.0);
      for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) soft += texture2D(tDiffuse, vUv + vec2(float(i), float(j)) * px * 4.0).rgb;
      soft /= 25.0;
      vec3 col = mix(base.rgb, soft * 0.86 + vec3(0.04, 0.05, 0.06), frost * 0.85);
      // the trains and tunnels themselves, glowing through
      col = mix(col, near.rgb / max(near.a, 1e-3), clamp(near.a, 0.0, 1.0) * 0.7 * uAmount);
      gl_FragColor = vec4(col, base.a);
    }`,
};
