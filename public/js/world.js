// Capa 3D: dos ciudades enfrentadas y la pista que las cruza. Casi todo se mueve en la GPU a partir de uDist.
import * as T from '../vendor/three.js';
import { distAt, speedAt, BEAT, DURATION, rng } from './sim.js';

const HALF = 5, SHIP_Y = 3.55, FAR = 260;
// Cada tramo cambia la pareja de colores: [suelo, techo]
const PALETTES = [['#ff1f63', '#12c8ff'], ['#ff6a13', '#7b4dff'], ['#ff1fc7', '#2bffc6'], ['#2456ff', '#ff2a4d']];

const COMMON = /* glsl */`
  precision highp float;
  uniform float uDist, uTime, uBeat, uBass; uniform vec2 uBend; uniform vec3 uA, uB;
`;
const PROJ = /* glsl */`
  vec4 proj(vec3 w){ float z = min(w.z, 0.); w.x += uBend.x*z*z; w.y = w.y*(1. + 4.5e-5*z*z) + uBend.y*z*z; return projectionMatrix * viewMatrix * vec4(w, 1.); }
`;

export const SHIPS = {                  // siluetas: vértices y caras de baja resolución
  dart: () => hull(1.15, 0.9, 0.34),
  manta: () => hull(1.75, 0.35, 0.24),
  fork: () => [...hull(0.55, 0.9, 0.3, -0.62), ...hull(0.55, 0.9, 0.3, 0.62)],
  shard: () => {
    const p = [[0, 0, -1.9], [0.75, 0, 0.2], [0, 0.55, 0.2], [-0.75, 0, 0.2], [0, -0.55, 0.2], [0, 0, 1]];
    return [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]].flatMap((f) => f.map((i) => p[i]));
  },
};
function hull(w, back, h, x = 0) {
  const n = [x, 0, -1.7], l = [x - w, -0.06, back], r = [x + w, -0.06, back], t = [x, h, 0.45], b = [x, -h * 0.6, 0.35], e = [x, 0.04, 0.75];
  return [n, l, t, n, t, r, l, e, t, e, r, t, n, b, l, n, r, b, l, b, e, r, e, b];
}

