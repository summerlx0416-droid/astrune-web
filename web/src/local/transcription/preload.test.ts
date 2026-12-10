import {afterEach, beforeEach, expect, it, vi} from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('location', {origin: 'https://astrune.test'});
  vi.stubGlobal('navigator', {connection: {saveData: false}});
});
afterEach(() => vi.unstubAllGlobals());

it('shares a warm-up for repeated selections and uses the same cache entries as inference', async () => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => {finish = resolve;});
  const fetchAsset = vi.fn(async (_url: URL, _options: RequestInit) => {
    await gate;
    return new Response('test bytes');
  });
  vi.stubGlobal('fetch', fetchAsset);
  const {preloadTranscriptionAssets} = await import('./index');
  expect(fetchAsset).not.toHaveBeenCalled();

  const first = preloadTranscriptionAssets();
  expect(preloadTranscriptionAssets()).toBe(first);
  const root = '/assets/runtime-local/transcription/basic-pitch-0.4.0-ort-1.31.1/';
  const paths = fetchAsset.mock.calls.map(([url, options]) => {
    expect(url.origin).toBe(location.origin);
    expect(options).toEqual({credentials: 'omit', cache: 'force-cache', redirect: 'error'});
    return url.pathname;
  });
  expect(paths.sort()).toEqual(['nmp.onnx','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm','ort.wasm.min.mjs'].map(n => root + n));
  finish();
  await first;
  await preloadTranscriptionAssets();
  expect(fetchAsset).toHaveBeenCalledTimes(4);
});

it('allows a later audio selection to retry an unsuccessful warm-up', async () => {
  const fetchAsset = vi.fn(async () => new Response('test bytes'))
    .mockResolvedValueOnce(new Response(null, {status: 503}));
  vi.stubGlobal('fetch', fetchAsset);
  const {preloadTranscriptionAssets} = await import('./index');
  await preloadTranscriptionAssets();
  await preloadTranscriptionAssets();
  await preloadTranscriptionAssets();
  expect(fetchAsset).toHaveBeenCalledTimes(8);
});

it('skips speculative downloads while the browser requests reduced data usage', async () => {
  const fetchAsset = vi.fn(async () => new Response('test bytes'));
  vi.stubGlobal('fetch', fetchAsset);
  vi.stubGlobal('navigator', {connection: {saveData: true}});
  const {preloadTranscriptionAssets} = await import('./index');
  await preloadTranscriptionAssets();
  expect(fetchAsset).not.toHaveBeenCalled();
  vi.stubGlobal('navigator', {connection: {saveData: false}});
  await preloadTranscriptionAssets();
  expect(fetchAsset).toHaveBeenCalledTimes(4);
});
