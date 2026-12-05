import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml } from '../../render.js';
import { BUNDLED_FACES } from './assets.js';
import type { SvgNote, SvgPageModel, SvgTextBox, SvgTextRun } from './svg-model.js';

/** Where the build writes the bundled faces. */
const ASSET_ROOT = fileURLToPath(new URL('../../../assets/', import.meta.url));
/**
 * What the page may do: lay itself out with inline styles, load the faces it carries, and
 * run its own fit and pan script. Nothing is fetched, and nothing may be framed.
 */
const CSP =
  "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; script-src 'unsafe-inline'";

/** The weight each bundled style name stands for. */
const WEIGHTS: Readonly<Record<string, number>> = {
  Regular: 400,
  Medium: 500,
  SemiBold: 600,
  Bold: 700,
  ExtraBold: 800,
};

/** One face, read and encoded once for every export. */
interface PackedFace {
  family: string;
  weight: number;
  format: string;
  mime: string;
  data: string;
}

let faces: Promise<ReadonlyArray<PackedFace>> | undefined;

/**
 * Read every bundled face the page could need. Each file is read once per process.
 * @returns the packed faces.
 */
function packedFaces(): Promise<ReadonlyArray<PackedFace>> {
  faces ??= Promise.all(
    BUNDLED_FACES.map(async (face): Promise<PackedFace> => {
      const bytes = await fs.readFile(path.join(ASSET_ROOT, face.file));
      const woff2 = face.file.endsWith('.woff2');
      return {
        family: face.family,
        weight: WEIGHTS[face.style] ?? 400,
        format: woff2 ? 'woff2' : 'truetype',
        mime: woff2 ? 'font/woff2' : 'font/ttf',
        data: bytes.toString('base64'),
      };
    }),
  );
  return faces;
}

/**
 * The face rules for the families a design uses.
 * @param packed the packed faces.
 * @param families the families the design uses.
 * @returns the CSS.
 */
function faceCss(packed: ReadonlyArray<PackedFace>, families: readonly string[]): string {
  return packed
    .filter((face) => families.includes(face.family))
    .map(
      (face) =>
        '@font-face{font-family:' + quote(face.family) + ';font-style:normal;font-weight:' + face.weight +
        ";src:url(data:" + face.mime + ';base64,' + face.data + ") format('" + face.format + "')}",
    )
    .join('');
}

/**
 * A CSS string literal that cannot end the attribute it sits in.
 * @param value the text.
 * @returns the quoted value, with single quotes removed.
 */
