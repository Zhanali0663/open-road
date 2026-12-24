// Puts many wall and roof pictures into one stack of textures, so a whole town square is one draw call
// instead of one per material. The picture on screen is the same.
import * as THREE from 'three';

export function createAtlas(sources: (CanvasImageSource | null)[], size: number, anisotropy: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const data = new Uint8Array(size * size * 4 * sources.length);
  sources.forEach((source, layer) => {
    c.setTransform(1, 0, 0, -1, 0, size);          // texture rows run bottom to top
    c.fillStyle = '#fff'; c.fillRect(0, 0, size, size);
    if (source) c.drawImage(source, 0, 0, size, size);
    data.set(c.getImageData(0, 0, size, size).data, layer * size * size * 4);
  });
  const texture = new THREE.DataArrayTexture(data, size, size, sources.length);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;

  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = s => {
    s.uniforms.stack = { value: texture };
    s.vertexShader = 'attribute float layer;\nvarying vec3 vStack;\n' +
      s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vStack = vec3(uv, layer);');
    s.fragmentShader = 'uniform highp sampler2DArray stack;\nvarying vec3 vStack;\n' +
      s.fragmentShader.replace('#include <map_fragment>', 'diffuseColor *= texture(stack, vStack);');
  };
  material.customProgramCacheKey = () => 'atlas';
  return material;
}
