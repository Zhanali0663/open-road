import fs from 'fs';
for (const f of process.argv.slice(2)) {
  const b = fs.readFileSync(f); const g = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)));
  console.log('\n==', f, g.asset.extras?.title, '|', g.asset.extras?.author, '|', g.asset.extras?.license);
  console.log('materials', (g.materials||[]).map(m=>m.name).join(','));
  const walk=(i,d)=>{const n=g.nodes[i]; if(d<9) console.log('  '.repeat(d)+n.name+(n.mesh!=null?' [mesh '+g.meshes[n.mesh].primitives.map(p=>g.accessors[p.indices??p.attributes.POSITION].count/3).join('+')+' '+g.meshes[n.mesh].primitives.map(p=>g.materials?.[p.material]?.name).join('/')+']':'')); (n.children||[]).forEach(c=>walk(c,d+1));};
  g.scenes[0].nodes.forEach(i=>walk(i,0));
}
