import {t, m} from '../i18n/core';
import {useLocale} from '../i18n/react';
import {useEffect, useRef, useState} from 'react';
import {uid, type Project} from '../domain/model';
import {canonicalJson} from '../score/arrangement-common';
import {parseGuzhengProfile} from '../score/guzheng-arrangement';
import type {GuzhengProfile} from '../score/guzheng-types';
import type {PerformerReviewAppend, PerformerReviewCall, PerformerReviewRead, PerformerReviewView} from '../score/performer-review-types';
import './PerformerReviewPanel.css';

function uiValue(value: unknown): string {return value == null || typeof value === 'boolean' ? '' : String(value);}

/** Only known system-error envelopes are unpacked; captured user values stay verbatim. */
function displayMessage(source: string | null | undefined): string {
  if (!source) return '';
  const prefixes = [
    '提交失败，输入已保留：', '保存结果尚未确认，输入已保留：', '高级配置未应用：',
    '结果回读未通过：', '候选提交失败：', '简谱包导出失败：',
    '来源文档无效：', '来源检查未完成，不能判定输入无效或发布候选：',
    '音符来源无效：', '结果文档校验失败：', '派生结果未通过文档校验：',
    '固定钢琴规则无效，未能评估：', '当前音符文档无效，未能评估：',
    '当前左右手绑定无效，未能评估：', '实际按键约束分析未完成：',
  ];
  for (const prefix of prefixes) {
    if (source.startsWith(prefix)) return t(prefix + '{error}', {error: m(source.slice(prefix.length))});
  }
  const suffix = '。本次结果未显示为已记录；保持原填写内容重试会沿用同一请求，也可先刷新历史。';
  if (source.endsWith(suffix)) return t('{error}' + suffix, {error: m(source.slice(0, -suffix.length))});
  const physicalWindow = /^(.*) 物理窗口延续至(.+)秒，报告区间显示到曲尾。$/.exec(source);
  if (physicalWindow) return t('{message} 物理窗口延续至{end}秒，报告区间显示到曲尾。', {message: m(physicalWindow[1]), end: physicalWindow[2]});
  return m(source);
}


