export type Locale = 'zh' | 'en' | 'es';
export type MessageCatalog = Record<string, readonly [string, string]>;
export type Variables = Record<string, string | number>;
export const LANGUAGES = [{value: 'zh', label: '中文'}, {value: 'en', label: 'English'}, {value: 'es', label: 'Español'}] as const;
const storageKey = 'astrune-ui-language';
const listeners = new Set<() => void>();
let catalog: MessageCatalog = {};
let catalogPromise: Promise<void> | undefined;
let selection = 0;
const validLocale = (value: unknown): value is Locale => value === 'zh' || value === 'en' || value === 'es';
let locale: Locale = 'zh';
try {if (typeof window !== 'undefined') {const saved = window.localStorage.getItem(storageKey); if (validLocale(saved)) locale = saved;}} catch {/* A blocked preference store must not block the workspace. */}

export function getLocale() {return locale;}
export function subscribeLocale(listener: () => void) {listeners.add(listener); return () => {listeners.delete(listener);};}
export function applyLocaleToDocument() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : locale;
  document.documentElement.dataset.uiLanguage = locale;
  document.title = locale === 'zh' ? 'MP3转MIDI与音频转乐谱｜星弦 · Astrune' : locale === 'en' ? 'Audio to MIDI & Sheet Music | Astrune' : 'Audio a MIDI y partituras | Astrune';
}
export async function setLocale(value: Locale) {
  if (!validLocale(value)) return;
  const request = ++selection;
  if (value !== 'zh') await loadCatalog();
  if (request !== selection || value === locale) return;
  locale = value;
  try {if (typeof window !== 'undefined') window.localStorage.setItem(storageKey, value);} catch {/* Language changes still work for this visit. */}
  applyLocaleToDocument();
  listeners.forEach(listener => listener());
}
function interpolate(text: string, values: Variables) {
  return text.replace(/\{([A-Za-z0-9_]+)\}/g, (original, key: string) => Object.hasOwn(values, key) ? String(values[key]) : original);
}
/** Explicit UI messages only. Project names, filenames, note/voice names and IDs stay untouched. */
export function t(source: string, values: Variables = {}): string {
  const pair = Object.hasOwn(catalog,source) ? catalog[source] : undefined;
  return interpolate(locale === 'zh' || !pair ? source : pair[locale === 'en' ? 0 : 1], values);
}
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A fragment made only of placeholders/punctuation must never interpret a
// filename or a more specific system error as a translation template.
function createTemplates() {return Object.keys(catalog).filter(key => /[\u3400-\u9fff]/.test(key) && /\{[A-Za-z0-9_]+\}/.test(key)).map(key => {
  const names: string[] = [], chunks: string[] = []; let offset = 0;
  for (const match of key.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
    chunks.push(escapeRegex(key.slice(offset, match.index)), '(.+?)'); names.push(match[1]); offset = match.index! + match[0].length;
  }
  chunks.push(escapeRegex(key.slice(offset)));
  return {key, names, specificity:key.replace(/\{[A-Za-z0-9_]+\}/g, '').length, pattern: new RegExp('^' + chunks.join('') + '$', 'su')};
}).sort((a,b) => b.specificity-a.specificity || a.names.length-b.names.length);}
let templates: ReturnType<typeof createTemplates> = [];
function loadCatalog(): Promise<void> {
  catalogPromise ??= import('./catalogs/index').then(module => {
    catalog = module.default;
    templates = createTemplates();
  }).catch(error => {catalogPromise = undefined; throw error;});
  return catalogPromise;
}
/** Restore a saved language before the first interface render. If its download
 * is unavailable, the source-language workspace remains usable and retryable. */
export async function prepareLocale(initialLocale?: Locale) {
  // A reading-page handoff applies to this visit; only the language menu saves a preference.
  if (validLocale(initialLocale)) locale = initialLocale;
  if (locale !== 'zh') {try {await loadCatalog();} catch {locale = 'zh';}}
  applyLocaleToDocument();
}
/** Translate known system messages at presentation time, keeping captured user values verbatim. */
export function m(source: string | undefined | null): string {
  if (!source) return '';
  if (locale === 'zh') return source;
  if (Object.hasOwn(catalog,source)) return t(source);
  if (source.length > 4000 || !/[\u3400-\u9fff]/.test(source)) return source;
  for (const item of templates) {
    const match = item.pattern.exec(source);
    if (match) return t(item.key, Object.fromEntries(item.names.map((name, index) => [name, match[index + 1]])));
  }
  return source;
}
export function localeTag() {return locale === 'zh' ? 'zh-CN' : locale === 'en' ? 'en-US' : 'es-ES';}
export function formatDate(value: string | number | Date) {return new Date(value).toLocaleString(localeTag());}
