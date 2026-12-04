import {afterEach, describe, expect, it, vi} from 'vitest';
import {CommandService} from '../../src/domain/commands';
import type {Asset} from '../../src/domain/model';
import type {WorkbenchController} from '../../src/features/controller';
import type {LibraryAsset} from '../../src/storage/desktop';
import type {ProcessingJob} from '../../src/storage/processing';
import {
  attachSeparatedSource, mergeSeparationJob, parseSeparationRange, pollSeparationJobs, readSeparationEngine,
  readSeparationJob, separationOutputs, separationOwner, separationReady, sourceSeparationHistory, submitSourceSeparation,
} from './SourceSeparation';

afterEach(() => vi.useRealTimers());
function fixture() {
  const service = new CommandService();
  const result = service.execute({commandId: 'create', projectId: 'project-1', expectedRevision: 0, source: 'user', type: 'project.create', params: {name: 'Separation test', template: 'light'}});
  if (!result.ok) throw new Error(result.error.message);
  const asset: Asset = {id: 'audio-1', name: 'original.wav', kind: 'audio', hash: 'a'.repeat(64), size: 128, mime: 'audio/wav', durationSec: 45,
    sampleRate: 44100, channels: 2, peaks: [], provenance: 'test fixture'};
  service.project!.assets[asset.id] = asset;
  const state = {project: service.project, desktopStatus: {library_id: 'library-1'}} as WorkbenchController['state'];
  const rpc = vi.fn<(tool: string, params?: Record<string, unknown>) => Promise<unknown>>();
  const controller = {state, libraryRequest: async <T,>(tool: string, params?: Record<string, unknown>): Promise<T> => await rpc(tool, params) as T};
  return {controller, rpc, asset, owner: separationOwner(controller, service.project!)};
}
function output(id = 'vocals', hash = 'b'.repeat(64)): LibraryAsset {
  return {asset_id: 'asset-' + id, revision_id: 'revision-' + id, name: id === 'vocals' ? '估计人声' : '估计伴奏', kind: 'audio',
    blob_hash: hash, size: 64, mime: 'audio/wav', duration_sec: 12, sample_rate: 44100, channels: 2, peaks: [],
    tags: [id], collections: [], favorite: false, archived: false, imported_at: '2026-10-29T00:00:00Z', last_used: null,
    bpm: null, bpm_source: null, key: null, availability: 'available', slice: null, sources: [], references: []};
}
function job(patch: Partial<ProcessingJob> = {}): ProcessingJob {
  return {job_id: 'job-1', kind: 'audio_separate', status: 'running', stage: '实际处理阶段', created_at: '2026-10-29T00:00:00Z', progress: .3,
    operation_id: 'operation-1', source_revision_ids: ['source-revision'], ...patch};
}
function finished(patch: Partial<ProcessingJob> = {}): ProcessingJob {
  return job({status: 'succeeded', progress: 1, result: {assets: [output(), output('accompaniment', 'c'.repeat(64))]}, ...patch});
}

describe('range and deployment availability', () => {
  it('accepts an exact 30-second selection without extending past the actual audio', () => {
    expect(parseSeparationRange('15', '45', 45)).toEqual({start: 15, end: 45});
  });
  it.each([['', '12'], ['0', 'NaN'], ['0', 'Infinity'], ['-1', '12'], ['12', '12'], ['0', '30.001'], ['20', '46']])('refuses invalid range %s to %s', (start, end) => {
    expect(() => parseSeparationRange(start, end, 45)).toThrow();
  });
  it('keeps undeployed and unavailable services distinct from usable separation', () => {
    expect(separationReady(readSeparationEngine({state: 'not_installed', root: null, capabilities: []}))).toBe(false);
    expect(separationReady(readSeparationEngine({state: 'unavailable', reason: '未配置'}))).toBe(false);
    expect(separationReady(readSeparationEngine({state: 'ready', root: '/owned/engine', capabilities: ['analyze']}))).toBe(false);
    expect(separationReady(readSeparationEngine({state: 'ready', root: '/owned/engine', capabilities: ['separate']}))).toBe(true);
    expect(() => readSeparationEngine({state: 'ready', capabilities: ['separate']})).toThrow('信息不完整');
  });
});

