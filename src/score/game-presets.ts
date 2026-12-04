import type {GameLimits, GameProfile} from './arrangement-types';

export interface GamePreset {id: string; title: string; profile: GameProfile}

const ROWS: {letters: string; octave: number}[] = [
  {letters: 'QWERTYU', octave: 5}, {letters: 'ASDFGHJ', octave: 4}, {letters: 'ZXCVBNM', octave: 3},
];
const DIATONIC = [0, 2, 4, 5, 7, 9, 11];

/** Three rows of C major, low row on Z. Pitches follow the commonly published layout, not an in-game measurement. */
function diatonicKeys(): GameProfile['keys'] {
  return ROWS.flatMap(row => [...row.letters].map((letter, i) =>
    ({id: letter, label: letter, pitch: (row.octave + 1) * 12 + DIATONIC[i]})));
}

// Plucked instruments without sustain: trigger mode. Every number is an editable practice hypothesis:
// one key about ten taps a second (0.05 s press + 0.05 s release), different keys 0.06 s apart.
const MANUAL: GameLimits = {maxSimultaneousKeys: 3, minTriggerIntervalSec: .06, minRepeatGapSec: .05,
  minHoldSec: .05, maxHoldSec: 5, holdMode: 'trigger', triggerDurationSec: .05};

const UNVERIFIED = '21键C大调三排布局（Z排C3—B3、A排C4—B4、Q排C5—B5）取自公开整理资料，' +
  '尚未在游戏内逐键实测；手动练习限制是可编辑假设。实测后请在此记录游戏版本、平台和核对结果。';

function genshin(id: string, instrument: string): GamePreset {
  return {id, title: '原神 · ' + instrument + '（未验证预设）', profile: {
    format: 'shengxu-game-profile/1', id, name: '原神' + instrument + '（预设）', game: '原神',
    gameVersion: '未实测', instrument, verification: 'unverified', sourceNote: UNVERIFIED,
    keys: diatonicKeys(), manual: {...MANUAL}, player: null,
  }};
}

// Sky: 15 keys in a 3×5 grid, C major C4—C6, read left to right and top to bottom; PC keyboard labels.
const SKY_KEYS: [string, string][] = [['Y', 'Y'], ['U', 'U'], ['I', 'I'], ['O', 'O'], ['P', 'P'],
  ['H', 'H'], ['J', 'J'], ['K', 'K'], ['L', 'L'], ['SEMICOLON', ';'],
  ['N', 'N'], ['M', 'M'], ['COMMA', ','], ['PERIOD', '.'], ['SLASH', '/']];
const SKY_UNVERIFIED = '15键C大调3×5布局（从左到右、从上到下为C4—C6），电脑键位取自公开整理资料，' +
  '尚未在游戏内逐键实测；手机端按格子位置对应。手动练习限制是可编辑假设。';

function sky(): GamePreset {
  const id = 'sky-15-key';
  return {id, title: '光遇 · 15键乐器（未验证预设）', profile: {
    format: 'shengxu-game-profile/1', id, name: '光遇15键乐器（预设）', game: '光遇',
    gameVersion: '未实测', instrument: '15键乐器', verification: 'unverified', sourceNote: SKY_UNVERIFIED,
    keys: SKY_KEYS.map(([keyId, label], i) => ({id: keyId, label, pitch: 60 + 12 * Math.floor(i / 7) + DIATONIC[i % 7]})),
    manual: {...MANUAL}, player: null,
  }};
}

export const GAME_PRESETS: readonly GamePreset[] = [
  genshin('genshin-windsong-lyre', '风物之诗琴'),
  genshin('genshin-floral-zither', '镜花之琴'),
  sky(),
];
