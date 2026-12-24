// What older phone browsers (Android 9 and its system WebView) do not have yet. Imported first.
const w = window as any;
if (!w.globalThis) w.globalThis = w;
const add = (proto: any, name: string, value: unknown) => {
  if (!(name in proto)) Object.defineProperty(proto, name, { value, configurable: true, writable: true });
};
const at = function (this: any, i: number) { i = Math.trunc(i) || 0; return this[i < 0 ? this.length + i : i]; };
add(Array.prototype, 'at', at);
add(String.prototype, 'at', at);
add(Object.getPrototypeOf(Int8Array.prototype), 'at', at);
add(Array.prototype, 'flatMap', function (this: any[], f: any, self?: any) { return ([] as any[]).concat(...this.map(f, self)); });
add(Object, 'hasOwn', (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k));
add(Object, 'fromEntries', (list: Iterable<[string, unknown]>) => { const o: Record<string, unknown> = {}; for (const [k, v] of list) o[k] = v; return o; });
add(Promise, 'allSettled', (list: Promise<unknown>[]) => Promise.all(Array.from(list, p => Promise.resolve(p).then(
  value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason })))));
add(String.prototype, 'replaceAll', function (this: string, a: string | RegExp, b: any) {
  return typeof a === 'string' ? this.split(a).join(b) : this.replace(a, b);
});
if (!w.queueMicrotask) w.queueMicrotask = (f: () => void) => { Promise.resolve().then(f); };
if (!w.structuredClone) w.structuredClone = (v: unknown) => JSON.parse(JSON.stringify(v));
// cars' name plates and the sign of tag draw rounded boxes: Chrome 99 and later only
const flat = (w as any).CanvasRenderingContext2D?.prototype;
if (flat) add(flat, 'roundRect', function (this: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, r: number) {
  this.moveTo(x + r, y);
  this.arcTo(x + width, y, x + width, y + height, r); this.arcTo(x + width, y + height, x, y + height, r);
  this.arcTo(x, y + height, x, y, r); this.arcTo(x, y, x + width, y, r);
  this.closePath();
});
export {};
