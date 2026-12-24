// Paints the picture of the land beside the game, on another core of the processor.
import { Terrain } from './terrain.ts';
import { paintGround } from './groundMap.ts';

self.onmessage = (e: MessageEvent<ReturnType<Terrain['pack']>>) => {
  const t = Terrain.unpack(e.data), out = new Uint8Array(t.n * t.n * 4);
  paintGround(t, 1, out);
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(out, [out.buffer]);
};
