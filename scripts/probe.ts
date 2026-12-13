/** `npm run probe <adapter>` — run one adapter against the live feed from Node and summarise the result. */
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { ADAPTERS } from '../src/adapters/registry.ts';
import { getWithTimeout, type AdapterContext } from '../src/adapters/types.ts';

const id = process.argv[2];
const list = id && id !== 'all' ? ADAPTERS.filter((a) => a.id === id) : ADAPTERS;
if (!list.length) {
  console.error(`unknown adapter "${id}". Known: ${ADAPTERS.map((a) => a.id).join(', ')}, all`);
  process.exit(2);
}
const ctx: AdapterContext = {
  proxy: process.env.PROXY_URL ?? process.env.VITE_PROXY_URL,
  get: (url, init) => getWithTimeout(url, { ...init, headers: { 'user-agent': 'LivingAthens-probe/0.1', ...(init?.headers ?? {}) } }),
  async data(name) {
    const b = await readFile(new URL(`../public/data/${name}`, import.meta.url));
    const u = b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b;
    return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
  },
};

let failed = 0;
for (const a of list) {
  const t0 = performance.now();
  try {
    if (a.needsProxy && !ctx.proxy) throw new Error('needs PROXY_URL (the Worker) — run `npm run worker:dev` and set PROXY_URL=http://localhost:8787');
    const r = await a.fetch(ctx);
    const ms = Math.round(performance.now() - t0);
    const kinds: Record<string, number> = {};
    for (const e of r.entities ?? []) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    console.log(`ok   ${a.id.padEnd(9)} ${a.basis.padEnd(9)} ${ms} ms  entities=${r.entities?.length ?? 0} ${JSON.stringify(kinds)}`);
    if (r.entities?.length) console.log('   e.g.', JSON.stringify(r.entities[0]).slice(0, 220));
    if (r.env) console.log('   env', JSON.stringify(r.env).slice(0, 220));
    if (r.raster) console.log('   raster', r.raster.map((x) => x.url).join(' '));
  } catch (e) {
    failed++;
    console.log(`FAIL ${a.id.padEnd(9)} offline: ${e instanceof Error ? e.message : e}`);
  }
}
process.exit(failed && id && id !== 'all' ? 1 : 0);
