import type {DesktopBridge} from '../../src/storage/desktop';

type Reply = Awaited<ReturnType<DesktopBridge['call']>>;
type Change = {type: string; project_id?: string};
export interface WebSession {
  csrfToken: string;
  workspaceId: string;
  capabilities: Record<string, unknown>;
  limits: Record<string, unknown>;
}
export interface OutputFile {name: string; url: string; bytes: number; sha256: string}
export interface DownloadJob {id: string; projectId?: string; label: string; status: string; files: OutputFile[]; error: string}
export interface BridgeState {connected: boolean; message: string; downloads: DownloadJob[]; uploading: boolean}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function errorMessage(error: unknown): string {
  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) return '网络连接中断或服务暂时不可达，请检查连接后重试。';
  return error instanceof Error ? error.message : String(error);
}
class ApiError extends Error {constructor(readonly code: string, message: string) {super(message);}}

async function json(response: Response): Promise<unknown> {
  let value: unknown;
  try {value = await response.json();} catch {throw new Error(`服务响应无法读取（HTTP ${response.status}），请检查服务连接。`);}
  if (!response.ok) {
    const detail = object(value) && object(value.error) && typeof value.error.message === 'string' ? value.error.message : `HTTP ${response.status}`;
    const code = object(value) && object(value.error) && typeof value.error.code === 'string' ? value.error.code : `HTTP_${response.status}`;
    throw new ApiError(code, detail);
  }
  return value;
}
function reply(value: unknown): Reply {
  if (object(value) && value.ok === true && 'value' in value) return {ok: true, value: value.value};
  if (object(value) && value.ok === false && object(value.error) && typeof value.error.code === 'string' && typeof value.error.message === 'string')
    return {ok: false, error: {code: value.error.code, message: value.error.message}};
  throw new Error('服务响应格式不完整，操作结果尚未确认。');
}
function requireValue(result: Reply): unknown {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

/** Web downloads have no native rename dialog; keep proposals within every score exporter limit. */
function exportFilename(proposed: string): string {
  const suffix = ['.shengxu.zip', '.jianpu.zip', '.musicxml', '.mid', '.wav', '.pdf']
    .find(extension => proposed.toLowerCase().endsWith(extension));
  if (!suffix) return proposed; // Let the service reject unsupported formats.
  const extension = proposed.slice(-suffix.length);
  let stem = [...proposed.slice(0, -suffix.length)]
    .map(character => character.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(character) ? '_' : character)
    .join('').trim().replace(/[. ]+$/, '');
  if (!stem) stem = 'score';
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(stem)) stem = 'score-' + stem;
  let shortened = '';
  for (const character of stem) {
    if (shortened.length + character.length + extension.length > 100) break;
    shortened += character;
  }
  return (shortened.replace(/[. ]+$/, '') || 'score') + extension;
}

/** The picker supplies a File, never a path or permission to read any other file. */
function pickFile(kind: 'audio' | 'midi'): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = kind === 'midi' ? '.mid,.midi,audio/midi' : '.wav,.mp3,.flac,.ogg,.m4a,.aac,audio/*';
    input.hidden = true;
    let settled = false;
    const finish = (file: File | null) => {if (settled) return; settled = true; input.remove(); resolve(file);};
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), {once: true});
    input.addEventListener('cancel', () => finish(null), {once: true});
    document.body.append(input); input.click();
  });
}

export class HttpBridge implements DesktopBridge {
  private state: BridgeState = {connected: true, message: '', downloads: [], uploading: false};
  private listeners = new Set<() => void>();
  private changes = new Set<(event: Change) => void>();
  private handles = new Map<string, File>();
  private fileHandles = new WeakMap<File, string>();
  private outputReads = new Map<string, Promise<void>>();
  private events: EventSource;
  readonly session: WebSession;

