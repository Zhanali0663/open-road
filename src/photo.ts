// A picture of a garage car for the shop, taken on the spot from the same model that is driven.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadGarageCar, disposeCar } from './carModel.ts';

const W = 720, H = 405;
const taken = new Map<string, Promise<string>>();
let studio: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null;

/** Made at the first picture: a weak computer pays nothing until the shop is opened. */
function open() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const rooms = new THREE.PMREMGenerator(renderer);
  scene.environment = rooms.fromScene(new RoomEnvironment(), 0.04).texture;
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(4, 6, 5);
  scene.add(sun);
  // a soft shadow under the car
  const disc = document.createElement('canvas');
  disc.width = disc.height = 128;
  const c = disc.getContext('2d')!, fade = c.createRadialGradient(64, 64, 8, 64, 64, 64);
  fade.addColorStop(0, '#000c'); fade.addColorStop(1, '#0000');
  c.fillStyle = fade; c.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 6.2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(disc), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  scene.add(shadow);
  return { renderer, scene, camera: new THREE.PerspectiveCamera(30, W / H, 0.1, 60) };
}

async function shoot(id: string, colour?: number) {
  studio ??= open();
  const { renderer, scene, camera } = studio;
  const model = await loadGarageCar(id, 0, 1024, colour, false);
  for (const w of model.wheels) w.pivot.position.copy(w.position);
  scene.add(model.root);
  // front and side, far enough for the whole length
  const box = new THREE.Box3().setFromObject(model.root), middle = box.getCenter(new THREE.Vector3());
  const long = box.getSize(new THREE.Vector3()).length();
  camera.position.set(0.72, 0.34, 0.66).normalize().multiplyScalar(long * 1.55).add(middle);
  camera.lookAt(middle);
  renderer.render(scene, camera);
  const picture = renderer.domElement.toDataURL('image/png');
  scene.remove(model.root);
  disposeCar(model.root.children);
  return picture;
}

let queue: Promise<unknown> = Promise.resolve();
/** The picture of a car in its paint, made once; one is taken at a time. */
export function photo(id: string, colour?: number) {
  const key = `${id} ${colour}`;
  let made = taken.get(key);
  if (!made) {
    made = queue.then(() => shoot(id, colour));
    queue = made.catch(() => taken.delete(key));
    taken.set(key, made);
  }
  return made;
}
