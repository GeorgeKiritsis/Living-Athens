import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { skyAt, type SkyState, type Weather } from './sky.ts';
import { shared } from './uniforms.ts';

export interface View { target: [number, number, number]; dist: number; polar: number; azimuth: number }

/** Renderer, camera, lights, sky dome and the animation of camera moves. */
export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  sun = new THREE.DirectionalLight(0xffffff, 2);
  hemi = new THREE.HemisphereLight(0xbcd2ee, 0x8a7a66, 1);
  moonLight = new THREE.DirectionalLight(0x9fb4e6, 0);
  skyMat: THREE.ShaderMaterial;
  sky!: SkyState;
  weather: Weather = { cloud: 0.2, precip: 0 };
  timeOffset = 0; // ms added to now (tour / time preview)
  private fly: { from: View; to: View; t0: number; dur: number } | null = null;
  private tickers: ((dt: number, now: number) => void)[] = [];
  private last = performance.now();
  fps = 0;

  constructor(public canvas: HTMLCanvasElement, quality: 'high' | 'low') {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality === 'high', powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, quality === 'high' ? 2 : 1.25));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.camera = new THREE.PerspectiveCamera(38, 1, 4, 70000);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, screenSpacePanning: false, minDistance: 60, maxDistance: 16000, maxPolarAngle: 1.38, zoomToCursor: true });
    this.controls.addEventListener('start', () => (this.fly = null));

    this.scene.fog = new THREE.FogExp2(0xdde6ee, 0.00005);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.moonLight, this.moonLight.target);
    const s = this.sun.shadow;
    s.mapSize.set(4096, 4096);
    s.bias = -0.0004; s.normalBias = 0.6;
    Object.assign(s.camera, { left: -1500, right: 1500, top: 1500, bottom: -1500, near: 10, far: 12000 });
    this.sun.castShadow = true;

    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { uHor: { value: new THREE.Color() }, uZen: { value: new THREE.Color() }, uSun: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() }, uMoon: { value: new THREE.Vector3() }, uMoonK: { value: 0 }, uNight: { value: 0 } },
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vD; uniform vec3 uHor,uZen,uSun,uSunCol,uMoon; uniform float uMoonK,uNight;
        float h(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
        void main(){ vec3 d=normalize(vD); float y=max(d.y,0.); vec3 c=mix(uHor,uZen,1.-exp(-y*3.2));
          float s=max(dot(d,uSun),0.); c+=uSunCol*(pow(s,600.)*2.+pow(s,10.)*.06);
          float m=max(dot(d,uMoon),0.); c+=vec3(.8,.85,.95)*uMoonK*(smoothstep(.9996,.9998,m)*2.+pow(m,40.)*.05);
          vec3 q=floor(d*420.); float st=step(.9985,h(q))*uNight*smoothstep(.02,.2,d.y); c+=vec3(st);
          if(d.y<0.) c=uHor*.92;
          gl_FragColor=vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50000, 32, 16), this.skyMat);
    dome.frustumCulled = false; dome.renderOrder = -1;
    this.scene.add(dome);
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  onTick(f: (dt: number, now: number) => void) { this.tickers.push(f); }

  now() { return Date.now() + this.timeOffset; }

  updateSky() {
    const k = (this.sky = skyAt(this.now(), this.weather));
    this.sun.color.copy(k.sunCol);
    this.sun.intensity = 1.15;
    this.hemi.color.copy(k.skyCol).multiplyScalar(2.4);
    this.hemi.groundColor.copy(k.gndCol).multiplyScalar(2.4);
    this.moonLight.intensity = k.moon * 0.6;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(k.fog);
    fog.density = k.fogDensity;
    const u = this.skyMat.uniforms;
    u.uHor.value.copy(k.horizon); u.uZen.value.copy(k.zenith); u.uSun.value.copy(k.sunDir); u.uSunCol.value.copy(k.sunCol);
    u.uMoon.value.copy(k.moonDir); u.uMoonK.value = k.moon; u.uNight.value = k.night;
    shared.uLamps.value = k.lamps;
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

  flyTo(to: View, dur = 2600) { this.fly = { from: this.getView(), to, t0: performance.now(), dur }; }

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
    } else this.controls.update();
    // shadows follow the view: a 3 km box around the look-at point, snapped to texels to avoid shimmer
    const tgt = this.controls.target, dist = this.camera.position.distanceTo(tgt);
    const half = Math.min(3000, Math.max(500, dist * 0.9));
    const sc = this.sun.shadow.camera;
    if (sc.right !== half) { Object.assign(sc, { left: -half, right: half, top: half, bottom: -half }); sc.updateProjectionMatrix(); }
    const texel = (2 * half) / 4096, snap = (v: number) => Math.round(v / texel) * texel;
    this.sun.target.position.set(snap(tgt.x), tgt.y, snap(tgt.z));
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sky.sunDir, 5000);
    this.moonLight.target.position.copy(tgt);
    this.moonLight.position.copy(tgt).addScaledVector(this.sky.moonDir, 5000);
    for (const f of this.tickers) f(dt, now);
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.frame);
  };
}
