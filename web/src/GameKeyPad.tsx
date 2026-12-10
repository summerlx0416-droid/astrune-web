import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useLocale} from '../../src/i18n/react';
import {GAME_PRESETS, type GamePreset} from '../../src/score/game-presets';
import './game-keypad.css';

export interface GameKeyPadMapping {
  noteId: string;
  sharedWith?: string;
  key: string | null;
  pitch: number;
  startSec: number;
  durationSec: number;
}

export interface GameKeyPadProps {
  presetId: string;
  mappings: readonly GameKeyPadMapping[];
  playing: boolean;
  positionSec: number;
  onTriggerNote?: (pitch: number, label: string) => void;
}

interface KeyDef {
  id: string;
  label: string;
  pitch: number;
  degree: number;
  octaveOffset: number;
}

interface IndexedHit {
  noteId: string;
  keyLabel: string;
  pitch: number;
  startSec: number;
  activeEndSec: number;
}

const DEGREE_BY_SEMITONE: Record<number, number> = {
  0: 1,
  1: 1,
  2: 2,
  3: 2,
  4: 3,
  5: 4,
  6: 4,
  7: 5,
  8: 5,
  9: 6,
  10: 6,
  11: 7,
};

const CODE_TO_KEY_ID: Record<string, string> = {
  Semicolon: 'SEMICOLON',
  Comma: 'COMMA',
  Period: 'PERIOD',
  Slash: 'SLASH',
};

function resolvePreset(presetId: string): GamePreset {
  return GAME_PRESETS.find(item => item.id === presetId) ?? GAME_PRESETS[0];
}

function toKeyDef(raw: {id: string; label: string; pitch: number}): KeyDef {
  const pc = ((raw.pitch % 12) + 12) % 12;
  return {
    id: raw.id,
    label: raw.label,
    pitch: raw.pitch,
    degree: DEGREE_BY_SEMITONE[pc] ?? 1,
    octaveOffset: Math.floor(raw.pitch / 12) - 5,
  };
}

function matchPhysicalKey(event: KeyboardEvent, keys: readonly KeyDef[]): KeyDef | undefined {
  if (event.code.startsWith('Key') && event.code.length === 4) {
    const letter = event.code.slice(3).toUpperCase();
    const byCode = keys.find(k => k.id === letter || k.label.toUpperCase() === letter);
    if (byCode) return byCode;
  }
  const mappedId = CODE_TO_KEY_ID[event.code];
  if (mappedId) {
    const byPunctuation = keys.find(k => k.id === mappedId);
    if (byPunctuation) return byPunctuation;
  }
  const rawKey = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return keys.find(k => k.label.toUpperCase() === rawKey || k.id.toUpperCase() === rawKey);
}