export class World {
  constructor(canvas, { reduced = false, level = 0 } = {}) {
    this.reduced = reduced;
    this.gl = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.gl.setClearColor(0x05020d, 1);
    this.gl.toneMapping = T.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.15;
    this.scene = new T.Scene();
    this.cam = new T.PerspectiveCamera(74, 1, 0.1, 700);
    this.U = { uDist: { value: 0 }, uTime: { value: 0 }, uBeat: { value: 0 }, uBass: { value: 0 }, uBend: { value: new T.Vector2() }, uA: { value: new T.Color() }, uB: { value: new T.Color() }, uPx: { value: 1 } };
    this.shake = 0; this.kick = 0; this.time = 0; this.tint = 0;
    this.#sky(); this.#decks(); this.#city(); this.#frames(); this.#streaks(); this.#orbs(); this.#gates(); this.#particles();
    this.ship = this.#ship(1); this.ghost = this.#ship(0.4); this.ghost.group.visible = false;
    this.composer = new T.EffectComposer(this.gl, new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType }));
    this.composer.addPass(new T.RenderPass(this.scene, this.cam));
    this.bloom = new T.UnrealBloomPass(new T.Vector2(4, 4), 0.42, 0.45, 0.5);
    this.composer.addPass(this.bloom); this.composer.addPass(new T.OutputPass());
    this.setLevel(level);
  }

  // ---------- calidad adaptable ----------
  setLevel(l) {
    this.level = Math.max(0, Math.min(4, l));
    this.dprMax = [2, 1.5, 1.15, 1, 0.7][this.level];
    this.bloom.enabled = this.level < 4;
    this.resize();
  }
  resize() {
    const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, this.dprMax);
    this.gl.setPixelRatio(dpr); this.gl.setSize(w, h, false);
    this.composer.setPixelRatio(dpr); this.composer.setSize(w, h);
    this.bloom.setSize(w * dpr * 0.5, h * dpr * 0.5);
    this.cam.aspect = w / h; this.U.uPx.value = h * dpr;
  }

  #mat(vs, fs, o = {}) {
    const { uniforms, ...rest } = o;
    return new T.ShaderMaterial({ uniforms: { ...this.U, ...uniforms }, vertexShader: COMMON + PROJ + vs, fragmentShader: COMMON + fs, ...rest });
  }
  #add(geo, mat, order = 0, Kind = T.Mesh) {
    const m = new Kind(geo, mat); m.frustumCulled = false; m.renderOrder = order; this.scene.add(m); return m;
  }
  #inst(base, n, attrs) {
    const g = new T.InstancedBufferGeometry(); g.index = base.index; g.instanceCount = n;
    for (const k of ['position', 'normal', 'uv']) if (base.attributes[k]) g.setAttribute(k, base.attributes[k]);
    for (const [k, size, arr] of attrs) g.setAttribute(k, new T.InstancedBufferAttribute(arr, size));
    return g;
  }

  // ---------- escenario ----------
  #sky() {
    this.#add(new T.PlaneGeometry(1100, 800), this.#mat(`varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix*viewMatrix*vec4(position.xy + uBend*${FAR * FAR}., -${FAR}., 1.); }`, `
      varying vec2 p;
      void main(){
        float r = length(p), h = exp(-abs(p.y)*.075);
        vec3 side = mix(uA, uB, smoothstep(-14., 14., p.y));
        vec3 c = side * h * .5 + vec3(.012,.004,.035);
        float R = 14.5 + uBass*2.5;
        float disc = smoothstep(R, R-1.2, r);
        float cut = smoothstep(.12, .3, abs(fract(p.y*.34 + uTime*.35) - .5) * 2. * (.45 + abs(p.y)*.06));
        c = mix(c, mix(side, vec3(1.), .35) * (1.15 + uBeat*.5), disc * cut);
        c += side * exp(-max(r-R, 0.)*.075) * (.5 + uBass*.6);
        gl_FragColor = vec4(c, 1.);
      }`, { depthWrite: false, depthTest: false }), -10);
  }
  #decks() {
    const g = new T.PlaneGeometry(170, FAR + 12, 6, 70);
    for (const s of [-1, 1]) this.#add(g, this.#mat(`varying vec2 w; void main(){ w = vec2(position.x, position.y - ${FAR / 2}.); gl_Position = proj(vec3(w.x, ${s * HALF}., w.y + 6.)); }`, `
      varying vec2 w;
      float ln(float c, float t){ float d = abs(fract(c - .5) - .5), f = fwidth(c); return smoothstep(t + f*1.2, t, d) * min(1., .16/(f + .02)); }
      void main(){
        float d = uDist - w.y, z = max(0., -w.y), fog = exp(-z*.0105), ax = abs(w.x);
        vec3 col = ${s < 0 ? 'uA' : 'uB'};
        float road = step(ax, 4.6);
        float grid = max(ln(w.x/6., .012), ln(d/6., .02)) * (1. - road) * .55;
        float edge = exp(-abs(ax - 4.6)*5.) * 1.7;
        float dash = smoothstep(.12, .05, abs(ax - 1.6)) * step(.45, fract(d/9.)) * .8;
        float wave = exp(-abs(fract(d/64. - uTime*.9) - .5)*26.) * road * .55;
        vec3 c = col * (grid*(.6 + uBeat*.9) + edge*(.8 + uBeat*.7) + dash + wave);
        c += col * road * .045 + vec3(.01,.005,.025);
        c = mix(col * .22, c, fog);
        gl_FragColor = vec4(c, 1.);
      }`, { side: T.DoubleSide }), -5);
  }
  #city() {
    const N = 300, r = rng(77), a = new Float32Array(N * 4), b = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      const s = i % 2 ? 1 : -1, lr = r() < 0.5 ? -1 : 1, near = r() < 0.45, w = 2 + r() * 3.5;
      a.set([lr * (near ? 7.6 + w / 2 + r() * 2 : 13 + r() * 42), r() * FAR, s, r()], i * 4);
      b.set([w, near ? 1.2 + r() * 2.6 : 1.5 + r() * 3, 2.5 + r() * 6, r()], i * 4);
    }
    const box = new T.BoxGeometry(1, 1, 1);
    this.#add(this.#inst(box, N, [['aP', 4, a], ['aS', 4, b]]), this.#mat(`
      attribute vec4 aP, aS; varying vec3 q, n; varying vec4 k; varying float vz;
      void main(){
        float z = 12. - mod(aP.y - uDist, ${FAR}.);
        vec3 l = vec3(position.xy, position.z); float up = l.y + .5;
        q = vec3(l.x*aS.x, up*aS.y, l.z*aS.z); n = normal; k = vec4(aP.zw, aS.y, aS.w); vz = -z;
        gl_Position = proj(vec3(aP.x + q.x, aP.z*(${HALF}. - q.y), z + q.z));
      }`, `
      varying vec3 q, n; varying vec4 k; varying float vz;
      float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1)))*43758.5453); }
      void main(){
        vec3 col = k.x < 0. ? uA : uB, alt = k.x < 0. ? uB : uA;
        float across = abs(n.x) > .5 ? q.z : q.x;
        vec2 g = vec2(across*2.2, q.y*2.6), id = floor(g), f = fract(g);
        float on = step(.62, h(id + k.y*91.));
        float win = on * step(.2, f.x)*step(f.x, .8)*step(.3, f.y)*step(f.y, .72) * (1. - step(.5, abs(n.y)));
        vec3 wc = mix(col, h(id*1.7 + k.w) > .8 ? vec3(1.,.85,.6) : alt, step(.75, h(id + 3.)));
        float top = smoothstep(.22, 0., k.z - q.y) * 1.6;
        float sign = step(.8, k.y) * step(abs(across), .22) * step(.8, q.y) * (.7 + uBeat);
        vec3 c = vec3(.012,.006,.03) + col*.05*(1. - q.y/k.z);
        c += wc*win*.85 + col*top + alt*sign*1.5;
        gl_FragColor = vec4(mix(col*.22, c, exp(-max(vz,0.)*.0115)), 1.);
      }`, { side: T.DoubleSide }), -4);
  }
  #frames() {                            // un marco hexagonal por compás, clavado al ritmo
    const d = new Float32Array(16); for (let i = 0; i < 16; i++) d[i] = distAt((i + 1) * 4 * BEAT);
    const ring = new T.RingGeometry(10.4, 10.9, 6, 1);
    this.#add(this.#inst(ring, 16, [['aD', 1, d]]), this.#mat(`
      attribute float aD; varying float z, y;
      void main(){ z = uDist - aD; y = position.y; gl_Position = z > 7. ? vec4(2.,2.,2.,1.) : proj(vec3(position.x, position.y*.86, z)); }`, `
      varying float z, y;
      void main(){ vec3 c = mix(uA, uB, smoothstep(-6., 6., y)); gl_FragColor = vec4(c*(1.1 + 1.6*exp(z*.03) + uBeat)*exp(z*.008), 1.); }`,
      { side: T.DoubleSide, transparent: true, blending: T.AdditiveBlending, depthWrite: false }), 1);
  }
  #streaks() {
    const N = 170, r = rng(9), a = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) { const g = r() * 6.283, R = 5.6 + r() * 9; a.set([Math.cos(g) * R, Math.sin(g) * Math.min(R, 4.7), r() * 200, r()], i * 4); }
    this.uStretch = { value: 1 };
    this.#add(this.#inst(new T.BoxGeometry(0.045, 0.045, 1), N, [['aP', 4, a]]), this.#mat(`
      attribute vec4 aP; varying float s, y; uniform float uStretch;
      void main(){ float z = 8. - mod(aP.z - uDist*(1.25 + aP.w*.5), 200.); s = exp(z*.012); y = aP.y; gl_Position = proj(vec3(aP.xy + position.xy, z + position.z*uStretch*(2. + aP.w*5.))); }`, `
      varying float s, y; void main(){ gl_FragColor = vec4(mix(mix(uA, uB, step(0., y)), vec3(1.), .45)*s*.9, 1.); }`,
      { uniforms: { uStretch: this.uStretch }, transparent: true, blending: T.AdditiveBlending, depthWrite: false }), 2);
  }

  // ---------- pista ----------
  #orbs() {
    this.orbA = new Float32Array(64 * 3);
    const g = this.#inst(new T.OctahedronGeometry(0.62), 64, [['aO', 3, this.orbA]]);
    this.orbs = this.#add(g, this.#mat(`
      attribute vec3 aO; varying vec3 n; varying float z;
      void main(){
        z = uDist - aO.x; float a = uTime*4. + aO.x; mat2 m = mat2(cos(a), -sin(a), sin(a), cos(a));
        vec3 p = position*(1. + uBeat*.25); p.xz = m*p.xz; n = normal; n.xz = m*n.xz;
        gl_Position = aO.z > .5 || z > 6. ? vec4(2.,2.,2.,1.) : proj(vec3(p.x, p.y + aO.y*${SHIP_Y}, p.z + z));
      }`, `varying vec3 n; varying float z; void main(){ gl_FragColor = vec4(vec3(1.,.93,.25)*(.5 + 1.5*abs(n.z))*exp(min(z,0.)*.006), 1.); }`), 3);
  }
  #gates() {
    this.gateA = new Float32Array(80 * 2);
    const box = new T.BoxGeometry(9, 3.5, 2.2); box.translate(0, 0, -1.1);
    this.gates = this.#add(this.#inst(box, 80, [['aG', 2, this.gateA]]), this.#mat(`
      attribute vec2 aG; varying vec3 q, n; varying float z, s;
      void main(){ z = uDist - aG.x; s = aG.y; q = position; n = normal; gl_Position = z > 6. ? vec4(2.,2.,2.,1.) : proj(vec3(position.x, s*3.25 + position.y, position.z + z)); }`, `
      varying vec3 q, n; varying float z, s;
      void main(){
        vec3 col = s < 0. ? uA : uB;
        vec2 e = abs(n.z) > .5 ? vec2(4.5 - abs(q.x), 1.75 - abs(q.y)) : abs(n.y) > .5 ? vec2(4.5 - abs(q.x), 1.1 - abs(q.z + 1.1)) : vec2(1.1 - abs(q.z + 1.1), 1.75 - abs(q.y));
        float m = min(e.x, e.y), fw = fwidth(m), near = exp(z*.022);
        float edge = smoothstep(.15 + fw, .15 - fw*.5, m) + exp(-m*3.4)*.55;
        float stripe = step(.5, fract((q.x + q.y*s)*.42 - uTime*.6)) * step(.42, m);
        float front = step(.5, abs(n.z));
        vec3 c = col*edge*(1.1 + near*1.5) + mix(col, vec3(1.), .12)*stripe*front*(.22 + near*.5) + col*.05;
        float a = clamp(edge + .4 + stripe*front*.28, 0., 1.) * smoothstep(-${FAR}., -150., z);
        gl_FragColor = vec4(c, a);
      }`, { transparent: true, depthWrite: false }), 4);
  }
  #particles() {
    const N = this.pn = 700, g = new T.BufferGeometry();
    this.pi = 0;
    this.pa = { position: [3], aV: [3], aC: [3], aL: [2] };
    for (const [k, v] of Object.entries(this.pa)) { const at = new T.BufferAttribute(new Float32Array(N * v[0]), v[0]); at.setUsage(T.DynamicDrawUsage); g.setAttribute(k, at); this.pa[k] = at; }
    this.pa.aL.array.fill(-99);
    this.#add(g, this.#mat(`
      attribute vec3 aV, aC; attribute vec2 aL; varying vec3 c; uniform float uPx;
      void main(){
        float a = (uTime - aL.x)/max(aL.y, .001);
        if (a < 0. || a > 1.) { gl_Position = vec4(2.,2.,2.,1.); gl_PointSize = 0.; return; }
        float s = (uTime - aL.x); vec4 mv = viewMatrix*vec4(position + aV*s/(1. + s*1.6), 1.);
        c = aC*(1. - a)*(1. - a)*2.2; gl_Position = projectionMatrix*mv; gl_PointSize = clamp(uPx*.17*(1. - a*.6)/max(-mv.z, .5), 1., 60.);
      }`, `varying vec3 c; void main(){ float r = length(gl_PointCoord - .5)*2.; gl_FragColor = vec4(c*max(0., 1. - r)*(1. - r*.4), 1.); }`,
      { transparent: true, blending: T.AdditiveBlending, depthWrite: false }), 6, T.Points);
  }
  burst(x, y, z, n, color, speed, life, dirY = 0, fwd = 0) {
    const c = new T.Color(color), A = this.pa;
    for (let k = 0; k < n; k++) {
      const i = this.pi = (this.pi + 1) % this.pn, a = Math.random() * 6.283, b = Math.acos(2 * Math.random() - 1), s = speed * (0.25 + Math.random());
      A.position.setXYZ(i, x, y, z);
      A.aV.setXYZ(i, Math.sin(b) * Math.cos(a) * s, Math.cos(b) * s + dirY, Math.sin(b) * Math.sin(a) * s + fwd);
      const w = Math.random() * 0.5; A.aC.setXYZ(i, c.r + w, c.g + w, c.b + w);
      A.aL.setXY(i, this.time, life * (0.4 + Math.random() * 0.6));
    }
    for (const at of Object.values(A)) at.needsUpdate = true;
  }

  // ---------- nave ----------
  #ship(alpha) {
    const u = { uC: { value: new T.Color('#f4ff3a') }, uC2: { value: new T.Color('#ff1f63') }, uAl: { value: alpha } };
    const group = new T.Group(); group.frustumCulled = false; this.scene.add(group);
    const mesh = new T.Mesh(new T.BufferGeometry(), new T.ShaderMaterial({ uniforms: { ...this.U, ...u }, transparent: alpha < 1, side: T.DoubleSide,
      vertexShader: COMMON + `attribute vec3 bary; varying vec3 b, v; void main(){ b = bary; vec4 m = modelViewMatrix*vec4(position,1.); v = m.xyz; gl_Position = projectionMatrix*m; }`,
      fragmentShader: COMMON + `uniform vec3 uC, uC2; uniform float uAl; varying vec3 b, v;
        void main(){
          vec3 n = normalize(cross(dFdx(v), dFdy(v))); float f = pow(1. - abs(dot(n, normalize(v))), 2.);
          vec3 w = fwidth(b); vec3 s = smoothstep(w*.6, w*2.2, b); float e = 1. - min(min(s.x, s.y), s.z);
          vec3 c = uC*.16 + uC2*f*.8 + uC*max(0., n.y)*.35 + mix(uC, vec3(1.), .3)*e*1.7;
          gl_FragColor = vec4(c, uAl);
        }` }));
    mesh.frustumCulled = false; mesh.renderOrder = 5; group.add(mesh);
    // Estela: cinta en cruz que recuerda por dónde pasó la nave.
    const S = 26, tg = new T.BufferGeometry(), idx = [], along = new Float32Array(S * 4), edge = new Float32Array(S * 4);
    for (let i = 0; i < S; i++) for (let j = 0; j < 4; j++) { along[i * 4 + j] = i / (S - 1); edge[i * 4 + j] = j % 2 ? 1 : -1; }
    for (let i = 0; i < S - 1; i++) for (const j of [0, 2]) { const p = i * 4 + j; idx.push(p, p + 1, p + 4, p + 1, p + 5, p + 4); }
    const pos = new T.BufferAttribute(new Float32Array(S * 12), 3); pos.setUsage(T.DynamicDrawUsage);
    tg.setAttribute('position', pos); tg.setAttribute('al', new T.BufferAttribute(along, 1)); tg.setAttribute('ed', new T.BufferAttribute(edge, 1)); tg.setIndex(idx);
    const trail = new T.Mesh(tg, new T.ShaderMaterial({ uniforms: u, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide,
      vertexShader: `attribute float al, ed; varying float a, e; void main(){ a = al; e = ed; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.); }`,
      fragmentShader: `precision highp float; uniform vec3 uC, uC2; uniform float uAl; varying float a, e; void main(){ float k = 1. - abs(e); vec3 c = mix(uC, uC2, min(1., a*1.6)); gl_FragColor = vec4((c*k + vec3(1.)*pow(k, 6.)*(1.-a)*.8)*pow(1. - a, 1.5)*1.5*uAl, 1.); }` }));
    trail.frustumCulled = false; trail.renderOrder = 5; this.scene.add(trail);
    return { group, mesh, trail, pos, S, u };
  }
  setSkin(ship, skin) {
    const tri = SHIPS[skin.hull](), g = new T.BufferGeometry(), b = new Float32Array(tri.length * 3);
    for (let i = 0; i < tri.length; i++) b[i * 3 + i % 3] = 1;
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(tri.flat()), 3)); g.setAttribute('bary', new T.BufferAttribute(b, 3));
    ship.mesh.geometry.dispose(); ship.mesh.geometry = g; ship.u.uC.value.set(skin.c); ship.u.uC2.value.set(skin.c2); ship.color = skin.c;
  }
  #place(s, run, t, x) {
    const u = run.uAt(t), y = u * SHIP_Y;
    s.group.position.set(x, y + Math.sin(this.time * 5 + x) * 0.05, 0);
    s.group.rotation.set((run.uAt(t + 12) - run.uAt(t - 12)) * 0.6, 0, (1 + u) / 2 * Math.PI);
    s.group.scale.setScalar(1);
    const v = speedAt(t) / 1000, p = s.pos.array;
    for (let i = 0; i < s.S; i++) {
      const z = 0.7 + i / (s.S - 1) * 8, ty = run.uAt(t - (z - 0.7) / v) * SHIP_Y, w = 0.34 * (1 - i / s.S * 0.6);
      p.set([x - w, ty, z, x + w, ty, z, x, ty - w, z, x, ty + w, z], i * 12);
    }
    s.pos.needsUpdate = true;
    return u;
  }

  /** Carga una pista (y borra los orbes ya recogidos). */
  load(run) {
    const g = run.track.gates, n = g.length;
    for (let i = 0; i < 80; i++) { const e = g[n - 1 - i]; this.gateA.set(e ? [distAt(e.t) + 1.2, e.side] : [-1e5, 1], i * 2); }  // de lejos a cerca
    for (let i = 0; i < 64; i++) { const o = run.track.orbs[i]; this.orbA.set(o ? [distAt(o.t), o.side, 0] : [-1e5, 1, 1], i * 3); }
    this.gates.geometry.attributes.aG.needsUpdate = this.orbs.geometry.attributes.aO.needsUpdate = true;
    this.kick = this.shake = 0; this.tint = run.seed % PALETTES.length; this.phase = -1;
  }
  takeOrb(i) { this.orbA[i * 3 + 2] = 1; this.orbs.geometry.attributes.aO.needsUpdate = true; }

  /** o: { t, run, ghost?, dead?: ms desde el choque, dt, bass, clean? } */
  frame(o) {
    const { t, run, dt } = o, U = this.U, s = Math.min(0.1, dt / 1000);
    this.time += s; U.uTime.value = this.time;
    U.uDist.value = distAt(t); U.uBass.value += ((o.bass || 0) - U.uBass.value) * 0.4;
    const pulse = 1 - ((t / BEAT) % 1 + 1) % 1; U.uBeat.value = (this.reduced ? 0.35 : 1) * pulse * pulse * pulse;
    const ph = Math.min(2, Math.max(0, Math.floor(t / (16 * BEAT)))), pal = PALETTES[(this.tint + ph) % PALETTES.length];
    const k = this.phase !== ph && this.phase === -1 ? 1 : Math.min(1, s * 5); this.phase = ph;
    this.tmp ??= new T.Color();
    U.uA.value.lerp(this.tmp.set(pal[0]), k); U.uB.value.lerp(this.tmp.set(pal[1]), k);
    U.uBend.value.set(Math.sin(t / 3100 + this.tint) * 0.00075, Math.sin(t / 2300 + 1) * 0.00032);

    const alive = !(o.dead >= 0);
    this.ship.group.visible = this.ship.trail.visible = alive;
    const u = this.#place(this.ship, run, t, o.ghost ? -0.95 : 0);
    const g = o.ghost && !(o.ghost.over && !o.ghost.finished);
    this.ghost.group.visible = this.ghost.trail.visible = !!g;
    if (g) this.#place(this.ghost, o.ghost, t, 1.15);

    const sp = (speedAt(t) - 48) / 70;
    this.uStretch.value = 0.5 + sp * 1.6;
    this.shake *= Math.exp(-s * 6); this.kick *= Math.exp(-s * 7);
    const q = this.reduced ? 0 : this.shake, c = this.cam;
    const portrait = this.cam.aspect < 0.8;
    c.fov = (portrait ? 80 : 70) + sp * 10 + (this.reduced ? 0 : this.kick * 7); c.updateProjectionMatrix();
    this.cy = (this.cy ?? 0) + (u * 0.75 - (this.cy ?? 0)) * Math.min(1, s * 9);
    const back = o.dead >= 0 ? Math.min(1.5, o.dead / 500) : 0;
    c.position.set((Math.random() - 0.5) * q, this.cy + (Math.random() - 0.5) * q, 8.4 + back);
    c.rotation.set(-this.cy * 0.035, 0, this.reduced ? 0 : -this.cy * 0.07 + Math.sin(t / 3100 + this.tint) * 0.05);
    this.composer.render(s);
  }
  shipPos(run, t, ghost) { return [ghost ? -0.95 : 0, run.uAt(t) * SHIP_Y]; }
}
