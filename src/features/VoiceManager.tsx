import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { uid } from '../domain/model';
import type { NoteDocument, NoteVoice } from '../score/types';
import type { NoteEdit } from '../score/notes';
import {t, m} from '../i18n/core';
import {useLocale} from '../i18n/react';

export interface VoiceManagerProps {
  doc: NoteDocument;
  disabled?: boolean;
  onEdit: (edits: NoteEdit[]) => Promise<unknown>;
}

type AddDraft = { text: string; id: string | null; revision: number };
type NameDraft = { text: string; baseline: string; revision: number };
type Action =
  | { kind: 'add'; voice: NoteVoice; revision: number }
  | { kind: 'rename'; voice: NoteVoice; before: string; revision: number }
  | { kind: 'remove'; id: string };
type Pending = Action & { token: number; phase: 'submitting' | 'readback' };
type Issue = { target: string; text: string };

const voiceKey = (voice: NoteVoice) =>
  JSON.stringify([voice.id, voice.name, voice.channel, voice.program]);

function documentKey(doc: NoteDocument) {
  const source = doc.source;
  return JSON.stringify([
    doc.id, doc.stage, doc.sourceRawRevisionId, doc.parentRevisionId, source.kind,
    source.kind === 'manual' ? null : source.assetId,
    source.kind === 'manual' ? null : source.sha256,
    source.kind === 'transcription'
      ? [source.rangeStartSec, source.rangeEndSec, source.backendId,
        source.backendVersion, source.weightsSha256] : null,
  ]);
}

function validName(text: string) {
  const name = text.trim();
  if (!name.length || name.length > 200) {
    throw new Error('名称去除首尾空格后需为 1—200 个字符。');
  }
  return name;
}

function freeChannel(doc: NoteDocument) {
  const used = new Set(doc.voices.map(voice => voice.channel));
  for (let channel = 0; channel < 16; channel++) if (!used.has(channel)) return channel;
  return null;
}

function hasReadback(doc: NoteDocument, action: Action) {
  if (action.kind === 'remove') return !doc.voices.some(voice => voice.id === action.id);
  const actual = doc.voices.find(voice => voice.id === action.voice.id);
  return !!actual && voiceKey(actual) === voiceKey(action.voice);
}

/**
 * Root must key by library root/id, project.id, activeBranchId and doc.id.
 * Do not key by project.version: ordinary command readback must retain new typing.
 * onEdit must reject on failure and dispatch against its captured current owner.
 */
export function VoiceManager(props: VoiceManagerProps) {
  useLocale();
  return <VoiceManagerEditor key={documentKey(props.doc)} {...props} />;
}

