import {fileURLToPath} from 'node:url';
import {mkdir, readdir, readFile, writeFile, lstat} from 'node:fs/promises';
import path from 'node:path';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {compressStatic} from './scripts/compress-static.mjs';
import {generateSeoContent} from './scripts/build-content.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
let seoContent: Awaited<ReturnType<typeof generateSeoContent>>;

const runtimeGroups = [
  {name:'transcription', version:'basic-pitch-0.4.0-ort-1.31.1-v3', required:['worker.mjs','postprocess.mjs','runtime-manifest.json']},
  {name:'transcription', version:'basic-pitch-0.4.0-ort-1.31.1-v2', required:['worker.mjs','postprocess.mjs','runtime-manifest.json']},
  {name:'transcription', version:'basic-pitch-0.4.0-ort-1.31.1', required:['worker.mjs','postprocess.mjs','nmp.onnx',
    'ort.wasm.min.mjs','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm','runtime-manifest.json','BasicPitch-LICENSE','BasicPitch-NOTICE','ORT-LICENSE','ORT-ThirdPartyNotices.txt']},
  {name:'media', version:'lamejs-1.2.1-15d285e2587b3bdb', required:['encoder-worker.js','encoder-worker-v2.js','lame.min.js','LICENSE',
    'NOTICE.txt','COPYING','COPYING.LESSER','COPYING.GPLv3','lamejs-1.2.1-source.tgz']},
  {name:'exports', version:'verovio-6.3.0-425dd7b6', required:['verovio-module.mjs','verovio.mjs',
    'COPYING','COPYING.LESSER','FONT-AND-VENDOR-NOTICES.txt','verovio-source-425dd7b6.tar.gz',
    'liberation-fonts-1.04-source.tar.gz','LIBERATION-1.04-License.txt','LIBERATION-1.04-COPYING','LIBERATION-1.04-AUTHORS']},
] as const;

/** Keep the public runtime URL stable and outside the initial JS module graph. */
async function stageLocalRuntimes(build: boolean) {
  for (const group of runtimeGroups) {
    const source = path.join(root,'src','local',group.name,'public',group.version);
    try {
      const info = await lstat(source);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Unsafe ${group.name} runtime directory`);
    } catch (error) {
      if (!build && (error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    for (const required of group.required) {
      const info = await lstat(path.join(source,required));
      if (!info.isFile() || info.isSymbolicLink() || info.size < 1) throw new Error(`Missing ${group.name} runtime asset: ${required}`);
    }
    const destination = path.join(root,'site','assets','runtime-local',group.name,group.version);
    async function copy(directory: string, output: string) {
      await mkdir(output,{recursive:true});
      if ((await lstat(output)).isSymbolicLink()) throw new Error('Runtime destination is a filesystem link');
      for (const entry of await readdir(directory,{withFileTypes:true})) {
        if (entry.name.startsWith('.') || /[\\/:\x00-\x1f]/.test(entry.name) || entry.isSymbolicLink()) throw new Error('Runtime source contains an unsafe entry');
        const input = path.join(directory,entry.name), target = path.join(output,entry.name);
        if (entry.isDirectory()) {await copy(input,target); continue;}
        if (!entry.isFile()) throw new Error('Runtime source contains a non-regular asset');
        const data = await readFile(input);
        const existing = await lstat(target).catch(error => {if(error.code === 'ENOENT') return null; throw error;});
        if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error('Runtime destination is not a regular file');
        if (!existing || !(await readFile(target)).equals(data)) await writeFile(target,data);
      }
    }
    await copy(source,destination);
  }
}

export default defineConfig({
  root,
  base: '/',
  plugins: [react(), {name:'astrune-local-runtime-assets',
    async configResolved(config) {await stageLocalRuntimes(config.command === 'build');},
  }, {name: 'astrune-public-reading',
    async configResolved(){seoContent=await generateSeoContent();},
    async transformIndexHtml(html){
      const pages=seoContent;
      return html.replace('<!-- seo-body -->',pages.homeFallback).replace('<!-- seo-head -->',
        `<link rel="stylesheet" href="${pages.stylesheet}"><script type="application/ld+json">${JSON.stringify({
          '@context':'https://schema.org','@type':'WebSite',name:'星弦 · Astrune',url:'https://asavingtoken.com/',inLanguage:'zh-CN',
        })}</script>`);
    }}, {name: 'shengxu-precompressed-static', apply: 'build',
    closeBundle: () => compressStatic(fileURLToPath(new URL('./dist', import.meta.url)))}],
  // This frontend uses the repository's pinned React toolchain, never web/node_modules.
  resolve: {alias: {
    react: fileURLToPath(new URL('../node_modules/react', import.meta.url)),
    'react-dom': fileURLToPath(new URL('../node_modules/react-dom', import.meta.url)),
  }},
  publicDir: 'site',
  server: {
    fs: {allow: [fileURLToPath(new URL('..', import.meta.url))]},
    proxy: {'/api': {target: process.env.SHENGXU_WEB_API_URL || 'http://127.0.0.1:5182', changeOrigin: false}},
  },
  build: {outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1800,
    rollupOptions: {output: {manualChunks: id => {
      // Stable React bytes can stay cached across feature and design releases.
      const name = id.replaceAll('\\', '/');
      if (/\/node_modules\/(?:react|react-dom|scheduler)\//.test(name)) return 'react-vendor';
    }}}},
});
