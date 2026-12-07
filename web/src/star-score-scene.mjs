import * as THREE from './assets/vendor/three/three.module.min.js';

/** Melody star chart. Real notes become engraved stars that regroup into each score's
 * own layout: a free melody line, the 3 x 7 game keys, a grand staff, 21 guzheng strings.
 * The converter uses a fifth layout, a waveform sketch that is not note data. */
const INK = 0x463d33, ACCENT = 0xb8472b;
const KEYS = ['ZXCVBNM', 'ASDFGHJ', 'QWERTYU'];
// Semitone to C-major scale degree; sharps fold down to their natural, as on a 21-key game lyre.
const DEGREE = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const GUZHENG = Array.from({length: 21}, (_, i) => 38 + 12 * Math.floor(i / 5) + [0, 2, 4, 7, 9][i % 5]); // D2 to D6, pentatonic
const TONES = {piano: [0, 1, .28, .13, .06, .025], guzheng: [0, 1, .64, .32, .2, .12, .06, .045, .02], game: [0, 1, .05, .3, .025, .1, .01, .035]};
const TILT = {melody: [0, 0], game: [0, 0], piano: [0, 0], guzheng: [-.42, .1], wave: [0, 0]};
const MORPH_SECONDS = 0.84, SWEEP_SECONDS = 12, ARRIVAL_SWEEP_SECONDS = 1.75;
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const ease = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
const hash = n => {const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s);};

/** Keeps the melody when a piece has more notes than stars: the highest note in each time slice. */
function pickNotes(notes, limit) {
  const valid = (notes ?? []).filter(note => Number.isFinite(note.pitch) && Number.isFinite(note.startSec) && note.durationSec > 0 && (note.velocity ?? 1) > 0);
  valid.sort((a, b) => a.startSec - b.startSec || b.pitch - a.pitch);
  if (valid.length <= limit) return valid;
  const end = valid.reduce((value, note) => Math.max(value, note.startSec + note.durationSec), 0) || 1, picked = [];
  for (const note of valid) {
    const slot = Math.min(limit - 1, Math.floor(note.startSec / end * limit));
    if (!picked[slot] || note.pitch > picked[slot].pitch) picked[slot] = note;
  }
  return picked.filter(Boolean);
}

const starVertex = `attribute float size; attribute float lit; attribute float bright; attribute float near;
  uniform float ratio; uniform float sprite; varying float vSize; varying float vLit; varying float vBright; varying float vNear;
  void main(){vSize=size;vLit=lit;vBright=bright;vNear=near;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=sprite*ratio;}`;
// Star-chart symbols in CSS pixels: a dot sized by note length and force, four tapered rays for
// phrase peaks, an engraved ring only when read or pointed at; dots lean into note heads on the staff.
const starFragment = `uniform vec3 ink; uniform vec3 accent; uniform float head; uniform float fade; uniform float sprite;
  varying float vSize; varying float vLit; varying float vBright; varying float vNear;
  float band(float d,float w,float aa){return 1.-smoothstep(w-aa,w+aa,abs(d));}
  void main(){
    vec2 p=(gl_PointCoord*2.-1.)*sprite*.5;
    float r=length(p);
    vec2 q=mat2(.94,-.34,.34,.94)*p;
    float d=mix(r,length(vec2(q.x*.78,q.y*1.3)),head);
    float aa=max(fwidth(r),.5)*.8;
    float core=1.-smoothstep(vSize-aa,vSize+aa,d);
    float halo=band(r-vSize-3.,.42,aa)*vNear;
    float taper=1.-smoothstep(vSize+1.,vSize+9.,r);
    float rays=vBright>.5?max(band(p.x,.5*taper,aa),band(p.y,.5*taper,aa))*step(vSize+1.2,r)*taper*.85*(1.-head):0.;
    float ring=band(r-vSize-5.-vLit*2.,.55,aa)*vLit;
    float a=max(core,max(halo,max(rays,ring)));
    if(a<.01)discard;
    gl_FragColor=vec4(mix(ink,accent,clamp(vLit*1.25,0.,1.)),a*fade);
    #include <colorspace_fragment>
  }`;
const rippleVertex = `attribute float born; uniform float time; uniform float ratio; uniform float sprite; varying float vAge;
  void main(){vAge=(time-born)/.95;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=(vAge<0.||vAge>1.)?0.:sprite*ratio;}`;
const rippleFragment = `uniform vec3 accent; uniform float sprite; uniform float fade; varying float vAge;
  void main(){
    vec2 p=(gl_PointCoord*2.-1.)*sprite*.5; float r=length(p);
    float e=1.-pow(1.-vAge,3.); float radius=4.+e*(sprite*.5-6.); float aa=max(fwidth(r),.5)*.8;
    float a=(1.-smoothstep(.5-aa,.5+aa,abs(r-radius)))*(1.-vAge)*.85*fade;
    if(a<.01)discard;
    gl_FragColor=vec4(accent,a);
    #include <colorspace_fragment>
  }`;