export interface PerformerReviewPanelProps {
  project: Project; libraryIdentity: string; profile: GuzhengProfile | null;
  disabled?: boolean; call?: PerformerReviewCall;
}
export interface PerformerReviewDraft {
  kind: 'tuning' | 'trial'; name: string; role: string; date: string; performed: boolean;
  outcome: '' | 'confirmed' | 'needs_changes'; notes: string; revision: string; artifact: string;
  start: string; end: string; supersedes: string;
}
type MutationTool = 'ui_performer_review_append' | 'ui_performer_review_revoke';
export interface PerformerReviewIntent {
  fingerprint: string; tool: MutationTool; params: Record<string, unknown>; operationId: string;
}
export type PerformerReviewIntents = Record<MutationTool, PerformerReviewIntent | null>;
export function emptyPerformerReviewIntents(): PerformerReviewIntents {
  return {ui_performer_review_append: null, ui_performer_review_revoke: null};
}
const statusLabels: Record<PerformerReviewView['status'], string> = {
  applicable: '仅当前内容有声明', changed: '输入已变化', revoked: '已撤销', superseded: '已被后续声明替代',
  'imported-not-reverified': '导入声明，未重新核验', 'no-current-profile': '当前定弦未完整，适用性未核对', revocation: '撤销记录',
};
const errorText = (value: unknown) => value instanceof Error ? value.message : String(value);
function requireValue(value: unknown, message: string): asserts value {if (!value) throw new Error(message);}
function object(value: unknown): value is Record<string, unknown> {return !!value && typeof value === 'object' && !Array.isArray(value);}
function text(value: unknown, maximum: number, label: string): string {
  requireValue(typeof value === 'string', label + '格式不正确');
  const result = value.trim();
  requireValue(result.length > 0 && result.length <= maximum, label + '须填写1—' + maximum + '个字符');
  return result;
}
export function emptyPerformerReviewDraft(): PerformerReviewDraft {
  return {kind: 'tuning', name: '', role: '', date: '', performed: false, outcome: '', notes: '',
    revision: '', artifact: '', start: '', end: '', supersedes: ''};
}
export function performerReviewScope(project: Project, libraryIdentity: string, profile: GuzhengProfile | null): string {
  return canonicalJson([libraryIdentity, project.id, project.version, project.activeBranchId, profile]);
}
export function performerReviewCanRevoke(item: PerformerReviewView): boolean {
  return item.body.action === 'declare' && item.status !== 'revoked' && item.status !== 'superseded';
}
export function performerReviewCanSupersede(item: PerformerReviewView, kind: PerformerReviewDraft['kind'], profile: GuzhengProfile | null): boolean {
  return performerReviewCanRevoke(item) && !!profile && item.body.action === 'declare' && item.body.kind === kind && item.body.profile.id === profile.id;
}
export function performerReviewRevokeReason(value: unknown): string {
  const reason = text(value, 2000, '撤销原因');
  requireValue(new TextEncoder().encode(JSON.stringify(reason)).byteLength <= 7000, '撤销原因编码后不得超过7000字节，请减少控制字符');
  return reason;
}
export function performerReviewRevokeFromDraft(reviewId: string, reason: string, project: Project, read: PerformerReviewRead): Record<string, unknown> {
  requireValue(read.items.some(item => item.body.id === reviewId && performerReviewCanRevoke(item)), '请明确选择尚未撤销或替代的声明');
  return {project_id: project.id, expected_generation: project.version, review_id: reviewId, reason: performerReviewRevokeReason(reason)};
}
export function performerReviewAppendFromDraft(draft: PerformerReviewDraft, project: Project,
  profile: GuzhengProfile | null, read: PerformerReviewRead, today = new Date().toISOString().slice(0, 10)): Omit<PerformerReviewAppend, 'operation_id'> {
  requireValue(profile, '请先完成并应用当前定弦与规则表单');
  const snapshot = parseGuzhengProfile(profile);
  const date = draft.date.trim();
  requireValue(/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= '1900-01-01' && date <= today &&
    Number.isFinite(Date.parse(date + 'T00:00:00Z')) && new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) === date,
  '请明确填写1900年至今天之间真实存在的复核日期');
  requireValue(draft.performed === true, '请由实际复核者明确勾选已完成本次复核或试弹');
  requireValue(draft.outcome === 'confirmed' || draft.outcome === 'needs_changes', '请明确选择本次结果');
  requireValue(draft.kind === 'tuning' || draft.kind === 'trial', '请选择声明范围');
  const result: Omit<PerformerReviewAppend, 'operation_id'> = {
    project_id: project.id, expected_generation: project.version, kind: draft.kind, profile: snapshot,
    declaration: {performer_name: text(draft.name, 200, '复核人姓名或署名'), performer_role: text(draft.role, 120, '自述身份或角色'),
      reviewed_on: date, performed: true, outcome: draft.outcome, notes: text(draft.notes, 8000, '实际操作与意见')},
  };
  if (draft.supersedes) {
    const original = read.items.find(item => item.body.id === draft.supersedes && item.body.action === 'declare');
    requireValue(original && performerReviewCanSupersede(original, draft.kind, snapshot), '请选择同类、同一定弦标识且尚未撤销或替代的声明');
    result.supersedes = original.body.id;
  }
  if (draft.kind === 'trial') {
    const target = read.targets.find(item => item.revision_id === draft.revision);
    requireValue(target && project.revisions.some(revision => revision.id === target.revision_id), '请选择服务提供的固定工程版本');
    requireValue(target.score_artifacts.some(item => item.id === draft.artifact), '请选择该版本已完成的实际简谱产物');
    requireValue(draft.start.trim() && draft.end.trim(), '请明确填写实际试弹开始与结束秒数');
    const start = Number(draft.start), end = Number(draft.end);
    requireValue(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && end <= target.duration_sec,
      '试弹范围须在所选文档内，且结束晚于开始');
    result.trial = {revision_id: target.revision_id, score_artifact_id: draft.artifact, start_sec: start, end_sec: end};
  }
  return result;
}
/** An unchanged retry keeps the exact generation, payload and operation ID. */
export function performerReviewIntent(previous: PerformerReviewIntent | null, scope: string, tool: MutationTool,
  params: Record<string, unknown>, makeId: () => string = uid): PerformerReviewIntent {
  const fingerprint = canonicalJson([scope, tool, params]);
  if (previous?.fingerprint === fingerprint) return previous;
  const operationId = makeId();
  return {fingerprint, tool, operationId, params: {...JSON.parse(canonicalJson(params)) as Record<string, unknown>, operation_id: operationId}};
}
/** Editing or completing one form must not discard the other form's uncertain request. */
export function clearPerformerReviewIntent(previous: PerformerReviewIntents, tool: MutationTool): PerformerReviewIntents {
  return {...previous, [tool]: null};
}
export function storePerformerReviewIntent(previous: PerformerReviewIntents, scope: string, tool: MutationTool,
  params: Record<string, unknown>, makeId: () => string = uid): {intents: PerformerReviewIntents; intent: PerformerReviewIntent} {
  const intent = performerReviewIntent(previous[tool], scope, tool, params, makeId);
  return {intents: {...previous, [tool]: intent}, intent};
}
function reviewItem(value: unknown, projectId: string): PerformerReviewView {
  requireValue(object(value) && object(value.body), '声明列表返回格式不正确');
  const body = value.body;
  requireValue(body.schema_version === 1 && body.project_id === projectId && typeof body.id === 'string' &&
    typeof body.created_at === 'string' && (value.origin === 'ui' || value.origin === 'package_import') &&
    typeof value.status === 'string' && Object.hasOwn(statusLabels, value.status), '声明身份或适用状态不正确');
  if (body.action === 'declare') {
    requireValue(body.kind === 'tuning' || body.kind === 'trial', '声明范围不正确');
    parseGuzhengProfile(body.profile);
    requireValue(object(body.declaration), '声明内容缺失');
    const declaration = body.declaration;
    text(declaration.performer_name, 200, '复核人'); text(declaration.performer_role, 120, '角色'); text(declaration.notes, 8000, '意见');
    requireValue(typeof declaration.reviewed_on === 'string' && declaration.performed === true &&
      (declaration.outcome === 'confirmed' || declaration.outcome === 'needs_changes'), '声明日期或结果格式不正确');
    requireValue(typeof body.profile_hash === 'string' && /^[a-f0-9]{64}$/.test(body.profile_hash), '声明配置摘要缺失');
    if (body.kind === 'trial') {
      requireValue(object(body.trial) && typeof body.trial.revision_id === 'string' && typeof body.trial.score_artifact_id === 'string' &&
        typeof body.trial.start_sec === 'number' && Number.isFinite(body.trial.start_sec) && body.trial.start_sec >= 0 && typeof body.trial.end_sec === 'number' &&
        Number.isFinite(body.trial.end_sec) && body.trial.end_sec > body.trial.start_sec && typeof body.trial.document_id === 'string' &&
        typeof body.trial.document_hash === 'string' && /^[a-f0-9]{64}$/.test(body.trial.document_hash) &&
        typeof body.trial.score_hash === 'string' && /^[a-f0-9]{64}$/.test(body.trial.score_hash) &&
        Number.isSafeInteger(body.trial.score_bytes) && Number(body.trial.score_bytes) > 0, '试弹绑定格式不正确');
    } else requireValue(body.trial === null, '定弦声明不能包含试弹绑定');
    requireValue(body.supersedes === null || typeof body.supersedes === 'string', '替代声明身份不正确');
  } else {
    requireValue(body.action === 'revoke' && typeof body.target_id === 'string' && value.status === 'revocation', '撤销记录格式不正确');
    performerReviewRevokeReason(body.reason);
  }
  return value as unknown as PerformerReviewView;
}
export function performerReviewRead(value: unknown, projectId: string): PerformerReviewRead {
  requireValue(object(value) && Array.isArray(value.items) && value.items.length <= 400 && Array.isArray(value.targets) &&
    (value.profile_hash === null || typeof value.profile_hash === 'string' && /^[a-f0-9]{64}$/.test(value.profile_hash)), '复核列表响应不完整');
  const items = value.items.map(item => reviewItem(item, projectId));
  requireValue(items.filter(item => item.body.action === 'declare').length <= 200 &&
    items.filter(item => item.body.action === 'revoke').length <= 200, '复核历史超过200条声明或200条撤销的限制');
  requireValue(new Set(items.map(item => item.body.id)).size === items.length, '复核列表有重复标识');
  const targets = value.targets.map(target => {
    requireValue(object(target) && typeof target.revision_id === 'string' && typeof target.document_id === 'string' &&
      typeof target.duration_sec === 'number' && Number.isFinite(target.duration_sec) && target.duration_sec >= 0 && Array.isArray(target.score_artifacts), '试弹版本列表格式不正确');
    for (const artifact of target.score_artifacts) {
      requireValue(object(artifact) && typeof artifact.id === 'string' && typeof artifact.label === 'string' &&
        typeof artifact.hash === 'string' && /^[a-f0-9]{64}$/.test(artifact.hash) && Number.isSafeInteger(artifact.bytes) && Number(artifact.bytes) > 0,
      '实际谱面产物列表不完整');
    }
    return target as unknown as PerformerReviewRead['targets'][number];
  });
  requireValue(new Set(targets.map(target => target.revision_id)).size === targets.length, '试弹版本列表有重复标识');
  return {profile_hash: value.profile_hash as string | null, items, targets};
}
function mutationReply(value: unknown, intent: PerformerReviewIntent): PerformerReviewView {
  requireValue(object(value) && value.operation_id === intent.operationId, '声明操作回执身份不匹配，结果尚未确认');
  const item = reviewItem(value, String(intent.params.project_id));
  requireValue(item.origin === 'ui', '操作回执不是当前桌面交互的声明，结果尚未确认');
  if (intent.tool === 'ui_performer_review_append') {
    requireValue(item.body.action === 'declare' && item.body.kind === intent.params.kind &&
      canonicalJson(item.body.profile) === canonicalJson(intent.params.profile) &&
      canonicalJson(item.body.declaration) === canonicalJson(intent.params.declaration) &&
      item.body.supersedes === (intent.params.supersedes ?? null), '声明回执内容不匹配，结果尚未确认');
    if (object(intent.params.trial)) requireValue(item.body.trial &&
      Object.entries(intent.params.trial).every(([key, value]) => item.body.action === 'declare' && object(item.body.trial) && item.body.trial[key] === value),
    '试弹回执范围不匹配，结果尚未确认');
  } else requireValue(item.body.action === 'revoke' && item.body.target_id === intent.params.review_id && item.body.reason === intent.params.reason,
    '撤销回执内容不匹配，结果尚未确认');
  return item;
}
export function performerReviewReadback(read: PerformerReviewRead, item: PerformerReviewView): boolean {
  const found = read.items.find(entry => entry.body.id === item.body.id);
  return !!found && found.origin === 'ui' && canonicalJson(found.body) === canonicalJson(item.body);
}

