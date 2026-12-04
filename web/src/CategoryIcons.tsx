import type {ReactNode} from 'react';

export type CategoryIconKind =
  | 'midi' | 'game' | 'piano' | 'guzheng'
  | 'listen' | 'download' | 'edit' | 'generate'
  | 'pause' | 'back' | 'next' | 'settings' | 'close' | 'print' | 'archive' | 'file';

// Native functional drawings use the existing BotanicalSpecimen line grammar:
// neutral silver, continuous contours, open detail, no raster or metallic effects.
// Reference: 前端素材库/植物图谱/01-当前风格规范.md (2026-10-31).
const icons: Record<CategoryIconKind, ReactNode> = {
  midi: <>
    <path d="M8 3.5h11l6 6V28H8V3.5Zm11 0V10h6"/>
    <path d="M12 17h8m-8 4h4m3 2V13l4-1v8"/>
    <ellipse cx="17" cy="23.5" rx="2" ry="1.5"/>
    <ellipse cx="21" cy="20.5" rx="2" ry="1.5"/>
  </>,
  game: <>
    <path d="M4 7h24v18H4V7Z"/>
    <path d="M8 11h2v2H8v-2Zm7 0h2v2h-2v-2Zm7 0h2v2h-2v-2M8 17h2v2H8v-2Zm7 0h2v2h-2v-2Zm7 0h2v2h-2v-2M11 22h10"/>
  </>,
  piano: <>
    <path d="M4 5h24v22H4V5Zm6 10v12m6-12v12m6-12v12"/>
    <path d="M8 5v10h4V5m2 0v10h4V5m2 0v10h4V5"/>
  </>,
  guzheng: <>
    <path d="M9 4c7-1 13 2 17 6l-9 18c-5 0-9-2-12-6L9 4Z"/>
    <path d="m11 6-4 16m8-15L10 24m9-15-6 17m9-15-6 15M10 16l2-2 2 3 2-2 2 3 2-2"/>
  </>,
  listen: <>
    <path d="M5 19v-4a11 11 0 0 1 22 0v4M5 16h4v11H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm22 0h-4v11h4a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2Z"/>
  </>,
  download: <>
    <path d="M16 3v18m-6-6 6 6 6-6M5 22v6h22v-6"/>
  </>,
  edit: <>
    <path d="m6 21 17-17 5 5-17 17-8 3 3-8Zm14-14 5 5M6 21l5 5"/>
  </>,
  generate: <>
    <path d="M5 5h15v6M5 5v23h15v-5M9 10h6m-6 5h4m-4 5h3M16 17h13m-5-5 5 5-5 5"/>
  </>,
  pause: <>
    <path d="M8 5h5v22H8V5Zm11 0h5v22h-5V5Z"/>
  </>,
  back: <path d="M28 16H4m8-8-8 8 8 8"/>,
  next: <path d="M4 16h24m-8-8 8 8-8 8"/>,
  settings: <>
    <path d="M4 8h5m6 0h13M4 16h13m6 0h5M4 24h5m6 0h13"/>
    <circle cx="12" cy="8" r="3"/><circle cx="20" cy="16" r="3"/><circle cx="12" cy="24" r="3"/>
  </>,
  close: <path d="m7 7 18 18M25 7 7 25"/>,
  print: <>
    <path d="M9 12V4h14v8M9 23H5V12h22v11h-4"/>
    <path d="M9 18h14v10H9V18Zm3 4h8m-8 3h5"/>
  </>,
  archive: <>
    <path d="M4 6h24v6H4V6Zm2 6v15h20V12"/>
    <path d="M13 17h6"/>
  </>,
  file: <>
    <path d="M8 3.5h11l6 6V28H8V3.5Zm11 0V10h6"/>
    <path d="M16 13v10m-4-4 4 4 4-4"/>
  </>,
};

/** Decorative only: the surrounding control supplies its visible/accessibility label. */
export function CategoryIcon({kind,className}: {kind: CategoryIconKind; className?: string}) {
  return <svg className={className ? `category-icon ${className}` : 'category-icon'} viewBox="0 0 32 32"
    width="32" height="32" fill="none" stroke="currentColor" strokeWidth="1.3"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{icons[kind]}</svg>;
}