export function GameKeyPad({presetId, mappings, playing, positionSec, onTriggerNote}: GameKeyPadProps) {
  const locale = useLocale();
  const say = (zh: string, en: string, es: string) => (locale === 'zh' ? zh : locale === 'en' ? en : es);

  const [keyboardEnabled, setKeyboardEnabled] = useState(false);
  const [pressedIds, setPressedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [manualRipples, setManualRipples] = useState<Record<string, number>>({});
  const onTriggerRef = useRef(onTriggerNote);
  onTriggerRef.current = onTriggerNote;

  const preset = useMemo(() => resolvePreset(presetId), [presetId]);
  const isSky = preset.id === 'sky-15-key' || preset.profile.keys.length === 15;

  const allKeys = useMemo(() => preset.profile.keys.map(toKeyDef), [preset]);
  const colsPerRow = isSky ? 5 : 7;

  const rows = useMemo(() => {
    const grouped: {rowIndex: number; label: string; rangeHint: string; keys: KeyDef[]}[] = [];
    for (let r = 0; r < 3; r++) {
      const slice = allKeys.slice(r * colsPerRow, (r + 1) * colsPerRow);
      if (!slice.length) continue;
      const first = slice[0], last = slice[slice.length - 1];
      const label = isSky
        ? r === 0
          ? say('上排', 'Top', 'Sup.')
          : r === 1
            ? say('中排', 'Mid', 'Med.')
            : say('下排', 'Low', 'Inf.')
        : r === 0
          ? say('高音', 'High', 'Agudo')
          : r === 1
            ? say('中音', 'Mid', 'Medio')
            : say('低音', 'Low', 'Grave');
      grouped.push({
        rowIndex: r,
        label,
        rangeHint: `${first.label}–${last.label}`,
        keys: slice,
      });
    }
    return grouped;
  }, [allKeys, colsPerRow, isSky, locale]);

  const {hits, usedLabels} = useMemo(() => {
    const used = new Set<string>();
    const valid = mappings
      .filter((m): m is GameKeyPadMapping & {key: string} => !m.sharedWith && m.key !== null && Number.isFinite(m.startSec))
      .sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch || a.noteId.localeCompare(b.noteId));

    const nextSameKey = new Map<string, number>();
    const indexed: IndexedHit[] = new Array(valid.length);
    for (let i = valid.length - 1; i >= 0; i--) {
      const item = valid[i];
      used.add(item.key);
      const nextStart = nextSameKey.get(item.key);
      const minGlow = item.startSec + Math.max(item.durationSec, .22);
      const cappedGlow = nextStart !== undefined && nextStart > item.startSec + .03
        ? Math.min(minGlow, nextStart - .015)
        : minGlow;
      indexed[i] = {
        noteId: item.noteId,
        keyLabel: item.key,
        pitch: item.pitch,
        startSec: item.startSec,
        activeEndSec: Math.max(item.startSec + Math.min(item.durationSec, .04), cappedGlow),
      };
      nextSameKey.set(item.key, item.startSec);
    }
    return {hits: indexed, usedLabels: used};
  }, [mappings]);

  const {activeByKey, upcomingKeys} = useMemo(() => {
    const active = new Map<string, string>();
    const upcoming = new Set<string>();
    if (!playing || hits.length === 0) return {activeByKey: active, upcomingKeys: upcoming};

    let nextOnsetSec = Infinity;
    for (const hit of hits) {
      if (positionSec >= hit.startSec - .005 && positionSec < hit.activeEndSec) {
        active.set(hit.keyLabel, hit.noteId);
      } else if (hit.startSec > positionSec && hit.startSec <= positionSec + .35) {
        if (hit.startSec < nextOnsetSec) nextOnsetSec = hit.startSec;
      }
    }
    if (Number.isFinite(nextOnsetSec)) {
      for (const hit of hits) {
        if (hit.startSec >= nextOnsetSec - .005 && hit.startSec <= nextOnsetSec + .025 && !active.has(hit.keyLabel)) {
          upcoming.add(hit.keyLabel);
        }
      }
    }
    return {activeByKey: active, upcomingKeys: upcoming};
  }, [hits, playing, positionSec]);

  const triggerKey = useCallback((keyDef: KeyDef) => {
    setManualRipples(prev => ({...prev, [keyDef.id]: (prev[keyDef.id] ?? 0) + 1}));
    onTriggerRef.current?.(keyDef.pitch, keyDef.label);
  }, []);

  const setKeyPressed = useCallback((keyId: string, down: boolean) => {
    setPressedIds(prev => {
      if (down && prev.has(keyId)) return prev;
      if (!down && !prev.has(keyId)) return prev;
      const next = new Set(prev);
      if (down) next.add(keyId);
      else next.delete(keyId);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!keyboardEnabled) {
      setPressedIds(prev => (prev.size ? new Set() : prev));
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest('input, textarea, select, [contenteditable="true"]') ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }
      const matched = matchPhysicalKey(event, allKeys);
      if (!matched) return;
      event.preventDefault();
      setKeyPressed(matched.id, true);
      triggerKey(matched);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const matched = matchPhysicalKey(event, allKeys);
      if (matched) setKeyPressed(matched.id, false);
    };
    const onWindowBlur = () => setPressedIds(prev => (prev.size ? new Set() : prev));

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [keyboardEnabled, allKeys, setKeyPressed, triggerKey]);

  const instrumentTitle = preset.id === 'genshin-windsong-lyre'
    ? say('原神 · 风物之诗琴（21键）', 'Genshin · Windsong Lyre (21 keys)', 'Genshin · Lira de la brisa (21 teclas)')
    : preset.id === 'genshin-floral-zither'
      ? say('原神 · 镜花之琴（21键）', 'Genshin · Floral Zither (21 keys)', 'Genshin · Cítara floral (21 teclas)')
      : say('光遇 · 15键乐器', 'Sky · 15-Key Instrument', 'Sky · Instrumento de 15 teclas');

  return (
    <section
      className="game-keypad"
      data-cols={colsPerRow}
      data-playing={playing}
      aria-label={say('交互式游戏琴键面板', 'Interactive game instrument keypad', 'Teclado virtual del instrumento')}
    >
      <header className="game-keypad-header">
        <div className="game-keypad-meta">
          <span className="game-keypad-eyebrow">
            <i aria-hidden="true" />
            {say('星弦虚拟琴盘 · LYRE CONSOLE', 'ASTRUNE LYRE CONSOLE', 'CONSOLA DE LIRA ASTRUNE')}
          </span>
          <div className="game-keypad-title-row">
            <h4>{instrumentTitle}</h4>
            <span className="game-keypad-usage">
              {say(
                `本曲用键 ${usedLabels.size} / ${allKeys.length}`,
                `${usedLabels.size} / ${allKeys.length} keys used`,
                `${usedLabels.size} / ${allKeys.length} teclas en uso`,
              )}
            </span>
          </div>
        </div>

        <div className="game-keypad-actions">
          <span className="game-keypad-legend" aria-hidden="true">
            <span className="legend-dot is-active" />
            {say('当前发声', 'Active', 'Activa')}
            <span className="legend-dot is-upcoming" />
            {say('下一拍预备', 'Next cue', 'Siguiente')}
          </span>
          <button
            type="button"
            className="game-keypad-kb-toggle"
            aria-pressed={keyboardEnabled}
            onClick={() => setKeyboardEnabled(v => !v)}
          >
            <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2" y="4.5" width="16" height="11" rx="2" />
              <path d="M5.5 8h1m2.5 0h1m2.5 0h1M5.5 11h1m6.5 0h1M8 13h4" />
            </svg>
            <span>{say('键盘试弹', 'Keyboard play', 'Teclado PC')}</span>
          </button>
        </div>
      </header>

      <div className="game-keypad-grid" role="group" aria-label={instrumentTitle}>
        {rows.map(row => (
          <div className="game-keypad-row" key={row.rowIndex}>
            <div className="game-keypad-row-label" aria-hidden="true">
              <strong>{row.label}</strong>
              <span>{row.rangeHint}</span>
            </div>
            <div className="game-keypad-row-keys">
              {row.keys.map(keyDef => {
                const playbackHitId = activeByKey.get(keyDef.label) ?? activeByKey.get(keyDef.id);
                const isManualPressed = pressedIds.has(keyDef.id);
                const isActive = Boolean(playbackHitId) || isManualPressed;
                const isUpcoming = !isActive && (upcomingKeys.has(keyDef.label) || upcomingKeys.has(keyDef.id));
                const isUsed = usedLabels.has(keyDef.label) || usedLabels.has(keyDef.id);
                const manualCount = manualRipples[keyDef.id] ?? 0;
                const rippleIdentity = playbackHitId
                  ? `play-${playbackHitId}-${manualCount}`
                  : manualCount > 0
                    ? `manual-${manualCount}`
                    : null;
                const dotCount = Math.abs(keyDef.octaveOffset);

                return (
                  <button
                    key={keyDef.id}
                    type="button"
                    className="game-key-btn"
                    data-active={isActive}
                    data-pressed={isManualPressed}
                    data-upcoming={isUpcoming}
                    data-used={isUsed}
                    aria-label={`${keyDef.label} (${say('简谱', 'Degree', 'Grado')} ${keyDef.degree})`}
                    onPointerDown={e => {
                      e.currentTarget.releasePointerCapture?.(e.pointerId);
                      setKeyPressed(keyDef.id, true);
                      triggerKey(keyDef);
                    }}
                    onPointerUp={() => setKeyPressed(keyDef.id, false)}
                    onPointerLeave={() => setKeyPressed(keyDef.id, false)}
                    onPointerCancel={() => setKeyPressed(keyDef.id, false)}
                    onClick={e => {
                      if (e.detail === 0) triggerKey(keyDef);
                    }}
                  >
                    {isUpcoming && <span className="game-key-precue" aria-hidden="true" />}
                    {rippleIdentity && <span key={rippleIdentity} className="game-key-ripple" aria-hidden="true" />}
                    <span className="game-key-cap">
                      {keyDef.octaveOffset > 0 && (
                        <span className="game-key-dots is-above" aria-hidden="true">
                          {Array.from({length: dotCount}, (_, d) => <i key={d} />)}
                        </span>
                      )}
                      <span className="game-key-degree">{keyDef.degree}</span>
                      {keyDef.octaveOffset < 0 && (
                        <span className="game-key-dots is-below" aria-hidden="true">
                          {Array.from({length: dotCount}, (_, d) => <i key={d} />)}
                        </span>
                      )}
                    </span>
                    <kbd className="game-key-letter">{keyDef.label}</kbd>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {keyboardEnabled && (
        <p className="game-keypad-hint" role="status">
          {isSky
            ? say(
                '已开启键盘试弹：直接按电脑键盘 Y–P / H–; / N–/ 即可实时弹奏跟练。',
                'Keyboard play enabled: press Y–P / H–; / N–/ on your keyboard to play.',
                'Modo teclado activo: pulsa Y–P / H–; / N–/ en tu teclado para tocar.',
              )
            : say(
                '已开启键盘试弹：直接按电脑键盘 Q–U / A–J / Z–M 即可实时发声跟练。',
                'Keyboard play enabled: press Q–U / A–J / Z–M on your keyboard to play along.',
                'Modo teclado activo: pulsa Q–U / A–J / Z–M en tu teclado para practicar.',
              )}
        </p>
      )}
    </section>
  );
}
