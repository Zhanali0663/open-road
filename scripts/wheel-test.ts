// Each wheel must be centred on its axle and lie flat in the Y/Z plane: npm run test:wheels
import { readFileSync } from 'node:fs';
import { Matrix4, Vector3, Box3 } from 'three';

const file = readFileSync(new URL('../public/assets/car/car.glb', import.meta.url));
const gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString());
for (const node of gltf.nodes.filter((n: any) => /^Wheel(Front|Rear)[LR]$/.test(n.name))) {
  const pose = new Matrix4().fromArray(node.matrix);
  for (const [label, m] of [['as in file', pose], ['fixed', new Matrix4()]] as const) {
    const box = new Box3();
    const turned = m.clone().setPosition(0, 0, 0);
    for (const child of node.children.map((c: number) => gltf.nodes[c]).filter((c: any) => !/BrakePad/.test(c.name ?? '')))
      for (const p of gltf.meshes[child.mesh].primitives) {
        const a = gltf.accessors[p.attributes.POSITION];
        box.union(new Box3(new Vector3(...a.min), new Vector3(...a.max)).applyMatrix4(turned));
      }
    const size = box.getSize(new Vector3());
    console.log(node.name, label.padEnd(10), 'width along axle', size.x.toFixed(2), 'off-centre', box.getCenter(new Vector3()).length().toFixed(3));
  }
}
