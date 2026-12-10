// Start the project dev server, then run: node web/scripts/test-score-pages.mjs [origin]
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';

const origin = process.argv[2] ?? 'http://127.0.0.1:5180';
const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL || undefined});
try {
  const page = await browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  await page.goto(new URL('/robots.txt', origin).href);
  const fixtures = [
    {kind:'piano', count:1620, duration:540, bpm:180, pages:20},
    {kind:'guzheng', count:1800, duration:540, bpm:200, pages:33},
    {kind:'game', count:4160, duration:576, bpm:95, stack:10, tall:54, pages:33, print:true},
    {kind:'game', count:4160, duration:576, bpm:106, stack:11, pages:64},
    {kind:'game', count:4160, duration:576, bpm:108, stack:11, overLimit:true},
    {kind:'piano', count:4, duration:4, bpm:60, existingGrid:true, pages:1},
    {kind:'guzheng', count:4, duration:4, bpm:60, existingGrid:true, pages:1},
  ];
  for (const fixture of fixtures) {
    const result = await page.evaluate(async ({kind, count, duration, bpm, stack = 1, tall = 0, existingGrid, print}) => {
      const {renderNotationLocal} = await import('/src/local/exports/notation.ts');
      const {renderCategoryPages} = await import('/src/local/exports/category-pages.ts');
      const {finishScorePages} = await import('/src/local/exports/score-folio.ts');
      const sizes = [];
      for (let written = 0; written < count;) {
        const size = Math.min(count - written, stack + (sizes.length < tall ? 1 : 0));
        sizes.push(size); written += size;
      }
      const pitches = [48,50,52,55,57,60,62,64,67,69,72,74,76,79,81], notes = [];
      const voices = kind === 'piano'
        ? [{id:'right', name:'高音', channel:0, program:0}, {id:'left', name:'低音', channel:1, program:0}]
        : [{id:'main', name:'主旋律', channel:0, program:0}];
      for (const [group, size] of sizes.entries()) {
        const startSec = group * duration / sizes.length;
        for (let row = 0; row < size; row++) {
          const pitch = pitches[(size === 1 ? group : row) % pitches.length];
          const voiceId = kind === 'piano' ? (pitch >= 60 ? 'right' : 'left') : 'main';
          notes.push({id:'n-' + notes.length, pitch, pitchCents:0, startSec, durationSec:Math.min(60 / bpm * .65, duration - startSec),
            velocity:.8, voiceId, sourceNoteIds:[]});
        }
      }
      const doc = {format:'shengxu-note-document/1', stage:'corrected', id:'regression', source:{kind:'manual'},
        sourceRawRevisionId:null, parentRevisionId:null, durationSec:duration, notes, voices, pedal:[],
        tempoMap:[{timeSec:0, beat:0, bpm}], timeSignatures:[{beat:0, numerator:4, denominator:4}]};
      if (existingGrid) doc.score = {ppq:960, gridTicks:480,
        notes:notes.map((note, index) => ({noteId:note.id, startTick:index * 960 + 480, durationTick:480}))};
      const originalAppend = ShadowRoot.prototype.appendChild;
      let mountedPages = 0;
      ShadowRoot.prototype.appendChild = function (node) {
        const child = originalAppend.call(this, node);
        if (node.localName === 'svg') mountedPages = Math.max(mountedPages, this.children.length);
        return child;
      };
      try {
        let bare, xml;
        if (kind === 'piano') {
          const result = await renderNotationLocal(doc, {title:'长谱', clefs:{right:{sign:'G',line:2},left:{sign:'F',line:4}},
            pianoGrandStaff:{rightVoiceId:'right',leftVoiceId:'left'}});
          bare = result.pages; xml = result.xml;
        } else {
          const keyRows = kind === 'game' ? notes.map(note => ({noteId:note.id, key:'K' + note.pitch,
            pitch:note.pitch, startSec:note.startSec, durationSec:note.durationSec})) : undefined;
          bare = await renderCategoryPages({kind, document:doc, title:'长谱', tonicMidi:60, ...(keyRows ? {keyRows} : {})});
        }
        const sheets = await finishScorePages(bare, kind), seen = new Set();
        for (const svg of sheets) {
          const pattern = kind === 'piano' ? /\bid="[^"]*N-(n-\d+)-S-\d+"/g : /\bdata-note-id="([^"]+)"/g;
          for (const match of svg.matchAll(pattern)) seen.add(match[1]);
        }
        const parser = new DOMParser();
        let retainedGrid;
        if (existingGrid && xml) {
          const firstNote = parser.parseFromString(xml, 'application/xml').querySelectorAll('note[id^="N-n-0-S-"] > duration');
          retainedGrid = [...firstNote].reduce((sum, node) => sum + Number(node.textContent), 0) === 480;
        } else if (existingGrid) {
          const firstNote = parser.parseFromString(sheets[0], 'image/svg+xml').querySelector('g[data-note-id="n-0"]');
          retainedGrid = firstNote?.getAttribute('data-start-tick') === '480' && firstNote.getAttribute('data-duration-tick') === '480';
        }
        let printed;
        if (print) {
          // Observe the real headless browser print event and inspect its sandboxed document.
          document.body.addEventListener('load', event => {
            const frame = event.target;
            if (frame.localName !== 'iframe') return;
            frame.contentWindow.addEventListener('beforeprint', () => {
              printed = {pages:frame.contentDocument.querySelectorAll('section > svg').length,
                notes:frame.contentDocument.querySelectorAll('g[data-note-id]').length};
            }, {once:true});
          }, {capture:true, once:true});
          const {printNotationPages} = await import('/src/local/exports/print.ts');
          await printNotationPages(sheets, '长谱打印回归');
        }
        let editRejected;
        if (existingGrid) {
          bare[0] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><image href="data:image/webp;base64,AA=="/></svg>';
          try {await finishScorePages(bare, kind); editRejected = false;}
          catch (error) {editRejected = /固定素材/.test(error.message);}
        }
        return {pages:sheets.length, complete:notes.every(note => seen.has(note.id)) && seen.size === count,
          finalBytes:new Blob(sheets).size, mountedPages, printed, retainedGrid, editRejected,
          seals:sheets.every(svg => svg.includes('data-export-seal="lunar-harp-v1"')),
          detailed:sheets.every(svg => svg.includes('data-score-paper="xuan-cloud-v1"') && svg.includes('data-score-watermark="astrune-library-v3"')),
          plain:sheets.every(svg => svg.includes('data-score-paper="warm-plain"') && !svg.includes('data:image/'))};
      } catch (error) {return {error:error.message};}
      finally {ShadowRoot.prototype.appendChild = originalAppend;}
    }, fixture);
    if (fixture.overLimit) {assert.match(result.error ?? '', /64 页/); continue;}
    assert.equal(result.error, undefined);
    assert.equal(result.pages, fixture.pages);
    assert.ok(result.complete && result.seals);
    assert.ok(result.finalBytes <= 16 * 1024 * 1024);
    if (fixture.existingGrid) {
      assert.ok(result.retainedGrid && result.detailed && result.editRejected); assert.equal(result.mountedPages, 1);
    } else {assert.ok(result.plain); assert.equal(result.mountedPages, 0);}
    if (fixture.print) assert.deepEqual(result.printed, {pages:fixture.pages, notes:fixture.count});
    console.log(fixture.kind, fixture.count, 'notes,', result.pages, 'pages,', result.finalBytes, 'bytes');
  }
  const unsafeResult = await page.evaluate(async () => {
    const {finishScorePages} = await import('/src/local/exports/score-folio.ts');
    try {
      await finishScorePages(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><image href="data:image/webp;base64,AA=="/></svg>'], 'game');
      return 'accepted';
    } catch (error) {return error.message;}
  });
  assert.match(unsafeResult, /固定素材/);
} finally {await browser.close();}
