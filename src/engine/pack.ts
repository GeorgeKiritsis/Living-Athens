/** Reader for the baked `LAT1` containers written by scripts/bake.py. */
type Arr = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array;
const CTOR: Record<string, new (b: ArrayBuffer, o: number, n: number) => Arr> = {
  i1: Int8Array, u1: Uint8Array, i2: Int16Array, u2: Uint16Array, i4: Int32Array, u4: Uint32Array, f4: Float32Array,
};

export const dataUrl = (name: string) => `${import.meta.env.BASE_URL}data/${name}`;

/** Fetch bytes, gunzipping in the browser unless the host already did it (static hosts don't set content-encoding for .gz). */
export async function fetchBytes(name: string): Promise<ArrayBuffer> {
  const r = await fetch(dataUrl(name));
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  const buf = await r.arrayBuffer();
  const u = new Uint8Array(buf);
  if (u[0] !== 0x1f || u[1] !== 0x8b) return buf;
  const ds = new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')));
  return ds.arrayBuffer();
}

export async function fetchJson<T>(name: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await fetchBytes(name))) as T;
}

export interface Pack { meta: Record<string, any>; arrays: Record<string, Arr> }

export async function fetchPack(name: string): Promise<Pack> {
  const buf = await fetchBytes(name);
  const dv = new DataView(buf);
  if (new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'LAT1') throw new Error(`${name}: bad magic`);
  const hl = dv.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
  const body = 8 + hl;
  const arrays: Record<string, Arr> = {};
  for (const [k, [dt, off, n]] of Object.entries(head.arrays as Record<string, [string, number, number]>)) {
    arrays[k] = new CTOR[dt](buf, body + off, n);
  }
  return { meta: head.meta, arrays };
}