describe('bounded source submission', () => {
  it('resolves the actual project asset revision and submits only the explicitly selected two-stem range', async () => {
    const {controller, rpc, owner} = fixture();
    rpc.mockResolvedValueOnce({revision_id: 'source-revision'}).mockResolvedValueOnce(job());
    const result = await submitSourceSeparation(controller, owner, 'audio-1', '5', '17');
    expect(rpc.mock.calls[0]).toEqual(['project_asset_revision', {project_id: owner.projectId, asset_id: 'audio-1'}]);
    expect(rpc.mock.calls[1]).toEqual(['audio_separate', expect.objectContaining({asset_revision_id: 'source-revision', start_sec: 5, end_sec: 17,
      model_id: 'htdemucs', stem_mode: 'two', parameters: {segment_sec: 4, overlap: .25, shifts: 0, threads: 4}, operation_id: expect.any(String)})]);
    expect(result.sourceRevisionId).toBe('source-revision');
    expect(controller.state.project!.assets['audio-1'].hash).toBe('a'.repeat(64));
    expect(rpc.mock.calls.some(([tool]) => tool === 'note_transcribe')).toBe(false);
  });
  it.each(['project', 'branch', 'version', 'library', 'asset'] as const)('does not submit after %s changes during source resolution', async change => {
    const {controller, rpc, owner} = fixture();
    rpc.mockImplementationOnce(async () => {
      if (change === 'project') controller.state.project!.id = 'another-project';
      if (change === 'branch') controller.state.project!.activeBranchId = 'another-branch';
      if (change === 'version') controller.state.project!.version++;
      if (change === 'library') controller.state.desktopStatus!.library_id = 'another-library';
      if (change === 'asset') controller.state.project!.assets['audio-1'].hash = 'd'.repeat(64);
      return {revision_id: 'source-revision'};
    });
    await expect(submitSourceSeparation(controller, owner, 'audio-1', '0', '12')).rejects.toThrow();
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it('rejects an unrelated task reply instead of adopting it as the submitted source', async () => {
    const {controller, rpc, owner} = fixture();
    rpc.mockResolvedValueOnce({revision_id: 'source-revision'}).mockResolvedValueOnce(job({source_revision_ids: ['another-source']}));
    await expect(submitSourceSeparation(controller, owner, 'audio-1', '0', '12')).rejects.toThrow('来源');
  });
});

describe('history and task lifecycle', () => {
  it('restores only the selected source jobs plus workspace self-tests and retains actual failures', () => {
    const failure = job({status: 'failed', error: {code: 'MODEL_MISSING', message: '实际模型错误'}});
    const selfTest = job({job_id: 'self-test', kind: 'engine_self_test', source_revision_ids: []});
    const results = sourceSeparationHistory([failure, job({job_id: 'foreign', source_revision_ids: ['foreign-source']}), selfTest,
      job({job_id: 'unrelated-kind', kind: 'audio_analyze'})], 'source-revision');
    expect(results.map(result => result.job_id)).toEqual(['job-1', 'self-test']);
    expect(readSeparationJob(results[0], 'job-1', 'source-revision').error).toEqual({code: 'MODEL_MISSING', message: '实际模型错误'});
    expect(separationOutputs(failure)).toEqual([]);
  });
  it('does not let a late running response overwrite a succeeded task', () => {
    expect(mergeSeparationJob([finished()], job())[0].status).toBe('succeeded');
    expect(() => readSeparationJob(job({job_id: 'different'}), 'job-1')).toThrow('身份');
  });
  it('stops polling on disposal and ignores an in-flight result without cancelling the service task', async () => {
    vi.useFakeTimers();
    const {controller, rpc} = fixture();
    let finish!: (value: unknown) => void;
    rpc.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const update = vi.fn(), error = vi.fn(), stop = pollSeparationJobs(controller, () => [job()], update, error, 10);
    expect(rpc).toHaveBeenCalledTimes(1);
    stop(); finish(finished()); await Promise.resolve(); await Promise.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(update).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled();
    expect(rpc.mock.calls.map(([tool]) => tool)).toEqual(['job_status']);
  });
  it('does not automatically retry a waiting-for-engine task', async () => {
    vi.useFakeTimers();
    const {controller, rpc} = fixture();
    const stop = pollSeparationJobs(controller, () => [job({status: 'waiting_for_engine'})], vi.fn(), vi.fn(), 10);
    await vi.advanceTimersByTimeAsync(100); stop();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('explicit attachment and genuine readback', () => {
  it('rejects incomplete, corrupt or duplicate result assets', () => {
    expect(() => separationOutputs(finished({result: {assets: [output()]}}))).toThrow('两份');
    expect(() => separationOutputs(finished({result: {assets: [output(), output()]}}))).toThrow('身份');
    expect(() => separationOutputs(finished({result: {assets: [output(), {...output('accompaniment'), availability: 'corrupt'}]}}))).toThrow('可用性');
  });
  it('does not call onAttach if the owner changes while checking the real completed job', async () => {
    const {controller, rpc, owner} = fixture(), onAttach = vi.fn(async () => {}), selected = separationOutputs(finished())[0];
    rpc.mockImplementationOnce(async () => {controller.state.project!.activeBranchId = 'different'; return finished();});
    await expect(attachSeparatedSource(controller, owner, 'job-1', 'source-revision', selected, onAttach)).rejects.toThrow('工作区');
    expect(onAttach).not.toHaveBeenCalled();
  });
  it('does not attach a stale hash or a still-running task', async () => {
    const {controller, rpc, owner} = fixture(), onAttach = vi.fn(async () => {}), selected = separationOutputs(finished())[0];
    rpc.mockResolvedValueOnce(finished({result: {assets: [output('vocals', 'd'.repeat(64)), output('accompaniment')]}}));
    await expect(attachSeparatedSource(controller, owner, 'job-1', 'source-revision', selected, onAttach)).rejects.toThrow('已变化');
    rpc.mockResolvedValueOnce(job());
    await expect(attachSeparatedSource(controller, owner, 'job-1', 'source-revision', selected, onAttach)).rejects.toThrow('尚未成功');
    expect(onAttach).not.toHaveBeenCalled();
  });
  it('does not claim inclusion from callback resolution alone and confirms only the actual project blob readback', async () => {
    const {controller, rpc, owner, asset} = fixture(), selected = separationOutputs(finished())[0];
    rpc.mockResolvedValue(finished());
    const unresolved = vi.fn(async () => {});
    expect(await attachSeparatedSource(controller, owner, 'job-1', 'source-revision', selected, unresolved)).toBe(false);
    expect(unresolved).toHaveBeenCalledWith('revision-vocals', owner);
    const attached = vi.fn(async () => {
      controller.state.project!.assets['stem-1'] = {...asset, id: 'stem-1', hash: selected.blob_hash, size: selected.size, durationSec: selected.duration_sec};
      controller.state.project!.version++;
    });
    expect(await attachSeparatedSource(controller, owner, 'job-1', 'source-revision', selected, attached)).toBe(true);
    expect(controller.state.project!.assets['audio-1'].hash).toBe('a'.repeat(64));
    expect(rpc.mock.calls.every(([tool]) => tool === 'job_status')).toBe(true);
  });
});
