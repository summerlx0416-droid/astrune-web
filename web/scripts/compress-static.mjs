import {brotliCompressSync, gzipSync, brotliDecompressSync, gunzipSync, constants} from 'node:zlib';
import {readdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

// Build once, serve ordinary files. No request-time compression CPU or service.
export async function compressStatic(directory) {
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    if (entry.isSymbolicLink()) throw new Error('Static build contains a filesystem link');
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {await compressStatic(file); continue;}
    if (!entry.isFile() || !/\.(?:js|mjs|css|html|wasm|onnx)$/.test(entry.name)) continue;
    const bytes = await readFile(file);
    if (bytes.length < 512) continue;
    for (const [extension, encode, decode] of [
      // Large binary runtimes get near-optimal transfer size without spending
      // minutes on quality 11 each release; compilation is still client-side.
      ['br', value => brotliCompressSync(value, {params: {[constants.BROTLI_PARAM_QUALITY]: /\.(?:wasm|onnx)$/.test(entry.name) ? 6 : 11}}), brotliDecompressSync],
      ['gz', value => gzipSync(value, {level: 9}), gunzipSync],
    ]) {
      const compressed = encode(bytes);
      if (!decode(compressed).equals(bytes)) throw new Error('Static compression changed decoded bytes');
      if (compressed.length < bytes.length) await writeFile(`${file}.${extension}`, compressed);
    }
  }
}