export function mountStarScore(host, {plates: specs, interactive = false, still = false, compact = false, pitchName, cue, onState}) {
  const canvas = window.document.createElement('canvas');
  const context = canvas.getContext('webgl2', {alpha: true, antialias: true});
  if (!context) throw new Error('WebGL2 unavailable');
  const renderer = new THREE.WebGLRenderer({canvas, context, alpha: true, antialias: true, powerPreference: 'low-power'});
  const ratio = Math.min(window.devicePixelRatio || 1, compact ? 1.25 : 1.6);
  renderer.setPixelRatio(ratio); renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0xffffff, 0); renderer.autoClear = false;
  canvas.setAttribute('aria-hidden', 'true'); host.append(canvas);
  const tip = window.document.createElement('span'); tip.className = 'star-score-tip'; tip.hidden = true; tip.setAttribute('aria-hidden', 'true'); host.append(tip);
  const maxPoint = context.getParameter(context.ALIASED_POINT_SIZE_RANGE)?.[1] ?? 64;
  const starSprite = Math.min(28, maxPoint / ratio), rippleSprite = Math.min(64, maxPoint / ratio);
  const ink = new THREE.Color(INK), accent = new THREE.Color(ACCENT), probe = new THREE.Vector3();
  const plates = specs.map(createPlate);
  let disposed = false, failed = false, raf = 0, last = 0, clock = 0, frame = 0, visible = true, active = !window.document.hidden, hostActive = true;
  let width = 0, height = 0, focus = null, focusLayoutUntil = 0, audio, master, waves, voices = 0, dragging = false, scrolling = false, scrollTimer = 0;

  function guideMaterial(dashed, opacity) {
    const material = dashed ? new THREE.LineDashedMaterial({color: INK, transparent: true, opacity: 0, dashSize: .045, gapSize: .055})
      : new THREE.LineBasicMaterial({color: INK, transparent: true, opacity: 0});
    material.userData.base = opacity; return material;
  }
  function createPlate(spec) {
    const limit = spec.limit ?? (compact ? 44 : 72);
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(20, 1, .1, 40);
    camera.position.z = 1 / Math.tan(THREE.MathUtils.degToRad(10));
    const group = new THREE.Group(); scene.add(group);
    const starGeometry = new THREE.BufferGeometry();
    const attribute = (name, size) => {const value = new THREE.BufferAttribute(new Float32Array(limit * size), size); value.setUsage(THREE.DynamicDrawUsage); starGeometry.setAttribute(name, value); return value;};
    const position = attribute('position', 3), size = attribute('size', 1), lit = attribute('lit', 1), bright = attribute('bright', 1), near = attribute('near', 1);
    const starMaterial = new THREE.ShaderMaterial({transparent: true, depthTest: false, depthWrite: false, vertexShader: starVertex, fragmentShader: starFragment,
      uniforms: {ink: {value: ink}, accent: {value: accent}, head: {value: 0}, fade: {value: 1}, ratio: {value: ratio}, sprite: {value: starSprite}}});
    const stars = new THREE.Points(starGeometry, starMaterial); stars.frustumCulled = false; stars.renderOrder = 3;
    const lineGeometry = new THREE.BufferGeometry(), linePosition = new THREE.BufferAttribute(new Float32Array(limit * 6), 3);
    linePosition.setUsage(THREE.DynamicDrawUsage); lineGeometry.setAttribute('position', linePosition);
    const lineMaterial = new THREE.LineBasicMaterial({color: INK, transparent: true, opacity: .34, depthTest: false});
    const lines = new THREE.LineSegments(lineGeometry, lineMaterial); lines.frustumCulled = false; lines.renderOrder = 2;
    const sweepGeometry = new THREE.BufferGeometry(), sweepPosition = new THREE.BufferAttribute(new Float32Array(6), 3);
    sweepPosition.setUsage(THREE.DynamicDrawUsage); sweepGeometry.setAttribute('position', sweepPosition);
    const sweepMaterial = new THREE.LineBasicMaterial({color: INK, transparent: true, opacity: 0, depthTest: false});
    const sweep = new THREE.LineSegments(sweepGeometry, sweepMaterial); sweep.frustumCulled = false; sweep.renderOrder = 1;
    const rippleCount = 24, rippleGeometry = new THREE.BufferGeometry();
    const ripplePosition = new THREE.BufferAttribute(new Float32Array(rippleCount * 3), 3), rippleBorn = new THREE.BufferAttribute(new Float32Array(rippleCount).fill(-9), 1);
    rippleGeometry.setAttribute('position', ripplePosition); rippleGeometry.setAttribute('born', rippleBorn);
    const rippleMaterial = new THREE.ShaderMaterial({transparent: true, depthTest: false, depthWrite: false, vertexShader: rippleVertex, fragmentShader: rippleFragment,
      uniforms: {accent: {value: accent}, time: {value: 0}, ratio: {value: ratio}, sprite: {value: rippleSprite}, fade: {value: 1}}});
    const ripples = new THREE.Points(rippleGeometry, rippleMaterial); ripples.frustumCulled = false; ripples.renderOrder = 4;
    const guides = {melody: new THREE.Group(), game: new THREE.Group(), piano: new THREE.Group(), guzheng: new THREE.Group(), wave: new THREE.Group()};
    for (const value of Object.values(guides)) group.add(value);
    group.add(sweep, lines, stars, ripples);
    return {
      id: spec.id, anchor: spec.anchor, idle: spec.idle !== false, dim: spec.dim ?? false, hideUnfocused: spec.hideUnfocused ?? false, limit, scene, camera, group, guides,
      starGeometry, starMaterial, position, size, lit, bright, near, lineGeometry, linePosition, lineMaterial,
      sweepPosition, sweepMaterial, rippleGeometry, ripplePosition, rippleBorn, rippleMaterial, nextRipple: 0,
      mode: spec.mode, previous: spec.mode, morph: still ? 1 : 0, source: null, notes: [], edges: [], keys: [],
      from: new Float32Array(limit * 3), to: new Float32Array(limit * 3), current: new Float32Array(limit * 3), delay: new Float32Array(limit),
      litValue: new Float32Array(limit), nearValue: new Float32Array(limit), sounding: new Uint8Array(limit),
      rect: {x: 0, y: 0, w: 0, h: 0}, aspect: 0, span: {start: 0, end: 1}, pointer: null, tilt: {x: 0, y: 0}, hover: -1, fade: 1, preview: 0, arrival: 0,
      sweepX: 0, sweepOn: 0, sweepPlaying: false, settled: false,
      pending: spec.notes,
    };
  }

  // Formation geometry lives in each plate's own units: height 2, width 2 x aspect.
  function bounds(plate) {return {ax: Math.max(.5, plate.aspect - .3), ay: .72};}
  function timeX(plate, seconds, left, right) {
    const {start, end} = plate.span; return left + clamp((seconds - start) / Math.max(.5, end - start)) * (right - left);
  }
  function stringAt(plate, index, fraction) {
    const {ax} = bounds(plate), y = -.86 + index * 1.72 / 20;
    return [-ax + .3 + fraction * (2 * ax - .6), y * (1 - fraction * .42)];
  }
  function gameLayout(plate) {
    const {ax} = bounds(plate), step = Math.min(2 * ax / 7.4, .6);
    return {step, x: col => (col - 3) * step, y: row => (row - 1) * Math.min(.6, step)};
  }
  function pianoY(pitch) {const g = .132; return clamp((Math.floor(pitch / 12) * 7 + DEGREE[pitch % 12] - 35) * g / 2, -.95, .95);}
  function formation(plate, mode, out) {
    const {ax, ay} = bounds(plate), notes = plate.notes, game = gameLayout(plate), counts = new Map();
    let low = 127, high = 0;
    for (const note of notes) {low = Math.min(low, note.pitch); high = Math.max(high, note.pitch);}
    if (high - low < 12) {const middle = (high + low) / 2; low = middle - 6; high = middle + 6;}
    notes.forEach((note, index) => {
      let x, y, z = 0;
      if (mode === 'game') {
        const octave = Math.floor(note.pitch / 12) - 1, row = clamp(octave - 3, 0, 2), col = DEGREE[note.pitch % 12], key = row * 7 + col;
        const count = counts.get(key) ?? 0; counts.set(key, count + 1);
        const turn = count * 2.39996, radius = .052 * Math.sqrt(count) * game.step / .5;
        x = game.x(col) + Math.cos(turn) * radius; y = game.y(row) + Math.sin(turn) * radius;
        plate.keys[index] = KEYS[row][col];
      } else if (mode === 'piano') {
        x = timeX(plate, note.startSec, -ax + .3, ax); y = pianoY(note.pitch);
      } else if (mode === 'guzheng') {
        let string = 0;
        GUZHENG.forEach((pitch, i) => {if (Math.abs(pitch - note.pitch) < Math.abs(GUZHENG[string] - note.pitch)) string = i;});
        [x, y] = stringAt(plate, string, timeX(plate, note.startSec, .04, .96));
      } else if (mode === 'wave') {
        x = timeX(plate, note.startSec, -ax, ax); y = (index % 2 ? 1 : -1) * clamp(note.velocity ?? .5) * .8;
      } else {
        x = timeX(plate, note.startSec, -ax, ax); y = -ay + (note.pitch - low) / (high - low) * 2 * ay;
        z = (hash(index + 1) - .5) * .36;
      }
      out[index * 3] = x; out[index * 3 + 1] = y; out[index * 3 + 2] = z;
    });
  }
  function buildGuides(plate) {
    const {ax} = bounds(plate);
    for (const [mode, holder] of Object.entries(plate.guides)) {
      holder.children.slice().forEach(child => {child.geometry.dispose(); holder.remove(child);});
      holder.userData.mode = mode;
    }
    const add = (mode, points, dashed, opacity, segments = true) => {
      const geometry = new THREE.BufferGeometry().setFromPoints(points.map(([x, y, z = 0]) => new THREE.Vector3(x, y, z)));
      const key = (dashed ? 'dashed' : 'solid') + opacity, material = plate.guides[mode].userData.materials?.[key] ?? guideMaterial(dashed, opacity);
      plate.guides[mode].userData.materials = {...plate.guides[mode].userData.materials, [key]: material};
      const line = segments ? new THREE.LineSegments(geometry, material) : new THREE.Line(geometry, material);
      if (dashed) line.computeLineDistances();
      plate.guides[mode].add(line);
    };
    // Melody: a celestial graticule, parallels bowing like a projected sphere.
    const graticule = [];
    for (const y0 of [-.62, 0, .62]) for (let i = 0; i < 48; i++) {
      const xa = -ax - .1 + i / 48 * (2 * ax + .2), xb = -ax - .1 + (i + 1) / 48 * (2 * ax + .2), bow = v => y0 - .05 * (v / ax) ** 2 * Math.sign(y0 || 1);
      graticule.push([xa, bow(xa)], [xb, bow(xb)]);
    }
    for (let m = -2; m <= 2; m++) {
      const x0 = m * ax / 2.4;
      for (let i = 0; i < 16; i++) {const ya = -.92 + i / 16 * 1.84, yb = -.92 + (i + 1) / 16 * 1.84; graticule.push([x0 + .06 * m * ya * ya, ya], [x0 + .06 * m * yb * yb, yb]);}
    }
    add('melody', graticule, true, .3);
    // Game: the 21 keys as engraved rings.
    const game = gameLayout(plate), radius = game.step * .34, rings = [];
    for (let row = 0; row < 3; row++) for (let col = 0; col < 7; col++) for (let i = 0; i < 40; i++) {
      const a = i / 40 * Math.PI * 2, b = (i + 1) / 40 * Math.PI * 2, x = game.x(col), y = game.y(row);
      rings.push([x + Math.cos(a) * radius, y + Math.sin(a) * radius], [x + Math.cos(b) * radius, y + Math.sin(b) * radius]);
    }
    add('game', rings, false, .2);
    // Piano: grand staff with a system line.
    const staff = [];
    for (const step of [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]) staff.push([-ax + .12, step * .132], [ax + .1, step * .132]);
    staff.push([-ax + .12, -.66], [-ax + .12, .66]);
    add('piano', staff, false, .22);
    // Guzheng: 21 strings, with the bridges forming the diagonal flight of geese.
    const strings = [], bridges = [], curve = [];
    for (let i = 0; i < 21; i++) {
      strings.push(stringAt(plate, i, 0), stringAt(plate, i, 1));
      const [bx, by] = stringAt(plate, i, .74 - i * .017);
      bridges.push([bx - .028, by - .035], [bx, by + .012], [bx, by + .012], [bx + .028, by - .035]);
      curve.push([bx, by - .05]);
    }
    add('guzheng', strings, false, .15); add('guzheng', bridges, false, .42);
    const arc = []; for (let i = 0; i < curve.length - 1; i++) arc.push(curve[i], curve[i + 1]);
    add('guzheng', arc, true, .3);
    // Waveform: a centre line between two dashed amplitude rails.
    add('wave', [[-ax - .1, 0], [ax + .1, 0]], false, .26);
    add('wave', [[-ax - .1, .82], [ax + .1, .82], [-ax - .1, -.82], [ax + .1, -.82]], true, .24);
  }
  function setNotes(plate, notes) {
    plate.source = notes;
    const picked = pickNotes(notes, plate.limit);
    plate.notes = picked; plate.keys = [];
    plate.span = {start: picked[0]?.startSec ?? 0, end: picked.reduce((value, note) => Math.max(value, note.startSec + note.durationSec), .5)};
    const gaps = picked.slice(1).map((note, i) => note.startSec - picked[i].startSec).filter(value => value > .01).sort((a, b) => a - b);
    const phrase = Math.max(.75, 3 * (gaps[Math.floor(gaps.length / 2)] ?? .5));
    plate.edges = [];
    for (let i = 1; i < picked.length; i++) {
      const before = picked[i - 1], note = picked[i];
      if (note.startSec - (before.startSec + before.durationSec) <= phrase) plate.edges.push(i - 1, i);
    }
    // Peaks of each phrase carry rays, long notes carry a ring.
    picked.forEach((note, i) => {
      const local = picked.slice(Math.max(0, i - 3), i + 4);
      plate.bright.array[i] = note.pitch >= Math.max(...local.map(item => item.pitch)) && note.durationSec >= .2 ? 1 : 0;
      plate.size.array[i] = 1.7 + 2.4 * clamp(note.durationSec / 1.1) * (.55 + .45 * (note.velocity ?? .8));
    });
    plate.bright.needsUpdate = plate.size.needsUpdate = true;
    plate.starGeometry.setDrawRange(0, picked.length);
    plate.litValue.fill(0); plate.sounding.fill(0); plate.hover = -1;
  }
  function retarget(plate, entrance) {
    const n = plate.notes.length;
    if (entrance) for (let i = 0; i < n; i++) {
      const a = hash(i * 3 + 1) * Math.PI * 2, r = .35 + hash(i * 3 + 2) * plate.aspect * .7;
      plate.current[i * 3] = Math.cos(a) * r; plate.current[i * 3 + 1] = Math.sin(a) * r * .5; plate.current[i * 3 + 2] = (hash(i * 3 + 3) - .5) * 2.4;
    }
    plate.from.set(plate.current); formation(plate, plate.mode, plate.to);
    for (let i = 0; i < n; i++) plate.delay[i] = clamp((plate.to[i * 3] / Math.max(.5, plate.aspect) + 1) / 2) * .42 + hash(i + 9) * .06;
    plate.morph = still ? 1 : 0;
    plate.settled = false;
  }
  function layout(plate) {
    const box = host.getBoundingClientRect(), anchor = plate.anchor?.getBoundingClientRect();
    const rect = anchor ? {x: anchor.left - box.left, y: anchor.top - box.top, w: anchor.width, h: anchor.height} : {x: 0, y: 0, w: width, h: height};
    plate.rect = rect;
    if (rect.w < 4 || rect.h < 4) return;
    const aspect = rect.w / rect.h;
    if (Math.abs(aspect - plate.aspect) < .01 && !plate.pending) return;
    plate.aspect = aspect; plate.camera.aspect = aspect; plate.camera.updateProjectionMatrix();
    plate.rippleMaterial.uniforms.sprite.value = clamp(rect.h * .5, 30, rippleSprite);
    buildGuides(plate);
    plate.settled = false;
    if (plate.pending) {const notes = plate.pending; plate.pending = null; setNotes(plate, notes); retarget(plate, true);}
    else {formation(plate, plate.mode, plate.to); if (plate.morph >= 1) plate.current.set(plate.to);}
  }

  function tone(mode) {return mode === 'game' ? 'game' : mode === 'guzheng' ? 'guzheng' : 'piano';}
  function pluck(pitch, mode) {
    try {
      if (!audio) {
        audio = new window.AudioContext(); master = audio.createGain(); master.gain.value = .2; master.connect(audio.destination);
        waves = Object.fromEntries(Object.entries(TONES).map(([kind, harmonics]) => [kind, audio.createPeriodicWave(new Float32Array(harmonics.length), Float32Array.from(harmonics))]));
      }
      if (audio.state === 'suspended') void audio.resume();
      if (voices >= 10) return;
      const kind = tone(mode), now = audio.currentTime, decay = kind === 'piano' ? 1.2 : kind === 'guzheng' ? .8 : 1.9;
      const oscillator = audio.createOscillator(), gain = audio.createGain(), filter = audio.createBiquadFilter();
      oscillator.setPeriodicWave(waves[kind]); oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
      filter.type = 'lowpass'; filter.frequency.value = kind === 'guzheng' ? 9000 : kind === 'piano' ? 6400 : 4200; filter.Q.value = .4;
      gain.gain.setValueAtTime(0, now); gain.gain.linearRampToValueAtTime(.8, now + .006); gain.gain.exponentialRampToValueAtTime(.0001, now + decay);
      oscillator.connect(filter); filter.connect(gain); gain.connect(master);
      voices++; oscillator.onended = () => {voices--; oscillator.disconnect(); filter.disconnect(); gain.disconnect();};
      oscillator.start(now); oscillator.stop(now + decay + .05);
    } catch {/* Sound is an optional flourish; the chart keeps working without it. */}
  }
  function ripple(plate, index) {
    const slot = plate.nextRipple; plate.nextRipple = (slot + 1) % 24;
    plate.ripplePosition.setXYZ(slot, plate.current[index * 3], plate.current[index * 3 + 1], plate.current[index * 3 + 2]);
    plate.rippleBorn.setX(slot, clock); plate.ripplePosition.needsUpdate = plate.rippleBorn.needsUpdate = true;
  }
  function screen(plate, index) {
    probe.set(plate.current[index * 3], plate.current[index * 3 + 1], plate.current[index * 3 + 2]).applyMatrix4(plate.group.matrixWorld).project(plate.camera);
    return {x: (probe.x + 1) / 2 * plate.rect.w, y: (1 - probe.y) / 2 * plate.rect.h};
  }
  function nearest(plate) {
    if (!plate.pointer) return -1;
    let best = -1, distance = plate.pointer.touch ? 30 : 16;
    for (let i = 0; i < plate.notes.length; i++) {
      const point = screen(plate, i), d = Math.hypot(point.x - plate.pointer.x, point.y - plate.pointer.y);
      if (d < distance) {distance = d; best = i;}
    }
    return best;
  }
  function label(plate, index) {
    const note = plate.notes[index], name = pitchName ? pitchName(note.pitch) : String(note.pitch);
    return plate.mode === 'game' ? `${name} · ${plate.keys[index] ?? ''}` : `${name} · ${note.startSec.toFixed(2)}s`;
  }

  function update(plate, dt) {
    const n = plate.notes.length;
    if (!n || plate.rect.w < 4) return;
    const targetFade = plate.hideUnfocused && focus !== plate.id ? 0 : (plate.dim && focus !== plate.id ? .55 : 1);
    if (targetFade === 0 && plate.fade < .005 && plate.morph >= 1) {
      plate.fade = 0;
      plate.starMaterial.uniforms.fade.value = 0;
      plate.rippleMaterial.uniforms.fade.value = 0;
      return;
    }
    plate.morph = still ? 1 : Math.min(1, plate.morph + dt / MORPH_SECONDS);
    if (plate.morph >= 1) plate.previous = plate.mode;
    const shape = ease(plate.morph);
    const morphDirty = plate.morph < 1 || !plate.settled;
    if (morphDirty) {
      for (let i = 0; i < n; i++) {
        const k = ease(clamp((plate.morph * 1.5 - plate.delay[i]) / 1)), lift = Math.sin(k * Math.PI);
        for (let axis = 0; axis < 3; axis++) plate.current[i * 3 + axis] = plate.from[i * 3 + axis] + (plate.to[i * 3 + axis] - plate.from[i * 3 + axis]) * k;
        plate.current[i * 3 + 1] += lift * .07; plate.current[i * 3 + 2] += lift * .3;
      }
      plate.position.array.set(plate.current.subarray(0, n * 3)); plate.position.needsUpdate = true;
    }
    plate.starMaterial.uniforms.head.value = plate.mode === 'piano' ? shape : plate.previous === 'piano' ? 1 - shape : 0;
    // Tilt: the guzheng deck leans back; the pointer and a slow drift add parallax between depth layers.
    const [bx, by] = TILT[plate.mode], [px, py] = TILT[plate.previous];
    const pointer = plate.pointer && !still ? {x: plate.pointer.x / plate.rect.w * 2 - 1, y: plate.pointer.y / plate.rect.h * 2 - 1} : {x: 0, y: 0};
    plate.tilt.x += (pointer.x - plate.tilt.x) * Math.min(1, dt * 5); plate.tilt.y += (pointer.y - plate.tilt.y) * Math.min(1, dt * 5);
    // Turning a wide plate swings its ends towards the camera, so the sideways sway shrinks with the aspect.
    const sway = .3 / Math.max(1, plate.aspect), drift = still ? 0 : Math.sin(clock * .33) * sway * .5;
    plate.group.rotation.set(px + (bx - px) * shape + plate.tilt.y * .16, py + (by - py) * shape + plate.tilt.x * sway + drift, 0);
    for (const [mode, holder] of Object.entries(plate.guides)) {
      const alpha = mode === plate.mode ? (plate.previous === mode ? 1 : shape) : mode === plate.previous ? 1 - shape : 0;
      holder.visible = alpha > .01;
      for (const material of Object.values(holder.userData.materials ?? {})) material.opacity = material.userData.base * alpha * plate.fade;
    }
    // Playback lights the sounding stars in the accent colour; each onset sends out a ripple.
    const {ax} = bounds(plate), timeLine = true;
    const externalCue = cue ? cue() : null;
    const externalPlaying = !!externalCue?.playing;
    let playing = false, position = 0, sweep = -1;
    if (externalPlaying) {
      playing = true;
      position = externalCue.positionSec ?? 0;
      sweep = clamp((position - plate.span.start) / Math.max(.5, plate.span.end - plate.span.start));
    } else if (plate.preview && !still) {
      playing = true;
      if (plate.mode === 'game') {
        const period = 5.0, activeSpan = 4.0, elapsed = (clock - plate.preview) % period;
        if (elapsed <= activeSpan) sweep = elapsed / activeSpan;
      } else {
        const spanDur = Math.max(.5, plate.span.end - plate.span.start);
        const cycle = spanDur + 1.15;
        const elapsed = (clock - plate.preview) * 1.18 % cycle;
        position = plate.span.start + elapsed;
        if (elapsed <= spanDur + .12) sweep = clamp(elapsed / spanDur);
      }
    } else if (plate.arrival && !still) {
      const elapsed = clock - plate.arrival;
      if (elapsed >= 0 && elapsed <= ARRIVAL_SWEEP_SECONDS) {
        playing = true;
        sweep = ease(clamp(elapsed / ARRIVAL_SWEEP_SECONDS));
        const spanDur = Math.max(.5, plate.span.end - plate.span.start);
        position = plate.span.start + sweep * spanDur;
      } else if (elapsed > ARRIVAL_SWEEP_SECONDS) {
        plate.arrival = 0;
      }
    } else if (plate.idle && !still) {
      const t = clock % SWEEP_SECONDS / 7;
      if (t < 1) sweep = t;
    }
    plate.sweepOn += ((sweep >= 0 && timeLine ? 1 : 0) - plate.sweepOn) * Math.min(1, dt * 6);
    if (sweep >= 0) {
      if (plate.mode === 'guzheng') {
        const f = .04 + sweep * .92, [x0, y0] = stringAt(plate, 0, f), [x1, y1] = stringAt(plate, 20, f);
        plate.sweepPosition.setXYZ(0, x0, y0 - .06, 0); plate.sweepPosition.setXYZ(1, x1, y1 + .06, 0);
      } else if (plate.mode === 'game') {
        const game = gameLayout(plate), x0 = game.x(0) - game.step * .44, x1 = game.x(6) + game.step * .44;
        const x = x0 + sweep * (x1 - x0);
        plate.sweepPosition.setXYZ(0, x, -.82, 0); plate.sweepPosition.setXYZ(1, x, .82, 0);
      } else {
        const x = plate.mode === 'piano' ? -ax + .3 + sweep * (2 * ax - .3) : -ax + sweep * 2 * ax;
        plate.sweepPosition.setXYZ(0, x, -.9, 0); plate.sweepPosition.setXYZ(1, x, .9, 0);
      }
      plate.sweepPosition.needsUpdate = true; plate.sweepX = plate.sweepPosition.getX(0);
    }
    plate.sweepMaterial.color.copy(playing ? accent : ink);
    plate.sweepMaterial.opacity = plate.sweepOn * (playing ? .64 : .28) * plate.fade;
    for (let i = 0; i < n; i++) {
      const note = plate.notes[i];
      let sounding = 0;
      if (!externalPlaying && (plate.preview || plate.arrival) && plate.mode === 'game') {
        const noteX = plate.current[i * 3];
        sounding = sweep >= 0 && plate.sweepX >= noteX - .04 && plate.sweepX <= noteX + .24 ? 1 : 0;
      } else {
        sounding = playing && position >= note.startSec && position < note.startSec + Math.max(.16, note.durationSec) ? 1 : 0;
      }
      if (sounding && !plate.sounding[i] && !still) ripple(plate, i);
      plate.sounding[i] = sounding;
      plate.litValue[i] = sounding ? Math.min(1, plate.litValue[i] + dt * 16) : Math.max(0, plate.litValue[i] - dt * 2.4);
    }
    // Stars near the reading line or the pointer show their engraved ring.
    const unit = plate.rect.h / 2, reach = 64 / unit;
    const wx = plate.pointer ? (plate.pointer.x / plate.rect.w * 2 - 1) * plate.aspect : 0, wy = plate.pointer ? 1 - plate.pointer.y / plate.rect.h * 2 : 0;
    for (let i = 0; i < n; i++) {
      const reading = sweep >= 0 && timeLine && !playing ? Math.max(0, 1 - Math.abs(plate.current[i * 3] - plate.sweepX) / .22) * .7 : 0;
      const close = plate.pointer ? (1 - Math.min(1, Math.hypot(plate.current[i * 3] - wx, plate.current[i * 3 + 1] - wy) / reach)) ** 2 * .6 : 0;
      plate.nearValue[i] += ((i === plate.hover ? 1 : Math.max(reading, close)) - plate.nearValue[i]) * Math.min(1, dt * 10);
    }
    plate.near.array.set(plate.nearValue.subarray(0, n)); plate.lit.array.set(plate.litValue.subarray(0, n));
    plate.near.needsUpdate = plate.lit.needsUpdate = true;
    // Constellation lines stop short of each star and are redrawn only while morphing.
    const edges = plate.edges, count = edges.length / 2;
    plate.lineMaterial.opacity = (plate.morph < .2 ? 1 - plate.morph / .2 : plate.morph < .45 ? 0 : 1) * (plate.mode === 'game' ? .2 : .34) * plate.fade;
    if (morphDirty) {
      const gap = 5.5 / unit;
      const reveal = plate.morph < .2 ? 1 : clamp((plate.morph - .45) / .5), shown = reveal * count;
      let segments = 0;
      for (let e = 0; e < count && e < shown; e++) {
        const a = edges[e * 2] * 3, b = edges[e * 2 + 1] * 3, cut = Math.min(1, shown - e);
        const dx = plate.current[b] - plate.current[a], dy = plate.current[b + 1] - plate.current[a + 1], dz = plate.current[b + 2] - plate.current[a + 2];
        const length = Math.hypot(dx, dy, dz);
        if (length < gap * 2.2) continue;
        const s = gap / length, t = Math.max(s, (1 - s) * cut), array = plate.linePosition.array, o = segments * 6;
        array[o] = plate.current[a] + dx * s; array[o + 1] = plate.current[a + 1] + dy * s; array[o + 2] = plate.current[a + 2] + dz * s;
        array[o + 3] = plate.current[a] + dx * t; array[o + 4] = plate.current[a + 1] + dy * t; array[o + 5] = plate.current[a + 2] + dz * t;
        segments++;
      }
      plate.lineGeometry.setDrawRange(0, segments * 2); plate.linePosition.needsUpdate = true;
      if (plate.morph >= 1) plate.settled = true;
    }
    plate.fade += (targetFade - plate.fade) * Math.min(1, dt * 10);
    plate.starMaterial.uniforms.fade.value = plate.fade;
    plate.rippleMaterial.uniforms.fade.value = plate.fade;
    plate.rippleMaterial.uniforms.time.value = clock;
  }
  function activityLevel() {
    if (!!cue?.()?.playing) return 2;
    let level = 0;
    for (const plate of plates) {
      const targetFade = plate.hideUnfocused && focus !== plate.id ? 0 : (plate.dim && focus !== plate.id ? .55 : 1);
      if (plate.morph < 1 || plate.arrival || plate.pointer || Math.abs(plate.fade - targetFade) > .01) return 2;
      if (plate.preview || plate.litValue.some(value => value > 0)) level = 1;
    }
    return level;
  }
  function render() {
    if (disposed || failed) return;
    renderer.setScissorTest(false); renderer.clear(); renderer.setScissorTest(true);
    for (const plate of plates) {
      const {x, y, w, h} = plate.rect;
      if (w < 4 || h < 4 || !plate.notes.length || plate.fade < .02) continue;
      renderer.setViewport(x, height - y - h, w, h); renderer.setScissor(x, height - y - h, w, h);
      renderer.render(plate.scene, plate.camera);
    }
    renderer.setScissorTest(false);
    canvas.dataset.frame = String(++frame);
    canvas.dataset.modes = plates.map(plate => plate.mode).join(',');
    canvas.dataset.stars = plates.map(plate => plate.notes.length).join(',');
    canvas.dataset.lit = plates.map(plate => plate.litValue.filter(value => value > .5).length).join(',');
  }
  function tick(time) {
    raf = 0; if (disposed || failed || !visible || !active || !hostActive) return;
    const level = activityLevel();
    if (scrolling && !cue?.()?.playing && !dragging) {last = 0; return;}
    const fps = level === 2 ? 60 : level === 1 ? (compact ? 30 : 45) : (compact ? 20 : 30);
    const interval = 1000 / fps;
    if (last && time - last < interval - 1) {raf = window.requestAnimationFrame(tick); return;}
    const dt = last ? Math.min((time - last) / 1000, .08) : 0; last = time; clock += dt;
    const trackAnchors = clock <= focusLayoutUntil;
    for (const plate of plates) {if (plate.anchor && (trackAnchors || !plate.aspect || plate.pending)) layout(plate); update(plate, dt);}
    render();
    // Still charts and calm home plates (no idle reading line) wait for the next event.
    if (level === 0 && (still || plates.every(plate => !plate.idle))) {last = 0; return;}
    raf = window.requestAnimationFrame(tick);
  }
  function stop() {if (raf) window.cancelAnimationFrame(raf); raf = 0; last = 0;}
  function wake() {if (!raf && visible && active && hostActive && !disposed && !failed) raf = window.requestAnimationFrame(tick);}
  function resize() {
    if (disposed) return;
    const cw = host.clientWidth, ch = host.clientHeight;
    if (cw < 4 || ch < 4) return;
    if (cw !== width || ch !== height) {
      width = cw; height = ch;
      renderer.setSize(width, height, false);
    }
    for (const plate of plates) layout(plate);
    for (const plate of plates) update(plate, 0);
    render(); wake();
  }
  function plateAt(event) {
    const box = host.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
    const candidates = focus ? plates.filter(item => item.id === focus || !item.hideUnfocused) : plates;
    return {plate: candidates.find(item => x >= item.rect.x && x <= item.rect.x + item.rect.w && y >= item.rect.y && y <= item.rect.y + item.rect.h), x, y};
  }
  function point(event, passiveHover = false) {
    const {plate, x, y} = plateAt(event);
    for (const item of plates) if (item !== plate) {item.pointer = null; item.hover = -1;}
    if (!plate) {tip.hidden = true; if (!passiveHover) host.style.cursor = ''; return;}
    plate.pointer = {x: x - plate.rect.x, y: y - plate.rect.y, touch: event.pointerType === 'touch'};
    const index = nearest(plate), changed = index !== plate.hover;
    plate.hover = index;
    if (!passiveHover) host.style.cursor = index >= 0 ? 'pointer' : '';
    if (index >= 0) {
      const at = screen(plate, index);
      tip.textContent = label(plate, index); tip.hidden = false;
      tip.style.transform = `translate(${Math.round(plate.rect.x + at.x)}px, ${Math.round(plate.rect.y + at.y - 14)}px) translate(-50%, -100%)`;
      if (changed && !still) {
        ripple(plate, index);
        plate.litValue[index] = Math.max(plate.litValue[index], .88);
      }
      if (dragging && changed) strike(plate, index);
    } else tip.hidden = true;
    wake();
  }
  function strike(plate, index) {pluck(plate.notes[index].pitch, plate.mode); ripple(plate, index); plate.litValue[index] = 1;}
  function down(event) {
    if (event.button !== 0) return;
    point(event); dragging = true;
    const plate = plates.find(item => item.hover >= 0);
    if (plate) strike(plate, plate.hover);
  }
  function up() {dragging = false;}
  function leave() {dragging = false; for (const plate of plates) {plate.pointer = null; plate.hover = -1;} tip.hidden = true; host.style.cursor = ''; wake();}
  function visibility() {active = !window.document.hidden; if (active) wake(); else stop();}
  function lost(event) {event.preventDefault(); failed = true; stop(); tip.hidden = true; onState?.('fallback');}

  function onScroll() {
    scrolling = true;
    if (scrollTimer) window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => {scrolling = false; scrollTimer = 0; wake();}, 140);
  }
  const resizeObserver = new window.ResizeObserver(resize); resizeObserver.observe(host);
  for (const plate of plates) if (plate.anchor) resizeObserver.observe(plate.anchor);
  const intersection = new window.IntersectionObserver(entries => {visible = entries[0].isIntersecting; if (visible) wake(); else stop();});
  intersection.observe(host);
  if (interactive) {
    host.addEventListener('pointermove', point); host.addEventListener('pointerdown', down);
    host.addEventListener('pointerup', up); host.addEventListener('pointercancel', leave); host.addEventListener('pointerleave', leave);
  }
  window.addEventListener('scroll', onScroll, {passive: true});
  canvas.addEventListener('webglcontextlost', lost); window.document.addEventListener('visibilitychange', visibility);
  resize(); onState?.('ready');

  return {
    setActive(flag) {
      hostActive = !!flag;
      if (hostActive) wake(); else stop();
    },
    setPlate(id, {mode, notes}) {
      const plate = plates.find(item => item.id === id);
      if (!plate) return;
      const regroup = !!mode && mode !== plate.mode, fresh = !!notes && notes !== plate.source;
      if (!regroup && !fresh) return;
      if (!plate.aspect) {if (fresh) {plate.pending = notes; plate.source = notes;} if (regroup) plate.mode = plate.previous = mode;}
      else {
        const entrance = fresh && !plate.notes.length;
        if (fresh) setNotes(plate, notes);
        if (regroup) {plate.previous = plate.mode; plate.mode = mode; plate.keys = []; if (!still) plate.arrival = (clock || .001) + 0.18;}
        retarget(plate, entrance);
      }
      tip.hidden = true; wake();
    },
    setFocus(id) {
      focus = id;
      focusLayoutUntil = clock + 0.45;
      for (const plate of plates) plate.preview = plate.id === id && !still ? clock || .001 : 0;
      wake();
    },
    pointClient(clientX, clientY, pointerType = 'mouse') {
      point({clientX, clientY, pointerType}, true);
    },
    leavePointer() {
      leave();
    },
    wake,
    dispose() {
      disposed = true; stop(); if (scrollTimer) window.clearTimeout(scrollTimer); resizeObserver.disconnect(); intersection.disconnect();
      window.removeEventListener('scroll', onScroll);
      host.removeEventListener('pointermove', point); host.removeEventListener('pointerdown', down);
      host.removeEventListener('pointerup', up); host.removeEventListener('pointercancel', leave); host.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('webglcontextlost', lost); window.document.removeEventListener('visibilitychange', visibility);
      const geometries = new Set(), materials = new Set();
      for (const plate of plates) plate.scene.traverse(node => {if (node.geometry) geometries.add(node.geometry); if (node.material) materials.add(node.material);});
      geometries.forEach(item => item.dispose()); materials.forEach(item => item.dispose());
      void audio?.close().catch(() => {});
      renderer.dispose(); canvas.remove(); tip.remove(); host.style.cursor = '';
    },
  };
}