export function PerformerReviewPanel(props: PerformerReviewPanelProps) {
  useLocale();
  // A changed library/project/generation/branch/profile starts a blank declaration.
  // An old async session is unmounted, including A→B→A navigation.
  return <PerformerReviewSession key={performerReviewScope(props.project, props.libraryIdentity, props.profile)} {...props}/>;
}
function PerformerReviewSession({project, libraryIdentity, profile, disabled = false, call}: PerformerReviewPanelProps) {
  useLocale();
  const [draft, setDraft] = useState(emptyPerformerReviewDraft);
  const [read, setRead] = useState<PerformerReviewRead | null>(null);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const [revokeId, setRevokeId] = useState(''), [reason, setReason] = useState('');
  const alive = useRef(false), lock = useRef(false), readSerial = useRef(0), intents = useRef<PerformerReviewIntents>(emptyPerformerReviewIntents());
  const latest = useRef({project, libraryIdentity, profile, disabled, call});
  latest.current = {project, libraryIdentity, profile, disabled, call};
  const scope = performerReviewScope(project, libraryIdentity, profile);
  const blocked = disabled || !call || !libraryIdentity;
  useEffect(() => {alive.current = true; return () => {alive.current = false; readSerial.current++;};}, []);
  async function load(): Promise<PerformerReviewRead> {
    const now = latest.current;
    requireValue(alive.current && !now.disabled && now.call && now.libraryIdentity, '当前未连接可用的桌面素材库');
    const number = ++readSerial.current;
    setLoading(true);
    try {
      const result = performerReviewRead(await now.call('ui_performer_review_read', {
        project_id: now.project.id, ...(now.profile ? {profile: now.profile} : {}),
      }), now.project.id);
      requireValue(alive.current && number === readSerial.current && !latest.current.disabled, '视图已变化，本次旧列表不再显示');
      setRead(result); return result;
    } finally {if (alive.current && number === readSerial.current) setLoading(false);}
  }
  async function refresh() {
    if (lock.current || blocked) return;
    const expectedRead = readSerial.current + 1;
    setError('');
    try {await load();} catch (value) {if (alive.current && readSerial.current === expectedRead) setError(errorText(value));}
  }
  useEffect(() => {if (!blocked) void refresh();}, [blocked]);
  function changed(tool: MutationTool) {
    const wasUnknown = intents.current[tool] !== null;
    intents.current = clearPerformerReviewIntent(intents.current, tool); setError('');
    setMessage(wasUnknown ? '填写内容已变化，再次提交会使用新请求。若上一请求结果未确认，请先刷新历史核对。' : '');
  }
  function edit(update: Partial<PerformerReviewDraft>) {
    if (lock.current || blocked) return;
    changed('ui_performer_review_append'); setDraft(previous => ({...previous, ...update}));
  }
  async function mutate(tool: MutationTool, params: Record<string, unknown>) {
    if (lock.current || blocked || loading) return;
    lock.current = true; setBusy(true); setError(''); setMessage('正在提交声明，等待服务回执与历史回读…');
    const prepared = storePerformerReviewIntent(intents.current, scope, tool, params);
    const fixed = prepared.intent;
    intents.current = prepared.intents;
    try {
      const now = latest.current;
      requireValue(now.call && !now.disabled, '当前桌面交互不可用');
      const item = mutationReply(await now.call(tool, fixed.params), fixed);
      requireValue(alive.current && !latest.current.disabled, '视图已变化，尚未在当前视图确认结果');
      const result = await load();
      requireValue(performerReviewReadback(result, item), '服务回执已返回，但历史中尚未核对到同一条记录');
      if (!alive.current) return;
      intents.current = clearPerformerReviewIntent(intents.current, tool);
      if (tool === 'ui_performer_review_append') setDraft(emptyPerformerReviewDraft());
      else {setRevokeId(''); setReason('');}
      setMessage(tool === 'ui_performer_review_append' ? '声明已记录并从当前素材库回读确认；适用范围请看下方状态。'
        : '撤销声明已记录并回读确认；原声明与证据继续保留。');
    } catch (value) {
      if (alive.current) {setMessage(''); setError(errorText(value) + '。本次结果未显示为已记录；保持原填写内容重试会沿用同一请求，也可先刷新历史。');}
    } finally {lock.current = false; if (alive.current) setBusy(false);}
  }
  function append() {
    if (lock.current || blocked || loading) return;
    const previous = intents.current.ui_performer_review_append;
    if (previous) {
      // A lost reply may have already superseded the old record. Do not reject
      // that identical retry because a refreshed list now reflects our write.
      const {operation_id: _operationId, ...params} = previous.params;
      void mutate('ui_performer_review_append', params); return;
    }
    try {requireValue(read, '请先读取当前复核记录'); void mutate('ui_performer_review_append',
      {...performerReviewAppendFromDraft(draft, project, profile, read)});}
    catch (value) {setMessage(''); setError(errorText(value));}
  }
  function revoke() {
    if (lock.current || blocked || loading) return;
    const previous = intents.current.ui_performer_review_revoke;
    if (previous) {
      const {operation_id: _operationId, ...params} = previous.params;
      void mutate('ui_performer_review_revoke', params); return;
    }
    try {
      requireValue(read, '请先读取当前复核记录');
      void mutate('ui_performer_review_revoke', performerReviewRevokeFromDraft(revokeId, reason, project, read));
    } catch (value) {setMessage(''); setError(errorText(value));}
  }
  const declarations = read?.items.filter(item => item.body.action === 'declare') ?? [];
  const replaceable = declarations.filter(item => performerReviewCanSupersede(item, draft.kind, profile));
  const target = read?.targets.find(item => item.revision_id === draft.revision);
  const revisionLabel = (id: string) => project.revisions.find(revision => revision.id === id)?.name ?? id;
  return <section className="gz-section performer-review-panel" aria-label={t("定弦与试弹声明")}>
    <h3>{t("记录明确范围的定弦复核或试弹")}</h3>
    <p className="hint">{t("这里保存复核人自行填写的声明，身份与资质未经过认证。规则检查与简谱生成不等于真人可演奏、试听或音色质量通过。")}</p>
    <p className="hint">{t("当前定弦：{value1}。", {value1: uiValue(profile ? t("{value1} · {value2}根弦 · 配置仍为未验证", {value1: uiValue(profile.id === 'custom-guzheng-example' && profile.name === '可编辑弦表格式示例（未验证）' ? t('可编辑弦表格式示例（未验证）') : profile.name), value2: uiValue(profile.strings.length)}) : t("尚未完整应用，暂不能追加声明"))})}</p>
    {!call && <p className="hint">{t("此环境未连接演奏复核记录服务。")}</p>}
    <div className="nr-actions"><button type="button" disabled={blocked || loading || busy} onClick={() => void refresh()}>
      {loading ? t("正在读取声明…") : t("刷新声明与可试弹版本")}</button><span>{read ? t("已读取{value1}条历史记录", {value1: uiValue(read.items.length)}) : t("历史尚未读取")}</span></div>
    <form onSubmit={event => {event.preventDefault(); append();}}>
      <fieldset disabled={blocked || busy || loading || !profile || !read}>
        <legend>{t("由实际复核者明确填写")}</legend>
        <div className="config-fields">
          <label className="field"><span>{t("本次声明范围")}</span><select value={draft.kind} onChange={event => edit({kind: event.target.value as PerformerReviewDraft['kind'], revision: '', artifact: '', start: '', end: '', supersedes: ''})}>
            <option value="tuning">{t("当前完整定弦与规则")}</option><option value="trial">{t("固定作品版本的实际试弹片段")}</option></select></label>
          <label className="field pr-wide"><span>{t("替代或重新填写一条旧声明（可选）")}</span><select value={draft.supersedes} onChange={event => edit({supersedes: event.target.value})}>
            <option value="">{t("新增声明，不替代旧记录")}</option>{replaceable.map(item => <option key={item.body.id} value={item.body.id}>
              {item.body.action === 'declare' ? item.body.declaration.performer_name + ' · ' + item.body.declaration.reviewed_on : item.body.id} · {m(statusLabels[item.status])} · {item.body.id}</option>)}</select></label>
        </div>
        {draft.kind === 'trial' && <div className="pr-trial">
          <p className="hint">{t("只列出服务提供的固定版本和已完成的实际简谱产物；请按实际试弹内容选择，范围不会自动填满。")}</p>
          <div className="config-fields"><label className="field pr-wide"><span>{t("实际试弹的固定版本")}</span><select value={draft.revision} onChange={event => edit({revision: event.target.value, artifact: '', start: '', end: ''})}>
            <option value="">{t("请选择固定版本")}</option>{read?.targets.map(item => <option key={item.revision_id} value={item.revision_id} disabled={!item.score_artifacts.length || !item.duration_sec}>{t("{value1} · {value2}秒 · {value3}份简谱产物", {value1: uiValue(revisionLabel(item.revision_id)), value2: uiValue(item.duration_sec), value3: uiValue(item.score_artifacts.length)})}</option>)}</select></label>
            <label className="field pr-wide"><span>{t("实际参考的简谱产物")}</span><select value={draft.artifact} onChange={event => edit({artifact: event.target.value})}>
              <option value="">{t("请选择该版本的实际产物")}</option>{target?.score_artifacts.map(artifact => <option key={artifact.id} value={artifact.id}>{artifact.label} · {artifact.id}</option>)}</select></label></div>
          {!read?.targets.some(item => item.score_artifacts.length) && <p className="hint">{t("当前没有可选择的已完成简谱产物，请先完成固定版本的简谱导出，再刷新此处。")}</p>}
          <div className="config-fields"><label className="field"><span>{t("实际试弹开始（秒）")}</span><input type="number" min="0" max={target?.duration_sec} step="any" value={draft.start} onChange={event => edit({start: event.target.value})}/></label>
            <label className="field"><span>{t("实际试弹结束（秒）")}</span><input type="number" min="0" max={target?.duration_sec} step="any" value={draft.end} onChange={event => edit({end: event.target.value})}/></label></div>
        </div>}
        <div className="config-fields"><label className="field"><span>{t("复核人姓名或署名")}</span><input value={draft.name} maxLength={200} autoComplete="off" onChange={event => edit({name: event.target.value})}/></label>
          <label className="field"><span>{t("自述身份或角色")}</span><input value={draft.role} maxLength={120} autoComplete="off" onChange={event => edit({role: event.target.value})}/></label>
          <label className="field"><span>{t("实际复核日期")}</span><input type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} value={draft.date} onChange={event => edit({date: event.target.value})}/></label></div>
        <label className="field pr-notes"><span>{t("实际做过什么、具体意见与限制")}</span><textarea rows={4} maxLength={8000} value={draft.notes} onChange={event => edit({notes: event.target.value})}/></label>
        <div className="config-fields"><label className="field"><span>{t("本次结果")}</span><select value={draft.outcome} onChange={event => edit({outcome: event.target.value as PerformerReviewDraft['outcome']})}>
          <option value="">{t("请明确选择")}</option><option value="confirmed">{t("确认本次填写的范围")}</option><option value="needs_changes">{t("需要修改")}</option></select></label></div>
        <label className="pr-check"><input type="checkbox" checked={draft.performed} onChange={event => edit({performed: event.target.checked})}/>
          <span>{t("我以以上自述身份，实际完成了本次{value1}，并自行填写结果和意见。", {value1: uiValue(draft.kind === 'tuning' ? t("定弦与规则复核") : t("所选版本和片段的试弹"))})}</span></label>
        <p className="hint">{t("日期、身份、结果与已完成勾选均需本人填写。导入声明重新核验也须填写一份新声明；旧文字不会自动作为新的人审结果。")}</p>
        {intents.current.ui_performer_review_append && !busy && <p className="hint">{t("这份追加声明仍有尚未确认的请求。原表单不变时会沿用原请求；撤销操作不会清除它。")}</p>}
        <button type="submit" disabled={busy}>{busy ? t("正在提交并回读…") : intents.current.ui_performer_review_append ? t("按原请求重试声明") : t("记录本次声明")}</button>
      </fieldset>
    </form>
    {message && <p className="nr-status" role="status">{displayMessage(message)}</p>}
    {error && <p className="nr-error" role="alert">{displayMessage(error)}</p>}
    <div className="pr-history"><h4>{t("声明与撤销历史")}</h4>
      <p className="hint">{t("状态以最近一次成功读取为准；其他窗口提交或撤销后，请刷新此处。")}</p>
      {read?.items.length === 0 && <p className="hint">{t("当前工程没有复核声明，人工复核仍未记录。")}</p>}
      <ol>{read?.items.map(item => <li key={item.body.id}>
        <strong className="pr-status">{m(statusLabels[item.status])}</strong>
        {item.body.action === 'declare' ? <>
          <p>{item.body.kind === 'tuning' ? t("定弦复核") : t("作品试弹")} · {item.body.profile.name} · {item.body.declaration.outcome === 'confirmed' ? t("声明结果：确认所述范围") : t("声明结果：需要修改")}</p>
          <p>{t("{value1} · 自述角色：{value2} · 实际复核日期：{value3}", {value1: uiValue(item.body.declaration.performer_name), value2: uiValue(item.body.declaration.performer_role), value3: uiValue(item.body.declaration.reviewed_on)})}</p>
          {item.body.trial && <p>{t("固定版本：{value1}；实际范围：{value2}—{value3}秒；简谱产物：", {value1: uiValue(revisionLabel(item.body.trial.revision_id)), value2: uiValue(item.body.trial.start_sec), value3: uiValue(item.body.trial.end_sec)})}<code>{item.body.trial.score_artifact_id}</code></p>}
          <p className="pr-preserve-text">{item.body.declaration.notes}</p>
          <p className="hint">{t("{value1} 配置本身仍为未验证。", {value1: uiValue(item.origin === 'package_import' ? t("来自工程包的声明，未在本地重新核验。") : t("来自本地桌面交互的自述声明；身份与资质未认证。"))})}</p>
          {item.status === 'imported-not-reverified' && <>
            <button type="button" disabled={blocked || busy || loading || !performerReviewCanSupersede(item, item.body.kind, profile)} onClick={() => {
              if (lock.current || item.body.action !== 'declare' || !performerReviewCanSupersede(item, item.body.kind, latest.current.profile)) return;
              changed('ui_performer_review_append'); setDraft({...emptyPerformerReviewDraft(), kind: item.body.kind, supersedes: item.body.id});
            }}>{t("为此导入记录重新填写空白声明")}</button>
            {profile?.id !== item.body.profile.id && <p className="hint">{t("请先应用与此记录具有相同定弦标识的配置，再明确重新填写声明。")}</p>}
          </>}
        </> : <p>{t("撤销目标：")}<code>{item.body.target_id}</code>{t("；原因：{value1}", {value1: uiValue(item.body.reason)})}</p>}
        <details><summary>{t("记录身份与接收时间")}</summary><p>{t("记录：")}<code>{item.body.id}</code>{t("；接收时间：{value1}", {value1: uiValue(item.body.created_at)})}</p>
          {item.body.action === 'declare' && <><p>{t("配置摘要：")}<code>{item.body.profile_hash}</code>{item.body.supersedes && <>{t("；替代：")}<code>{item.body.supersedes}</code></>}</p>
            {item.body.trial && <p>{t("文档摘要：")}<code>{item.body.trial.document_hash}</code>{t("；谱面摘要：")}<code>{item.body.trial.score_hash}</code>{t("（{value1}字节）", {value1: uiValue(item.body.trial.score_bytes)})}</p>}</>}</details>
      </li>)}</ol>
    </div>
    <form onSubmit={event => {event.preventDefault(); revoke();}}>
      <fieldset disabled={blocked || busy || loading || !read}>
        <legend>{t("撤销声明并保留原始历史")}</legend>
        <label className="field"><span>{t("明确选择撤销的声明")}</span><select value={revokeId} onChange={event => {if (!lock.current) {changed('ui_performer_review_revoke'); setRevokeId(event.target.value);}}}>
          <option value="">{t("请选择原声明")}</option>{declarations.filter(performerReviewCanRevoke).map(item => <option key={item.body.id} value={item.body.id}>
            {item.body.action === 'declare' ? item.body.declaration.performer_name + ' · ' + item.body.declaration.reviewed_on : item.body.id} · {m(statusLabels[item.status])} · {item.body.id}</option>)}</select></label>
        <label className="field pr-notes"><span>{t("本次撤销原因（最多2000字符）")}</span><textarea rows={2} maxLength={2000} value={reason} onChange={event => {if (!lock.current) {changed('ui_performer_review_revoke'); setReason(event.target.value);}}}/></label>
        {intents.current.ui_performer_review_revoke && !busy && <p className="hint">{t("这份撤销仍有尚未确认的请求。目标和原因不变时会沿用原请求；追加声明不会清除它。")}</p>}
        <button type="submit">{intents.current.ui_performer_review_revoke ? t("按原请求重试撤销") : t("记录撤销")}</button>
      </fieldset>
    </form>
  </section>;
}
