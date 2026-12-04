import {createHash, webcrypto} from 'node:crypto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {mergeMp4Jobs, Mp4ConversionClient, readMp4Job, validateMp4File, type Mp4ConversionJob} from './mp4-conversion-client';

const session = {csrfToken: 'mp4-csrf', workspaceId: 'space-1', capabilities: {mp4ToMp3: true}, limits: {mp4Bytes: 1024, mp4Seconds: 300, mp4ChunkBytes: 3}};
const job = (patch: Partial<Mp4ConversionJob> = {}): Mp4ConversionJob => ({id: 'convert-1', status: 'running', sourceName: 'clip.mp4', outputName: 'clip.mp3', createdAt: '2026-10-31T00:00:00Z', progress: 0, ...patch});
const reply = (value: unknown, status = 200, headers?: Record<string, string>) => new Response(JSON.stringify(value), {status, headers: {'Content-Type': 'application/json', ...headers}});
const ok = (value: unknown) => reply({ok: true, value});
const complete = {upload_id: 'upload-1', bytes: 5, sha256: 'a'.repeat(64)};
function fixture(action?: (path: string, init: RequestInit) => Response | Promise<Response>) {
  const request = vi.fn(async (path: string | URL | Request, init: RequestInit = {}) => {
    const url = String(path);
    if (action) return action(url, init);
    if (url.endsWith('/init')) return ok({upload_id: 'upload-1', chunk_bytes: 3, total_bytes: 5});
    if (url.endsWith('/complete')) return ok(complete);
    if (url === '/api/mp4/conversions') return ok(job());
    return ok({});
  });
  return {request, client: new Mp4ConversionClient(session, request as typeof fetch), file: new File(['abcde'], 'clip.mp4', {type: 'video/mp4'})};
}
beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => {vi.unstubAllGlobals(); vi.useRealTimers();});

