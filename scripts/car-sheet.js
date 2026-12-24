// Run in the game page: loads every garage car, reports odd shapes and draws them all on one picture.
const { loadGarageCar } = await import('/src/carModel.ts'), { CARS } = await import('/src/cars.ts'), THREE = await import('/node_modules/.vite/deps/three.js');
const r = new THREE.WebGLRenderer({ antialias: true }); r.setSize(1024, 768); r.setClearColor(0x8899aa);
Object.assign(r.domElement.style, { position: 'fixed', inset: 0, zIndex: 99 }); r.domElement.id = 'sheet'; document.body.append(r.domElement);
const scene = new THREE.Scene(); scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.5));
const cam = new THREE.OrthographicCamera(-20, 20, 15, -15, 0.1, 200); cam.position.set(30, 30, 30); cam.lookAt(0, 0, 0);
const report = [];
let i = 0;
for (const car of CARS) {
  try {
    const m = await loadGarageCar(car.id, 0.55);
    const w = m.wheels.map(x => x.position);
    const empty = m.wheels.map(x => x.spin.children.length).join('');
    if (empty !== (car.id === 'tuk-tuk' ? '1011'.replace(/1/g, empty[0]) : empty) || (/0/.test(empty) && car.id !== 'tuk-tuk') || !(w[0].z > 0 && w[2].z < 0 && w[0].x > 0 && w[1].x < 0) || !(m.radius > 0.15 && m.radius < 0.6))
      report.push({ id: car.id, empty, radius: +m.radius.toFixed(2), w: w.map(p => [+p.x.toFixed(2), +p.z.toFixed(2)]) });
    const col = i % 8, row = Math.floor(i / 8), u = (col - 3.5) * 4.8, v = (row - 2) * 6;
    m.root.position.set((u + v) / Math.SQRT2, 0, (-u + v) / Math.SQRT2);
    scene.add(m.root);
  } catch (e) { report.push({ id: car.id, error: String(e) }); }
  i++;
}
r.render(scene, cam);
JSON.stringify({ count: i, report })