function quote(value: string): string {
  return "'" + value.replace(/'/g, '') + "'";
}

/**
 * A colour as CSS, with a separate alpha.
 * @param color the hex colour.
 * @param alpha the alpha, 0 to 1.
 * @returns the CSS colour.
 */
function paint(color: string, alpha: number): string {
  if (alpha >= 0.999) return color;
  const value = Number.parseInt(color.slice(1), 16);
  const red = (value >> 16) & 0xff;
  const green = (value >> 8) & 0xff;
  const blue = value & 0xff;
  return 'rgba(' + red + ',' + green + ',' + blue + ',' + alpha.toFixed(3) + ')';
}

/**
 * The CSS transform for a text case.
 * @param textCase the node's case.
 * @returns the CSS value, or undefined when the text keeps its case.
 */
function textTransform(textCase: SvgTextBox['textCase']): string | undefined {
  if (textCase === 'UPPER') return 'uppercase';
  if (textCase === 'LOWER') return 'lowercase';
  if (textCase === 'TITLE') return 'capitalize';
  return undefined;
}

/**
 * The CSS text alignment for a node's alignment.
 * @param align the alignment.
 * @returns the CSS value.
 */
function textAlign(align: SvgTextBox['align']): string {
  if (align === 'CENTER') return 'center';
  if (align === 'RIGHT') return 'right';
  if (align === 'JUSTIFIED') return 'justify';
  return 'left';
}

/**
 * The inline style of one text box.
 * @param box the box.
 * @param offsetX the clipping wrapper's left edge, subtracted from the transform.
 * @param offsetY the clipping wrapper's top edge, subtracted from the transform.
 * @returns the style text.
 */
function boxStyle(box: SvgTextBox, offsetX: number, offsetY: number): string {
  const matrix = box.matrix;
  const transform = [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e - offsetX, matrix.f - offsetY].join(',');
  const parts = [
    'position:absolute',
    'left:0',
    'top:0',
    'width:' + box.width + 'px',
    'height:' + box.height + 'px',
    'transform-origin:0 0',
    'transform:matrix(' + transform + ')',
    'font-family:' + quote(box.family) + ',Inter,sans-serif',
    'font-size:' + box.size + 'px',
    'font-weight:' + box.weight,
    'font-style:' + (box.italic ? 'italic' : 'normal'),
    'line-height:' + (box.lineHeight === null ? 'normal' : box.lineHeight + 'px'),
    'letter-spacing:' + box.letterSpacing + 'px',
    'color:' + paint(box.color, box.alpha),
    'text-align:' + textAlign(box.align),
    'white-space:' + (box.wrap ? 'pre-wrap' : 'pre'),
    'overflow:visible',
  ];
  const textCaseCss = textTransform(box.textCase);
  if (textCaseCss !== undefined) parts.push('text-transform:' + textCaseCss);
  if (box.verticalAlign === 'CENTER') parts.push('display:flex', 'align-items:center');
  else if (box.verticalAlign === 'BOTTOM') parts.push('display:flex', 'align-items:flex-end');
  return parts.join(';');
}

/**
 * One style run as a span.
 * @param run the run.
 * @returns the markup.
 */
function runHtml(run: SvgTextRun): string {
  const style = [
    'font-size:' + run.size + 'px',
    'font-weight:' + run.weight,
    'font-style:' + (run.italic ? 'italic' : 'normal'),
    'letter-spacing:' + run.letterSpacing + 'px',
    'color:' + paint(run.color, run.alpha),
  ].join(';');
  return '<span style="' + escapeHtml(style) + '">' + escapeHtml(run.text) + '</span>';
}

/**
 * One text box as markup, inside its clipping ancestor when it has one.
 * @param box the box.
 * @returns the markup.
 */
function boxHtml(box: SvgTextBox): string {
  const inner = box.runs.length === 0
    ? escapeHtml(box.text)
    : box.runs.map(runHtml).join('');
  const clip = box.clip;
  if (clip === null) return '<div class="t" style="' + escapeHtml(boxStyle(box, 0, 0)) + '">' + inner + '</div>';
  const wrapper = [
    'position:absolute',
    'left:' + clip.x + 'px',
    'top:' + clip.y + 'px',
    'width:' + clip.width + 'px',
    'height:' + clip.height + 'px',
    'overflow:hidden',
  ].join(';');
  return '<div style="' + escapeHtml(wrapper) + '"><div class="t" style="' + escapeHtml(boxStyle(box, clip.x, clip.y)) + '">' + inner + '</div></div>';
}

/**
 * The page script: fit the stage to the window, pan with a drag, a plain wheel, or two
 * fingers, and zoom about the pointer with Ctrl or Cmd wheel or a two-finger pinch. A
 * left drag that starts on a text box selects text instead of panning, because the page
 * exists to be read and copied.
 * @param width the stage width.
 * @param height the stage height.
 * @returns the script body.
 */
function pageScript(width: number, height: number): string {
  return `
const host = document.getElementById('dsh-mockup');
const pan = document.getElementById('dsh-pan');
const stage = document.getElementById('dsh-stage');
const W = ${width};
const H = ${height};
let zoom = 1, panX = 0, panY = 0, touched = false, space = false;
// The stage is fitted with CSS zoom, not a scaled transform: Chromium's drag
// selection misfires on transform-scaled text at some fit scales, and the page
// exists to be read and copied. Panning is a translate on the wrapper outside it.
const apply = () => { pan.style.transform = 'translate(' + panX + 'px,' + panY + 'px)'; stage.style.zoom = String(zoom); };
const clampZoom = (value) => Math.min(8, Math.max(0.02, value));
const fit = () => {
  zoom = Math.min(window.innerWidth / W, window.innerHeight / H);
  panX = (window.innerWidth - W * zoom) / 2;
  panY = (window.innerHeight - H * zoom) / 2;
  apply();
};
fit();
window.addEventListener('resize', () => { if (!touched) fit(); });
// A text box is a hit target across its whole node box, which is wider and taller
// than the painted lines. Only a press on a painted line belongs to text selection;
// a press on the empty part of the box still pans.
const onText = (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  const box = target.closest('.t');
  if (box === null) return false;
  const range = document.createRange();
  range.selectNodeContents(box);
  const x = event.clientX, y = event.clientY;
  return [...range.getClientRects()].some((rect) => x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1);
};
// The page fits scaled text, where Chromium's own drag sometimes moves a caret
// instead of extending a selection. Drive the selection from the caret position
// instead, so a drag over glyphs always selects them.
const caretAt = (x, y) => {
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  const position = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null;
  if (position === null) return null;
  const range = document.createRange();
  range.setStart(position.offsetNode, position.offset);
  range.collapse(true);
  return range;
};
const inText = (range) => range !== null && range.startContainer.parentElement !== null && range.startContainer.parentElement.closest('.t') !== null;
let selecting = null;
const extendSelection = (event) => {
  const focus = caretAt(event.clientX, event.clientY);
  if (!inText(focus)) return;
  window.getSelection().setBaseAndExtent(selecting.node, selecting.offset, focus.startContainer, focus.startOffset);
};
const selectWord = (caret) => {
  const text = caret.startContainer.textContent === null ? '' : caret.startContainer.textContent;
  let start = caret.startOffset;
  let end = caret.startOffset;
  while (start > 0 && text[start - 1].trim() !== '') start -= 1;
  while (end < text.length && text[end].trim() !== '') end += 1;
  window.getSelection().setBaseAndExtent(caret.startContainer, start, caret.startContainer, end);
};
const selectBox = (box) => {
  const range = document.createRange();
  range.selectNodeContents(box);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
};
// The browser's click counter is lost once a press is cancelled, so count the
// presses here: two select a word, three select the whole text box.
let lastPress = { time: 0, x: 0, y: 0, count: 0 };
const pressCount = (event) => {
  const near = Math.abs(event.clientX - lastPress.x) <= 4 && Math.abs(event.clientY - lastPress.y) <= 4;
  const quick = event.timeStamp - lastPress.time <= 400;
  lastPress = { time: event.timeStamp, x: event.clientX, y: event.clientY, count: near && quick ? lastPress.count + 1 : 1 };
  return lastPress.count;
};
let drag = null;
// Touch pointers pan and pinch together; a mouse has only one pointer.
const touches = new Map();
let pinch = null;
const startPinch = () => {
  const [first, second] = [...touches.values()];
  const rect = host.getBoundingClientRect();
  pinch = {
    ids: [first.id, second.id],
    distance: Math.hypot(first.x - second.x, first.y - second.y),
    midX: (first.x + second.x) / 2 - rect.left,
    midY: (first.y + second.y) / 2 - rect.top,
  };
  selecting = null;
  drag = null;
  touched = true;
};
const movePinch = () => {
  const first = touches.get(pinch.ids[0]);
  const second = touches.get(pinch.ids[1]);
  if (first === undefined || second === undefined) return;
  const distance = Math.hypot(first.x - second.x, first.y - second.y);
  if (distance < 0.5) return;
  const rect = host.getBoundingClientRect();
  const midX = (first.x + second.x) / 2 - rect.left;
  const midY = (first.y + second.y) / 2 - rect.top;
  // The first spread after two fingers land sets the baseline, not a jump.
  if (pinch.distance < 0.5) {
    pinch.distance = distance;
    pinch.midX = midX;
    pinch.midY = midY;
    return;
  }
  const next = clampZoom(zoom * (distance / pinch.distance));
  panX += midX - pinch.midX;
  panY += midY - pinch.midY;
  panX = midX - (midX - panX) * (next / zoom);
  panY = midY - (midY - panY) * (next / zoom);
  zoom = next;
  pinch.distance = distance;
  pinch.midX = midX;
  pinch.midY = midY;
  apply();
};
host.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 && event.button !== 1) return;
  if (event.pointerType === 'touch') {
    touches.set(event.pointerId, { id: event.pointerId, x: event.clientX, y: event.clientY });
    if (touches.size >= 2) {
      event.preventDefault();
      if (pinch === null) startPinch();
      host.setPointerCapture(event.pointerId);
      return;
    }
  }
  if (event.button === 0 && !space && onText(event)) {
    if (event.altKey) return;
    const caret = caretAt(event.clientX, event.clientY);
    if (!inText(caret)) return;
    // A Shift click extends the current selection from its fixed end.
    if (event.shiftKey) {
      const selection = window.getSelection();
      if (selection === null || selection.rangeCount === 0 || selection.anchorNode === null) return;
      event.preventDefault();
      selection.setBaseAndExtent(selection.anchorNode, selection.anchorOffset, caret.startContainer, caret.startOffset);
      return;
    }
    event.preventDefault();
    const count = pressCount(event);
    if (count >= 3) {
      const box = event.target.closest('.t');
      if (box !== null) selectBox(box);
      return;
    }
    if (count === 2) {
      selectWord(caret);
      return;
    }
    selecting = { node: caret.startContainer, offset: caret.startOffset };
    window.getSelection().setBaseAndExtent(selecting.node, selecting.offset, selecting.node, selecting.offset);
    host.setPointerCapture(event.pointerId);
    return;
  }
  event.preventDefault();
  const selection = window.getSelection();
  if (selection !== null) selection.removeAllRanges();
  touched = true;
  drag = { x: event.clientX - panX, y: event.clientY - panY };
  host.setPointerCapture(event.pointerId);
  host.style.cursor = 'grabbing';
});
host.addEventListener('pointermove', (event) => {
  const point = touches.get(event.pointerId);
  if (point !== undefined) {
    point.x = event.clientX;
    point.y = event.clientY;
  }
  if (pinch !== null) {
    if (pinch.ids.includes(event.pointerId)) movePinch();
    return;
  }
  if (selecting !== null) {
    extendSelection(event);
    return;
  }
  if (drag === null) return;
  panX = event.clientX - drag.x;
  panY = event.clientY - drag.y;
  apply();
});
const end = (event) => {
  const wasPinching = pinch !== null && pinch.ids.includes(event.pointerId);
  if (event.pointerType === 'touch') {
    touches.delete(event.pointerId);
    if (wasPinching) {
      pinch = null;
      selecting = null;
      const remaining = [...touches.values()];
      drag = remaining.length === 1 ? { x: remaining[0].x - panX, y: remaining[0].y - panY } : null;
      if (remaining.length === 1) host.setPointerCapture(remaining[0].id);
    }
  }
  if (!wasPinching) {
    drag = null;
    selecting = null;
  }
  host.style.cursor = space ? 'grabbing' : 'grab';
  if (host.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
};
host.addEventListener('pointerup', end);
host.addEventListener('pointercancel', end);
window.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || space) return;
  space = true;
  host.style.cursor = 'grabbing';
});
window.addEventListener('keyup', (event) => {
  if (event.code !== 'Space') return;
  space = false;
  host.style.cursor = drag === null ? 'grab' : 'grabbing';
});
window.addEventListener('blur', () => { space = false; host.style.cursor = drag === null ? 'grab' : 'grabbing'; });
host.addEventListener('wheel', (event) => {
  event.preventDefault();
  touched = true;
  if (event.ctrlKey || event.metaKey) {
    const rect = host.getBoundingClientRect();
    const next = clampZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    panX = mx - (mx - panX) * (next / zoom);
    panY = my - (my - panY) * (next / zoom);
    zoom = next;
  } else {
    panX -= event.deltaX;
    panY -= event.deltaY;
  }
  apply();
}, { passive: false });
// A note opened from the exported notes list centers its layer first, and the
// board zooms in far enough for the note's badge to be readable.
window.dshMockupView = {
  focusPoint: function (x, y) {
    if (zoom < 0.6) zoom = 0.6;
    panX = window.innerWidth / 2 - x * zoom;
    panY = window.innerHeight / 2 - y * zoom;
    touched = true;
    apply();
  }
};
`;
}

/** A number in CSS pixels, without a long fraction. */
function px(value: number): string {
  return String(Math.round(value * 100) / 100) + 'px';
}

/** The note layer: a pin over each noted layer, one shared card, and its hint. */
const NOTES_CSS = [
  '#dsh-notes{position:absolute;inset:0;pointer-events:none}',
  '.dsh-note-pin{position:absolute;box-sizing:border-box;padding:0;border:2px dashed rgba(194,65,12,.5);border-radius:999px;background:transparent;cursor:pointer;pointer-events:auto;z-index:2}',
  '.dsh-note-pin:hover,.dsh-note-pin:focus-visible{border-style:solid;border-color:#c2410c;background:rgba(194,65,12,.08);outline:none}',
  '.dsh-note-pin:focus-visible{box-shadow:0 0 0 2px #fff,0 0 0 4px #c2410c}',
  '#dsh-note-card{position:fixed;z-index:7;box-sizing:border-box;width:340px;max-width:calc(100vw - 24px);max-height:calc(100vh - 24px);overflow:auto;padding:16px 48px 16px 18px;border:1px solid #e2e8f0;border-radius:12px;background:#fff;color:#0f172a;font:13px/1.5 Inter,system-ui,sans-serif;box-shadow:0 18px 48px rgba(15,23,42,.22)}',
  '#dsh-note-card[hidden]{display:none}',
  '#dsh-note-card .kicker{margin:0 0 4px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#c2410c}',
  '#dsh-note-card h2{margin:0 0 8px;font-size:15px;font-weight:700}',
  '#dsh-note-card p.body{margin:0;white-space:pre-wrap;color:#334155}',
  '#dsh-note-close{position:absolute;top:6px;right:6px;width:30px;height:30px;border:0;border-radius:8px;background:transparent;color:#64748b;font:400 20px/1 Inter,system-ui,sans-serif;cursor:pointer}',
  '#dsh-note-close:hover{background:#f1f5f9;color:#0f172a}',
  '#dsh-note-hint{position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:6;margin:0;padding:8px 14px;border-radius:999px;background:#0f172a;color:#fff;font:500 12px/1.4 Inter,system-ui,sans-serif;text-align:center;max-width:calc(100vw - 24px);pointer-events:none;box-shadow:0 8px 24px rgba(15,23,42,.2)}',
  '#dsh-notes-toggle{position:fixed;left:12px;bottom:12px;z-index:6;display:none;align-items:center;gap:7px;height:40px;padding:0 14px;border:0;border-radius:999px;background:#0f172a;color:#fff;font:600 13px/1 Inter,system-ui,sans-serif;cursor:pointer;box-shadow:0 8px 24px rgba(15,23,42,.28)}',
  '#dsh-notes-toggle .count{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#c2410c;color:#fff;font-size:11px;font-weight:700}',
  '#dsh-notes-sheet{position:fixed;left:0;right:0;bottom:0;z-index:8;display:flex;flex-direction:column;max-height:72vh;border-radius:16px 16px 0 0;background:#fff;color:#0f172a;box-shadow:0 -18px 48px rgba(15,23,42,.3)}',
  '#dsh-notes-sheet[hidden]{display:none}',
  '#dsh-notes-sheet .head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 10px 8px 16px;border-bottom:1px solid #e2e8f0}',
  '#dsh-notes-sheet h2{margin:0;font:700 15px/1.3 Inter,system-ui,sans-serif}',
  '#dsh-notes-sheet .list{list-style:none;margin:0;padding:6px;overflow:auto;-webkit-overflow-scrolling:touch}',
  '#dsh-notes-sheet .row{display:block;width:100%;min-height:48px;padding:10px 12px;border:0;border-radius:10px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
  '#dsh-notes-sheet .row:hover,#dsh-notes-sheet .row:focus-visible{background:#f1f5f9;outline:none}',
  '#dsh-notes-sheet .row:focus-visible{box-shadow:inset 0 0 0 2px #c2410c}',
  '#dsh-notes-sheet .row .t{display:block;font:600 13px/1.35 Inter,system-ui,sans-serif}',
  '#dsh-notes-sheet .row .s{display:-webkit-box;margin-top:2px;overflow:hidden;-webkit-line-clamp:2;-webkit-box-orient:vertical;color:#64748b;font:400 12px/1.45 Inter,system-ui,sans-serif}',
  '#dsh-notes-sheet-close{width:40px;height:40px;border:0;border-radius:10px;background:transparent;color:#64748b;font:400 22px/1 Inter,system-ui,sans-serif;cursor:pointer}',
  '#dsh-notes-sheet-close:hover{background:#f1f5f9;color:#0f172a}',
  '@media (max-width:720px),(pointer:coarse){.dsh-note-pin{display:none}#dsh-notes-toggle{display:inline-flex}#dsh-note-hint{display:none}#dsh-note-card{left:12px !important;right:12px;top:auto !important;bottom:64px;width:auto;max-height:46vh;padding:14px 48px 14px 16px}#dsh-note-close{width:40px;height:40px;font-size:22px}}',
].join('');

/**
 * The pins for the notes, in page coordinates. The pin pads the layer so the ring is
 * easier to hit than the layer itself, and the ring scales with the page.
 * @param notes the notes.
 * @returns the markup.
 */
function notePins(notes: readonly SvgNote[]): string {
  const pad = 6;
  return notes
    .map((note, index) =>
      '<button class="dsh-note-pin" type="button" data-note="' + index + '"' +
      ' style="left:' + px(note.x - pad) + ';top:' + px(note.y - pad) + ';width:' + px(note.width + pad * 2) + ';height:' + px(note.height + pad * 2) + '"' +
      ' aria-label="' + escapeHtml('Show note: ' + (note.title || 'Note')) + '"' +
      ' aria-expanded="false" aria-controls="dsh-note-card"></button>',
    )
    .join('');
}

/**
 * The shared note card and the hint a reader sees before opening one.
 * @returns the markup.
 */
function noteChrome(): string {
  return '<div id="dsh-note-card" role="dialog" aria-labelledby="dsh-note-title" aria-describedby="dsh-note-text" hidden>' +
    '<button id="dsh-note-close" type="button" aria-label="Close note">&times;</button>' +
    '<p class="kicker">Note</p>' +
    '<h2 id="dsh-note-title"></h2>' +
    '<p class="body" id="dsh-note-text"></p>' +
    '</div>' +
    '<p id="dsh-note-hint">Hover a dashed badge to read its note.</p>';
}

/** The first line of a note, shortened for a list row. */
function noteSnippet(text: string): string {
  const line = text.split('\n')[0]?.trim() ?? '';
  return line.length <= 88 ? line : line.slice(0, 87).trimEnd() + '…';
}

/**
 * The notes list a phone reader opens: a counted toggle and a sheet with one row per
 * distinct note. The sheet is the phone's way in, because a fitted board has no usable pins.
 * @param notes the notes.
 * @returns the markup.
 */
function noteList(notes: readonly SvgNote[]): string {
  // A note repeated on several screens is one row; it opens its first pin.
  const seen = new Set<string>();
  const unique: Array<{ index: number; note: SvgNote }> = [];
  notes.forEach((note, index) => {
    const key = note.title + '\u0000' + note.text;
    if (seen.has(key)) return;
    seen.add(key);
    unique.push({ index, note });
  });
  const rows = unique
    .map(({ index, note }) =>
      '<li><button class="row" type="button" data-note="' + index + '">' +
      '<span class="t">' + escapeHtml(note.title || 'Note') + '</span>' +
      '<span class="s">' + escapeHtml(noteSnippet(note.text)) + '</span>' +
      '</button></li>',
    )
    .join('');
  return '<button id="dsh-notes-toggle" type="button" aria-expanded="false" aria-controls="dsh-notes-sheet">' +
    'Notes <span class="count">' + unique.length + '</span></button>' +
    '<div id="dsh-notes-sheet" role="dialog" aria-labelledby="dsh-notes-sheet-title" hidden>' +
    '<div class="head"><h2 id="dsh-notes-sheet-title">Notes</h2>' +
    '<button id="dsh-notes-sheet-close" type="button" aria-label="Close notes">&times;</button></div>' +
    '<ul class="list">' + rows + '</ul>' +
    '</div>';
}

/**
 * The note overlay script: one card, one notes sheet, and the pins generated by the page.
 * @param notes the notes.
 * @returns the script body.
 */
function noteScript(notes: readonly SvgNote[]): string {
  const data = JSON.stringify(notes.map((note) => ({ title: note.title, text: note.text, x: note.x, y: note.y, width: note.width, height: note.height })))
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return [
    '(function () {',
    '  const notes = ' + data + ';',
    '  const pins = Array.from(document.querySelectorAll(".dsh-note-pin"));',
    '  const card = document.getElementById("dsh-note-card");',
    '  const title = document.getElementById("dsh-note-title");',
    '  const body = document.getElementById("dsh-note-text");',
    '  const closeButton = document.getElementById("dsh-note-close");',
    '  const hint = document.getElementById("dsh-note-hint");',
    '  const toggle = document.getElementById("dsh-notes-toggle");',
    '  const sheet = document.getElementById("dsh-notes-sheet");',
    '  const sheetClose = document.getElementById("dsh-notes-sheet-close");',
    '  const rows = Array.from(document.querySelectorAll("#dsh-notes-sheet .row"));',
    '  const board = document.getElementById("dsh-mockup");',
    '  if (!card || !title || !body || !closeButton || !hint || !toggle || !sheet || !sheetClose || pins.length === 0) return;',
    '  const narrow = window.matchMedia ? window.matchMedia("(max-width: 720px), (pointer: coarse)") : null;',
    '  let active = -1;',
    '  let pinned = -1;',
    '  let currentPin = null;',
    '  let hideTimer = 0;',
    '  let followFrame = 0;',
    '  let suppressFocus = false;',
    '',
    '  function placeCard(pin) {',
    '    if (narrow !== null && narrow.matches) return;',
    '    const rect = pin.getBoundingClientRect();',
    '    const width = card.offsetWidth || 340;',
    '    const height = card.offsetHeight || 180;',
    '    const gap = 12;',
    '    let left = rect.right + gap;',
    '    if (left + width > window.innerWidth - 12) left = rect.left - width - gap;',
    '    left = Math.max(12, Math.min(left, window.innerWidth - width - 12));',
    '    let top = rect.top - 8;',
    '    top = Math.max(12, Math.min(top, window.innerHeight - height - 12));',
    '    card.style.left = left + "px";',
    '    card.style.top = top + "px";',
    '  }',
    '',
    '  function follow() {',
    '    followFrame = 0;',
    '    if (card.hidden || currentPin === null) return;',
    '    placeCard(currentPin);',
    '    followFrame = window.requestAnimationFrame(follow);',
    '  }',
    '',
    '  function startFollow() {',
    '    if (narrow !== null && narrow.matches) return;',
    '    if (followFrame === 0) followFrame = window.requestAnimationFrame(follow);',
    '  }',
    '',
    '  function show(index, pin) {',
    '    clearTimeout(hideTimer);',
    '    if (pinned >= 0) pinned = index;',
    '    if (active >= 0 && active !== index) pins[active].setAttribute("aria-expanded", "false");',
    '    active = index;',
    '    currentPin = pin;',
    '    pins[index].setAttribute("aria-expanded", "true");',
    '    title.textContent = notes[index].title || "Note";',
    '    body.textContent = notes[index].text;',
    '    card.hidden = false;',
    '    hint.hidden = true;',
    '    placeCard(pin);',
    '    startFollow();',
    '  }',
    '',
    '  function hide() {',
    '    if (pinned >= 0) return;',
    '    hideTimer = window.setTimeout(function () {',
    '      if (pinned >= 0) return;',
    '      card.hidden = true;',
    '      if (active >= 0) pins[active].setAttribute("aria-expanded", "false");',
    '      active = -1;',
    '      currentPin = null;',
    '    }, 140);',
    '  }',
    '',
    '  function close(focusPin) {',
    '    pinned = -1;',
    '    card.hidden = true;',
    '    if (active >= 0) pins[active].setAttribute("aria-expanded", "false");',
    '    const last = currentPin;',
    '    active = -1;',
    '    currentPin = null;',
    '    if (focusPin && last) {',
    '      suppressFocus = true;',
    '      last.focus();',
    '      suppressFocus = false;',
    '    }',
    '  }',
    '',
    '  function openSheet() {',
    '    close(false);',
    '    sheet.hidden = false;',
    '    toggle.setAttribute("aria-expanded", "true");',
    '    sheetClose.focus();',
    '  }',
    '',
    '  function closeSheet() {',
    '    sheet.hidden = true;',
    '    toggle.setAttribute("aria-expanded", "false");',
    '  }',
    '',
    '  function fromList(index) {',
    '    const note = notes[index];',
    '    if (!note) return;',
    '    closeSheet();',
    '    if (window.dshMockupView && typeof window.dshMockupView.focusPoint === "function") {',
    '      window.dshMockupView.focusPoint(note.x + note.width / 2, note.y + note.height / 2);',
    '    }',
    '    pinned = index;',
    '    show(index, pins[index]);',
    '    closeButton.focus();',
    '  }',
    '',
    '  pins.forEach(function (pin, index) {',
    '    pin.addEventListener("pointerenter", function () { show(index, pin); });',
    '    pin.addEventListener("pointerleave", hide);',
    '    pin.addEventListener("focus", function () { if (!suppressFocus) show(index, pin); });',
    '    pin.addEventListener("blur", hide);',
    '    pin.addEventListener("pointerdown", function (event) { event.stopPropagation(); });',
    '    pin.addEventListener("click", function (event) {',
    '      event.stopPropagation();',
    '      if (pinned === index) { close(false); return; }',
    '      pinned = index;',
    '      show(index, pin);',
    '      closeButton.focus();',
    '    });',
    '  });',
    '  rows.forEach(function (row) {',
    '    row.addEventListener("click", function () {',
    '      const index = Number(row.getAttribute("data-note"));',
    '      if (!Number.isInteger(index) || index < 0 || index >= notes.length) return;',
    '      fromList(index);',
    '    });',
    '  });',
    '  toggle.addEventListener("click", function () {',
    '    if (sheet.hidden) openSheet();',
    '    else { closeSheet(); toggle.focus(); }',
    '  });',
    '  sheetClose.addEventListener("click", function () { closeSheet(); toggle.focus(); });',
    '  if (board) board.addEventListener("pointerdown", function () { if (!sheet.hidden) closeSheet(); });',
    '  card.addEventListener("pointerenter", function () { clearTimeout(hideTimer); });',
    '  card.addEventListener("pointerleave", hide);',
    '  closeButton.addEventListener("click", function (event) { event.stopPropagation(); close(true); });',
    '  window.addEventListener("keydown", function (event) {',
    '    if (event.key !== "Escape") return;',
    '    if (!sheet.hidden) {',
    '      event.stopPropagation();',
    '      closeSheet();',
    '      toggle.focus();',
    '      return;',
    '    }',
    '    if (card.hidden) return;',
    '    event.stopPropagation();',
    '    close(true);',
    '  });',
    '  window.addEventListener("resize", function () { if (!card.hidden) placeCard(currentPin || pins[0]); });',
    '})();',
  ].join('\n');
}

/**
 * Build the offline page for one saved scene: the engine's shapes, the text as real
 * HTML, the notes, and only the faces the design uses.
 * @param input the artifact title and the page model.
 * @returns the HTML file.
 */
export async function buildSvgViewerHtml(input: { title: string; model: SvgPageModel }): Promise<Buffer> {
  const model = input.model;
  const faces = faceCss(await packedFaces(), model.families);
  const hasNotes = model.notes.length > 0;
  const base = [
    'html,body{margin:0;height:100%;overflow:hidden;background:#fff}',
    '#dsh-mockup{position:fixed;inset:0;overflow:hidden;background:#fff;cursor:grab;touch-action:none}',
    '#dsh-pan{position:absolute;left:0;top:0;transform-origin:0 0}',
    '#dsh-stage{position:absolute;left:0;top:0;transform-origin:0 0;width:' + model.width + 'px;height:' + model.height + 'px}',
    '#dsh-stage svg{display:block}',
    '.t{margin:0;cursor:text;user-select:text;-webkit-user-select:text}',
  ].join('');
  const notePinsHtml = hasNotes ? '<div id="dsh-notes">' + notePins(model.notes) + '</div>' : '';
  const noteChromeHtml = hasNotes ? noteChrome() + noteList(model.notes) : '';
  const noteScriptHtml = hasNotes ? '<script>' + noteScript(model.notes) + '</script>' : '';
  const html = [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta http-equiv="content-security-policy" content="' + CSP + '">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + escapeHtml(input.title) + '</title>',
    '<style>' + faces + base + (hasNotes ? NOTES_CSS : '') + '</style>',
    '</head>',
    '<body>',
    '<div id="dsh-mockup"><div id="dsh-pan"><div id="dsh-stage">' + model.svg + model.texts.map(boxHtml).join('') + notePinsHtml + '</div></div></div>',
    noteChromeHtml,
    '<script>' + pageScript(model.width, model.height) + '</script>',
    noteScriptHtml,
    '</body>',
    '</html>',
    '',
  ].join('\n');
  return Buffer.from(html, 'utf8');
}