  constructor(session: WebSession) {
    this.session = session;
    this.events = new EventSource('/api/events', {withCredentials: true});
    this.events.onopen = () => this.patch({connected: true, message: ''});
    this.events.onerror = () => this.patch({connected: false, message: '实时连接暂时中断，正在重连；已保存工程仍保留在服务端。'});
    this.events.onmessage = event => {
      try {
        const value: unknown = JSON.parse(event.data);
        if (!object(value) || typeof value.type !== 'string' || value.project_id !== undefined && typeof value.project_id !== 'string') return;
        for (const listener of this.changes) listener({type: value.type, ...(value.project_id ? {project_id: String(value.project_id)} : {})});
      } catch {this.patch({message: '收到无法读取的任务通知，请刷新任务状态。'});}
    };
  }
  subscribe = (listener: () => void) => {this.listeners.add(listener); return () => {this.listeners.delete(listener);};};
  getSnapshot = () => this.state;
  private patch(patch: Partial<BridgeState>) {this.state = {...this.state, ...patch}; for (const listener of this.listeners) listener();}
  onChange(listener: (event: Change) => void) {this.changes.add(listener); return () => {this.changes.delete(listener);};}
  // The HTTP host owns its audio worker. These Electron-only channels are intentionally unused.
  onAudio(_listener: Parameters<DesktopBridge['onAudio']>[0]): void {void _listener;}
  audioReply(_id: string, _result: unknown): void {void _id; void _result;}
  close() {this.events.close(); this.changes.clear(); this.handles.clear();}
  filePath(file: File): string {
    const known = this.fileHandles.get(file); if (known) return known;
    const handle = `web-file-${crypto.randomUUID()}`;
    this.fileHandles.set(file, handle); this.handles.set(handle, file); return handle;
  }
  private async rpc(tool: string, params: Record<string, unknown>): Promise<Reply> {
    return reply(await json(await fetch('/api/rpc', {method: 'POST', credentials: 'include',
      headers: {'Content-Type': 'application/json', 'X-ShengXu-CSRF': this.session.csrfToken}, body: JSON.stringify({tool, params})})));
  }
  private async upload(file: File, kind: 'audio' | 'midi' | 'project'): Promise<Reply> {
    this.patch({uploading: true});
    try {
      if(kind==='project')return await this.uploadProject(file);
      return reply(await json(await fetch(`/api/uploads?kind=${kind}&name=${encodeURIComponent(file.name)}`, {
        method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/octet-stream', 'X-ShengXu-CSRF': this.session.csrfToken}, body: file,
      })));
    } finally {this.patch({uploading: false});}
  }
  private async uploadProject(file:File):Promise<Reply>{
    const limit=typeof this.session.limits.projectBytes==='number'?this.session.limits.projectBytes:256*1024**2;
    if(file.size<1||file.size>limit)throw new ApiError('LIMIT_EXCEEDED','工程包为空或超过本站限制');
    const headers={'Content-Type':'application/json','X-ShengXu-CSRF':this.session.csrfToken};
    const initialized=requireValue(reply(await json(await fetch('/api/uploads/project/init',{method:'POST',credentials:'include',headers,
      body:JSON.stringify({name:file.name,bytes:file.size})}))));
    if(!object(initialized)||typeof initialized.upload_id!=='string'||!/^[a-f0-9-]{36}$/.test(initialized.upload_id)||initialized.chunk_bytes!==8*1024**2)
      throw new Error('工程分片上传凭据无效');
    const endpoint=`/api/uploads/project/${initialized.upload_id}`,chunkBytes=8*1024**2;
    try{
      for(let offset=0;offset<file.size;offset+=chunkBytes){
        const chunk=file.slice(offset,Math.min(offset+chunkBytes,file.size)),bytes=await chunk.arrayBuffer();
        const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
        const received=requireValue(reply(await json(await fetch(`${endpoint}?offset=${offset}`,{method:'POST',credentials:'include',
          headers:{'Content-Type':'application/octet-stream','X-ShengXu-CSRF':this.session.csrfToken,'X-ShengXu-Chunk-SHA256':digest},body:chunk}))));
        if(!object(received)||received.upload_id!==initialized.upload_id||received.received_bytes!==offset+chunk.size)throw new Error('工程分片接收结果未确认');
      }
      const completed=reply(await json(await fetch(endpoint+'/complete',{method:'POST',credentials:'include',headers,body:JSON.stringify({bytes:file.size})})));
      const value=requireValue(completed);
      if(!object(value)||value.upload_id!==initialized.upload_id||value.bytes!==file.size||typeof value.sha256!=='string'||!/^[a-f0-9]{64}$/.test(value.sha256))throw new Error('工程上传完整性未确认');
      return completed;
    }catch(error){
      await fetch(endpoint+'/cancel',{method:'POST',credentials:'include',headers,body:'{}'}).catch(()=>{});throw error;
    }
  }
  private rememberJob(value: unknown, fallbackLabel = '导出文件') {
    if (!object(value) || typeof value.job_id !== 'string') return;
    const id = value.job_id;
    const old = this.state.downloads.find(job => job.id === id);
    if (!old && !['score_export', 'project_export', 'audio_export'].includes(String(value.kind)) && fallbackLabel === '导出文件') return;
    const status = typeof value.status === 'string' ? value.status : old?.status ?? 'queued';
    const request = object(value.request) ? value.request : {};
    const item: DownloadJob = {id, projectId: typeof value.project_id === 'string' ? value.project_id : old?.projectId,
      label: typeof request.output_name === 'string' ? request.output_name : old?.label ?? fallbackLabel,
      status, files: old?.files ?? [], error: object(value.error) && typeof value.error.message === 'string' ? value.error.message : old?.error ?? ''};
    this.patch({downloads: [item, ...this.state.downloads.filter(job => job.id !== id)].slice(0, 100)});
    if (status === 'completed' && !item.files.length && !item.error) void this.loadOutputs(id);
  }
  loadOutputs(id: string): Promise<void> {
    const active = this.outputReads.get(id); if (active) return active;
    const run = (async () => {
      try {
        const value = await json(await fetch(`/api/jobs/${encodeURIComponent(id)}/outputs`, {credentials: 'include'}));
        if (!object(value) || !Array.isArray(value.items)) throw new Error('下载清单不完整。');
        const files = value.items.map(item => {
          if (!object(item) || typeof item.name !== 'string' || typeof item.url !== 'string' || !Number.isSafeInteger(item.bytes) || Number(item.bytes) < 0 || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(item.sha256)) throw new Error('下载文件信息无效。');
          const url = new URL(item.url, location.origin);
          if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) throw new Error('下载地址不属于当前服务。');
          return {name: item.name, url: url.pathname + url.search, bytes: Number(item.bytes), sha256: item.sha256};
        });
        this.patch({downloads: this.state.downloads.map(job => job.id === id ? {...job, files, error: files.length ? '' : '任务没有可下载文件。'} : job)});
      } catch (error) {
        this.patch({downloads: this.state.downloads.map(job => job.id === id ? {...job, error: errorMessage(error)} : job)});
      } finally {this.outputReads.delete(id);}
    })();
    this.outputReads.set(id, run); return run;
  }
  private historyRead=0;
  async refreshDownloads(projectId:string):Promise<boolean>{
    const token=++this.historyRead;
    const value=requireValue(await this.rpc('export_jobs',{project_id:projectId,limit:100}));
    if(token!==this.historyRead)return false;
    if(!object(value)||value.project_id!==projectId||!Array.isArray(value.items))throw new Error('导出历史的工程身份无效');
    if(value.items.some(item=>!object(item)||item.project_id!==projectId||typeof item.job_id!=='string'||!['score_export','project_export'].includes(String(item.kind))))
      throw new Error('导出历史包含不属于当前工程的任务');
    for(const item of [...value.items].reverse())this.rememberJob(item);
    return value.has_more===true;
  }
  async call(tool: string, params: Record<string, unknown> = {}): Promise<Reply> {
    try {
      if (tool === 'choose_export' && !params.retry_job_id && typeof params.name === 'string')
        params = {...params, name: exportFilename(params.name)};
      if (tool === 'choose_intake_source' || tool === 'choose_midi_import') {
        const kind = tool === 'choose_midi_import' || params.kind === 'midi' ? 'midi' : 'audio';
        const file = await pickFile(kind); return file ? await this.upload(file, kind) : {ok: true, value: {cancelled: true}};
      }
      if (tool === 'native_import_project') {
        const handle = typeof params.path === 'string' ? params.path : '';
        const file = this.handles.get(handle); if (!file) throw new Error('未找到本次选择的工程包，请重新选择文件。');
        const uploaded = requireValue(await this.upload(file, 'project'));
        if (!object(uploaded) || typeof uploaded.upload_id !== 'string') throw new Error('服务未返回工程包上传凭据。');
        const result = await this.rpc(tool, {upload_id: uploaded.upload_id, operation_id: params.operation_id});
        if (result.ok) this.handles.delete(handle);
        return result;
      }
      if (tool === 'project_media' || tool === 'media_get') {
        const query = new URLSearchParams();
        for (const key of tool === 'project_media' ? ['project_id', 'asset_id'] : ['revision_id']) {
          if (typeof params[key] !== 'string') throw new Error('素材身份不完整。');
          query.set(key, String(params[key]));
        }
        const response = await fetch(`/api/media?${query}`, {credentials: 'include'});
        if (!response.ok) {await json(response); throw new Error('素材读取失败。');}
        return {ok: true, value: {bytes: new Uint8Array(await response.arrayBuffer()), mime: response.headers.get('Content-Type') || 'application/octet-stream'}};
      }
      if (tool === 'native_action' && params.action === 'show-production-file') {
        if (typeof params.job_id !== 'string') throw new Error('请选择导出任务后下载文件。');
        const value = requireValue(await this.rpc('job_status', {job_id: params.job_id}));
        this.rememberJob(value, '已导出文件'); await this.loadOutputs(params.job_id);
        return {ok: true, value: {available_in_downloads: true}};
      }
      const result = await this.rpc(tool, params);
      if (result.ok) {
        if (['score_export', 'project_export', 'audio_export'].includes(tool)) this.rememberJob(result.value, tool === 'project_export' ? '完整工程包' : '乐谱导出');
        else if (tool === 'job_status') this.rememberJob(result.value);
        else if (tool === 'score_export_jobs' && object(result.value) && Array.isArray(result.value.items)) result.value.items.forEach(item => this.rememberJob(item));
      }
      return result;
    } catch (error) {return {ok: false, error: {code: error instanceof ApiError ? error.code : 'WEB_REQUEST_FAILED', message: errorMessage(error)}};}
  }
}

export async function connectHttpBridge(): Promise<HttpBridge> {
  const value = await json(await fetch('/api/session', {credentials: 'include', cache: 'no-store', headers: {'X-ShengXu-Client': 'web'}}));
  if (!object(value) || typeof value.csrfToken !== 'string' || !value.csrfToken || typeof value.workspaceId !== 'string' || !value.workspaceId)
    throw new Error('工作区会话尚未建立，请检查服务配置后重试。');
  const bridge = new HttpBridge({csrfToken: value.csrfToken, workspaceId: value.workspaceId,
    capabilities: object(value.capabilities) ? value.capabilities : {}, limits: object(value.limits) ? value.limits : {}});
  window.shengxu = bridge;
  return bridge;
}
