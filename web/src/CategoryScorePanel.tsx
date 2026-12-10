import {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties} from 'react';
import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import {working, uid, type Project} from '../../src/domain/model';
import type {WorkbenchController} from '../../src/features/controller';
import {useBlobUrl} from '../../src/features/hooks';
import type {NoteDocument} from '../../src/score/types';
import {TranscriptionLoading} from '../../src/features/TranscriptionLoading';
import {GAME_PRESETS} from '../../src/score/game-presets';
import {ScorePlayer, ringUntilRepeat} from './local/playback/score-player';
import {publishStarCue} from './star-cue';
import {engraveCategoryScore, generateCategoryScore, type CategoryScore} from './local/exports/category-score';
import type {CategorySettings, ScoreCategory} from './local/exports/category-core';
import type {LocalDownloads} from './local/downloads';
import {CategoryIcon} from './CategoryIcons';
import {categoryCopy, NoteStrip, pitchName, StageGhost, StageSpecimen} from './CategoryStage';
import {ExportOrbit} from './ExportOrbit';
import {ScoreViewer} from './ScoreViewer';
import {GameKeyPad} from './GameKeyPad';
import {WaveformTrimmer} from './WaveformTrimmer';
import './category-score.css';
import './category-stage.css';

interface StoredScore {binding:string; score:CategoryScore; paper:'pending'|'ready'|'failed'; paperError?:string}
type DownloadKind = 'midi' | 'package' | 'musicxml' | 'mp3';
const RATE_STEPS = [0.5, 0.75, 1, 1.25] as const;

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const segmentEnd = (seconds: number) => String(Math.min(600, seconds));

function noteSource(project: Project): {document: NoteDocument; revisionId: string} | undefined {
  const current = working(project).noteDocument;
  if (current) return {document: current, revisionId: current.sourceRawRevisionId ?? project.revisions.at(-1)?.id ?? project.id};
  const raw = project.revisions.filter(r => r.kind === 'snapshot' && r.composition.noteDocument?.stage === 'raw' && (r.midiImport || r.transcriptionImport)).at(-1);
  return raw?.composition.noteDocument ? {document: raw.composition.noteDocument, revisionId: raw.id} : undefined;
}

function resolveTranscriptionOrigin(project: Project, revisionId?: string, doc?: NoteDocument): {assetId: string; rangeStartSec: number} | undefined {
  if (doc) {
    return doc.source.kind === 'transcription'
      ? {assetId: doc.source.assetId, rangeStartSec: doc.source.rangeStartSec}
      : undefined;
  }
  if (revisionId) {
    const rev = project.revisions.find(r => r.id === revisionId)?.composition.noteDocument;
    if (rev?.source.kind === 'transcription') {
      return {assetId: rev.source.assetId, rangeStartSec: rev.source.rangeStartSec};
    }
  }
  return undefined;
}