function VoiceManagerEditor({ doc, disabled = false, onEdit }: VoiceManagerProps) {
  useLocale();
  const formId = useId();
  const [add, setAdd] = useState<AddDraft>({ text: '', id: null, revision: 0 });
  const addRef = useRef(add);
  const [names, setNames] = useState<Record<string, NameDraft>>({});
  const namesRef = useRef(names);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const serial = useRef(0);
  const live = useRef(false);
  const latest = useRef({ doc, disabled, onEdit });
  latest.current = { doc, disabled, onEdit };
  const [issue, setIssue] = useState<Issue | null>(null);
  const [status, setStatus] = useState('');
  const raw = doc.stage === 'raw';
  const readOnly = raw || disabled;
  const blocked = readOnly || !!pending;

  const usage = useMemo(() => {
    const result = new Map<string, { notes: number; pedal: number }>();
    for (const voice of doc.voices) result.set(voice.id, { notes: 0, pedal: 0 });
    for (const note of doc.notes) {
      const count = result.get(note.voiceId);
      if (count) count.notes++;
    }
    for (const event of doc.pedal) {
      const count = result.get(event.voiceId);
      if (count) count.pedal++;
    }
    return result;
  }, [doc.voices, doc.notes, doc.pedal]);

  function writeAdd(value: AddDraft) {
    addRef.current = value;
    setAdd(value);
  }
  function writeNames(value: Record<string, NameDraft>) {
    namesRef.current = value;
    setNames(value);
  }
  function fail(target: string, error: unknown) {
    setStatus('');
    setIssue({ target, text: error instanceof Error ? error.message : String(error) });
  }
  function canSubmit() {
    const current = latest.current;
    return live.current && !current.disabled && current.doc.stage !== 'raw' && !pendingRef.current;
  }

  function finish(request: Pending) {
    if (!live.current || pendingRef.current?.token !== request.token) return;
    pendingRef.current = null;
    setPending(null);
    if (request.kind === 'add') {
      const current = addRef.current;
      // A later keystroke is a different draft, even if its text happens to match.
      if (current.revision === request.revision && current.id === request.voice.id) {
        writeAdd({ text: '', id: null, revision: current.revision + 1 });
      }
    } else {
      const id = request.kind === 'rename' ? request.voice.id : request.id;
      const draft = namesRef.current[id];
      if (draft) {
        const next = { ...namesRef.current };
        if (request.kind === 'remove' || draft.revision === request.revision) {
          delete next[id];
        } else if (draft.baseline === request.before) {
          // Keep new typing while rebasing it onto our own confirmed rename.
          next[id] = { ...draft, baseline: voiceKey(request.voice) };
        }
        writeNames(next);
      }
    }
    setIssue(null);
    setStatus('工程已读回上一笔声部修改，谱面需重新量化。');
  }

  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      pendingRef.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const request = pendingRef.current;
    if (request?.phase === 'readback' && hasReadback(doc, request)) finish(request);
  });

  async function submit(edit: NoteEdit, action: Action) {
    if (!canSubmit()) return;
    const request: Pending = { ...action, token: ++serial.current, phase: 'submitting' };
    const dispatch = latest.current.onEdit;
    pendingRef.current = request; // Synchronous lock also covers consecutive DOM clicks.
    setPending(request);
    setIssue(null);
    setStatus('正在提交声部修改…');
    try {
      await dispatch([edit]);
      if (!live.current || pendingRef.current?.token !== request.token) return;
      const waiting: Pending = { ...request, phase: 'readback' };
      pendingRef.current = waiting;
      setPending(waiting);
      setStatus('请求已完成，等待工程读回；当前输入已保留。');
    } catch (error) {
      if (!live.current || pendingRef.current?.token !== request.token) return;
      pendingRef.current = null;
      setPending(null);
      const target = request.kind === 'add' ? 'new'
        : request.kind === 'rename' ? request.voice.id : request.id;
      fail(target, '上一笔声部提交失败，当前输入已保留：'
        + (error instanceof Error ? error.message : String(error)));
    }
  }

  function changeAdd(text: string) {
    const current = addRef.current;
    const request = pendingRef.current;
    const nextId = request?.kind === 'add' && current.id === request.voice.id ? null : current.id;
    writeAdd({ text, id: nextId, revision: current.revision + 1 });
    setIssue(currentIssue => currentIssue?.target === 'new' ? null : currentIssue);
  }

  async function addVoice() {
    if (!canSubmit()) return;
    try {
      const currentDoc = latest.current.doc;
      const draft = addRef.current;
      const name = validName(draft.text);
      const channel = freeChannel(currentDoc);
      if (currentDoc.voices.length >= 16 || channel === null) {
        throw new Error('最多可有 16 个声部，当前无法继续新增。');
      }
      if (draft.id && currentDoc.voices.some(voice => voice.id === draft.id)) {
        throw new Error('这次新增已出现在工程中，请核对后清空输入，再新增其他声部。');
      }
      const id = draft.id ?? uid();
      // Allocate only on an explicit submission; failed retries retain this ID.
      writeAdd({ ...draft, id });
      const voice: NoteVoice = { id, name, channel, program: 0 };
      await submit({ kind: 'voice.add', voice }, { kind: 'add', voice, revision: draft.revision });
    } catch (error) { if (live.current) fail('new', error); }
  }

  function changeName(id: string, text: string) {
    const voice = latest.current.doc.voices.find(item => item.id === id);
    if (!voice) return;
    const previous = namesRef.current[id]
      ?? { text: voice.name, baseline: voiceKey(voice), revision: 0 };
    writeNames({ ...namesRef.current, [id]: { ...previous, text, revision: previous.revision + 1 } });
    setIssue(currentIssue => currentIssue?.target === id ? null : currentIssue);
  }

  async function renameVoice(id: string) {
    if (!canSubmit()) return;
    try {
      const voice = latest.current.doc.voices.find(item => item.id === id);
      const draft = namesRef.current[id];
      if (!voice || !draft) throw new Error('当前声部已变化，请重载名称后再提交。');
      if (draft.baseline !== voiceKey(voice)) {
        throw new Error('工程中的此声部已变化，输入已保留，请重载名称后再提交。');
      }
      const name = validName(draft.text);
      if (name === voice.name) throw new Error('名称与当前工程相同，无需提交。');
      const expected: NoteVoice = { ...voice, name };
      await submit({ kind: 'voice.update', id, patch: { name } },
        { kind: 'rename', voice: expected, before: voiceKey(voice), revision: draft.revision });
    } catch (error) { if (live.current) fail(id, error); }
  }

  async function removeVoice(id: string) {
    if (!canSubmit()) return;
    try {
      const currentDoc = latest.current.doc;
      if (!currentDoc.voices.some(voice => voice.id === id)) throw new Error('此声部已不在当前工程中。');
      if (currentDoc.voices.length <= 1) throw new Error('至少保留一个声部。');
      if (currentDoc.notes.some(note => note.voiceId === id)
        || currentDoc.pedal.some(event => event.voiceId === id)) {
        throw new Error('此声部仍被音符或踏板事件引用，不能删除。');
      }
      await submit({ kind: 'voice.remove', id }, { kind: 'remove', id });
    } catch (error) { if (live.current) fail(id, error); }
  }

  const full = doc.voices.length >= 16 || freeChannel(doc) === null;
  const issueText = issue?.text ?? '';
  const failurePrefix = '上一笔声部提交失败，当前输入已保留：';
  const translatedIssue = issueText.startsWith(failurePrefix)
    ? t('上一笔声部提交失败，当前输入已保留：{detail}', {detail: m(issueText.slice(failurePrefix.length))})
    : m(issueText);
  return <section className="config-fields" aria-label={t('声部管理')}>
    <h3>{t('声部管理')}</h3>
    <p className="hint">{t('名称去除首尾空格后需为 1—200 个字符。可在音符属性中选择声部；修改声部后需重新量化谱面。')}</p>
    {raw && <p className="nr-notice">{t('原始输出只读，请先创建校订副本。')}</p>}
    <form onSubmit={event => { event.preventDefault(); void addVoice(); }}>
      <label className="field" htmlFor={formId + '-new'}>{t('新声部名称')}
        <input id={formId + '-new'} value={add.text} disabled={readOnly}
          aria-invalid={issue?.target === 'new'} aria-describedby={issue?.target === 'new' ? formId + '-error' : undefined}
          onChange={event => changeAdd(event.target.value)} />
      </label>
      <div className="nr-actions">
        <button type="submit" disabled={blocked || full}>{t('新增声部')}</button>
        <button type="button" disabled={blocked} onClick={() => {
          const current = addRef.current;
          writeAdd({ text: '', id: null, revision: current.revision + 1 });
          setIssue(null);
        }}>{t('清空新增输入')}</button>
        {full && <span>{t('当前不能继续新增声部，最多可有 16 个声部。')}</span>}
      </div>
    </form>
    {doc.voices.map((voice, index) => {
      const draft = names[voice.id];
      const text = draft?.text ?? voice.name;
      const stale = !!draft && draft.baseline !== voiceKey(voice);
      const count = usage.get(voice.id) ?? { notes: 0, pedal: 0 };
      const inUse = count.notes > 0 || count.pedal > 0;
      const last = doc.voices.length <= 1;
      const deleting = pending?.kind === 'remove' && pending.id === voice.id;
      return <form key={voice.id} onSubmit={event => {
        event.preventDefault(); void renameVoice(voice.id);
      }}>
        <label className="field" htmlFor={formId + '-voice-' + voice.id}>
          {t('声部 {number} 名称', {number: index + 1})}
          <input id={formId + '-voice-' + voice.id} value={text} disabled={readOnly || deleting}
            aria-invalid={issue?.target === voice.id}
            aria-describedby={issue?.target === voice.id ? formId + '-error' : undefined}
            onChange={event => changeName(voice.id, event.target.value)} />
        </label>
        <p className="hint">{t('{notes} 个音符 · {pedal} 个踏板事件', {notes: count.notes, pedal: count.pedal})}</p>
        {stale && <p className="nr-error">{t('工程中的此声部已变化，输入已保留，请重载名称。')}</p>}
        <div className="nr-actions">
          <button type="submit" disabled={blocked || !draft || stale || text.trim() === voice.name}>{t('提交重命名')}</button>
          {draft && <button type="button" disabled={blocked} onClick={() => {
            const next = { ...namesRef.current }; delete next[voice.id]; writeNames(next);
            setIssue(null);
          }}>{t('重载名称')}</button>}
          <button type="button" disabled={blocked || inUse || last}
            onClick={() => void removeVoice(voice.id)}>{t('删除空声部')}</button>
          {inUse ? <span>{t('有音符或踏板引用，不能删除。')}</span>
            : last ? <span>{t('至少保留一个声部。')}</span> : null}
        </div>
      </form>;
    })}
    {pending?.phase === 'readback' && <div className="nr-actions">
      <button type="button" disabled={readOnly} onClick={() => {
        const request = pendingRef.current;
        if (request?.phase !== 'readback') return;
        if (hasReadback(latest.current.doc, request)) finish(request);
        else fail('general', '尚未在工程中读回本次变更，输入已保留；请先刷新工程再继续。');
      }}>{t('核对工程读回')}</button>
    </div>}
    {issue && <p id={formId + '-error'} className="nr-error" role="alert">{translatedIssue}</p>}
    {status && <p className="hint" role="status" aria-live="polite">{m(status)}</p>}
  </section>;
}
