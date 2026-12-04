import * as THREE from './assets/vendor/three/three.module.min.js';

/** Small, intentionally simplified Mars exploration motifs, never measured terrain or mission models. */
export function mountMarginScene(host, paused) {
  const canvas = window.document.createElement('canvas');
  const context = canvas.getContext('webgl2', {alpha: true, antialias: true});
  if (!context) throw new Error('WebGL2 unavailable');
  const renderer = new THREE.WebGLRenderer({canvas, context, alpha: true, antialias: true, powerPreference: 'low-power'});
  renderer.setClearColor(0xffffff, 0); renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
  canvas.dataset.motifs = 'orbiter,olympus-mons,rover-landing-site'; host.append(canvas);
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-2, 2, 3.3, -3.3, .1, 30);
  camera.position.z = 8;
  scene.add(new THREE.AmbientLight(0xffffff, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 3.5); key.position.set(-3, 4, 5); scene.add(key);
  const fill = new THREE.MeshStandardMaterial({color: 0xbdbdbd, roughness: .95, metalness: .03, transparent: true, opacity: .17, depthWrite: false, side: THREE.DoubleSide});
  const wire = new THREE.LineBasicMaterial({color: 0x858585, transparent: true, opacity: .36, depthWrite: false});
  const softWire = new THREE.LineBasicMaterial({color: 0x999999, transparent: true, opacity: .24, depthWrite: false});
  function solid(parent, geometry, position = [0, 0, 0]) {
    const mesh = new THREE.Mesh(geometry, fill); mesh.position.set(...position);
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 24), wire)); parent.add(mesh); return mesh;
  }
  function line(parent, points, material = wire, loop = false) {
    const geometry = new THREE.BufferGeometry().setFromPoints(points.map(point => new THREE.Vector3(...point)));
    const shape = loop ? new THREE.LineLoop(geometry, material) : new THREE.Line(geometry, material); parent.add(shape); return shape;
  }
  function strut(parent, start, end, radius = .012) {
    const a = new THREE.Vector3(...start), b = new THREE.Vector3(...end), vector = b.clone().sub(a);
    const mesh = solid(parent, new THREE.CylinderGeometry(radius, radius, vector.length(), 6));
    mesh.position.copy(a.add(b).multiplyScalar(.5)); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vector.normalize()); return mesh;
  }
  const orbiter = new THREE.Group(); orbiter.position.set(.12, 2.12, 0); orbiter.rotation.set(.48, -.38, -.3); scene.add(orbiter);
  solid(orbiter, new THREE.BoxGeometry(.34, .3, .32));
  for (const side of [-1, 1]) {
    solid(orbiter, new THREE.BoxGeometry(.7, .035, .43), [side * .62, 0, 0]);
    strut(orbiter, [side * .16, 0, 0], [side * .3, 0, 0]);
    for (let n = 1; n < 5; n++) line(orbiter, [[side * (.27 + n * .14), .021, -.21], [side * (.27 + n * .14), .021, .21]], softWire);
    line(orbiter, [[side * .27, .021, 0], [side * .97, .021, 0]], softWire);
  }
  const dish = solid(orbiter, new THREE.SphereGeometry(.23, 16, 8, 0, Math.PI * 2, 0, Math.PI * .48), [0, .25, .15]);
  dish.rotation.x = .6; strut(orbiter, [0, .15, .04], [0, .37, .22]);
  strut(orbiter, [.08, .1, 0], [.09, .64, -.1], .008);

  const mountain = new THREE.Group(); mountain.position.set(-.08, -.03, 0); mountain.rotation.set(.78, -.15, -.08); scene.add(mountain);
  function elevation(x, z) {
    const radius = Math.sqrt((x / 1.2) ** 2 + (z / .9) ** 2);
    return Math.max(0, 1 - radius) ** .64 * .42 - .13 * Math.exp(-radius * radius / .017);
  }
  const ground = new THREE.BufferGeometry(), vertices = [0, elevation(0, 0), 0], indices = [], segments = 72, radialSteps = 20;
  for (let ring = 1; ring <= radialSteps; ring++) {
    for (let n = 0; n < segments; n++) {
      const angle = n / segments * Math.PI * 2, radius = ring / radialSteps;
      const x = Math.cos(angle) * radius * 1.2, z = Math.sin(angle) * radius * .9;
      vertices.push(x, elevation(x, z), z);
      const current = 1 + (ring - 1) * segments + n, next = 1 + (ring - 1) * segments + (n + 1) % segments;
      if (ring === 1) indices.push(0, next, current);
      else {
        const inner = current - segments, innerNext = next - segments;
        indices.push(inner, next, current, inner, innerNext, next);
      }
    }
  }
  ground.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3)); ground.setIndex(indices);
  ground.computeVertexNormals(); mountain.add(new THREE.Mesh(ground, fill));
  for (let n = 1; n <= 9; n++) {
    const radius = n / 9;
    line(mountain, Array.from({length: 72}, (_, index) => {
      const angle = index / 72 * Math.PI * 2, x = Math.cos(angle) * radius * 1.2, z = Math.sin(angle) * radius * .9;
      return [x, elevation(x, z) + .008, z];
    }), n < 3 ? wire : softWire, true);
  }

  const rover = new THREE.Group(); rover.position.set(.18, -2.1, 0); rover.rotation.set(.48, -.53, .06); scene.add(rover);
  solid(rover, new THREE.BoxGeometry(.64, .2, .48), [0, .05, 0]);
  solid(rover, new THREE.BoxGeometry(.76, .018, .6), [0, .19, 0]);
  for (const side of [-1, 1]) for (const z of [-.29, 0, .29]) {
    const wheel = solid(rover, new THREE.CylinderGeometry(.105, .105, .075, 12), [side * .4, -.12, z]); wheel.rotation.z = Math.PI / 2;
    strut(rover, [side * .2, 0, z], [side * .4, -.12, z]);
  }
  strut(rover, [.16, .2, -.12], [.16, .58, -.12], .018);
  solid(rover, new THREE.BoxGeometry(.16, .09, .12), [.16, .59, -.12]);
  strut(rover, [-.2, .12, .2], [-.52, .15, .39]); strut(rover, [-.52, .15, .39], [-.7, -.11, .57]);
  // Sparse surface marks suggest an old landing/exploration site, not fictional alien ruins.
  line(rover, Array.from({length: 48}, (_, n) => [Math.cos(n / 48 * Math.PI * 2) * .85, -.25, Math.sin(n / 48 * Math.PI * 2) * .68]), softWire, true);
  for (let n = 0; n < 5; n++) for (const x of [-.34, .34]) line(rover, [[x - .065, -.24, .68 + n * .13], [x + .065, -.24, .68 + n * .13]], softWire);
  rover.scale.setScalar(1.2);
  let disposed = false, failed = false, raf = 0, phase = 0, last = 0, visible = true, active = !window.document.hidden, horizontal = false;
  function render() {
    if (disposed || failed) return;
    orbiter.rotation.y = -.38 + Math.sin(phase * .25) * .08;
    orbiter.position.y = (horizontal ? .05 : 2.12) + Math.sin(phase * .4) * .035;
    mountain.rotation.y = -.15 + Math.sin(phase * .16) * .025;
    renderer.render(scene, camera); canvas.dataset.frame = String(Number(canvas.dataset.frame || 0) + 1); canvas.dataset.paused = String(paused);
  }
  function stop() {if (raf) window.cancelAnimationFrame(raf); raf = 0; last = 0;}
  function tick(time) {
    raf = 0; if (paused || disposed || failed || !visible || !active) return;
    if (last && time - last < 32) {raf = window.requestAnimationFrame(tick); return;}
    phase += last ? Math.min((time - last) / 1000, .06) : 0; last = time; render(); raf = window.requestAnimationFrame(tick);
  }
  function start() {if (!raf && !paused && !disposed && !failed && visible && active) raf = window.requestAnimationFrame(tick);}
  function resize() {
    if (disposed || failed) return;
    const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
    const aspect = width / height; horizontal = aspect > 1.4;
    if (horizontal) {
      const halfHeight = Math.max(1.1, 4.2 / aspect);
      camera.top = halfHeight; camera.bottom = -halfHeight; camera.left = -halfHeight * aspect; camera.right = -camera.left;
      orbiter.position.x = -2.8; mountain.position.set(0, -.03, 0); rover.position.set(2.8, -.08, 0);
    } else {
      camera.top = 3.3; camera.bottom = -3.3; camera.left = -3.3 * aspect; camera.right = -camera.left;
      orbiter.position.x = .12; mountain.position.set(-.08, -.03, 0); rover.position.set(.18, -2.1, 0);
    }
    canvas.dataset.layout = horizontal ? 'row' : 'column';
    camera.updateProjectionMatrix(); renderer.setSize(width, height, false); render();
  }
  const resizeObserver = new window.ResizeObserver(resize); resizeObserver.observe(host);
  const intersection = new window.IntersectionObserver(entries => {visible = entries[0].isIntersecting; if (visible) start(); else stop();}); intersection.observe(host);
  function visibility() {active = !window.document.hidden; if (active) start(); else stop();}
  function lost(event) {event.preventDefault(); failed = true; stop(); canvas.hidden = true;}
  canvas.addEventListener('webglcontextlost', lost); window.document.addEventListener('visibilitychange', visibility);
  resize(); start();
  return {
    setPaused(value) {paused = value; if (value) {stop(); render();} else start();},
    dispose() {
      disposed = true; stop(); resizeObserver.disconnect(); intersection.disconnect();
      canvas.removeEventListener('webglcontextlost', lost); window.document.removeEventListener('visibilitychange', visibility);
      const geometries = new Set(); scene.traverse(item => {if (item.geometry) geometries.add(item.geometry);});
      geometries.forEach(item => item.dispose()); fill.dispose(); wire.dispose(); softWire.dispose(); renderer.dispose(); canvas.remove();
    },
  };
}
