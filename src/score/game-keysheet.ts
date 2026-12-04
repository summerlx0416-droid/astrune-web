import {secondsToBeat} from './notes';
import type {GameKeyEvent} from './arrangement-types';
import type {NoteDocument} from './types';

export interface KeySheetToken {startSec: number; keys: string[]; noteIds: string[]; text: string}
export interface KeySheetLine {label: string; tokens: KeySheetToken[]; text: string}
export interface KeySheet {grouping: 'measure' | 'gap'; lines: KeySheetLine[]; text: string}

const SAME_ONSET_SEC = 1e-6;
const BAR_EPSILON = 1e-6;
const LINE_GAP_SEC = 1;

function tokenText(labels: string[]): string {
  if (labels.length === 1) return labels[0];
  return '(' + labels.join(labels.some(label => label.length > 1) ? ' ' : '') + ')';
}

/** Zero-based bar index; a signature change that is not on a bar line starts a new bar. */
function barIndex(beat: number, signatures: NoteDocument['timeSignatures']): number {
  const points = [...signatures].sort((a, b) => a.beat - b.beat);
  let index = 0, start = Math.min(0, points[0].beat);
  for (let i = 0; i < points.length; i++) {
    const length = points[i].numerator * 4 / points[i].denominator, end = points[i + 1]?.beat ?? Infinity;
    if (beat < end - BAR_EPSILON) return index + Math.max(0, Math.floor((beat - start) / length + BAR_EPSILON));
    index += Math.ceil((end - start) / length - BAR_EPSILON); start = end;
  }
  return index;
}

function clock(sec: number): string {
  const minutes = Math.floor(sec / 60), rest = sec - minutes * 60;
  return minutes + ':' + rest.toFixed(1).padStart(4, '0');
}

/**
 * Text key sheet for manual practice: one token per onset, simultaneous keys in parentheses (low to high).
 * Lines follow bars only when tempo and meter are confirmed; otherwise silences of one second or longer break lines.
 */
export function buildKeySheet(events: readonly GameKeyEvent[],
  document: Pick<NoteDocument, 'tempoMap' | 'timeSignatures'>, header: readonly string[] = []): KeySheet {
  const sorted = [...events].sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch || (a.noteId < b.noteId ? -1 : 1));
  const tokens: (KeySheetToken & {endSec: number})[] = [];
  for (const event of sorted) {
    const last = tokens.at(-1), end = event.startSec + event.durationSec;
    if (last && event.startSec - last.startSec <= SAME_ONSET_SEC) {
      if (!last.keys.includes(event.keyLabel)) last.keys.push(event.keyLabel);
      last.noteIds.push(event.noteId); last.endSec = Math.max(last.endSec, end);
    } else tokens.push({startSec: event.startSec, keys: [event.keyLabel], noteIds: [event.noteId], text: '', endSec: end});
  }
  for (const token of tokens) token.text = tokenText(token.keys);

  const byBar = document.tempoMap.length > 0 && document.timeSignatures.length > 0;
  const lines: KeySheetLine[] = [];
  let key: number | null = null;
  tokens.forEach(({endSec: _end, ...token}, i) => {
    let next: number;
    if (byBar) next = barIndex(secondsToBeat(document.tempoMap, token.startSec), document.timeSignatures);
    else next = i === 0 || token.startSec - tokens[i - 1].endSec >= LINE_GAP_SEC ? lines.length : key!;
    if (next !== key) {
      lines.push({label: byBar ? '第' + (next + 1) + '小节' : clock(token.startSec), tokens: [], text: ''});
      key = next;
    }
    lines.at(-1)!.tokens.push(token);
  });
  for (const line of lines) line.text = line.label + ' | ' + line.tokens.map(t => t.text).join(' ');
  const body = lines.map(line => line.text);
  return {grouping: byBar ? 'measure' : 'gap', lines, text: [...header, ...(header.length ? [''] : []), ...body].join('\n') + '\n'};
}
