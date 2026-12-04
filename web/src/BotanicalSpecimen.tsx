import type {ReactNode} from 'react';

/**
 * Project-native decorative sketches, simplified for navigation; not botanical measurements.
 * Structure references were visually inspected in 前端素材库/植物图谱 (2026-10-31).
 * These reference PNGs are v1 CURRENT / review PENDING, not approved project SVG assets.
 * Base: <本地素材库>
 * 01 02-结构标本/素材/sgb-07-bean-seed-silver-v1.png
 *    sha256 1645202979c1dff638a8e2c44ec1d5a6ceb7cf9fc00ffbe5bbcf570299d29864
 * 02 02-结构标本/素材/sgb-05-leaf-venation-silver-v1.png
 *    sha256 372ef736e3d5bc1283d96a322c07c72e321066b71b5da5f7a5d45a79e0c96118
 * 03 02-结构标本/素材/sgb-08-flower-bud-silver-v1.png (flower bud, not a seed pod)
 *    sha256 6d84c341cc0685afbd41ed182140f6a0b192c912ecaf636ae108708e4c1f5d71
 * 04 04-原始参考图版/原图/bot-line-10.jpg, lower-left fig. 4 seedling roots
 *    sha256 b4fb8a01557afaf7ded3c96917ad33c2ad7c0c3f927436a4c7b2f2335426a4db
 * 05 03-版式装饰/素材/sgb-10-twig-divider-silver-v1.png
 *    sha256 de31cd01f7cbdd8a0eb0e47306133b7c9d3f28e98bc18cccdfd5c5aa058db41e
 * Rules: 植物图谱/01-当前风格规范.md; knowledge card: 复古植物图谱美学.md.
 */
const specimens: Record<'home' | 'notes' | 'game' | 'piano' | 'guzheng' | 'converter', ReactNode> = {
  home: <>
    <path d="m9 31 13-12 13 12M13 28v19h18V28M20 47V36h6v11"/>
    <ellipse cx="22" cy="35" rx="20" ry="8" transform="rotate(-20 22 35)" strokeWidth=".65"/>
    <circle cx="39" cy="28" r="1.5" strokeWidth=".65"/>
  </>,
  notes: <>
    <path d="M19 18C10 14 3 23 4 34c.7 10 7 16 13 13 4-2 3-7 1-10-2-4 3-7 3-11 0-4-1-6-2-8Zm8 1c9-5 15 3 14 13-1 11-6 18-13 16-5-1-5-7-3-11 2-4-1-7-1-11 0-3 1-5 3-7Z"/>
    <path d="M23 35c-2 6-1 12-3 17m3-13 5-5"/>
    <g strokeWidth=".65"><path d="M17 21c-6 1-9 7-9 13m8-8c-4 4-4 9-2 13m3 5c-5 2-9-3-10-7m21-14c5-2 9 2 9 8m-9-4c4 3 5 8 2 13m-2 5c5 1 8-3 9-8"/></g>
  </>,
  game: <>
    <path d="M20 56c1-13 3-31 6-47M22 43c-4-3-10-5-13-10m14 3c4-5 10-7 13-13m-12 4c-4-3-6-8-7-12m4 35c5-4 10-5 15-10"/>
    <g strokeWidth=".65"><path d="M22 41c-6-9-12-13-12-21m14 12c6-2 10-9 9-14m-8 5c-3-6-3-10 1-14m-5 40c-8-2-13-8-14-15m15 10c7-1 13-5 15-12M14 20l-2-3m23 10 2-4M11 42l-3-3"/></g>
    <path d="M14 14c-4 5-8 10-8 16m22 18c5-3 8-7 10-12" strokeWidth=".65" strokeDasharray="5 3"/>
  </>,
  piano: <>
    <path d="M20 57c3-4 2-6 2-10m0 2c-8-4-11-10-11-19 0-8 3-16 7-21 0 11 1 17 6 24m-2 16c10-5 13-14 12-25 0-4-1-8-2-12-2 8-7 14-8 21m-9 9c-1-9 1-15 8-22 5 6 7 10 8 15"/>
    <g strokeWidth=".65"><path d="M17 16c-4 10-4 19 1 27m15-24c-1 9-3 15-8 23m-3-16c-3 5-4 10-2 15m-5-10 3 2m-3 4 4 2m10-9-3 2m3 4-4 3m-7 9 7-2m-6 8 4-3"/></g>
  </>,
  guzheng: <>
    <path d="M23 10c-2 5-2 9-1 14m-2-7 4 1M22 23c-4 5-1 10-4 16s-1 11-5 18m9-33c2 5 7 8 7 14s5 10 5 16m-12-30c-6 4-8 9-12 13s-2 10-6 14m18-27c-1 10 4 14 1 21-1 4-1 9 1 13"/>
    <g strokeWidth=".65"><path d="M16 35c-6 3-2 8-7 12m11-3c-5 3-2 8-5 10m14-17c3 2 7 2 8 6m-10 2c3 4 1 9 4 12m-7-24 3 4m-17 3-4 2"/></g>
  </>,
  converter: <>
    <path d="M4 39c11-3 21-4 36-9M5 41c12-4 24-6 35-9M14 36c-1-5 1-9-2-14m11 13c2 5 6 7 7 12m-1-15c1-5 5-8 8-9M3 39l2 2m34-12 2 3m-30-11 3 2m15 23 3 1"/>
    <path d="M14 28c-6-1-8-5-8-10 4 1 8 4 8 10Z" strokeWidth=".85"/>
    <g strokeWidth=".65"><path d="m7 20 6 7m-1-5-3-1m17 21 3 1m3-16 3-1M20 36l2 2"/></g>
  </>,
};

export function BotanicalSpecimen({kind}: {kind: keyof typeof specimens}) {
  return <svg className="web-botanical-specimen" viewBox="0 0 44 64" fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{specimens[kind]}</svg>;
}