export function CategoryScorePanel({
  controller, project, target, active, downloads, disabled, downloadRequest, onBusyChange, onEdit, onBackup,
}: {
  controller: WorkbenchController;
  project: Project;
  target: ScoreCategory;
  active: boolean;
  downloads: LocalDownloads;
  disabled: boolean;
  downloadRequest: number;
  onBusyChange: (busy: boolean) => void;
  onEdit: () => void;
  onBackup: () => void;
}) {
  const locale = useLocale();
  const say = (zh: string, en: string, es: string) => locale === 'zh' ? zh : locale === 'en' ? en : es;
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [settings, setSettings] = useState<CategorySettings>({
    bpm: 120, meter: '4/4', useSourceTiming: true, splitPitch: 60, tonicMidi: 62,
    gamePresetId: 'genshin-windsong-lyre', octaveFit: true, keyFit: true,
  });
  const [melodyFocusOverrides, setMelodyFocusOverrides] = useState<Partial<Record<ScoreCategory, boolean>>>({});
  const [vocalFocus, setVocalFocus] = useState(true);
  const [results, setResults] = useState<Partial<Record<ScoreCategory, StoredScore>>>({});
  const [view, setView] = useState<'input' | 'result' | 'listen' | 'download'>('input');
  const [downloaded, setDownloaded] = useState<DownloadKind | null>(null);
  const stageHost = useRef<HTMLDivElement>(null);
  const viewerAnchor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = stageHost.current; if (!host) return;
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const connection = (navigator as Navigator & {connection?: EventTarget & {saveData?: boolean}}).connection;
    let visible = false;
    const sync = () => {host.dataset.moving = String(active && visible && !document.hidden && !preference.matches && !connection?.saveData);};
    const observer = new IntersectionObserver(entries => {visible = entries.some(entry => entry.isIntersecting); sync();});
    observer.observe(host); sync();
    document.addEventListener('visibilitychange', sync);
    preference.addEventListener('change', sync);
    connection?.addEventListener('change', sync);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      preference.removeEventListener('change', sync);
      connection?.removeEventListener('change', sync);
    };
  }, [active]);

  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'transcribing' | 'generating' | 'download'>('generating');
  const [startedAt, setStartedAt] = useState(0);
  const [error, setError] = useState('');

  const audio = Object.values(project.assets).filter(a => a.kind === 'audio');
  const [audioId, setAudioId] = useState(audio[0]?.id ?? '');
  const [start, setStart] = useState('0');
  const [end, setEnd] = useState(segmentEnd(audio[0]?.durationSec ?? 0));
  const audioIdentity = audio.map(a => a.id + ':' + a.durationSec).join(',');

  useEffect(() => {
    if (audio.some(a => a.id === audioId && a.durationSec > 0)) return;
    const first = audio.find(a => a.durationSec > 0); if (!first) return;
    setAudioId(first.id); setStart('0'); setEnd(segmentEnd(first.durationSec));
  }, [audioIdentity, audioId]);

  const [player] = useState(() => new ScorePlayer());
  const playback = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const [audioMode, setAudioMode] = useState<'synth' | 'source'>('synth');
  const [sourcePlaying, setSourcePlaying] = useState(false);
  const [sourcePositionSec, setSourcePositionSec] = useState(0);
  const [idleSeekSec, setIdleSeekSec] = useState(0);
  const sourceAudioRef = useRef<HTMLAudioElement>(null);
  const sourceRafRef = useRef<number>(0);

  const operation = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const current = useRef({projectId: project.id, target});
  current.current = {projectId: project.id, target};

  // Use the saved project version instead of serializing the notes on each render.
  const source = noteSource(project);
  const defaultMelodyFocus = target !== 'notes' && (!source || source.document.source.kind === 'transcription');
  const melodyFocus = melodyFocusOverrides[target] ?? defaultMelodyFocus;
  const effectiveSettings = useMemo<CategorySettings>(() => ({...settings, melodyFocus}), [settings, melodyFocus]);
  const sourceKey = source
    ? `${project.id}:${project.version}:${source.revisionId}:${source.document.id}:${source.document.notes.length}`
    : 'empty';
  const binding = useMemo(() => `${sourceKey}\n${JSON.stringify(effectiveSettings)}`, [sourceKey, effectiveSettings]);
  const stored = results[target];
  const score = stored?.score;
  const isStale = !!stored && stored.binding !== binding;
  const awaitingPaper = active && !isStale && stored?.paper === 'pending' ? score : undefined;

  useEffect(() => {
    if (!awaitingPaper) return;
    const job = new AbortController();
    const category = awaitingPaper.category;
    async function engrave(fixed:CategoryScore) {
      try {
        const notation = await engraveCategoryScore(fixed,job.signal);
        if (job.signal.aborted) return;
        setResults(previous => {
          const row = previous[category];
          if (row?.score !== fixed) return previous;
          return {...previous,[category]:{...row,paper:'ready',paperError:undefined,score:{...fixed,...notation}}};
        });
      } catch (cause) {
        if (job.signal.aborted) return;
        setResults(previous => {
          const row = previous[category];
          return row?.score===fixed ? {...previous,[category]:{...row,paper:'failed',paperError:errorText(cause)}} : previous;
        });
      }
    }
    void engrave(awaitingPaper);
    return () => job.abort();
  }, [awaitingPaper]);

  const originInfo = useMemo(
    () => resolveTranscriptionOrigin(project, score?.sourceRevisionId ?? source?.revisionId, source?.document),
    [project, score?.sourceRevisionId, source?.revisionId, source?.document],
  );
  const sourceAudioBlob = originInfo ? controller.blobs.get(originInfo.assetId) : undefined;
  const sourceAudioUrl = useBlobUrl(sourceAudioBlob);
  const hasSourceAudio = !!sourceAudioUrl && !!originInfo;
  const sourceRangeStart = originInfo?.rangeStartSec ?? 0;

  const stopSourceAudio = useCallback((resetPosition = false) => {
    if (sourceRafRef.current) {
      cancelAnimationFrame(sourceRafRef.current);
      sourceRafRef.current = 0;
    }
    const el = sourceAudioRef.current;
    if (el && !el.paused) el.pause();
    setSourcePlaying(false);
    if (resetPosition) setSourcePositionSec(0);
  }, []);

  useEffect(() => {
    if (!hasSourceAudio && audioMode === 'source') {
      stopSourceAudio(true);
      setAudioMode('synth');
    }
  }, [hasSourceAudio, audioMode, stopSourceAudio]);

  const title = target === 'notes'
    ? say('原曲转 MIDI', 'Audio to MIDI', 'Audio a MIDI')
    : target === 'game'
      ? say('游戏乐谱', 'Game score', 'Partitura para juegos')
      : target === 'piano'
        ? say('钢琴谱', 'Piano score', 'Partitura de piano')
        : say('古筝谱', 'Guzheng score', 'Partitura de guzheng');
  const mainLabel = target === 'notes'
    ? say('一键转为 MIDI', 'Convert to MIDI', 'Convertir a MIDI')
    : target === 'game'
      ? say('一键生成游戏乐谱', 'Generate game score', 'Generar partitura de juego')
      : target === 'piano'
        ? say('一键生成钢琴谱', 'Generate piano score', 'Generar partitura de piano')
        : say('一键生成古筝谱', 'Generate guzheng score', 'Generar partitura de guzheng');

  const playbackKey = useRef<NoteDocument | null>(null);

  useEffect(() => {onBusyChange(busy); return () => onBusyChange(false);}, [busy, onBusyChange]);

  // Switching categories or modifying settings pauses active audio cleanly, but retains any generated score on screen.
  useEffect(() => {
    setDownloaded(null);
    setError('');
    setIdleSeekSec(0);
    playbackKey.current = null;
    stopSourceAudio(true);
    void player.stop();
    setView(results[target] ? 'result' : 'input');
  }, [target, binding, player, stopSourceAudio]);

  useEffect(() => {
    if (!active) {
      stopSourceAudio(false);
      void player.stop();
    }
  }, [active, player, stopSourceAudio]);

  const activePlaying = audioMode === 'source' && hasSourceAudio
    ? sourcePlaying
    : playbackKey.current === score?.document && playback.playing;
  const activePositionSec = audioMode === 'source' && hasSourceAudio
    ? sourcePositionSec
    : playbackKey.current === score?.document
      ? playback.positionSec
      : idleSeekSec;
  const activeRate = playback.playbackRate;

  useEffect(
    () => publishStarCue('score', activePlaying, activePositionSec),
    [activePlaying, activePositionSec],
  );
  useEffect(() => () => publishStarCue('score', false, 0), []);

  const seenDownloadRequest = useRef(downloadRequest);
  useEffect(() => {
    if (downloadRequest === seenDownloadRequest.current) return;
    seenDownloadRequest.current = downloadRequest;
    if (score) {
      player.pause();
      stopSourceAudio(false);
      setView('download');
      requestAnimationFrame(() => document.querySelector('.category-downloads')?.scrollIntoView({block: 'center'}));
    } else {
      document.querySelector('.category-score')?.scrollIntoView({block: 'start'});
    }
  }, [downloadRequest, score, player, stopSourceAudio]);

  useEffect(() => () => {
    operation.current?.abort();
    stopSourceAudio(true);
    void controller.cancelNoteTranscription().catch(() => {});
    void player.dispose();
  }, [controller, player, stopSourceAudio]);

  useEffect(() => {
    const hide = () => {
      if (document.hidden) {
        player.pause();
        stopSourceAudio(false);
      }
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [player, stopSourceAudio]);

  const lock = disabled || busy;
  const update = <K extends keyof CategorySettings>(key: K, value: CategorySettings[K]) => setSettings(s => ({...s, [key]: value}));

  async function generate() {
    if (busyRef.current || disabled) return;
    busyRef.current = true; setBusy(true); setPhase('generating'); setError(''); setStartedAt(Date.now());
    stopSourceAudio(true);
    void player.stop();
    const abort = new AbortController(); operation.current = abort;
    const owner = project.id, category = target, fixedSettings = structuredClone(effectiveSettings);
    const check = () => {
      if (abort.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (current.current.projectId !== owner || current.current.target !== category || controller.state.project?.id !== owner)
        throw Error('当前作品已切换，未采用旧结果。');
    };
    try {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      check();
      let activeProj = controller.state.project!, selected = noteSource(activeProj);
      if (!selected?.document.notes.length) {
        setPhase('transcribing');
        const asset = activeProj.assets[audioId];
        if (asset?.kind !== 'audio' || !start.trim() || !end.trim()) throw Error('请先选择音频并填写有效片段。');
        const result = await controller.startNoteTranscription(audioId, Number(start), Number(end), vocalFocus ? 'vocal-focus' : 'full');
        check();
        if (result?.job.status !== 'completed' || !result.acceptedRawRevisionId)
          throw Error(result?.error || '转录尚未完成，未生成乐谱。');
        activeProj = controller.state.project!;
        const accepted = activeProj.revisions.find(r => r.id === result.acceptedRawRevisionId);
        selected = accepted?.composition.noteDocument ? {document: accepted.composition.noteDocument, revisionId: accepted.id} : undefined;
      }
      if (!selected) throw Error('没有可生成的音符。');
      if (!working(activeProj).noteDocument || selected.document.stage === 'raw') {
        const id = await controller.run('notes.fromRaw', {revisionId: selected.revisionId, documentId: uid()});
        check();
        if (id === undefined) throw Error(controller.state.error || '无法创建可校对的音符副本。');
        activeProj = controller.state.project!;
        selected = noteSource(activeProj)!;
      }
      await controller.saveNow();
      check();
      if (controller.state.saveStatus !== 'saved') throw Error(controller.state.saveError || '本机保存尚未完成，请重试。');
      setPhase('generating');
      const generation = activeProj.version;
      const fixedDocId = selected.document.id;
      const fixedNoteLen = selected.document.notes.length;
      const doc=selected.document;
      const origin=doc.source;
      let recording:AudioBuffer|undefined;
      if(fixedSettings.melodyFocus && origin.kind==='transcription'){
        recording=controller.engine.buffers.get(origin.assetId);
        const blob=controller.blobs.get(origin.assetId);
        if(!recording && blob){
          try{recording=await controller.engine.decode(origin.assetId,blob);}
          catch{/* Previously saved notes can still be arranged without the original recording. */}
        }
        check();
      }
      const raw=activeProj.revisions.find(r=>r.id===selected.revisionId)?.composition.noteDocument;
      const result = await generateCategoryScore(doc, category, activeProj.name, fixedSettings, selected.revisionId, abort.signal, recording,raw??undefined);
      check();
      const latestProj = controller.state.project!;
      const latestSource = noteSource(latestProj);
      if (latestProj.version !== generation || latestSource?.document.id !== fixedDocId || latestSource.document.notes.length !== fixedNoteLen)
        throw Error('音符已经修改，请重新生成。');
      const fixedKey = `${latestProj.id}:${latestProj.version}:${selected.revisionId}:${fixedDocId}:${fixedNoteLen}`;
      const fixedBinding = `${fixedKey}\n${JSON.stringify(fixedSettings)}`;
      setResults(previous => ({...previous, [category]: {binding: fixedBinding, score: result, paper:category==='notes'?'ready':'pending'}}));
      setIdleSeekSec(0);
      setView('result');
    } catch (e) {
      if (!abort.signal.aborted) setError(errorText(e));
    } finally {
      if (operation.current === abort) operation.current = null;
      busyRef.current = false; setBusy(false);
    }
  }

  function cancel() {
    operation.current?.abort();
    void controller.cancelNoteTranscription().catch(e => setError(errorText(e)));
  }

  const startSourcePlaybackFrom = useCallback(async (offsetSec: number, rate: number) => {
    if (!score || !hasSourceAudio || !sourceAudioRef.current) return;
    const el = sourceAudioRef.current;
    const dur = score.document.durationSec;
    const clamped = Math.max(0, Math.min(dur, offsetSec >= dur - 0.04 ? 0 : offsetSec));
    el.playbackRate = rate;
    if ('preservesPitch' in el) el.preservesPitch = true;
    el.currentTime = sourceRangeStart + clamped;
    setSourcePositionSec(clamped);
    await el.play();
    setSourcePlaying(true);

    const tickSource = () => {
      if (!sourceAudioRef.current || sourceAudioRef.current.paused) {
        sourceRafRef.current = 0;
        return;
      }
      const rel = sourceAudioRef.current.currentTime - sourceRangeStart;
      if (rel >= dur) {
        sourceAudioRef.current.pause();
        setSourcePositionSec(dur);
        setSourcePlaying(false);
        sourceRafRef.current = 0;
        return;
      }
      setSourcePositionSec(Math.max(0, rel));
      sourceRafRef.current = requestAnimationFrame(tickSource);
    };
    if (sourceRafRef.current) cancelAnimationFrame(sourceRafRef.current);
    sourceRafRef.current = requestAnimationFrame(tickSource);
  }, [score, hasSourceAudio, sourceRangeStart]);

  const startSynthFrom = useCallback(async (offsetSec?: number) => {
    if (!score) return;
    const dur = score.document.durationSec;
    if (playbackKey.current !== score.document) {
      await player.play({
        kind: target === 'notes' ? 'piano' : target,
        events: target === 'game' ? ringUntilRepeat(score.document.notes, dur) : score.document.notes,
        durationSec: dur,
        tempoMap: score.document.tempoMap,
        timeSignatures: score.document.timeSignatures,
      });
      playbackKey.current = score.document;
      const startAt = offsetSec ?? (idleSeekSec > 0 && idleSeekSec < dur - 0.04 ? idleSeekSec : 0);
      if (startAt > 0.01) await player.seek(startAt);
    } else if (offsetSec !== undefined) {
      await player.seek(offsetSec);
      if (!player.snapshot.playing && offsetSec < dur - 0.02) await player.resume();
    } else {
      await player.resume();
    }
  }, [score, target, player, idleSeekSec]);

  async function togglePlay() {
    if (!score) return;
    setError('');
    controller.cancelNoteAudition();
    document.querySelectorAll('audio').forEach(a => {if (a !== sourceAudioRef.current) a.pause();});
    try {
      if (audioMode === 'source' && hasSourceAudio) {
        if (sourcePlaying) {
          stopSourceAudio(false);
        } else {
          player.pause();
          await startSourcePlaybackFrom(sourcePositionSec, activeRate);
        }
      } else {
        stopSourceAudio(false);
        if (playbackKey.current === score.document && playback.playing) {
          player.pause();
        } else {
          await startSynthFrom();
        }
      }
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function handleSeek(sec: number) {
    if (!score) return;
    const dur = score.document.durationSec;
    const clamped = Math.max(0, Math.min(dur, sec));
    setError('');
    try {
      if (audioMode === 'source' && hasSourceAudio) {
        setSourcePositionSec(clamped);
        if (sourceAudioRef.current) {
          sourceAudioRef.current.currentTime = sourceRangeStart + clamped;
        }
      } else if (playbackKey.current === score.document) {
        await player.seek(clamped);
      } else {
        setIdleSeekSec(clamped);
      }
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function handleRateChange(rate: number) {
    setError('');
    try {
      await player.setPlaybackRate(rate);
      if (sourceAudioRef.current) {
        sourceAudioRef.current.playbackRate = rate;
      }
    } catch (e) {
      setError(errorText(e));
    }
  }

  function handleToggleMetronome() {
    player.setMetronome(!playback.metronome);
  }

  async function handleAudioModeChange(nextMode: 'synth' | 'source') {
    if (!score || nextMode === audioMode) return;
    if (nextMode === 'source' && !hasSourceAudio) return;
    const pos = activePositionSec;
    const wasPlaying = activePlaying;
    setError('');
    try {
      if (nextMode === 'source') {
        player.pause();
        setAudioMode('source');
        setSourcePositionSec(pos);
        if (wasPlaying) await startSourcePlaybackFrom(pos, activeRate);
      } else {
        stopSourceAudio(false);
        setAudioMode('synth');
        setIdleSeekSec(pos);
        if (wasPlaying) {
          await startSynthFrom(pos);
        } else if (playbackKey.current === score.document) {
          await player.seek(pos);
        }
      }
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function download(kind: DownloadKind) {
    if (!score || lock || busyRef.current) return;
    if (kind === 'musicxml') {
      if (!score.musicXml) return;
      const bytes = new TextEncoder().encode(score.musicXml);
      const file = await downloads.add(
        project.id,
        `${project.name}-${target}.musicxml`,
        new Blob([bytes], {type: 'application/vnd.recordare.musicxml+xml'}),
        `${title} MusicXML`,
      );
      downloads.download(file);
      setDownloaded('musicxml');
      return;
    }
    busyRef.current = true; setBusy(true); setPhase('download'); setStartedAt(Date.now()); setError(''); setDownloaded(null);
    const abort = new AbortController(); operation.current = abort;
    try {
      if (kind === 'mp3') {
        const {renderCategoryScoreMp3} = await import('./local/exports/score-mp3');
        const mp3Bytes = await renderCategoryScoreMp3(score, abort.signal);
        if (abort.signal.aborted) return;
        const file = await downloads.add(
          project.id,
          `${project.name}-${target}.mp3`,
          new Blob([mp3Bytes as Uint8Array<ArrayBuffer>], {type: 'audio/mpeg'}),
          `${title} MP3`,
        );
        if (!abort.signal.aborted) {downloads.download(file); setDownloaded('mp3');}
        return;
      }
      const {categoryFile} = await import('./local/exports/category-file');
      const bytes = await categoryFile(score, kind, abort.signal);
      if (abort.signal.aborted) return;
      const file = await downloads.add(
        project.id,
        project.name + '-' + target + (kind === 'midi' ? '.mid' : '.zip'),
        new Blob([bytes as Uint8Array<ArrayBuffer>], {type: kind === 'midi' ? 'audio/midi' : 'application/zip'}),
        title,
      );
      if (!abort.signal.aborted) {downloads.download(file); setDownloaded(kind);}
    } catch (e) {
      if (!abort.signal.aborted) setError(errorText(e));
    } finally {
      operation.current = null; busyRef.current = false; setBusy(false);
    }
  }

  async function handlePrint() {
    if (!score) return;
    try {
      const {printNotationPages} = await import('./local/exports/print');
      await printNotationPages(score.pages, score.title);
    } catch (e) {
      setError(errorText(e));
    }
  }

  const session = state.noteTranscription;
  const progress = phase === 'transcribing' && session?.binding.projectId === project.id ? session.job.progress ?? undefined : undefined;
  const copy = categoryCopy[target][locale];
  const needsAudio = !source?.document.notes.length && audio.length > 0;
  const hasPlayableNotes = !!score?.document.notes.length;
  const stage = busy && phase !== 'download' ? 'busy' : score ? 'result' : needsAudio ? 'audio' : 'ready';

  const presetName = (id: string) => id === 'genshin-windsong-lyre'
    ? say('原神 · 风物之诗琴', 'Genshin · Windsong Lyre', 'Genshin · Lira de la brisa')
    : id === 'genshin-floral-zither'
      ? say('原神 · 镜花之琴', 'Genshin · Floral Zither', 'Genshin · Cítara floral')
      : say('光遇 · 15键', 'Sky · 15 keys', 'Sky · 15 teclas');
  const timing = settings.useSourceTiming
    ? say('沿用来源速度', 'Source tempo', 'Tempo de origen')
    : `${Number.isFinite(settings.bpm) ? settings.bpm : '—'} BPM · ${settings.meter}`;
  const shift = score?.transposeSemitones ?? 0, missing = score?.excludedNoteIds.length ?? 0;
  const settingsSummary = [
    timing,
    target === 'piano'
      ? say(`分界 ${Number.isFinite(settings.splitPitch) ? pitchName(settings.splitPitch) : '—'}`, `Split ${Number.isFinite(settings.splitPitch) ? pitchName(settings.splitPitch) : '—'}`, `División ${Number.isFinite(settings.splitPitch) ? pitchName(settings.splitPitch) : '—'}`)
      : target === 'guzheng'
        ? say(`${({62: 'D', 60: 'C', 65: 'F', 67: 'G'} as Record<number, string>)[settings.tonicMidi]} 调`, `Key of ${({62: 'D', 60: 'C', 65: 'F', 67: 'G'} as Record<number, string>)[settings.tonicMidi]}`, `Tono ${({62: 'D', 60: 'C', 65: 'F', 67: 'G'} as Record<number, string>)[settings.tonicMidi]}`)
        : target === 'game' && settings.keyFit ? say('自动移调', 'Auto key fit', 'Ajuste de tono') : '',
    target === 'game' && settings.octaveFit ? say('就近折八度', 'Octave fit', 'Ajuste de octava') : '',
    target !== 'notes' && melodyFocus ? say('主旋律精简', 'Melody focus', 'Enfoque melódico') : '',
  ].filter(Boolean).join(' · ');

  const files = target === 'notes' ? [
    {kind: 'midi' as const, label: say('下载 MIDI', 'Download MIDI', 'Descargar MIDI'), tag: '.mid', detail: say('可导入 DAW、打谱软件或游戏工具。', 'Opens in DAWs, notation apps and game tools.', 'Se abre en DAW, editores de partitura y herramientas de juego.'), primary: true, run: () => void download('midi')},
    {kind: 'mp3' as const, label: say('下载试听 MP3', 'Download MP3 audio', 'Descargar audio MP3'), tag: '.mp3', detail: say('将当前音符离线合成为 192 kbps 立体声 MP3，可在任何播放器直接听。', 'Renders these notes offline into a 192 kbps stereo MP3 playable anywhere.', 'Renderiza estas notas en un MP3 estéreo de 192 kbps reproducible en cualquier lector.'), run: () => void download('mp3')},
    {kind: 'backup' as const, label: say('备份原工程', 'Back up project', 'Guardar proyecto'), tag: '.zip', detail: say('包含原文件、原始转录与校对，可在其他浏览器恢复。', 'Source, raw transcription and corrections, restorable in another browser.', 'Origen, transcripción y correcciones; se restaura en otro navegador.'), run: onBackup},
  ] : [
    {kind: 'package' as const, label: say('下载完整谱包', 'Download score package', 'Descargar paquete de partitura'), tag: '.zip', detail: say('SVG 谱面、配弦/键位对照与生成说明；MIDI 通过校验后附带。', 'SVG pages, mappings and notes; MIDI included when it passes checks.', 'Páginas SVG, correspondencias y notas; incluye MIDI si pasa la validación.'), primary: true, run: () => void download('package')},
    {kind: 'mp3' as const, label: say('下载试听 MP3', 'Download MP3 audio', 'Descargar audio MP3'), tag: '.mp3', detail: say('按当前乐器模拟音色离线渲染为 192 kbps 立体声 MP3。', 'Renders this score instrument offline into a 192 kbps stereo MP3.', 'Renderiza esta simulación en un MP3 estéreo de 192 kbps.'), run: () => void download('mp3')},
    {kind: 'midi' as const, label: say('下载 MIDI', 'Download MIDI', 'Descargar MIDI'), tag: '.mid', detail: say('这份谱子的音符，可导入其他软件。', 'The notes of this score for other software.', 'Las notas de esta partitura para otro software.'), run: () => void download('midi')},
    ...(target === 'piano' && score?.musicXml ? [{
      kind: 'musicxml' as const,
      label: t('下载 MusicXML'),
      tag: '.musicxml',
      detail: t('标准五线谱交换格式，可导入 MuseScore、Dorico 或 Sibelius。'),
      run: () => void download('musicxml'),
    }] : []),
    {kind: 'print' as const, label: say('打印 / 另存 PDF', 'Print / save as PDF', 'Imprimir / guardar PDF'), tag: 'PDF', detail: say('用浏览器打印谱面，或另存为 PDF。', 'Print the pages or save them as PDF.', 'Imprime las páginas o guárdalas como PDF.'), run: () => void handlePrint()},
    {kind: 'backup' as const, label: say('备份原工程', 'Back up project', 'Guardar proyecto'), tag: '.zip', detail: say('可在其他浏览器恢复全部工程。', 'Restore the whole project in another browser.', 'Restaura todo el proyecto en otro navegador.'), run: onBackup},
  ];

  const selectedAudioAsset = project.assets[audioId];
  const selectedAudioBlob = audioId ? controller.blobs.get(audioId) : undefined;
  const parsedStart = Number.isFinite(Number(start)) ? Number(start) : 0;
  const parsedEnd = Number.isFinite(Number(end)) ? Number(end) : Number(segmentEnd(selectedAudioAsset?.durationSec ?? 0));

  return <section className="category-score" data-category={target} data-view={view} data-stage={stage} aria-label={title}>
    {hasSourceAudio && <audio ref={sourceAudioRef} src={sourceAudioUrl} preload="auto" hidden/>}
    {target === 'game' && <fieldset className="category-presets" disabled={lock}><legend>{say('游戏与乐器', 'Game and instrument', 'Juego e instrumento')}</legend>
      {GAME_PRESETS.map(p => <label key={p.id} className="category-chip"><input type="radio" name={'game-preset-' + project.id} value={p.id} checked={settings.gamePresetId === p.id} onChange={() => update('gamePresetId', p.id)}/><CategoryIcon kind="game"/><span>{presetName(p.id)}</span></label>)}</fieldset>}
    <details className="category-settings"><summary><CategoryIcon kind="settings"/>{say('乐谱设置', 'Score settings', 'Ajustes de partitura')}<span className="category-settings-summary">{settingsSummary}</span></summary><div>
      <label>{say('沿用 MIDI / 校对后的速度与拍号', 'Use source tempo and meter', 'Usar tempo y compás del origen')}<input type="checkbox" checked={settings.useSourceTiming} disabled={lock} onChange={e => update('useSourceTiming', e.target.checked)}/></label>
      <label>{say('无速度时按此排版 / BPM', 'Fallback layout tempo / BPM', 'Tempo de maquetación / BPM')}<input type="number" min={20} max={300} value={Number.isFinite(settings.bpm) ? settings.bpm : ''} disabled={lock} onChange={e => update('bpm', e.target.value === '' ? NaN : Number(e.target.value))}/></label>
      <label>{say('无拍号时按此排版', 'Fallback meter', 'Compás de maquetación')}<select value={settings.meter} disabled={lock} onChange={e => update('meter', e.target.value as CategorySettings['meter'])}><option>4/4</option><option>3/4</option><option>6/8</option></select></label>
      {target === 'piano' && <label>{say('高低音分界 / MIDI（C4 = 60）', 'Staff split / MIDI (C4 = 60)', 'División de pentagramas / MIDI (C4 = 60)')}<input type="number" min={21} max={108} value={Number.isFinite(settings.splitPitch) ? settings.splitPitch : ''} disabled={lock} onChange={e => update('splitPitch', e.target.value === '' ? NaN : Number(e.target.value))}/></label>}
      {target === 'guzheng' && <label>{say('简谱主音与21弦调式', 'Numbered-score tonic and tuning', 'Tónica y afinación de 21 cuerdas')}<select value={settings.tonicMidi} disabled={lock} onChange={e => update('tonicMidi', Number(e.target.value))}><option value={62}>D</option><option value={60}>C</option><option value={65}>F</option><option value={67}>G</option></select></label>}
      {target === 'game' && <label>{say('整体移调，让升降音落到键位', 'Transpose the whole piece onto the keys', 'Transponer la pieza a las teclas')}<input type="checkbox" checked={settings.keyFit} disabled={lock} onChange={e => update('keyFit', e.target.checked)}/></label>}
      {target === 'game' && <label>{say('音域不合时就近折八度', 'Fit notes to the nearest octave', 'Adaptar a la octava más cercana')}<input type="checkbox" checked={settings.octaveFit} disabled={lock} onChange={e => update('octaveFit', e.target.checked)}/></label>}
      {target !== 'notes' && <label>{say('优先保留主旋律，精简重叠伴奏', 'Prioritize the melody and simplify overlapping accompaniment', 'Priorizar la melodía principal y reducir el acompañamiento denso')}<input type="checkbox" checked={melodyFocus} disabled={lock} onChange={e => setMelodyFocusOverrides(prev => ({...prev, [target]: e.target.checked}))}/></label>}
      <p>{say('没有速度信息时，暂按120 BPM与4/4排版；可修改。默认值不是自动识别，原曲音符不会被改写。', 'Without timing metadata, layout defaults to 120 BPM and 4/4. These are editable assumptions; source notes stay intact.', 'Sin metadatos se usan 120 BPM y 4/4 para la maquetación. Son supuestos editables; se conserva el origen.')}</p>
    </div></details>
    <div className="category-stage" ref={stageHost}>
      <StageSpecimen kind={target}/>
      <div className="category-sheet" data-stage={stage} key={stage === 'result' ? 'result:' + score!.sourceSha256 : stage}>
        <header className="category-sheet-bar">
          <span className="category-sheet-status" data-stage={isStale ? 'ready' : stage}><i aria-hidden="true"/>{stage === 'busy' ? say('生成中', 'Working', 'En curso') : isStale ? say('需要重新生成', 'Generate again', 'Vuelve a generar') : stage === 'result' ? say('已生成', 'Generated', 'Generada') : say('待生成', 'Ready', 'Lista')}<span>· {title}</span></span>
          {stage === 'result' && <span className="category-result-meta" role="status"><span>{score!.sourceNoteCount} → {score!.document.notes.length} {say('音符', 'notes', 'notas')}</span><span>{score!.document.durationSec.toFixed(1)} s</span><span>{score!.document.tempoMap[0]?.bpm} BPM</span>{score!.pages.length > 0 && <span>{score!.pages.length} {say('页', 'pages', 'páginas')}</span>}</span>}
          {stage !== 'result' && source && source.document.notes.length > 0 && <span className="category-result-meta">{source.document.notes.length} {say('个音符', 'notes', 'notas')} · {source.document.durationSec.toFixed(1)} s</span>}
        </header>
        {stage === 'busy' && <div className="category-progress"><TranscriptionLoading startedAt={startedAt} stage={phase === 'transcribing' ? session?.job.stage : 'postprocessing'} progress={progress} canCancel={session?.job.stage !== 'saving-local' || phase !== 'transcribing'} onCancel={cancel}/><p>{phase === 'transcribing' ? say('正在本机转录，随后生成所选分类的乐谱。', 'Transcribing locally, then generating the selected score.', 'Transcribiendo localmente antes de generar la partitura.') : say('正在生成所选乐谱…', 'Generating your score…', 'Generando la partitura…')}</p></div>}
        {(stage === 'ready' || stage === 'audio') && <div className="category-intro">
          {target === 'notes' && source?.document.notes.length ? <NoteStrip notes={source.document.notes} durationSec={source.document.durationSec} dim label={say('当前音符预览', 'Current notes preview', 'Vista previa de notas')}/> : <StageGhost kind={stage === 'audio' ? 'audio' : target}/>}
          <h3>{stage === 'audio' ? say('选择要转录的片段', 'Choose the segment to transcribe', 'Elige el fragmento que vas a transcribir') : say(`${source?.document.notes.length ?? 0} 个音符已就绪`, `${source?.document.notes.length ?? 0} notes ready`, `${source?.document.notes.length ?? 0} notas listas`)}</h3>
          <p>{stage === 'audio' ? say('先在本机转录所选片段，再自动生成。单次最多 600 秒（10 分钟），原始转录会单独保留。', 'The segment is transcribed on this device, then generated. Up to 600 seconds (10 minutes); the raw transcription is kept.', 'El fragmento se transcribe en este dispositivo y luego se genera. Hasta 600 segundos; se conserva la transcripción original.') : copy.produce}</p>
          {stage === 'audio' && selectedAudioAsset?.kind === 'audio' && selectedAudioAsset.durationSec > 0 && (
            <WaveformTrimmer
              blob={selectedAudioBlob}
              durationSec={selectedAudioAsset.durationSec}
              startSec={parsedStart}
              endSec={parsedEnd}
              maxSpanSec={600}
              disabled={lock}
              onChange={(nextStart, nextEnd) => {
                setStart(String(nextStart));
                setEnd(String(Math.min(nextEnd,selectedAudioAsset.durationSec)));
              }}
            />
          )}
          {stage === 'audio' && <div className="category-segment"><label>{say('原音频', 'Source audio', 'Audio de origen')}<select disabled={lock} value={audioId} onChange={e => {setAudioId(e.target.value); setStart('0'); setEnd(segmentEnd(project.assets[e.target.value].durationSec));}}>{audio.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>{say('开始 / 秒', 'Start / seconds', 'Inicio / segundos')}<input type="number" min={0} step="any" value={start} disabled={lock} onChange={e => setStart(e.target.value)}/></label><label>{say('结束 / 秒（单次最多600秒）', 'End / seconds (max 600)', 'Final / segundos (máximo 600)')}<input type="number" min={0} step="any" value={end} disabled={lock} onChange={e => setEnd(e.target.value)}/></label><label style={{gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '8px'}}><input type="checkbox" checked={vocalFocus} disabled={lock} onChange={e => setVocalFocus(e.target.checked)}/><span>{say('突出人声或主旋律（立体声侧重中央声像，多声道保留各声道）', 'Focus vocals or lead melody (center in stereo, all channels in surround)', 'Priorizar la voz o la melodía (centro en estéreo, todos los canales en sonido envolvente)')}</span></label></div>}
          <div className="category-actions"><button className="category-primary" disabled={lock || !source && !audio.length} onClick={() => void generate()}><CategoryIcon kind="generate"/>{mainLabel}</button>
            {source && <button disabled={lock} onClick={() => {stopSourceAudio(false); void player.stop(); onEdit();}}><CategoryIcon kind="edit"/>{say('校对音符', 'Correct notes', 'Corregir notas')}</button>}</div>
        </div>}
        {error && <p className="nr-error" role="alert">{error}</p>}
        {stage === 'result' && <>
          {isStale && (
            <div className="category-stale-banner" role="status">
              <i aria-hidden="true"/>
              <span>{t('设置已变更，当前仍显示上一版谱面')}</span>
              <button type="button" disabled={lock} onClick={() => void generate()}>
                {t('按新设置更新谱面')}
              </button>
            </div>
          )}
          <div className="category-finished-heading">
            <div><span className="category-finished-label">{hasPlayableNotes ? say('音符已就绪', 'Your notes are ready', 'Tus notas están listas') : say('按键对照已就绪','Key mapping is ready','La asignación de teclas está lista')}</span><h3>{project.name}</h3><p>{hasPlayableNotes ? say('试听、校对，再把这份乐谱带走。', 'Listen, refine, then take your score with you.', 'Escucha, revisa y guarda tu partitura.') : say('请调整键位或移调设置，生成可演奏的音符。','Adjust the keys or transposition to generate playable notes.','Ajusta las teclas o la transposición para generar notas que se puedan tocar.')}</p></div>
            <ExportOrbit active={active}/>
          </div>
          <div className="category-toolbar" role="group" aria-label={say('生成后操作', 'Score actions', 'Acciones de partitura')}>
            <button aria-pressed={activePlaying || view === 'listen'} disabled={lock || !score!.document.notes.length} onClick={() => {
              if (score!.pages.length > 0) {
                setView('result');
                viewerAnchor.current?.scrollIntoView({block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
              } else {
                setView('listen');
              }
              void togglePlay();
            }}><CategoryIcon kind={activePlaying ? 'pause' : 'listen'}/>{activePlaying ? say('暂停试听', 'Pause playback', 'Pausar reproducción') : say('试听模拟演奏', 'Hear simulated performance', 'Escuchar simulación')}</button>
            <button aria-pressed={view === 'download'} disabled={lock} onClick={() => {player.pause(); stopSourceAudio(false); setView(view === 'download' ? 'result' : 'download');}}><ExportOrbit compact/>{say('下载与保存', 'Download and save', 'Descargar y guardar')}</button>
            <button disabled={lock} onClick={() => {stopSourceAudio(false); void player.stop(); onEdit();}}><CategoryIcon kind="edit"/>{say('编辑音符', 'Edit notes', 'Editar notas')}</button>
          </div>
          {stored?.paper==='pending' && !isStale && <p role="status">{hasPlayableNotes ? say('正在排版。现在可以试听或下载 MIDI。','Engraving the pages. Playback and MIDI are available.','Maquetando las páginas. Ya puedes escuchar y descargar el MIDI.') : say('正在排版键位对照。','Engraving the key mapping.','Maquetando la asignación de teclas.')}</p>}
          {stored?.paper==='failed' && <div className="category-fit-note" role="status">
            <p>{hasPlayableNotes ? say('纸面暂未生成，音符和 MIDI 已保留。','Pages could not be generated. The notes and MIDI are available.','No se han generado las páginas. Las notas y el MIDI siguen disponibles.') : say('纸面暂未生成。','Pages could not be generated.','No se han generado las páginas.')} {stored.paperError}</p>
            {!isStale && <button type="button" disabled={lock} onClick={()=>setResults(previous=>{
              const row=previous[target];
              return row && row.score===score ? {...previous,[target]:{...row,paper:'pending',paperError:undefined}} : previous;
            })}>{say('重试排版','Retry engraving','Reintentar la maquetación')}</button>}
          </div>}
          {target === 'game' && (shift !== 0 || missing > 0) && <div className="category-fit-note" data-missing={missing > 0} role="status">
            {shift !== 0 && <p>{say(`键位只有 C 大调白键，已整体${shift < 0 ? '降' : '升'} ${Math.abs(shift)} 个半音配键；原曲音高未改。`, `Game keys are C-major naturals only, so the piece was moved ${shift < 0 ? 'down' : 'up'} ${Math.abs(shift)} semitone${Math.abs(shift) > 1 ? 's' : ''}; the source keeps its pitches.`, `Las teclas solo tienen naturales de Do mayor; la pieza se movió ${Math.abs(shift)} semitono${Math.abs(shift) > 1 ? 's' : ''} ${shift < 0 ? 'abajo' : 'arriba'}; el origen no cambia.`)}</p>}
            {missing > 0 && <p>{say(`${missing} / ${score!.sourceNoteCount} 个音不在当前键位，谱中标 ?，不进入试听和 MIDI。${settings.keyFit ? '' : '可在“乐谱设置”中开启整体移调。'}`, `${missing} of ${score!.sourceNoteCount} notes have no key; they show as ? and are left out of playback and MIDI.${settings.keyFit ? '' : ' Turn on transposition in Score settings.'}`, `${missing} de ${score!.sourceNoteCount} notas no tienen tecla; aparecen como ? y no suenan ni van al MIDI.${settings.keyFit ? '' : ' Activa la transposición en Ajustes.'}`)}</p>}
          </div>}
          {(target === 'notes' || view === 'listen' && !score!.pages.length) && (
            <div className="category-player" data-playing={activePlaying}>
              <button className="category-play" aria-label={activePlaying ? say('暂停', 'Pause', 'Pausar') : say('播放', 'Play', 'Reproducir')} onClick={() => void togglePlay()}><CategoryIcon kind={activePlaying ? 'pause' : 'listen'}/></button>
              <input aria-label={say('模拟演奏进度', 'Performance position', 'Posición de reproducción')} type="range" min={0} max={score!.document.durationSec} step={.01} value={activePositionSec} style={{'--played': `${score!.document.durationSec ? activePositionSec / score!.document.durationSec * 100 : 0}%`} as CSSProperties} onChange={e => void handleSeek(Number(e.target.value))}/>
              <output>{activePositionSec.toFixed(1)} / {score!.document.durationSec.toFixed(1)} s</output>
              <div className="category-actions" style={{marginBlock: '4px 0', gridColumn: '1 / -1'}}>
                {RATE_STEPS.map(r => (
                  <button key={r} type="button" aria-pressed={Math.abs(activeRate - r) < 0.01} onClick={() => void handleRateChange(r)} style={{minHeight: '34px', padding: '4px 10px', fontSize: '12px'}}>
                    {r}×
                  </button>
                ))}
                {hasSourceAudio && (
                  <button type="button" aria-pressed={audioMode === 'source'} onClick={() => void handleAudioModeChange(audioMode === 'source' ? 'synth' : 'source')} style={{minHeight: '34px', padding: '4px 12px', fontSize: '12px'}}>
                    {audioMode === 'source' ? t('原曲对照') : t('模拟演奏')} ⇄
                  </button>
                )}
              </div>
              <p>{audioMode === 'source' ? say('当前正在播放原录音对应片段，可随时切回模拟音色对照。', 'Playing the corresponding segment of your original audio; switch back anytime to compare.', 'Reproduciendo el fragmento correspondiente del audio original; cambia cuando quieras para comparar.') : say('按当前生成谱模拟发声；采用轻量合成音色，不是原录音、游戏原音色或真实乐器采样。', 'Plays the generated notes with lightweight synthesis, not the original recording or sampled instruments.', 'Reproduce las notas generadas con síntesis ligera; no es la grabación original ni una muestra instrumental.')}</p>
              {playback.error && <p role="alert">{playback.error}</p>}
            </div>
          )}
          {view === 'download' && <div className="category-downloads" aria-busy={busy && phase === 'download'}>{files.map(file => <button key={file.kind} className={file.primary ? 'category-file is-primary' : 'category-file'} data-requested={downloaded === file.kind} aria-label={file.label} aria-describedby={`file-${target}-${file.kind}`} disabled={lock || (file.kind==='print' || file.kind==='package') && !score!.pages.length || (file.kind === 'midi' || file.kind === 'mp3') && !score!.document.notes.length} onClick={file.run}>
            <CategoryIcon kind={file.kind === 'midi' ? 'midi' : file.kind === 'mp3' ? 'listen' : file.kind === 'print' ? 'print' : file.kind === 'backup' ? 'archive' : 'download'}/><span><strong>{file.label}<em>{file.tag}</em></strong><small id={`file-${target}-${file.kind}`}>{file.detail}</small></span></button>)}
            <p>{say('文件在本机生成；生成结果只保留在本次页面，请下载保存。', 'Files are created on this device. Results stay on this page only, so download what you need.', 'Los archivos se crean en este dispositivo. Los resultados solo siguen en esta página; descarga lo que necesites.')}</p></div>}
          {downloaded && <p className="category-download-confirmation" role="status"><span aria-hidden="true">✓</span>{say('已发起下载，可在浏览器下载列表查看。', 'Download requested. Check your browser downloads.', 'Descarga iniciada. Revisa las descargas del navegador.')}</p>}
          {target === 'notes' && <NoteStrip notes={score!.document.notes} durationSec={score!.document.durationSec} position={activePlaying || activePositionSec > 0 ? activePositionSec : undefined} label={say('生成的 MIDI 音符', 'Generated MIDI notes', 'Notas MIDI generadas')}/>}
          {target === 'game' && (
            <GameKeyPad
              presetId={score!.settings.gamePresetId}
              mappings={score!.mappings}
              playing={activePlaying}
              positionSec={activePositionSec}
              onTriggerNote={pitch => { void player.playNotePreview(pitch, 'game'); }}
            />
          )}
          {score!.pages.length > 0 && (
            <div ref={viewerAnchor}>
              <ScoreViewer
                key={target + ':' + score!.sourceSha256}
                pages={score!.pages}
                title={title}
                category={target === 'notes' ? undefined : target}
                document={score!.document}
                transport={{
                  playing: activePlaying,
                  positionSec: activePositionSec,
                  durationSec: score!.document.durationSec,
                  playbackRate: activeRate,
                  metronome: playback.metronome,
                  audioMode,
                  hasSourceAudio,
                  onTogglePlay: () => void togglePlay(),
                  onSeek: sec => void handleSeek(sec),
                  onRateChange: r => void handleRateChange(r),
                  onToggleMetronome: handleToggleMetronome,
                  onAudioModeChange: m => void handleAudioModeChange(m),
                }}
              />
            </div>
          )}
          <details className="category-settings category-details"><summary>{say('生成说明与待核对项目', 'Generation details and checks', 'Detalles y revisión')}</summary><div><p>{score!.assumptions.join(' ')}</p>{score!.warnings.map((w, i) => <p key={i}>{w}</p>)}<p>SHA256 {score!.sourceSha256.slice(0, 16)}…</p></div></details>
        </>}
        {busy && phase === 'download' && <p className="category-download-busy" role="status">{say('正在本机生成下载文件…', 'Preparing your download locally…', 'Preparando la descarga localmente…')}</p>}
      </div>
    </div>
  </section>;
}
