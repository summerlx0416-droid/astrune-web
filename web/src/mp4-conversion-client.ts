import type {WebSession} from './http-bridge';

export interface Mp4ConversionJob {
  id: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  sourceName: string;
  outputName: string;
  createdAt: string;
  progress: number;
  durationSeconds?: number;
  bytes?: number;
  downloadUrl?: string;
  error?: {code: string; message: string};
}
export interface Mp4UploadProgress {
  phase: 'uploading' | 'validating' | 'starting' | 'waiting';
  uploadedBytes: number;
  totalBytes: number;
}
const MiB = 1024 * 1024;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const positiveNumber = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
const aborted = () => new DOMException('上传已取消。', 'AbortError');
function requireActive(signal: AbortSignal) {if (signal.aborted) throw aborted();}

export class Mp4ApiError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, readonly retryAfterMs = 2000) {super(message);}
}
export function mp4ErrorMessage(error: unknown): string {
  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) return '连接中断，请检查网络并刷新转换记录，确认任务状态后再试。';
  return error instanceof Error ? error.message : String(error);
}
export function mp4Limits(session: WebSession) {
  return {bytes: Math.min(256 * MiB, positiveNumber(session.limits.mp4Bytes, 256 * MiB)),
    seconds: Math.min(300, positiveNumber(session.limits.mp4Seconds, 300)),
    chunkBytes: Math.min(8 * MiB, positiveNumber(session.limits.mp4ChunkBytes, 8 * MiB))};
}
export function validateMp4File(file: File, maxBytes: number): void {
  if (!/\.mp4$/i.test(file.name)) throw new Error('请选择 MP4 视频文件（.mp4）。');
  if (!file.size) throw new Error('这个文件为空，请重新选择 MP4 视频。');
  if (file.size > maxBytes) throw new Error(`文件超过 ${Math.round(maxBytes / MiB)} MB，请先缩小视频后重试。`);
}
export function mp4DownloadPath(id: string) {return `/api/mp4/conversions/${encodeURIComponent(id)}/download`;}
export function readMp4Job(value: unknown, expectedId?: string): Mp4ConversionJob {
  if (!object(value) || typeof value.id !== 'string' || !value.id || expectedId !== undefined && value.id !== expectedId ||
    !['running', 'completed', 'failed', 'cancelled', 'interrupted'].includes(String(value.status)) ||
    typeof value.sourceName !== 'string' || typeof value.outputName !== 'string' || typeof value.createdAt !== 'string' ||
    typeof value.progress !== 'number' || !Number.isFinite(value.progress) || value.progress < 0 || value.progress > 1 ||
    value.durationSeconds !== undefined && (typeof value.durationSeconds !== 'number' || !Number.isFinite(value.durationSeconds) || value.durationSeconds <= 0) ||
    value.bytes !== undefined && (typeof value.bytes !== 'number' || !Number.isSafeInteger(value.bytes) || value.bytes < 0) ||
    value.downloadUrl !== undefined && value.downloadUrl !== mp4DownloadPath(value.id) ||
    value.error !== undefined && (!object(value.error) || typeof value.error.code !== 'string' || typeof value.error.message !== 'string'))
    throw new Error('转换任务的状态或身份不完整，请刷新转换记录后重试。');
  return value as unknown as Mp4ConversionJob;
}
export function mergeMp4Jobs(previous: readonly Mp4ConversionJob[], incoming: readonly Mp4ConversionJob[]): Mp4ConversionJob[] {
  const jobs = new Map(previous.map(job => [job.id, job]));
  for (const job of incoming) {
    const known = jobs.get(job.id);
    // A delayed poll must never turn a completed/cancelled task back into a running one.
    if (!known || known.status === 'running' || job.status !== 'running') jobs.set(job.id, job);
  }
  return [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
function waitForRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  requireActive(signal);
  return new Promise((resolve, reject) => {
    const cancel = () => {clearTimeout(timer); signal.removeEventListener('abort', cancel); reject(aborted());};
    const timer = setTimeout(() => {signal.removeEventListener('abort', cancel); resolve();}, delayMs);
    signal.addEventListener('abort', cancel, {once: true});
  });
}
function retryDelay(header: string | null): number {
  if (!header) return 2000;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.max(250, seconds * 1000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(250, date - Date.now()) : 2000;
}

export class Mp4ConversionClient {
  constructor(readonly session: WebSession, private readonly request: typeof fetch = globalThis.fetch.bind(globalThis)) {}

  private async json(path: string, method: 'GET' | 'POST', body?: BodyInit, signal?: AbortSignal, headers?: Record<string, string>): Promise<unknown> {
    const response = await this.request(path, {method, credentials: 'include', mode: 'same-origin', redirect: 'error', signal,
      headers: method === 'POST' ? {'X-ShengXu-CSRF': this.session.csrfToken, 'Content-Type': 'application/json', ...headers} : undefined, body});
    let value: unknown;
    try {value = await response.json();} catch {
      if (response.status === 429) throw new Mp4ApiError('BUSY', '服务繁忙，正在等待后重试。', 429, retryDelay(response.headers.get('Retry-After')));
      throw new Error(`服务响应无法读取（HTTP ${response.status}），请刷新转换记录确认状态。`);
    }
    if (object(value) && value.ok === false && object(value.error) && typeof value.error.code === 'string' && typeof value.error.message === 'string')
      throw new Mp4ApiError(value.error.code, value.error.message, response.status, retryDelay(response.headers.get('Retry-After')));
    if (!response.ok) throw new Mp4ApiError(`HTTP_${response.status}`, `转换服务返回 HTTP ${response.status}，请稍后重试。`, response.status, retryDelay(response.headers.get('Retry-After')));
    if (!object(value) || value.ok !== true || !('value' in value)) throw new Error('转换服务响应不完整，操作结果尚未确认。');
    return value.value;
  }
  async listJobs(signal?: AbortSignal): Promise<Mp4ConversionJob[]> {
    const value = await this.json('/api/mp4/conversions', 'GET', undefined, signal);
    if (!object(value) || !Array.isArray(value.items)) throw new Error('转换记录无法读取，请稍后刷新。');
    return value.items.map(job => readMp4Job(job));
  }
  async getJob(id: string, signal?: AbortSignal) {return readMp4Job(await this.json(`/api/mp4/conversions/${encodeURIComponent(id)}`, 'GET', undefined, signal), id);}
  async cancelJob(id: string) {return readMp4Job(await this.json(`/api/mp4/conversions/${encodeURIComponent(id)}/cancel`, 'POST', '{}'), id);}

  async uploadAndConvert(file: File, signal: AbortSignal, onProgress: (progress: Mp4UploadProgress) => void): Promise<Mp4ConversionJob> {
    const limits = mp4Limits(this.session);
    validateMp4File(file, limits.bytes);
    if (!globalThis.crypto?.subtle) throw new Error('浏览器尚未提供文件校验能力，请使用本站 HTTPS 或本机地址重新打开。');
    let uploadId = '', uploadedBytes = 0, taskMayExist = false;
    const progress = (phase: Mp4UploadProgress['phase']) => onProgress({phase, uploadedBytes, totalBytes: file.size});
    const retryBusy = async <T,>(action: () => Promise<T>, phase: Mp4UploadProgress['phase']): Promise<T> => {
      for (;;) {
        requireActive(signal);
        try {progress(phase); return await action();}
        catch (error) {
          if (!(error instanceof Mp4ApiError) || error.status !== 429) throw error;
          progress('waiting'); await waitForRetry(error.retryAfterMs, signal);
        }
      }
    };
    try {
      // Let init return its opaque identity even after cancellation, so it can be cleaned up.
      const initial = await retryBusy(() => this.json('/api/uploads/mp4/init', 'POST', JSON.stringify({name: file.name, bytes: file.size})), 'uploading');
      if (!object(initial) || typeof initial.upload_id !== 'string' || !initial.upload_id) throw new Error('服务未返回有效的上传编号，请重试。');
      uploadId = initial.upload_id;
      if (!Number.isSafeInteger(initial.chunk_bytes) || Number(initial.chunk_bytes) <= 0 || Number(initial.chunk_bytes) > limits.chunkBytes || initial.total_bytes !== file.size)
        throw new Error('上传分块限制或文件大小未通过核对，本次已停止。');
      const chunkBytes = Number(initial.chunk_bytes), uploadPath = `/api/uploads/mp4/${encodeURIComponent(uploadId)}`;
      while (uploadedBytes < file.size) {
        requireActive(signal);
        const chunk = await file.slice(uploadedBytes, uploadedBytes + chunkBytes).arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', chunk);
        const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        await retryBusy(() => this.json(`${uploadPath}?offset=${uploadedBytes}`, 'POST', chunk, signal,
          {'Content-Type': 'application/octet-stream', 'X-ShengXu-Chunk-SHA256': sha256}), 'uploading');
        uploadedBytes += chunk.byteLength; progress('uploading');
      }
      const complete = await retryBusy(() => this.json(`${uploadPath}/complete`, 'POST', JSON.stringify({bytes: file.size}), signal), 'validating');
      if (!object(complete) || complete.upload_id !== uploadId || complete.bytes !== file.size || typeof complete.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(complete.sha256))
        throw new Error('上传文件的完整性未通过服务核对，本次已停止。');
      return await retryBusy(async () => {
        // Do not abort a dispatched conversion POST: a lost response can hide an already running task.
        taskMayExist = true;
        try {return readMp4Job(await this.json('/api/mp4/conversions', 'POST', JSON.stringify({upload_id: uploadId})));}
        catch (error) {if (error instanceof Mp4ApiError) taskMayExist = false; throw error;}
      }, 'starting');
    } catch (error) {
      if (uploadId && !taskMayExist) {
        try {await this.json(`/api/uploads/mp4/${encodeURIComponent(uploadId)}/cancel`, 'POST', '{}');}
        catch {throw new Error('上传已停止，但服务端临时文件清理尚未确认，请稍后重试。', {cause: error});}
      }
      throw error;
    }
  }

  async download(job: Mp4ConversionJob, signal?: AbortSignal): Promise<Blob> {
    if (job.status !== 'completed') throw new Error('转换尚未完成，请等待后下载。');
    const response = await this.request(mp4DownloadPath(job.id), {credentials: 'include', mode: 'same-origin', redirect: 'error', signal});
    if (!response.ok) {
      let detail = `下载失败（HTTP ${response.status}），请稍后重试。`;
      try {const value: unknown = await response.json(); if (object(value) && object(value.error) && typeof value.error.message === 'string') detail = value.error.message;} catch { /* Keep the HTTP detail. */ }
      throw new Error(detail);
    }
    if (!/^(audio\/mpeg|application\/octet-stream)(?:;|$)/i.test(response.headers.get('Content-Type') ?? '')) throw new Error('下载响应不是 MP3 文件，请刷新转换记录后重试。');
    const blob = await response.blob();
    if (!blob.size || job.bytes !== undefined && blob.size !== job.bytes) throw new Error('下载文件不完整，请重新下载。');
    return blob;
  }
}
