import { readdir, readFile, writeFile } from 'node:fs/promises';
import { brotliCompress } from 'node:zlib';
import { promisify } from 'node:util';

const compress = promisify(brotliCompress);
const assets = new URL('./dist/assets/', import.meta.url);
for (const name of await readdir(assets)) {
  if (!/\.(css|js)$/.test(name)) continue;
  const input = await readFile(new URL(name, assets));
  const compressed = await compress(input);
  if (compressed.length < input.length) await writeFile(new URL(`${name}.br`, assets), compressed);
}
