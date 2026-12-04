import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {connectHttpBridge, HttpBridge} from './http-bridge';
import {createHash} from 'node:crypto';

class Events {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: {data: string}) => void) | null = null;
  close() {}
}
const session = {csrfToken: 'csrf-for-test', workspaceId: 'workspace-test', capabilities: {}, limits: {}};
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status, headers: {'Content-Type': 'application/json'}});
beforeEach(() => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('location', {origin: 'https://shengxu.test'});
  vi.stubGlobal('EventSource', Events);
});
afterEach(() => vi.unstubAllGlobals());

describe('Web transport boundaries', () => {
  it.each(['.shengxu.zip', '.jianpu.zip', '.musicxml', '.mid', '.wav', '.pdf'])('bounds a long Unicode download proposal and preserves the complete %s suffix', async suffix => {
    const fetch = vi.fn(async () => response({ok: true, value: {}})); vi.stubGlobal('fetch', fetch);
    const bridge = new HttpBridge(session), original = '曲🎹'.repeat(65) + suffix;
    const params = {name: original}; await bridge.call('choose_export', params);
    const sent = JSON.parse(String((fetch.mock.calls as unknown as [string, RequestInit][])[0][1].body)).params.name;
    expect(sent.length).toBeLessThanOrEqual(100); expect(sent.endsWith(suffix)).toBe(true);
    expect(sent.isWellFormed()).toBe(true); expect(original.startsWith(sent.slice(0, -suffix.length))).toBe(true);
    expect(params.name).toBe(original); bridge.close();
  });
  it.each([['CON.mid', 'score-CON.mid'], ['名:/曲?.wav', '名__曲_.wav'], ['.pdf', 'score.pdf'], ['演奏.mid', '演奏.mid']])('supplies a portable default for %s without changing ordinary names', async (name, expected) => {
    const fetch = vi.fn(async () => response({ok: true, value: {}})); vi.stubGlobal('fetch', fetch);
    const bridge = new HttpBridge(session); await bridge.call('choose_export', {name});
    expect(JSON.parse(String((fetch.mock.calls as unknown as [string, RequestInit][])[0][1].body)).params.name).toBe(expected); bridge.close();
  });
  it('does not rename a fixed retry even when it exceeds the new proposal limit', async () => {
    const fetch = vi.fn(async () => response({ok: false, error: {code: 'CONFLICT', message: 'fixed request'}})); vi.stubGlobal('fetch', fetch);
    const bridge = new HttpBridge(session), params = {name: '曲'.repeat(150) + '.mid', retry_job_id: 'job-1'};
    await bridge.call('choose_export', params);
    expect(JSON.parse(String((fetch.mock.calls as unknown as [string, RequestInit][])[0][1].body)).params).toEqual(params); bridge.close();
  });
  it('discovers saved project/MIDI downloads in a fresh bridge without starting an export or downloading file bytes',async()=>{
    const fetch=vi.fn(async(url:string)=>url==='/api/rpc'?response({ok:true,value:{project_id:'project-1',has_more:false,items:[
      {job_id:'pack-1',project_id:'project-1',kind:'project_export',status:'completed',request:{output_name:'song.shengxu.zip'}},
      {job_id:'midi-1',project_id:'project-1',kind:'score_export',status:'completed',request:{output_name:'song.mid'}},
    ]}}):response({items:[{name:'artifact',url:'/api/jobs/owned/outputs/artifact',bytes:8,sha256:'a'.repeat(64)}]}));
    vi.stubGlobal('fetch',fetch);const bridge=new HttpBridge(session);
    expect(bridge.getSnapshot().downloads).toHaveLength(0);expect(await bridge.refreshDownloads('project-1')).toBe(false);
    await bridge.loadOutputs('pack-1');await bridge.loadOutputs('midi-1');
    expect(bridge.getSnapshot().downloads.map(job=>job.id)).toEqual(['pack-1','midi-1']);
    expect(fetch.mock.calls.filter(([url])=>url==='/api/rpc')).toHaveLength(1);
    expect(fetch.mock.calls.some(([url])=>url.includes('/outputs/'))).toBe(false);bridge.close();
  });
  it('does not publish another project or a late previous-project history response',async()=>{
    let resolveFirst!:(value:Response)=>void;
    const first=new Promise<Response>(resolve=>{resolveFirst=resolve;});
    const fetch=vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(response({ok:true,value:{project_id:'second',items:[],has_more:false}}));
    vi.stubGlobal('fetch',fetch);const bridge=new HttpBridge(session),pending=bridge.refreshDownloads('first');
    await bridge.refreshDownloads('second');resolveFirst(response({ok:true,value:{project_id:'first',items:[{job_id:'old',kind:'project_export',project_id:'first',status:'failed'}]}}));
    await pending;expect(bridge.getSnapshot().downloads).toHaveLength(0);
    fetch.mockResolvedValueOnce(response({ok:true,value:{project_id:'second',items:[{job_id:'foreign',kind:'project_export',project_id:'first'}]}}));
    await expect(bridge.refreshDownloads('second')).rejects.toThrow('不属于当前工程');expect(bridge.getSnapshot().downloads).toHaveLength(0);bridge.close();
  });
  it('establishes a same-origin session with the explicit client header before publishing the bridge', async () => {
    const fetch = vi.fn(async () => response(session)); vi.stubGlobal('fetch', fetch);
    const bridge = await connectHttpBridge();
    expect(window.shengxu).toBe(bridge);
    expect(fetch).toHaveBeenCalledWith('/api/session', expect.objectContaining({credentials: 'include', headers: {'X-ShengXu-Client': 'web'}}));
    bridge.close();
  });
  it('never forwards a local path and exchanges only a selected File for an opaque upload identity', async () => {
    const uploadId='4d3b06bf-0779-4673-b005-0857cfd39d8f';
    const fetch = vi.fn(async (url: string) => url.endsWith('/init')?response({ok:true,value:{upload_id:uploadId,chunk_bytes:8*1024**2}}):
      url.includes('?offset=')?response({ok:true,value:{upload_id:uploadId,received_bytes:12}}):
      url.endsWith('/complete')?response({ok:true,value:{upload_id:uploadId,bytes:12,sha256:'a'.repeat(64)}}):response({ok: true, value: {project: {id: 'restored'}}}));
    vi.stubGlobal('fetch', fetch); const bridge = new HttpBridge(session);
    const denied = await bridge.call('native_import_project', {path: 'C:\\Users\\private\\project.zip', operation_id: 'op-1'});
    expect(denied.ok).toBe(false); expect(fetch).not.toHaveBeenCalled();
    const file = new File(['test-package'], '我的工程.zip', {type: 'application/zip'});
    const handle = bridge.filePath(file);
    const result = await bridge.call('native_import_project', {path: handle, operation_id: 'op-1'});
    expect(result.ok).toBe(true);
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(JSON.parse(String(calls[0][1].body))).toEqual({name:file.name,bytes:file.size});
    expect(calls[0][1].headers).toMatchObject({'X-ShengXu-CSRF': session.csrfToken});
    expect(calls[1][1].body).toBeInstanceOf(Blob);expect((calls[1][1].body as Blob).size).toBe(file.size);
    expect(JSON.parse(String(calls[3][1].body))).toEqual({tool: 'native_import_project', params: {upload_id: uploadId, operation_id: 'op-1'}});
    bridge.close();
  });
  it('uploads projects in ordered 8 MiB slices with per-chunk hashes and validates completion before importing',async()=>{
    const chunkSize=8*1024**2,data=new Uint8Array(chunkSize+3).fill(0x61),uploadId='4d3b06bf-0779-4673-b005-0857cfd39d8f';
    const offsets:number[]=[],lengths:number[]=[];
    const fetch=vi.fn(async(url:string,init:RequestInit)=>{
      if(url.endsWith('/init'))return response({ok:true,value:{upload_id:uploadId,chunk_bytes:chunkSize}});
      if(url.includes('?offset=')){
        const offset=Number(new URL(url,location.origin).searchParams.get('offset')),body=init.body as Blob;
        offsets.push(offset);lengths.push(body.size);expect(body.size).toBeLessThanOrEqual(chunkSize);
        expect(init.headers).toMatchObject({'X-ShengXu-CSRF':session.csrfToken,'X-ShengXu-Chunk-SHA256':createHash('sha256').update(new Uint8Array(await body.arrayBuffer())).digest('hex')});
        return response({ok:true,value:{upload_id:uploadId,received_bytes:offset+body.size}});
      }
      if(url.endsWith('/complete'))return response({ok:true,value:{upload_id:uploadId,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}});
      return response({ok:true,value:{project:{id:'restored'}}});
    });
    vi.stubGlobal('fetch',fetch);const bridge=new HttpBridge(session),handle=bridge.filePath(new File([data],'large.zip'));
    expect((await bridge.call('native_import_project',{path:handle,operation_id:'op'})).ok).toBe(true);
    expect(offsets).toEqual([0,chunkSize]);expect(lengths).toEqual([chunkSize,3]);expect(bridge.getSnapshot().uploading).toBe(false);bridge.close();
  });
  it('cancels partial uploads and never imports when a chunk is rejected',async()=>{
    const uploadId='4d3b06bf-0779-4673-b005-0857cfd39d8f',fetch=vi.fn(async(url:string)=>url.endsWith('/init')?
      response({ok:true,value:{upload_id:uploadId,chunk_bytes:8*1024**2}}):url.endsWith('/cancel')?response({ok:true,value:{cancelled:true}}):response({ok:false,error:{code:'BUSY',message:'请稍后重试'}},429));
    vi.stubGlobal('fetch',fetch);const bridge=new HttpBridge(session),handle=bridge.filePath(new File(['data'],'project.zip'));
    const result=await bridge.call('native_import_project',{path:handle,operation_id:'op'});expect(result).toMatchObject({ok:false,error:{code:'BUSY'}});
    expect(fetch.mock.calls.some(([url])=>url.endsWith('/cancel'))).toBe(true);expect(fetch.mock.calls.some(([url])=>url==='/api/rpc')).toBe(false);
    expect(bridge.getSnapshot().uploading).toBe(false);bridge.close();
  });
  it('preserves binary media bytes and MIME instead of JSON-round-tripping the audio', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0, 255, 1, 128]), {headers: {'Content-Type': 'audio/wav'}})));
    const bridge = new HttpBridge(session);
    const result = await bridge.call('project_media', {project_id: 'project-1', asset_id: 'audio-1'});
    expect(result).toEqual({ok: true, value: {bytes: new Uint8Array([0, 255, 1, 128]), mime: 'audio/wav'}});
    bridge.close();
  });
  it('retains the service BUSY code when a bounded worker rejects admission', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ok: false, error: {code: 'BUSY', message: '处理机忙，请稍后重试'}}, 429)));
    const bridge = new HttpBridge(session);
    expect(await bridge.call('note_transcribe', {})).toEqual({ok: false, error: {code: 'BUSY', message: '处理机忙，请稍后重试'}});
    bridge.close();
  });
  it('passes an explicit retry job identity without inferring a previous directory from the filename', async () => {
    const fetch = vi.fn(async () => response({ok: true, value: {directory: '/owned/exports/job-1', name: 'score.musicxml'}}));
    vi.stubGlobal('fetch', fetch);
    const bridge = new HttpBridge(session);
    await bridge.call('choose_export', {name: 'score.musicxml', retry_job_id: 'job-1'});
    await bridge.call('choose_export', {name: 'score.musicxml'});
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(JSON.parse(String(calls[0][1].body))).toEqual({tool: 'choose_export', params: {name: 'score.musicxml', retry_job_id: 'job-1'}});
    expect(JSON.parse(String(calls[1][1].body))).toEqual({tool: 'choose_export', params: {name: 'score.musicxml'}});
    bridge.close();
  });
  it('refuses a cross-origin download URL without changing a completed job into downloaded evidence', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/outputs')
      ? response({items: [{name: 'score.mid', url: 'https://other.test/api/file', bytes: 8, sha256: 'a'.repeat(64)}]})
      : response({ok: true, value: {job_id: 'job-1', project_id: 'project-1', kind: 'score_export', status: 'completed'}})));
    const bridge = new HttpBridge(session);
    await bridge.call('job_status', {job_id: 'job-1'}); await bridge.loadOutputs('job-1');
    const job = bridge.getSnapshot().downloads[0];
    expect(job.status).toBe('completed'); expect(job.files).toEqual([]); expect(job.error).toContain('下载地址不属于当前服务');
    bridge.close();
  });
});