describe('independent MP4 upload and conversion', () => {
  it('binds the browser fetch receiver for history, upload and downloads', async () => {
    const request=vi.fn(function(this:unknown){
      if(this!==globalThis)throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      return Promise.resolve(ok({items:[]}));
    });
    vi.stubGlobal('fetch',request);
    expect(await new Mp4ConversionClient(session).listJobs()).toEqual([]);
    expect(request).toHaveBeenCalledOnce();
  });
  it('sends checked chunks in order, with CSRF and only the selected file identity', async () => {
    const {request, client, file} = fixture();
    const progress = vi.fn();
    expect(await client.uploadAndConvert(file, new AbortController().signal, progress)).toEqual(job());
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/uploads/mp4/init', '/api/uploads/mp4/upload-1?offset=0', '/api/uploads/mp4/upload-1?offset=3', '/api/uploads/mp4/upload-1/complete', '/api/mp4/conversions']);
    for (const [, init] of request.mock.calls) expect(init).toMatchObject({method: 'POST', credentials: 'include', mode: 'same-origin', headers: {'X-ShengXu-CSRF': 'mp4-csrf'}});
    expect(request.mock.calls[1][1]?.headers).toMatchObject({'Content-Type': 'application/octet-stream', 'X-ShengXu-Chunk-SHA256': createHash('sha256').update('abc').digest('hex')});
    expect(JSON.parse(String(request.mock.calls[4][1]?.body))).toEqual({upload_id: 'upload-1'});
    expect(progress).toHaveBeenLastCalledWith({phase: 'starting', uploadedBytes: 5, totalBytes: 5});
  });
  it('retries a busy chunk at the same offset without creating a second upload', async () => {
    vi.useFakeTimers(); let busy = true;
    const {request, client, file} = fixture((path) => {
      if (path.endsWith('/init')) return ok({upload_id: 'upload-1', chunk_bytes: 3, total_bytes: 5});
      if (path.includes('?offset=0') && busy) {busy = false; return reply({ok: false, error: {code: 'BUSY', message: '繁忙'}}, 429, {'Retry-After': '0'});}
      if (path.endsWith('/complete')) return ok(complete);
      if (path === '/api/mp4/conversions') return ok(job());
      return ok({});
    });
    const progress = vi.fn(), pending = client.uploadAndConvert(file, new AbortController().signal, progress);
    await vi.waitUntil(() => progress.mock.calls.some(([value]) => value.phase === 'waiting'));
    await vi.advanceTimersByTimeAsync(250); await pending;
    expect(request.mock.calls.filter(([path]) => String(path).endsWith('/init'))).toHaveLength(1);
    expect(request.mock.calls.filter(([path]) => String(path).includes('?offset=0'))).toHaveLength(2);
  });
  it('cleans the returned upload identity when cancelled while init is still pending', async () => {
    let resolveInit!: (value: Response) => void;
    const initial = new Promise<Response>(resolve => {resolveInit = resolve;});
    const {request, client, file} = fixture(path => path.endsWith('/init') ? initial : ok({}));
    const controller = new AbortController(), pending = client.uploadAndConvert(file, controller.signal, () => {});
    controller.abort(); resolveInit(ok({upload_id: 'upload-1', chunk_bytes: 3, total_bytes: 5}));
    await expect(pending).rejects.toMatchObject({name: 'AbortError'});
    expect(request.mock.calls.map(([path]) => path)).toEqual(['/api/uploads/mp4/init', '/api/uploads/mp4/upload-1/cancel']);
  });
  it('does not cancel a real conversion after the page stops observing its submission', async () => {
    const controller = new AbortController();
    const {request, client, file} = fixture(path => {
      if (path.endsWith('/init')) return ok({upload_id: 'upload-1', chunk_bytes: 3, total_bytes: 5});
      if (path.endsWith('/complete')) return ok(complete);
      if (path === '/api/mp4/conversions') {controller.abort(); return ok(job());}
      return ok({});
    });
    expect(await client.uploadAndConvert(file, controller.signal, () => {})).toEqual(job());
    expect(request.mock.calls.some(([path]) => String(path).endsWith('/cancel'))).toBe(false);
  });
  it('reports an unconfirmed cleanup instead of claiming cancellation succeeded', async () => {
    const controller = new AbortController();
    const {client, file} = fixture(path => {
      if (path.endsWith('/init')) {controller.abort(); return ok({upload_id: 'upload-1', chunk_bytes: 3, total_bytes: 5});}
      return reply({ok: false, error: {code: 'UNAVAILABLE', message: 'cleanup failed'}}, 503);
    });
    await expect(client.uploadAndConvert(file, controller.signal, () => {})).rejects.toThrow('清理尚未确认');
  });
  it('rejects a wrong type, empty file or oversized file before contacting the service', async () => {
    const {request, client} = fixture();
    for (const file of [new File(['x'], 'clip.mov'), new File([], 'empty.mp4'), new File(['x'.repeat(1025)], 'large.mp4')])
      await expect(client.uploadAndConvert(file, new AbortController().signal, () => {})).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    expect(() => validateMp4File(new File(['x'], 'CLIP.MP4'), 1)).not.toThrow();
  });
});

describe('conversion history and downloads', () => {
  it('rejects a mismatched identity and any download route outside the matching conversion', () => {
    expect(() => readMp4Job(job(), 'another-job')).toThrow('身份');
    expect(() => readMp4Job(job({downloadUrl: 'https://elsewhere.test/file.mp3'}))).toThrow('身份');
    expect(readMp4Job(job({status: 'completed', progress: 1, downloadUrl: '/api/mp4/conversions/convert-1/download'})).status).toBe('completed');
  });
  it('does not regress a terminal job after receiving a delayed running poll', () => {
    const completed = job({status: 'completed', progress: 1});
    expect(mergeMp4Jobs([completed], [job({progress: .5})])).toEqual([completed]);
  });
  it('exposes download errors and rejects incomplete audio bytes', async () => {
    const {client, request} = fixture();
    const completed = job({status: 'completed', progress: 1, bytes: 4});
    request.mockResolvedValueOnce(reply({ok: false, error: {code: 'MISSING', message: '输出文件不存在'}}, 404));
    await expect(client.download(completed)).rejects.toThrow('输出文件不存在');
    request.mockResolvedValueOnce(new Response('abc', {headers: {'Content-Type': 'audio/mpeg'}}));
    await expect(client.download(completed)).rejects.toThrow('不完整');
    request.mockResolvedValueOnce(new Response('abcd', {headers: {'Content-Type': 'audio/mpeg'}}));
    expect((await client.download(completed)).size).toBe(4);
  });
});
