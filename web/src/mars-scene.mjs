import * as THREE from './assets/vendor/three/three.module.min.js';
import smallMapUrl from './assets/delivery-v2/mars-sphere-768.webp';
import largeMapUrl from './assets/delivery-v2/mars-sphere-1280.webp';

/** Native sphere and armillary bands, rendered as monochrome printed ink. */
export function mountMarsScene(host, {paused = false, mode = 'notes', compact = false, onState}) {
  const canvas = window.document.createElement('canvas');
  const context = canvas.getContext('webgl2', {alpha: true, antialias: true});
  if (!context) throw new Error('WebGL2 unavailable');
  const renderer = new THREE.WebGLRenderer({canvas, context, alpha: true, antialias: true, powerPreference: 'low-power'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0xffffff, 0); renderer.autoClear = false;
  canvas.setAttribute('aria-hidden', 'true'); canvas.dataset.style = 'copperplate'; host.append(canvas);

  // Orthographic observation preserves the printed-atlas appearance. The actual
  // sphere and bands rotate in 3D; the lower music lane is independently clipped.
  const scene = new THREE.Scene(), musicScene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-3, 3, 2.1, -2.1, .1, 30); camera.position.z = 8;
  const musicCamera = new THREE.OrthographicCamera(-2.1, 2.1, .34, -.34, .1, 30); musicCamera.position.z = 8;
  const world = new THREE.Group(); scene.add(world);
  const ink = new THREE.LineBasicMaterial({color: 0x656565, transparent: true, opacity: .7});
  let disposed = false, failed = false, loaded = 0, phase = 0, surfaceShift = 0, orbitShift = 0;
  let frame = 0, raf = 0, last = 0, visible = true, active = !window.document.hidden, drag;
  let width = 1, height = 1, artHeight = 1, laneHeight = 1, laneWidth = 1;
  const textures = [];
  function loadTexture(url) {
    const value = new THREE.TextureLoader().load(url, () => {
      if (disposed) {value.dispose(); return;}
      loaded++; render(); if (loaded === 1 && !failed) onState('ready');
    }, undefined, () => {if (!disposed) {failed = true; stop(); onState('fallback');}});
    value.colorSpace = THREE.SRGBColorSpace; textures.push(value); return value;
  }
  const small = compact || window.matchMedia('(max-width: 760px)').matches;
  const engravingTexture = loadTexture(small ? smallMapUrl : largeMapUrl);
  canvas.dataset.textureWidth = small ? '768' : '1280'; canvas.dataset.textureCount = '1';
  engravingTexture.wrapS = THREE.RepeatWrapping;
  // Surface geography is sampled from the existing NASA map without inventing
  // terrain. UV-following strokes supply form and tone, rather than photo shading.
  const planetMaterial = new THREE.ShaderMaterial({
    uniforms: {engraving: {value: engravingTexture}},
    vertexShader: `varying vec2 penUv; varying vec3 penNormal;
      void main(){penUv=uv;penNormal=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `uniform sampler2D engraving; varying vec2 penUv; varying vec3 penNormal;
      float stroke(float p,float width){float d=abs(fract(p)-.5);float aa=max(fwidth(p)*.42,.018);return 1.-smoothstep(width-aa,width+aa,d);}
      void main(){
        float light=max(dot(normalize(penNormal),normalize(vec3(-.55,.65,.7))),0.);
        float curved=penUv.x*178.+penUv.y*94.+sin(penUv.x*18.8496)*.65;
        vec3 etched=texture2D(engraving,penUv).rgb;
        float printed=dot(etched,vec3(.2126,.7152,.0722));
        float shadow=1.-light;
        float formLines=stroke(curved,.025+shadow*.045)*shadow*.08;
        vec3 paper=vec3(printed*(1.-formLines));
        paper=mix(paper,vec3(1.),pow(light,7.)*.08);
        gl_FragColor=vec4(paper,1.);
      #include <colorspace_fragment>
      }`,
  });
  const planet = new THREE.Mesh(new THREE.SphereGeometry(1.16, 112, 72), planetMaterial); world.add(planet);
  const outline = new THREE.Mesh(new THREE.SphereGeometry(1.165, 96, 64), new THREE.MeshBasicMaterial({color: 0x666666, side: THREE.BackSide}));
  world.add(outline);

  const ringVertex = 'varying vec2 localPen; void main(){localPen=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}';
  function engravedBand(radius, width, rotation, axis, direction) {
    const group = new THREE.Group(); world.add(group);
    const material = new THREE.ShaderMaterial({side: THREE.DoubleSide, uniforms: {inner: {value: radius-width/2}, outer: {value: radius+width/2}}, vertexShader: ringVertex,
      fragmentShader: `uniform float inner;uniform float outer;varying vec2 localPen;
        float pen(float p,float width){float aa=max(fwidth(p)*.45,.012);return 1.-smoothstep(width-aa,width+aa,abs(fract(p)-.5));}
        void main(){float a=(atan(localPen.y,localPen.x)+3.14159265)/6.2831853;float r=(length(localPen)-inner)/(outer-inner);
          float index=floor(a*144.+.5);float major=1.-step(.5,mod(index,12.));
          float ticks=pen(a*144.,.035)*major*step(.68,r)*.25;
          vec2 q=vec2((fract(a*32.)-.5)*1.5,(r-.5)*.85);
          float aa=max(fwidth(q.x)+fwidth(q.y),.018)*.45;
          float lozenge=1.-smoothstep(.025-aa,.025+aa,abs(abs(q.x)+abs(q.y)-.28));
          float pearl=1.-smoothstep(.052-aa,.052+aa,length(q));
          float arc=pen((r-.5)*1.8+sin(a*201.0619)*.26,.045);
          float ornament=max(lozenge*.68,max(pearl*.68,arc*.48));
          float hatch=pen(a*500.+r*2.,.07)*.08;
          float rails=1.-smoothstep(.035,.09,min(r,1.-r));
          float cover=clamp(max(rails*.65,max(ticks,ornament))+hatch,0.,.80);
          float silk=exp(-pow((r-.18)/.12,2.))*(.65+.35*cos(a*6.2831853-.7));
          gl_FragColor=vec4(mix(vec3(1.),vec3(.025),cover*(1.-silk*.20)),1.);
          #include <colorspace_fragment>
        }`});
    group.add(new THREE.Mesh(new THREE.RingGeometry(radius-width/2,radius+width/2,384),material));
    for(const edge of [radius-width/2,radius+width/2]) group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({length:384},(_,n)=>
      new THREE.Vector3(Math.cos(n/384*Math.PI*2)*edge,Math.sin(n/384*Math.PI*2)*edge,0))),ink));
    group.rotation.set(...rotation);
    return {group, base: group.quaternion.clone(), turn: new THREE.Quaternion(), axis: new THREE.Vector3(...axis), direction};
  }
  const orbits = [];
  orbits.push(engravedBand(1.52,.078,[-1.17,-.12,-.18],[1,0,0],-1));
  orbits.push(engravedBand(1.66,.066,[.16,-.83,-.32],[1,0,0],1));
  orbits.push(engravedBand(1.78,.052,[-.73,.44,.64],[0,0,1],-1));
  const orbitCycleSeconds = 24;
  canvas.dataset.orbitCycleSeconds = String(orbitCycleSeconds);

  const noteMaterial = new THREE.MeshBasicMaterial({color: 0x9c9c9c, transparent: true, opacity: .46});
  const notes = new THREE.InstancedMesh(new THREE.PlaneGeometry(.022, 1), noteMaterial, 56); musicScene.add(notes);
  notes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const object = new THREE.Object3D(), positions = Array.from({length: 56}, () => new THREE.Vector3());
  const targets = positions.map(() => new THREE.Vector3());
  function targetPositions() {
    for (let n = 0; n < 56; n++) {
      const x = (n - 27.5) * .066;
      if (mode === 'game') targets[n].set((n % 28 - 13.5) * .13, Math.floor(n / 28) * .19 - .095, 0);
      else if (mode === 'piano') targets[n].set(x, n % 7 === 0 ? -.035 : .035, 0);
      else if (mode === 'guzheng') targets[n].set(x, Math.sin(n / 55 * Math.PI) * .1 - .05, 0);
      else targets[n].set(x, Math.sin(n * .19) * .055, 0);
    }
  }
  targetPositions(); positions.forEach((point, n) => point.copy(targets[n]));
  function stop() {if (raf) window.cancelAnimationFrame(raf); raf = 0; last = 0;}
  function render() {
    if (disposed || failed) return;
    world.rotation.set(orbitShift, surfaceShift*.45, -.08);
    planet.rotation.set(-.04, 2.5+phase*.07+surfaceShift*Math.PI*2, -.10);
    const turn = (phase % orbitCycleSeconds) / orbitCycleSeconds * Math.PI * 2;
    orbits.forEach(orbit => {
      // The front equatorial arc rises, the meridian descends across the face,
      // and the outer inclined band circles clockwise, following the sketch.
      orbit.group.quaternion.copy(orbit.base).premultiply(orbit.turn.setFromAxisAngle(orbit.axis,turn*orbit.direction));
    });
    for (let n = 0; n < 56; n++) {
      positions[n].lerp(targets[n], paused ? 1 : .09); object.position.copy(positions[n]);
      object.scale.set(1, .07 + .1 * (1 + Math.sin(n * .43 + phase * .7)), 1);
      object.updateMatrix(); notes.setMatrixAt(n, object.matrix);
    }
    notes.instanceMatrix.needsUpdate = true;
    renderer.setScissorTest(false); renderer.clear(); renderer.setScissorTest(true);
    const artBottom = laneHeight + 22;
    renderer.setViewport(0, artBottom, width, artHeight); renderer.setScissor(0, artBottom, width, artHeight); renderer.render(scene, camera);
    const laneX = (width - laneWidth) / 2;
    renderer.setViewport(laneX, 0, laneWidth, laneHeight); renderer.setScissor(laneX, 0, laneWidth, laneHeight); renderer.render(musicScene, musicCamera);
    renderer.setScissorTest(false);
    canvas.dataset.frame = String(++frame); canvas.dataset.rotation = `${orbitShift.toFixed(4)},${surfaceShift.toFixed(4)}`;
    canvas.dataset.mode = mode; canvas.dataset.phase = phase.toFixed(4);
    canvas.dataset.artBounds = `0,${artBottom},${width},${artHeight}`;
    canvas.dataset.musicBounds = `${laneX},0,${laneWidth},${laneHeight}`;
  }
  function tick(time) {
    raf = 0; if (disposed || failed || paused || !visible || !active) return;
    if (compact && last && time - last < 1000 / 24) {raf = window.requestAnimationFrame(tick); return;}
    const dt = last ? Math.min((time - last) / 1000, .08) : 0; last = time; phase += dt;
    render(); raf = window.requestAnimationFrame(tick);
  }
  function start() {if (!raf && !paused && visible && active && !disposed && !failed) raf = window.requestAnimationFrame(tick);}
  function resize() {
    if (disposed) return;
    width = Math.max(1, host.clientWidth); height = Math.max(1, host.clientHeight);
    laneHeight = Math.min(30, height * .10); laneWidth = Math.min(310, width * .65); artHeight = Math.max(1, height - laneHeight - 22);
    const aspect = width / artHeight, span = Math.max(2.1, 2.1 / aspect);
    camera.top = span; camera.bottom = -span; camera.left = -span * aspect; camera.right = span * aspect; camera.updateProjectionMatrix();
    renderer.setSize(width, height, false); render();
  }
  function move(event) {
    if (!drag) return;
    surfaceShift += (event.clientX - drag.x) * .0015;
    orbitShift = Math.max(-.3, Math.min(.3, orbitShift + (event.clientY - drag.y) * .002));
    drag = {x: event.clientX, y: event.clientY}; render();
  }
  function down(event) {if (event.button !== 0) return; drag = {x: event.clientX, y: event.clientY}; host.setPointerCapture(event.pointerId);}
  function up() {drag = undefined;}
  function keyboard(event) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home') {surfaceShift = orbitShift = 0; phase = 0;}
    else if (event.key === 'ArrowLeft') surfaceShift -= .025;
    else if (event.key === 'ArrowRight') surfaceShift += .025;
    else orbitShift = Math.max(-.3, Math.min(.3, orbitShift + (event.key === 'ArrowUp' ? -.04 : .04)));
    render();
  }
  function visibility() {active = !window.document.hidden; if (active) start(); else stop();}
  function lost(event) {event.preventDefault(); failed = true; stop(); onState('fallback');}
  const resizeObserver = new window.ResizeObserver(resize); resizeObserver.observe(host);
  const intersection = new window.IntersectionObserver(entries => {visible = entries[0].isIntersecting; if (visible) start(); else stop();}); intersection.observe(host);
  host.addEventListener('pointermove', move); host.addEventListener('pointerdown', down);
  host.addEventListener('pointerup', up); host.addEventListener('pointercancel', up); host.addEventListener('pointerleave', up);
  host.addEventListener('keydown', keyboard); canvas.addEventListener('webglcontextlost', lost); window.document.addEventListener('visibilitychange', visibility);
  resize(); start();
  return {
    setPaused(value) {paused = value; canvas.dataset.paused = String(value); if (value) {stop(); render();} else start();},
    setMode(value) {mode = value; targetPositions(); render();},
    reset() {surfaceShift = orbitShift = 0; phase = 0; render();},
    dispose() {
      disposed = true; stop(); resizeObserver.disconnect(); intersection.disconnect();
      host.removeEventListener('pointermove', move); host.removeEventListener('pointerdown', down);
      host.removeEventListener('pointerup', up); host.removeEventListener('pointercancel', up); host.removeEventListener('pointerleave', up);
      host.removeEventListener('keydown', keyboard); canvas.removeEventListener('webglcontextlost', lost); window.document.removeEventListener('visibilitychange', visibility);
      const geometries = new Set(), materials = new Set();
      for (const source of [scene, musicScene]) source.traverse(node => {if (node.geometry) geometries.add(node.geometry); if (node.material) materials.add(node.material);});
      geometries.forEach(item => item.dispose()); materials.forEach(item => item.dispose()); textures.forEach(item => item.dispose());
      renderer.dispose(); canvas.remove();
    },
  };
}
