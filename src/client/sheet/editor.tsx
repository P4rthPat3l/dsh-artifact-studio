import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ClipboardEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { Button, IconChevronDownOutlineRegular, IconCloseOutlineRegular, IconCopyOutlineRegular, IconEllipsisOutlineRegular, IconPlusOutlineRegular, IconSearchOutlineRegular, IconSparkleRegular, IconTrashOutlineRegular, Menu, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import { SHEET_LIMITS, columnName, contrastRatio, copyStyle, effectiveTextColor, formatCellRef, formatRangeRef, mergeStyle, parseRangeRef, parseCellRef, parseSheetWorkbook, rangeSize, rangesOverlap, readableTextColor, serializeSheetWorkbook, usedBounds } from '../../sheet/model.js';
import { applySheetOperations } from '../../sheet/operations.js';
import type { CellRange, NumberFormat, SheetCell, SheetData, SheetStyle, SheetStylePatch, SheetWorkbook } from '../../sheet/model.js';
import { evaluateWorkbook, formatScalar } from '../../sheet/formula.js';
import { SHEET_TEXT_METRICS, sheetRowHeights } from '../../sheet/output.js';
import type { EvaluatedWorkbook } from '../../sheet/formula.js';
import { selectionQuote } from '../../sheet/output.js';
import { clampZoom, wheelZoom } from '../canvas/zoom.js';
import { IconRedo, IconUndo } from '../icons.jsx';
import { tokenVariables } from '../../contract.js';
import type { SheetEditorHandle, SheetEditorOptions } from './entry.js';

const HEADER_HEIGHT = 28;
const ROW_HEADER_WIDTH = 48;
const DEFAULT_COLUMN_WIDTH = SHEET_LIMITS.defaultColumnWidth;

/** One step of the zoom buttons and the zoom keys. */
const ZOOM_STEP = 1.25;
const HISTORY_LIMIT = 50;

interface CellPosition {
  row: number;
  column: number;
}

interface Selection {
  anchor: CellPosition;
  focus: CellPosition;
}

interface EditingCell {
  row: number;
  column: number;
  draft: string;
  initial: string;
}

interface Appearance {
  design: import('../../contract.js').DesignTokens | undefined;
  dark: boolean;
}

interface Widths {
  widths: number[];
  starts: number[];
  total: number;
}

type Move = 'up' | 'down' | 'left' | 'right' | 'pageup' | 'pagedown' | 'home' | 'end';

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function positionOf(row: number, column: number): CellPosition {
  return { row: clamp(row, 1, SHEET_LIMITS.maxRows), column: clamp(column, 0, SHEET_LIMITS.maxColumns - 1) };
}

function rangeOf(selection: Selection): CellRange {
  return {
    row1: Math.min(selection.anchor.row, selection.focus.row),
    column1: Math.min(selection.anchor.column, selection.focus.column),
    row2: Math.max(selection.anchor.row, selection.focus.row),
    column2: Math.max(selection.anchor.column, selection.focus.column),
  };
}

function rangeText(range: CellRange): string {
  return rangeSize(range) === 1
    ? formatCellRef(range.row1, range.column1)
    : formatRangeRef(range);
}

function sheetAt(workbook: SheetWorkbook, index: number): SheetData | undefined {
  return workbook.sheets[index];
}

function rawCellText(cell: SheetCell | undefined): string {
  if (cell === undefined) return '';
  if (cell.formula !== undefined) return cell.formula;
  if (cell.value === undefined) return '';
  if (typeof cell.value === 'boolean') return cell.value ? 'TRUE' : 'FALSE';
  return String(cell.value);
}

/** One cell whose text contains the find query. */
interface SheetMatch {
  ref: string;
  row: number;
  column: number;
}

/**
 * Every cell whose stored text contains the query, top-left to bottom-right.
 * A cell covered by a merge is skipped because the grid does not show it.
 */
function findSheetMatches(sheet: SheetData | undefined, query: string, merges: CellRange[]): SheetMatch[] {
  if (sheet === undefined || query === '') return [];
  const needle = query.toLowerCase();
  const matches: SheetMatch[] = [];
  for (const ref of Object.keys(sheet.cells)) {
    const index = parseCellRef(ref);
    if (index === undefined) continue;
    const merge = merges.find((range) => index.row >= range.row1 && index.row <= range.row2 && index.column >= range.column1 && index.column <= range.column2);
    if (merge !== undefined && (merge.row1 !== index.row || merge.column1 !== index.column)) continue;
    if (!rawCellText(sheet.cells[ref]).toLowerCase().includes(needle)) continue;
    matches.push({ ref, row: index.row, column: index.column });
  }
  return matches.sort((left, right) => left.row - right.row || left.column - right.column);
}

/** Replace every occurrence of the query, ignoring case. */
function replaceSheetText(text: string, query: string, replacement: string): string {
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return text.replace(pattern, () => replacement);
}

/** The first match at or after a position, wrapping to the top. */
function matchFrom(matches: SheetMatch[], position: CellPosition): SheetMatch | undefined {
  return matches.find((match) => match.row > position.row || (match.row === position.row && match.column >= position.column)) ?? matches[0];
}

function numericText(text: string): number | null {
  const percent = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*%$/.exec(text.trim());
  if (percent !== null) {
    const value = Number(percent[1]);
    return Number.isFinite(value) ? value / 100 : null;
  }
  const money = /^([+-]?)\$?\s*((?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d+)?)$/.exec(text.trim());
  if (money !== null) {
    const value = Number((money[1] ?? '') + (money[2] ?? '').replace(/,/g, ''));
    return Number.isFinite(value) ? value : null;
  }
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text.trim())) {
    const value = Number(text.trim());
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

/** Order two displayed values for a sort; blanks stay last in both directions. */
function compareSortText(left: string, right: string, descending: boolean): number {
  if (left === '' || right === '') {
    if (left === right) return 0;
    return left === '' ? 1 : -1;
  }
  const leftNumber = numericText(left);
  const rightNumber = numericText(right);
  let order: number;
  if (leftNumber !== null && rightNumber !== null) order = leftNumber - rightNumber;
  else if (leftNumber !== null) order = -1;
  else if (rightNumber !== null) order = 1;
  else order = left.localeCompare(right, undefined, { numeric: true });
  return descending ? -order : order;
}

function typedCell(text: string, style: SheetStyle | undefined): SheetCell | undefined {
  const keepStyle = style === undefined ? {} : { style: { ...style } };
  const trimmed = text.trim();
  if (trimmed === '' && !text.startsWith("'")) {
    return style === undefined ? undefined : { style: { ...style } };
  }
  if (text.startsWith("'")) return { value: text.slice(1), ...keepStyle };
  if (text.startsWith('=') && trimmed.length > 1) return { formula: text, ...keepStyle };
  const upper = trimmed.toUpperCase();
  if (upper === 'TRUE') return { value: true, ...keepStyle };
  if (upper === 'FALSE') return { value: false, ...keepStyle };
  const number = numericText(text);
  if (number !== null) return { value: number, ...keepStyle };
  return { value: text, ...keepStyle };
}

function withCell(workbook: SheetWorkbook, sheetIndex: number, row: number, column: number, cell: SheetCell | undefined): SheetWorkbook {
  const sheets = workbook.sheets.map((sheet, index) => {
    if (index !== sheetIndex) return sheet;
    const cells = { ...sheet.cells };
    const ref = formatCellRef(row, column);
    if (cell === undefined) delete cells[ref];
    else cells[ref] = cell;
    return { ...sheet, cells };
  });
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets };
}

const SHEET_SCHEMA_VERSION_LOCAL = 1;

function widthList(sheet: SheetData | undefined, scale: number): Widths {
  const widths: number[] = [];
  const starts: number[] = [];
  let total = 0;
  for (let column = 0; column < SHEET_LIMITS.maxColumns; column += 1) {
    const name = columnName(column);
    starts.push(total);
    const width = (sheet?.columnWidths?.[name] ?? DEFAULT_COLUMN_WIDTH) * scale;
    widths.push(width);
    total += width;
  }
  starts.push(total);
  return { widths, starts, total };
}

/** The stored width of one column in pixels, before any zoom. */
function storedWidth(sheet: SheetData | undefined, column: number): number {
  return sheet?.columnWidths?.[columnName(column)] ?? DEFAULT_COLUMN_WIDTH;
}

function columnAt(starts: number[], x: number): number {
  let low = 0;
  let high = SHEET_LIMITS.maxColumns - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((starts[middle] ?? 0) <= x) low = middle;
    else high = middle - 1;
  }
  return low;
}

function existingRefsInRange(sheet: SheetData, range: CellRange): string[] {
  const refs: string[] = [];
  for (const ref of Object.keys(sheet.cells)) {
    const index = parseCellRef(ref);
    if (index === undefined) continue;
    if (index.row >= range.row1 && index.row <= range.row2 && index.column >= range.column1 && index.column <= range.column2) refs.push(ref);
  }
  return refs;
}

function applyStyleToRange(workbook: SheetWorkbook, sheetIndex: number, range: CellRange, patch: SheetStylePatch, fallback: string): SheetWorkbook {
  const sheet = sheetAt(workbook, sheetIndex);
  if (sheet === undefined) return workbook;
  const refs = existingRefsInRange(sheet, range);
  const targets = refs.length === 0 ? [fallback] : refs;
  const sheets = workbook.sheets.map((item, index) => {
    if (index !== sheetIndex) return item;
    const cells = { ...item.cells };
    for (const ref of targets) {
      const existing = cells[ref] ?? {};
      const merged = mergeStyle(existing.style, patch);
      const next: SheetCell = { ...existing };
      if (merged === undefined) delete next.style;
      else next.style = merged;
      if (next.formula === undefined && next.value === undefined && next.style === undefined) delete cells[ref];
      else cells[ref] = next;
    }
    return { ...item, cells };
  });
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets };
}

/**
 * Copy one cell over a range. The source style is cloned so later edits cannot
 * share it; a formula copies verbatim, without relative-reference adjustment.
 */
function fillFromCell(workbook: SheetWorkbook, sheetIndex: number, range: CellRange, source: SheetCell | undefined): SheetWorkbook {
  const sheets = workbook.sheets.map((sheet, index) => {
    if (index !== sheetIndex) return sheet;
    const cells = { ...sheet.cells };
    for (let row = range.row1; row <= range.row2; row += 1) {
      for (let column = range.column1; column <= range.column2; column += 1) {
        const ref = formatCellRef(row, column);
        if (source === undefined || (source.value === undefined && source.formula === undefined && source.style === undefined)) {
          delete cells[ref];
          continue;
        }
        const next: SheetCell = {};
        if (source.value !== undefined) next.value = source.value;
        if (source.formula !== undefined) next.formula = source.formula;
        if (source.style !== undefined) next.style = copyStyle(source.style);
        cells[ref] = next;
      }
    }
    return { ...sheet, cells };
  });
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets };
}

function clearRange(workbook: SheetWorkbook, sheetIndex: number, range: CellRange, hidden?: Set<number> | null): SheetWorkbook {
  const sheets = workbook.sheets.map((sheet, index) => {
    if (index !== sheetIndex) return sheet;
    const cells = { ...sheet.cells };
    for (const ref of existingRefsInRange(sheet, range)) {
      const at = parseCellRef(ref);
      if (at !== undefined && hidden !== undefined && hidden !== null && hidden.has(at.row)) continue;
      delete cells[ref];
    }
    return { ...sheet, cells };
  });
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets };
}

function pasteGrid(workbook: SheetWorkbook, sheetIndex: number, row: number, column: number, rows: string[][]): SheetWorkbook {
  const sheet = sheetAt(workbook, sheetIndex);
  if (sheet === undefined) return workbook;
  const cells = { ...sheet.cells };
  rows.forEach((values, rowOffset) => {
    values.forEach((text, columnOffset) => {
      const ref = formatCellRef(row + rowOffset, column + columnOffset);
      const existing = cells[ref];
      const next = typedCell(text, existing?.style);
      if (next === undefined) delete cells[ref];
      else cells[ref] = next;
    });
  });
  const sheets = workbook.sheets.map((item, index) => (index === sheetIndex ? { ...item, cells } : item));
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets };
}

function addSheetToWorkbook(workbook: SheetWorkbook, name: string): SheetWorkbook {
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets: [...workbook.sheets, { name, cells: {} }] };
}

function nextSheetName(workbook: SheetWorkbook): string {
  for (let index = 1; index <= SHEET_LIMITS.maxSheets + 1; index += 1) {
    const name = 'Sheet' + String(index);
    if (!workbook.sheets.some((sheet) => sheet.name.toLowerCase() === name.toLowerCase())) return name;
  }
  return 'Sheet' + String(workbook.sheets.length + 1);
}

function renameSheetInWorkbook(workbook: SheetWorkbook, index: number, name: string): SheetWorkbook {
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets: workbook.sheets.map((sheet, item) => (item === index ? { ...sheet, name } : sheet)) };
}

function deleteSheetFromWorkbook(workbook: SheetWorkbook, index: number): SheetWorkbook {
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets: workbook.sheets.filter((_sheet, item) => item !== index) };
}

function setColumnWidthInWorkbook(workbook: SheetWorkbook, sheetIndex: number, column: number, width: number): SheetWorkbook {
  const sheets = workbook.sheets.map((sheet, index) => {
    if (index !== sheetIndex) return sheet;
    const columnWidths = { ...(sheet.columnWidths ?? {}) };
    columnWidths[columnName(column)] = Math.round(width);
    return { ...sheet, columnWidths };
  });
  return { schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets };
}

function parseInitial(content: string): { workbook: SheetWorkbook | null; error: string | null } {
  try {
    return { workbook: parseSheetWorkbook(content), error: null };
  } catch (error) {
    return { workbook: null, error: error instanceof Error ? error.message : 'The sheet content is invalid.' };
  }
}

/** A selection total, rounded to at most two decimals. */
function formatNumberText(value: number): string {
  return formatScalar(Math.round(value * 100) / 100, undefined);
}

/** The wrap-text glyph: a line turning back under itself. */
function WrapGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 4.5h12" />
      <path d="M2 8h8.5a2 2 0 0 1 0 4H4" />
      <path d="M5.5 10 3.5 12l2 2" />
    </svg>
  );
}

/** The merge glyph: two cells joined by a bracket. */
function MergeGlyph({ reverse }: { reverse: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
      {reverse
        ? ['M2 3.5h12', 'M8 3.5v6', 'M5.5 12.5 8 9.5l2.5 3'].map((d, index) => <path key={index} d={d} />)
        : ['M2 3.5h12', 'M8 3.5v6', 'M5.5 9.5 8 12.5l2.5-3'].map((d, index) => <path key={index} d={d} />)}
    </svg>
  );
}

/** One SVG glyph for align buttons. */
function AlignGlyph({ align }: { align: 'left' | 'center' | 'right' }) {
  const lines = align === 'left'
    ? ['M3 4.5h10', 'M3 8h7', 'M3 11.5h10']
    : align === 'right'
      ? ['M3 4.5h10', 'M6 8h7', 'M3 11.5h10']
      : ['M3 4.5h10', 'M4.5 8h7', 'M3 11.5h10'];
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
      {lines.map((line, index) => <path key={index} d={line} />)}
    </svg>
  );
}

/** The copy glyph: a front sheet lifted off a back one. */
function CopyGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5.5" y="2.5" width="8" height="9" rx="1" />
      <path d="M10.5 11.5v1a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12.5V6A1.5 1.5 0 0 1 4 4.5h1.5" />
    </svg>
  );
}

/** The cut glyph: a pair of scissors. */
function CutGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="4.5" cy="11.5" r="2" />
      <circle cx="11.5" cy="11.5" r="2" />
      <path d="M5.9 10.1 11.5 2.5M10.1 10.1 4.5 2.5" />
    </svg>
  );
}

/** The paste glyph: a clipboard. */
function PasteGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 2.5h5v2h-5z" />
      <path d="M5.5 3.5h-1A1.5 1.5 0 0 0 3 5v8a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 13 13V5a1.5 1.5 0 0 0-1.5-1.5h-1" />
      <path d="M5.5 7.5h5M5.5 10.5h5" />
    </svg>
  );
}

/** A command-bar control with the shared tooltip. */
/** The grid glyph for the Data menu: sort, filter, and freeze. */
function DataGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d="M2.5 3.5h11M2.5 8h11M2.5 12.5h11M6 3.5v9M10.5 3.5v9" />
    </svg>
  );
}

function CommandButton({ label, disabled, pressed, expanded, text, onClick, children }: {
  label: string;
  disabled?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  text?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip label={label} side="bottom" portal>
      <Button
        size="sm"
        variant="ghost"
        className={text === true ? 'art-sheet-tool art-sheet-tool-text' : 'art-sheet-tool'}
        aria-label={label}
        aria-pressed={pressed}
        aria-expanded={expanded}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </Button>
    </Tooltip>
  );
}

const NUMBER_FORMATS = ['general', 'number', 'integer', 'currency', 'percent', 'date'] as const;

/** The text sizes the command bar offers, in pixels at 100% zoom. */
const FONT_SIZES = [10, 11, 12, 14, 16, 18, 20, 24] as const;

/** Whether a menu id names a number format. */
function isNumberFormat(value: string): value is NumberFormat {
  return NUMBER_FORMATS.some((format) => format === value);
}

/** Literal locale keys keep the coverage check able to find every visible string. */
const FORMAT_LABELS: Record<NumberFormat, string> = {
  general: 'sheet.format.general',
  number: 'sheet.format.number',
  integer: 'sheet.format.integer',
  currency: 'sheet.format.currency',
  percent: 'sheet.format.percent',
  date: 'sheet.format.date',
};

/**
 * The sheet editor: a virtualized grid, a formula bar, formatting, sheet tabs,
 * undo and redo, and clipboard edits. It owns the workbook and reports every
 * change as JSON through the live callbacks.
 * @param props the mount options and the handle registrar.
 * @returns the editor.
 */
export function SheetEditor({ options, register }: { options: SheetEditorOptions; register: (handle: SheetEditorHandle) => void }) {
  const live = options.live;
  const t = live.current.t;
  const initialContent = useRef(options.content);
  const initial = useRef(parseInitial(options.content));
  const [workbook, setWorkbook] = useState<SheetWorkbook | null>(initial.current.workbook);
  const [error, setError] = useState<string | null>(initial.current.error);
  const [activeSheet, setActiveSheet] = useState(0);
  const [selection, setSelection] = useState<Selection>({ anchor: { row: 1, column: 0 }, focus: { row: 1, column: 0 } });
  const [editing, setEditing] = useState<EditingCell | null>(null);
  const [barDraft, setBarDraft] = useState('');
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [viewport, setViewport] = useState({ width: 640, height: 420 });
  const [editable, setEditable] = useState(options.editable);
  const [appearance, setAppearance] = useState<Appearance>({ design: options.design, dark: options.dark });
  const [gridBackground, setGridBackground] = useState<string>();
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [commandMenu, setCommandMenu] = useState<'number' | 'insert' | 'delete' | 'fontSize' | 'data' | 'more' | null>(null);
  const [sheetMenu, setSheetMenu] = useState(false);
  const [renaming, setRenaming] = useState<{ index: number; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [columnDrag, setColumnDrag] = useState<{ column: number; width: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [currentMatch, setCurrentMatch] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  /** Rows hidden by the value filter. It is view state, never stored. */
  const [filter, setFilter] = useState<{ column: number; value: string } | null>(null);
  /** Pin column A beside the scrolling columns. It is view state, never stored. */
  const [freezeColumn, setFreezeColumn] = useState(false);
  const [askOpen, setAskOpen] = useState(false);

  const workbookRef = useRef<SheetWorkbook | null>(workbook);
  const history = useRef<{ past: string[]; future: string[] }>({ past: [], future: [] });
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const editingRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const commandBarRef = useRef<HTMLDivElement | null>(null);
  const frozenColumnRef = useRef<HTMLDivElement | null>(null);
  const askRef = useRef<HTMLDivElement | null>(null);
  const askButtonRef = useRef<HTMLButtonElement | null>(null);
  const askPopoverRef = useRef<HTMLDivElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const narrowRef = useRef<boolean | null>(null);
  const compactRef = useRef<boolean | null>(null);
  const dragging = useRef(false);

  const sheet = workbook === null ? undefined : sheetAt(workbook, activeSheet);
  const evaluated = useMemo<EvaluatedWorkbook | null>(() => (workbook === null ? null : evaluateWorkbook(workbook)), [workbook]);
  const widths = useMemo(() => widthList(sheet, zoom), [sheet, zoom]);
  const freezeWidth = freezeColumn ? (widths.widths[0] ?? DEFAULT_COLUMN_WIDTH * zoom) : 0;
  // A value filter hides non-matching rows, and the geometry gives them zero
  // height so every position and hit test keeps working.
  const hiddenRows = useMemo<Set<number> | null>(() => {
    if (filter === null || sheet === undefined) return null;
    const results = evaluated?.results[sheet.name] ?? {};
    const last = Math.max(1, usedBounds(sheet).rows);
    const hidden = new Set<number>();
    for (let row = 2; row <= last; row += 1) {
      const ref = formatCellRef(row, filter.column);
      const display = results[ref]?.display ?? rawCellText(sheet.cells[ref]);
      if (display !== filter.value) hidden.add(row);
    }
    return hidden;
  }, [filter, sheet, evaluated]);
  const isRowHidden = useCallback((row: number): boolean => hiddenRows !== null && hiddenRows.has(row), [hiddenRows]);
  /** The nearest visible row in a direction, falling back the other way at the edge. */
  const visibleRow = (row: number, direction: 1 | -1): number => {
    let next = clamp(row, 1, SHEET_LIMITS.maxRows);
    while (next >= 1 && next <= SHEET_LIMITS.maxRows && isRowHidden(next)) next += direction;
    if (next < 1 || next > SHEET_LIMITS.maxRows) {
      next = clamp(next, 1, SHEET_LIMITS.maxRows);
      while (next >= 1 && next <= SHEET_LIMITS.maxRows && isRowHidden(next)) next -= direction;
    }
    return clamp(next, 1, SHEET_LIMITS.maxRows);
  };
  const rowStarts = useMemo(() => {
    const extra = sheet === undefined || evaluated === null ? new Map<number, number>() : sheetRowHeights(sheet, evaluated);
    const starts = new Array<number>(SHEET_LIMITS.maxRows + 1);
    let top = 0;
    for (let row = 1; row <= SHEET_LIMITS.maxRows; row += 1) {
      starts[row - 1] = top;
      if (hiddenRows !== null && row > 1 && hiddenRows.has(row)) continue;
      top += (extra.get(row) ?? SHEET_LIMITS.defaultRowHeight) * zoom;
    }
    starts[SHEET_LIMITS.maxRows] = top;
    return starts;
  }, [sheet, evaluated, zoom, hiddenRows]);
  const rowTop = (row: number): number => rowStarts[clamp(row, 1, SHEET_LIMITS.maxRows) - 1] ?? 0;
  const rowHeightAt = (row: number): number => {
    const index = clamp(row, 1, SHEET_LIMITS.maxRows) - 1;
    return (rowStarts[index + 1] ?? 0) - (rowStarts[index] ?? 0);
  };
  const rowAt = (y: number): number => {
    let low = 0;
    let high = SHEET_LIMITS.maxRows - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((rowStarts[middle] ?? 0) <= y) low = middle;
      else high = middle - 1;
    }
    return visibleRow(low + 1, 1);
  };
  const range = useMemo(() => rangeOf(selection), [selection]);
  const mergedRanges = useMemo<CellRange[]>(
    () => (sheet?.merges ?? []).map(parseRangeRef).filter((item): item is CellRange => item !== undefined),
    [sheet],
  );
  const mergeCovering = useCallback((row: number, column: number): CellRange | undefined => {
    const found = mergedRanges.find((item) => row >= item.row1 && row <= item.row2 && column >= item.column1 && column <= item.column2);
    return found;
  }, [mergedRanges]);
  const activeRef = formatCellRef(selection.focus.row, selection.focus.column);
  const activeCell = sheet?.cells[activeRef];
  const activeResult = evaluated === null || sheet === undefined ? undefined : evaluated.results[sheet.name]?.[activeRef];
  const activeStyle = activeCell?.style;
  const selectedText = rangeText(range);
  const visibleFindMatches = useCallback(
    (query: string): SheetMatch[] => findSheetMatches(sheet, query, mergedRanges).filter((match) => !isRowHidden(match.row)),
    [sheet, mergedRanges, isRowHidden],
  );
  const matches = useMemo(() => visibleFindMatches(findQuery), [visibleFindMatches, findQuery]);
  const matchRefs = useMemo(() => new Set(matches.map((match) => match.ref)), [matches]);
  // The distinct non-empty values of the active column, for the Filter menu.
  const filterChoices = useMemo<string[]>(() => {
    if (sheet === undefined) return [];
    const results = evaluated?.results[sheet.name] ?? {};
    const last = Math.max(1, usedBounds(sheet).rows);
    const values = new Set<string>();
    for (let row = 2; row <= last; row += 1) {
      const ref = formatCellRef(row, selection.focus.column);
      const display = results[ref]?.display ?? rawCellText(sheet.cells[ref]);
      if (display !== '') values.add(display);
    }
    return [...values].sort((left, right) => left.localeCompare(right, undefined, { numeric: true })).slice(0, 12);
  }, [sheet, evaluated, selection.focus.column]);
  const currentMatchIndex = currentMatch === null ? -1 : matches.findIndex((match) => match.ref === currentMatch);
  // The agent popover and the selection report use one bounded quote.
  const liveQuote = useMemo(() => {
    if (workbook === null || evaluated === null || sheet === undefined) return '';
    const empty = activeCell === undefined && activeResult === undefined;
    if (rangeSize(range) === 1 && empty) return '';
    const ref = rangeSize(range) === 1 ? formatCellRef(range.row1, range.column1) : formatRangeRef(range);
    return selectionQuote(workbook, evaluated, sheet.name, ref);
  }, [workbook, evaluated, sheet, range, activeCell, activeResult]);

  const tokenStyle = useMemo<CSSProperties>(() => {
    if (appearance.design === undefined) return {};
    return { ...tokenVariables(appearance.design, appearance.dark), colorScheme: appearance.dark ? 'dark' : 'light' };
  }, [appearance]);

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (element === null) return;
    const channels = getComputedStyle(element).backgroundColor.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
    if (channels !== null) setGridBackground('#' + channels.slice(1).map(channel => Number(channel).toString(16).padStart(2, '0')).join(''));
  }, [appearance.dark]);

  const panelTextColor = (style: SheetStyle | undefined): string | undefined => {
    const color = effectiveTextColor(style);
    if (style?.background !== undefined || color === undefined || gridBackground === undefined) return color;
    return contrastRatio(color, gridBackground) >= 4.5 ? color : readableTextColor(gridBackground);
  };

  const pushHistory = (before: string): void => {
    const past = history.current.past;
    past.push(before);
    if (past.length > HISTORY_LIMIT) past.shift();
    history.current.future.length = 0;
    setCanUndo(past.length > 0);
    setCanRedo(false);
  };

  const commit = useCallback((mutate: (current: SheetWorkbook) => SheetWorkbook): void => {
    const current = workbookRef.current;
    if (current === null || !editable) return;
    const before = serializeSheetWorkbook(current);
    const next = mutate(current);
    if (serializeSheetWorkbook(next) === before) return;
    pushHistory(before);
    workbookRef.current = next;
    setWorkbook(next);
    live.current.onChange(serializeSheetWorkbook(next));
  }, [editable, live]);

  const loadContent = useCallback((json: string): void => {
    const parsed = parseInitial(json);
    initialContent.current = json;
    workbookRef.current = parsed.workbook;
    setWorkbook(parsed.workbook);
    setError(parsed.error);
    setEditing(null);
    setActiveSheet(0);
    setFilter(null);
    setFreezeColumn(false);
    setAskOpen(false);
    setSelection({ anchor: { row: 1, column: 0 }, focus: { row: 1, column: 0 } });
    history.current = { past: [], future: [] };
    setCanUndo(false);
    setCanRedo(false);
  }, []);

  useEffect(() => {
    register({
      getJson: () => (workbookRef.current === null ? initialContent.current : serializeSheetWorkbook(workbookRef.current)),
      setContent: (json) => loadContent(json),
      setEditable: (value) => setEditable(value),
      setAppearance: (design, dark) => setAppearance({ design, dark }),
      destroy: () => undefined,
    });
  }, [loadContent, register]);

  useEffect(() => {
    const element = viewportRef.current;
    if (element === null) return undefined;
    const measure = (): void => {
      setViewport({
        width: Math.max(120, element.clientWidth - ROW_HEADER_WIDTH),
        height: Math.max(120, element.clientHeight - HEADER_HEIGHT),
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (editing !== null) return;
    setBarDraft(rawCellText(activeCell));
  }, [activeSheet, activeCell, editing, selection.focus.row, selection.focus.column]);

  // The container queries hide the clipboard at 760 px and the other groups at
  // 520 px. Close an open menu and hand focus to the visible More button.
  useEffect(() => {
    const bar = commandBarRef.current;
    if (bar === null) return undefined;
    const host = bar.closest<HTMLElement>('.art-root') ?? bar;
    const measure = (): void => {
      const narrow = host.clientWidth <= 520;
      const compact = host.clientWidth <= 760;
      if (narrowRef.current === null) {
        narrowRef.current = narrow;
        compactRef.current = compact;
        return;
      }
      const narrowChanged = narrow !== narrowRef.current;
      const compactChanged = compact !== compactRef.current;
      narrowRef.current = narrow;
      compactRef.current = compact;
      if (!narrowChanged && !compactChanged) return;
      setCommandMenu(null);
      if (!compact) return;
      const active = document.activeElement;
      const block = active instanceof HTMLElement ? active.closest<HTMLElement>('.art-sheet-cmd-block') : null;
      const command = block?.dataset.cmd;
      const hiddenNow = command === 'clipboard' || (narrow && command !== undefined && command !== 'history' && command !== 'font');
      if (hiddenNow) moreButtonRef.current?.focus();
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (editing === null) return;
    const input = editingRef.current;
    if (input === null) return;
    input.focus();
    input.setSelectionRange(editing.draft.length, editing.draft.length);
  }, [editing?.row, editing?.column]);

  useEffect(() => {
    live.current.onSelectionText(liveQuote);
  }, [liveQuote, live]);

  useEffect(() => {
    setSelection({ anchor: { row: 1, column: 0 }, focus: { row: 1, column: 0 } });
    setEditing(null);
    setFilter(null);
  }, [activeSheet]);

  useEffect(() => {
    if (!findOpen) return;
    findInputRef.current?.focus();
    findInputRef.current?.select();
  }, [findOpen]);

  // The popover closes on a pointer outside it, like a menu without a scrim.
  useEffect(() => {
    if (!askOpen) return undefined;
    const close = (event: PointerEvent): void => {
      const node = askRef.current;
      if (node !== null && event.target instanceof Node && node.contains(event.target)) return;
      setAskOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [askOpen]);

  // A keyboard user lands inside the dialog, so Tab and Escape act on it.
  useEffect(() => {
    if (!askOpen) return;
    askPopoverRef.current?.querySelector<HTMLElement>('button')?.focus();
  }, [askOpen]);

  useEffect(() => {
    if (!findOpen || findQuery === '') return;
    if (currentMatch !== null && matches.some((match) => match.ref === currentMatch)) return;
    setCurrentMatch(matches[0]?.ref ?? null);
  }, [findOpen, findQuery, matches, currentMatch]);

  const zoomAnchor = useRef<{ ratio: number; x: number; y: number; offsetX: number; offsetY: number } | null>(null);

  const applyZoom = useCallback((nextZoom: number, anchor?: { x: number; y: number }): void => {
    const element = scrollRef.current;
    if (element === null) return;
    const next = clampZoom(nextZoom);
    if (Math.abs(next - zoom) < 0.0001) return;
    zoomAnchor.current = {
      ratio: next / zoom,
      x: element.scrollLeft + (anchor?.x ?? 0),
      y: element.scrollTop + (anchor?.y ?? 0),
      offsetX: anchor?.x ?? 0,
      offsetY: anchor?.y ?? 0,
    };
    setZoom(next);
  }, [zoom]);

  useLayoutEffect(() => {
    const pending = zoomAnchor.current;
    const element = scrollRef.current;
    if (pending === null || element === null) return;
    zoomAnchor.current = null;
    element.scrollLeft = (pending.x * pending.ratio) - pending.offsetX;
    element.scrollTop = (pending.y * pending.ratio) - pending.offsetY;
  }, [zoom]);

  useEffect(() => {
    const element = viewportRef.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const scroll = scrollRef.current;
      const rect = scroll?.getBoundingClientRect();
      const offsetX = rect === undefined ? 0 : Math.max(0, event.clientX - rect.left);
      const offsetY = rect === undefined ? 0 : Math.max(0, event.clientY - rect.top);
      applyZoom(wheelZoom(zoom, event.deltaY, event.deltaMode), { x: offsetX, y: offsetY });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [applyZoom, zoom]);

  // The pinned column sits beside the scrolling pane, so its wheel is forwarded.
  useEffect(() => {
    const layer = frozenColumnRef.current;
    if (layer === null || !freezeColumn) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.metaKey) return;
      const element = scrollRef.current;
      if (element === null) return;
      event.preventDefault();
      const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      if (event.shiftKey) element.scrollLeft += event.deltaY * step;
      else element.scrollTop += event.deltaY * step;
    };
    layer.addEventListener('wheel', onWheel, { passive: false });
    return () => layer.removeEventListener('wheel', onWheel);
  }, [freezeColumn]);

  const ensureVisible = (target: CellPosition): void => {
    const element = scrollRef.current;
    if (element === null) return;
    const top = rowTop(target.row);
    const height = rowHeightAt(target.row);
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + height > element.scrollTop + element.clientHeight) element.scrollTop = top + height - element.clientHeight;
    if (freezeColumn && target.column === 0) return;
    const left = (widths.starts[target.column] ?? 0) - freezeWidth;
    const width = widths.widths[target.column] ?? DEFAULT_COLUMN_WIDTH * zoom;
    if (left < element.scrollLeft) element.scrollLeft = left;
    else if (left + width > element.scrollLeft + element.clientWidth) element.scrollLeft = left + width - element.clientWidth;
  };

  const moveFocus = (move: Move, extend: boolean): void => {
    const focused = mergeCovering(selection.focus.row, selection.focus.column);
    const focus = focused === undefined
      ? selection.focus
      : { row: move === 'down' || move === 'pagedown' ? focused.row2 : focused.row1, column: move === 'right' ? focused.column2 : focused.column1 };
    const page = Math.max(1, Math.floor(viewport.height / rowHeightAt(focus.row)) - 1);
    let row = focus.row;
    let column = focus.column;
    switch (move) {
      case 'up': row -= 1; break;
      case 'down': row += 1; break;
      case 'left': column -= 1; break;
      case 'right': column += 1; break;
      case 'pageup': row -= page; break;
      case 'pagedown': row += page; break;
      case 'home': column = 0; break;
      case 'end': column = SHEET_LIMITS.maxColumns - 1; break;
      default: break;
    }
    if (isRowHidden(row)) row = visibleRow(row, row < focus.row ? -1 : 1);
    const target = positionOf(row, column);
    setSelection(extend ? { anchor: selection.anchor, focus: target } : { anchor: target, focus: target });
    ensureVisible(target);
  };

  const selectCell = (row: number, column: number, extend: boolean): void => {
    const merge = mergeCovering(row, column);
    const target = merge === undefined ? positionOf(row, column) : positionOf(merge.row1, merge.column1);
    setSelection(extend ? { anchor: selection.anchor, focus: target } : { anchor: target, focus: target });
    ensureVisible(target);
  };

  const revealMatch = (match: SheetMatch): void => {
    setCurrentMatch(match.ref);
    selectCell(match.row, match.column, false);
  };

  const openFind = (withReplace: boolean): void => {
    setFindOpen(true);
    if (withReplace && editable) setReplaceOpen(true);
    const target = matchFrom(visibleFindMatches(findQuery), selection.focus);
    if (target !== undefined) revealMatch(target);
  };

  const closeFind = (): void => {
    setFindOpen(false);
    setCurrentMatch(null);
    scrollRef.current?.focus();
  };

  const changeFindQuery = (value: string): void => {
    setFindQuery(value);
    const target = matchFrom(visibleFindMatches(value), selection.focus);
    if (target === undefined) setCurrentMatch(null);
    else revealMatch(target);
  };

  const stepFind = (direction: 1 | -1): void => {
    if (matches.length === 0) return;
    const index = matches.findIndex((match) => match.ref === currentMatch);
    const next = index === -1
      ? matches[direction === 1 ? 0 : matches.length - 1]
      : matches[(index + direction + matches.length) % matches.length];
    if (next !== undefined) revealMatch(next);
  };

  const replaceCurrentMatch = (): void => {
    if (!editable || workbookRef.current === null || sheet === undefined) return;
    const match = matches.find((item) => item.ref === currentMatch);
    if (match === undefined) return;
    const cell = sheet.cells[match.ref];
    if (cell === undefined) return;
    const text = rawCellText(cell);
    const replaced = replaceSheetText(text, findQuery, replacement);
    if (replaced === text) return;
    const target = withCell(workbookRef.current, activeSheet, match.row, match.column, typedCell(replaced, cell.style));
    const next = matchFrom(
      findSheetMatches(target.sheets[activeSheet], findQuery, mergedRanges).filter((item) => !isRowHidden(item.row)),
      { row: match.row, column: match.column + 1 },
    );
    commit(() => target);
    if (next === undefined) setCurrentMatch(null);
    else revealMatch(next);
  };

  const replaceAllMatches = (): void => {
    if (!editable || workbookRef.current === null || findQuery === '' || matches.length === 0) return;
    const current = workbookRef.current;
    const sheets = current.sheets.map((item, index) => {
      if (index !== activeSheet) return item;
      const cells = { ...item.cells };
      for (const match of matches) {
        const cell = cells[match.ref];
        if (cell === undefined) continue;
        const text = rawCellText(cell);
        const replaced = replaceSheetText(text, findQuery, replacement);
        if (replaced === text) continue;
        const next = typedCell(replaced, cell.style);
        if (next === undefined) delete cells[match.ref];
        else cells[match.ref] = next;
      }
      return { ...item, cells };
    });
    commit(() => ({ schemaVersion: SHEET_SCHEMA_VERSION_LOCAL, sheets }));
    setCurrentMatch(null);
  };

  const beginEdit = (row: number, column: number, replacement?: string): void => {
    if (!editable || workbook === null) return;
    const cell = sheet?.cells[formatCellRef(row, column)];
    const current = rawCellText(cell);
    setSelection({ anchor: { row, column }, focus: { row, column } });
    setEditing({ row, column, draft: replacement === undefined ? current : replacement, initial: current });
  };

  const cancelEdit = (): void => {
    setEditing(null);
    setBarDraft(rawCellText(activeCell));
  };

  const commitEdit = (move: Move | null): void => {
    if (editing === null) return;
    const { row, column, draft, initial } = editing;
    setEditing(null);
    if (draft !== initial) {
      const style = sheet?.cells[formatCellRef(row, column)]?.style;
      const next = typedCell(draft, style);
      commit(current => withCell(current, activeSheet, row, column, next));
    }
    if (move !== null) moveFocus(move, false);
  };

  const runOperations = (current: SheetWorkbook, operations: Record<string, unknown>[]): SheetWorkbook => {
    const name = current.sheets[activeSheet]?.name;
    const applied = applySheetOperations(serializeSheetWorkbook(current), operations.map((operation) => ({ sheet: name, ...operation })));
    return applied.workbook;
  };

  const mergeSelection = (): void => {
    const selectedRange = range;
    const overlapping = mergedRanges.filter((item) => rangesOverlap(item, selectedRange));
    commit(current => runOperations(current, [
      ...overlapping.map((item) => ({ op: 'unmerge', range: formatRangeRef(item) })),
      { op: 'merge', range: formatRangeRef(selectedRange) },
    ]));
  };

  const unmergeSelection = (): void => {
    const selectedRange = range;
    commit(current => runOperations(current, [{ op: 'unmerge', range: formatRangeRef(selectedRange) }]));
  };

  const canMerge = editable && rangeSize(range) > 1;
  const canUnmerge = editable && mergedRanges.some((item) => rangesOverlap(item, range));

  const applyPatch = (patch: SheetStylePatch): void => {
    const fallback = formatCellRef(selection.focus.row, selection.focus.column);
    const targetSheet = activeSheet;
    const selectedRange = range;
    commit(current => applyStyleToRange(current, targetSheet, selectedRange, patch, fallback));
  };

  const activePressed = (key: 'bold' | 'italic' | 'underline' | 'strike'): boolean => activeStyle?.[key] === true;

  const toggleFormat = (key: 'bold' | 'italic' | 'underline' | 'strike'): void => {
    applyPatch({ [key]: activePressed(key) ? null : true });
  };

  const clearFormatting = (): void => {
    applyPatch({ bold: null, italic: null, underline: null, strike: null, fontSize: null, align: null, color: null, background: null, numberFormat: null, wrap: null });
  };

  /**
   * The rows a sort moves: the selected row range, or the used table below row 1
   * for a one-cell or whole-column selection. Every used column moves with its
   * row, so a sort cannot separate a row's cells.
   */
  const sortRows = (): { row1: number; row2: number; column2: number } | null => {
    if (sheet === undefined) return null;
    const bounds = usedBounds(sheet);
    const lastRow = Math.max(1, bounds.rows);
    const wholeTable = range.row1 === 1 || range.row2 === range.row1;
    const row1 = wholeTable ? 2 : clamp(range.row1, 2, lastRow);
    const row2 = wholeTable ? lastRow : clamp(range.row2, 2, lastRow);
    return row2 - row1 >= 1 ? { row1, row2, column2: Math.max(0, bounds.columns - 1) } : null;
  };

  /**
   * Sort the selected rows, or the whole table below the header row when one
   * cell is selected, by the active column. Cells move verbatim, so a formula
   * does not adjust its references, the same rule as the fill handle.
   */
  const sortData = (descending: boolean): void => {
    if (sheet === undefined || !editable) return;
    const target = sortRows();
    if (target === null) return;
    if (mergedRanges.some((item) => rangesOverlap(item, { row1: target.row1, column1: 0, row2: target.row2, column2: target.column2 }))) {
      live.current.notify(t('sheet.sortMerged'));
      return;
    }
    const keyColumn = clamp(selection.focus.column, 0, target.column2);
    const results = evaluated?.results[sheet.name] ?? {};
    const ordered: number[] = [];
    for (let row = target.row1; row <= target.row2; row += 1) ordered.push(row);
    ordered.sort((left, right) => compareSortText(
      results[formatCellRef(left, keyColumn)]?.display ?? '',
      results[formatCellRef(right, keyColumn)]?.display ?? '',
      descending,
    ));
    setFilter(null);
    const targetSheet = activeSheet;
    commit(current => {
      const source = current.sheets[targetSheet];
      if (source === undefined) return current;
      const cells = { ...source.cells };
      const blocks: Map<number, SheetCell>[] = ordered.map((row) => {
        const block = new Map<number, SheetCell>();
        for (let column = 0; column <= target.column2; column += 1) {
          const ref = formatCellRef(row, column);
          const cell = cells[ref];
          if (cell !== undefined) {
            block.set(column, cell);
            delete cells[ref];
          }
        }
        return block;
      });
      for (let index = 0; index < ordered.length; index += 1) {
        const block = blocks[index];
        if (block === undefined) continue;
        for (const [column, cell] of block) cells[formatCellRef(target.row1 + index, column)] = cell;
      }
      return { ...current, sheets: current.sheets.map((item, index) => (index === targetSheet ? { ...item, cells } : item)) };
    });
  };

  /** Show only the rows whose active-column value matches, or clear the filter. */
  const applyFilter = (next: { column: number; value: string } | null): void => {
    setCommandMenu(null);
    setEditing(null);
    setFilter(next);
    setSelection({ anchor: { row: 1, column: 0 }, focus: { row: 1, column: 0 } });
    const element = scrollRef.current;
    if (element !== null) element.scrollTop = 0;
  };

  const undo = (): void => {
    const past = history.current.past;
    const json = past.pop();
    if (json === undefined || workbookRef.current === null) return;
    history.current.future.push(serializeSheetWorkbook(workbookRef.current));
    const parsed = parseInitial(json);
    workbookRef.current = parsed.workbook;
    setWorkbook(parsed.workbook);
    setCanUndo(past.length > 0);
    setCanRedo(true);
    live.current.onChange(json);
  };

  const redo = (): void => {
    const future = history.current.future;
    const json = future.pop();
    if (json === undefined || workbookRef.current === null) return;
    history.current.past.push(serializeSheetWorkbook(workbookRef.current));
    const parsed = parseInitial(json);
    workbookRef.current = parsed.workbook;
    setWorkbook(parsed.workbook);
    setCanUndo(true);
    setCanRedo(future.length > 0);
    live.current.onChange(json);
  };

  const selectionTsv = (): string => {
    if (workbook === null || sheet === undefined) return '';
    const rows: string[] = [];
    const lastRow = Math.min(range.row2, range.row1 + 1999);
    for (let row = range.row1; row <= lastRow; row += 1) {
      if (isRowHidden(row)) continue;
      const values: string[] = [];
      for (let column = range.column1; column <= range.column2; column += 1) values.push(rawCellText(sheet.cells[formatCellRef(row, column)]));
      rows.push(values.join('\t'));
    }
    return rows.join('\n');
  };

  const onCopy = (event: ClipboardEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.clipboardData.setData('text/plain', selectionTsv());
  };

  const onCut = (event: ClipboardEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.clipboardData.setData('text/plain', selectionTsv());
    const targetSheet = activeSheet;
    const selectedRange = range;
    commit(current => clearRange(current, targetSheet, selectedRange, hiddenRows));
  };

  const pasteText = (text: string): void => {
    if (!editable || text === '') return;
    const rows = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    if (rows.length > 0 && rows[rows.length - 1] === '') rows.pop();
    const grid = rows.map((line) => line.split('\t'));
    const targetSheet = activeSheet;
    const start = selection.focus;
    commit(current => pasteGrid(current, targetSheet, start.row, start.column, grid));
    const lastRow = Math.min(SHEET_LIMITS.maxRows, start.row + Math.max(0, grid.length - 1));
    const lastColumn = Math.min(SHEET_LIMITS.maxColumns - 1, start.column + Math.max(0, (grid[0]?.length ?? 1) - 1));
    setSelection({ anchor: start, focus: { row: lastRow, column: lastColumn } });
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    if (!editable) return;
    event.preventDefault();
    pasteText(event.clipboardData.getData('text/plain'));
  };

  const clearSelection = (): void => {
    const targetSheet = activeSheet;
    const selectedRange = range;
    commit(current => clearRange(current, targetSheet, selectedRange, hiddenRows));
  };

  /** Close the ask popover, optionally returning focus to its trigger. */
  const closeAsk = (focusTrigger: boolean): void => {
    setAskOpen(false);
    if (focusTrigger) askButtonRef.current?.focus();
  };

  const copyQuote = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(liveQuote);
      live.current.notify(t('action.copied'));
    } catch {
      live.current.notify(t('sheet.copyFailed'));
    }
  };

  const copyToClipboard = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(selectionTsv());
    } catch {
      live.current.notify(t('sheet.copyFailed'));
    }
  };

  const cutToClipboard = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(selectionTsv());
    } catch {
      live.current.notify(t('sheet.copyFailed'));
      return;
    }
    clearSelection();
  };

  const pasteFromClipboard = async (): Promise<void> => {
    try {
      pasteText(await navigator.clipboard.readText());
    } catch {
      live.current.notify(t('sheet.pasteFailed'));
    }
  };

  const moveSelection = (rowDelta: number, columnDelta: number): void => {
    setSelection(current => ({
      anchor: positionOf(current.anchor.row + rowDelta, current.anchor.column + columnDelta),
      focus: positionOf(current.focus.row + rowDelta, current.focus.column + columnDelta),
    }));
  };

  /**
   * Apply one structural operation. The shared applier refuses an edit that
   * would leave the sheet, and its message is shown rather than lost.
   */
  const applyStructure = (operation: Record<string, unknown>, after?: () => void): void => {
    try {
      // Rows move under the filter; hiding the wrong cells after the edit is worse
      // than asking the user to filter again.
      setFilter(null);
      commit(current => runOperations(current, [operation]));
      after?.();
    } catch (error) {
      live.current.notify(error instanceof Error ? error.message : String(error));
    }
  };

  const insertRows = (above: boolean, count: number): void => {
    const at = above ? range.row1 : range.row2 + 1;
    applyStructure({ op: 'insert-rows', at, count }, () => {
      if (above) moveSelection(count, 0);
    });
  };

  const insertColumns = (left: boolean, count: number): void => {
    const at = columnName(left ? range.column1 : range.column2 + 1);
    applyStructure({ op: 'insert-columns', at, count }, () => {
      if (left) moveSelection(0, count);
    });
  };

  const deleteRows = (count: number): void => {
    const at = range.row1;
    const column = range.column1;
    applyStructure({ op: 'delete-rows', at, count }, () => {
      setSelection({ anchor: { row: at, column }, focus: { row: at, column } });
    });
  };

  const deleteColumns = (count: number): void => {
    const at = columnName(range.column1);
    const row = range.row1;
    const column = range.column1;
    applyStructure({ op: 'delete-columns', at, count }, () => {
      setSelection({ anchor: { row, column }, focus: { row, column } });
    });
  };

  const moveRows = (delta: 1 | -1): void => {
    const at = range.row1;
    const to = at + delta;
    const count = selectedRowCount;
    applyStructure({ op: 'move-rows', at, count, to }, () => moveSelection(to - at, 0));
  };

  const moveColumns = (delta: 1 | -1): void => {
    const at = range.column1;
    const to = at + delta;
    const count = selectedColumnCount;
    applyStructure({ op: 'move-columns', at: columnName(at), count, to: columnName(to) }, () => moveSelection(0, to - at));
  };

  const openContextMenuAtSelection = (): void => {
    const element = scrollRef.current;
    if (element === null) return;
    const rect = element.getBoundingClientRect();
    const offset = freezeColumn ? freezeWidth : 0;
    const pinned = freezeColumn && selection.focus.column === 0;
    // The scroll pane starts after a pinned column A, so its own left edge is
    // row-header-right + A. A pinned cell never subtracts the scroll offset.
    const columnLeft = pinned ? 0 : (widths.starts[selection.focus.column] ?? 0) - offset;
    setContextMenu({
      x: rect.left - offset + columnLeft - (pinned ? 0 : element.scrollLeft) + 12,
      y: rect.top + rowTop(selection.focus.row) - element.scrollTop + rowHeightAt(selection.focus.row),
    });
  };

  const onGridContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (workbook === null) return;
    // A menu action must not race an open cell editor: its blur would commit
    // the old draft over the edit the action just made.
    if (editing !== null) commitEdit(null);
    event.preventDefault();
    const cell = cellFromPoint(event.clientX, event.clientY);
    if (cell === null) return;
    const inside = cell.row >= range.row1 && cell.row <= range.row2 && cell.column >= range.column1 && cell.column <= range.column2;
    if (!inside) selectCell(cell.row, cell.column, false);
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const onRowHeaderContextMenu = (event: ReactMouseEvent<HTMLDivElement>, row: number): void => {
    if (workbook === null) return;
    if (editing !== null) commitEdit(null);
    event.preventDefault();
    const wholeRows = range.column1 === 0 && range.column2 === SHEET_LIMITS.maxColumns - 1;
    if (!wholeRows || row < range.row1 || row > range.row2) {
      setSelection({ anchor: { row, column: 0 }, focus: { row, column: SHEET_LIMITS.maxColumns - 1 } });
    }
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const onColumnHeaderContextMenu = (event: ReactMouseEvent<HTMLDivElement>, column: number): void => {
    if (workbook === null) return;
    if (editing !== null) commitEdit(null);
    event.preventDefault();
    const wholeColumns = range.row1 === 1 && range.row2 === SHEET_LIMITS.maxRows;
    if (!wholeColumns || column < range.column1 || column > range.column2) {
      setSelection({ anchor: { row: 1, column }, focus: { row: SHEET_LIMITS.maxRows, column } });
    }
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const onGridKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (editing !== null) return;
    if (findOpen && event.key === 'Escape') {
      event.preventDefault();
      closeFind();
      return;
    }
    if (workbook === null || sheet === undefined) return;
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      openContextMenuAtSelection();
      return;
    }
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === 's') {
      event.preventDefault();
      live.current.onSave();
      return;
    }
    if (modifier && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (modifier && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      redo();
      return;
    }
    if (modifier && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelection({ anchor: { row: 1, column: 0 }, focus: { row: SHEET_LIMITS.maxRows, column: SHEET_LIMITS.maxColumns - 1 } });
      return;
    }
    if (modifier && (event.key === '+' || event.key === '=')) {
      event.preventDefault();
      applyZoom(zoom * ZOOM_STEP);
      return;
    }
    if (modifier && (event.key === '-' || event.key === '_')) {
      event.preventDefault();
      applyZoom(zoom / ZOOM_STEP);
      return;
    }
    if (modifier && event.key === '0') {
      event.preventDefault();
      applyZoom(1);
      return;
    }
    if (modifier && (event.key.toLowerCase() === 'b' || event.key.toLowerCase() === 'i' || event.key.toLowerCase() === 'u')) {
      event.preventDefault();
      const key = event.key.toLowerCase() === 'b' ? 'bold' : event.key.toLowerCase() === 'i' ? 'italic' : 'underline';
      toggleFormat(key);
      return;
    }
    const extend = event.shiftKey;
    switch (event.key) {
      case 'ArrowUp': event.preventDefault(); moveFocus('up', extend); return;
      case 'ArrowDown': event.preventDefault(); moveFocus('down', extend); return;
      case 'ArrowLeft': event.preventDefault(); moveFocus('left', extend); return;
      case 'ArrowRight': event.preventDefault(); moveFocus('right', extend); return;
      case 'PageUp': event.preventDefault(); moveFocus('pageup', extend); return;
      case 'PageDown': event.preventDefault(); moveFocus('pagedown', extend); return;
      case 'Home':
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) {
          const corner = { row: 1, column: 0 };
          setSelection(extend ? { anchor: selection.anchor, focus: corner } : { anchor: corner, focus: corner });
          ensureVisible(corner);
        } else {
          moveFocus('home', extend);
        }
        return;
      case 'End': event.preventDefault(); moveFocus('end', extend); return;
      case 'Enter': {
        event.preventDefault();
        if (editable) beginEdit(selection.focus.row, selection.focus.column);
        return;
      }
      case 'Tab': {
        event.preventDefault();
        moveFocus(event.shiftKey ? 'left' : 'right', false);
        return;
      }
      case 'F2': {
        event.preventDefault();
        if (editable) beginEdit(selection.focus.row, selection.focus.column);
        return;
      }
      case 'Delete':
      case 'Backspace':
        event.preventDefault();
        if (editable) clearSelection();
        return;
      case 'Escape':
        event.preventDefault();
        setSelection({ anchor: selection.focus, focus: selection.focus });
        return;
      default:
        break;
    }
    if (editable && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      beginEdit(selection.focus.row, selection.focus.column, event.key);
    }
  };

  const cellFromPoint = (clientX: number, clientY: number): { row: number; column: number } | null => {
    const element = scrollRef.current;
    if (element === null) return null;
    const rect = element.getBoundingClientRect();
    const x = clientX - rect.left + element.scrollLeft + (freezeColumn ? freezeWidth : 0);
    const y = clientY - rect.top + element.scrollTop;
    if (x < 0 || y < 0 || y >= (rowStarts[SHEET_LIMITS.maxRows] ?? 0)) return null;
    const row = clamp(rowAt(y), 1, SHEET_LIMITS.maxRows);
    const column = columnAt(widths.starts, x);
    const merge = mergeCovering(row, column);
    if (merge !== undefined) return { row: merge.row1, column: merge.column1 };
    return { row, column };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button > 0) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.closest('input') !== null || target.closest('.art-sheet-resize') !== null)) return;
    const cell = cellFromPoint(event.clientX, event.clientY);
    if (cell === null) return;
    event.currentTarget.focus();
    setEditing(null);
    selectCell(cell.row, cell.column, event.shiftKey);
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dragging.current) return;
    const cell = cellFromPoint(event.clientX, event.clientY);
    if (cell === null) return;
    setSelection({ anchor: selection.anchor, focus: { row: cell.row, column: cell.column } });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    dragging.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  /**
   * The width that fits the column's widest displayed line. The estimate uses
   * the same character width as wrapped-row height, with room for bold text and
   * the cell padding.
   */
  const columnFitWidth = (column: number): number => {
    if (sheet === undefined) return SHEET_LIMITS.defaultColumnWidth;
    const results = evaluated?.results[sheet.name] ?? {};
    const last = Math.max(1, usedBounds(sheet).rows);
    let widest = 0;
    for (let row = 1; row <= last; row += 1) {
      if (mergeCovering(row, column) !== undefined) continue;
      const ref = formatCellRef(row, column);
      const cell = sheet.cells[ref];
      const display = results[ref]?.display ?? rawCellText(cell);
      if (display === '') continue;
      const size = cell?.style?.fontSize ?? SHEET_TEXT_METRICS.fontSize;
      const weight = cell?.style?.bold === true ? 1.05 : 1;
      const longest = display.split('\n').reduce((value, line) => Math.max(value, line.length), 0);
      const width = longest * SHEET_TEXT_METRICS.characterWidth * (size / SHEET_TEXT_METRICS.fontSize) * weight;
      if (width > widest) widest = width;
    }
    if (widest === 0) return SHEET_LIMITS.defaultColumnWidth;
    return clamp(Math.ceil(widest) + 16, SHEET_LIMITS.minColumnWidth, SHEET_LIMITS.maxColumnWidth);
  };

  /** Fit a column from its boundary, the double-click gesture Sheets uses. */
  const fitColumn = (column: number): void => {
    if (!editable) return;
    const targetSheet = activeSheet;
    const width = columnFitWidth(column);
    commit(current => setColumnWidthInWorkbook(current, targetSheet, column, width));
  };

  const beginColumnResize = (event: ReactPointerEvent<HTMLSpanElement>, column: number): void => {
    if (!editable || event.button > 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = storedWidth(sheet, column);
    const onMove = (moveEvent: PointerEvent): void => {
      const next = clamp(startWidth + (moveEvent.clientX - startX) / zoom, SHEET_LIMITS.minColumnWidth, SHEET_LIMITS.maxColumnWidth);
      setColumnDrag({ column, width: next });
    };
    const onUp = (upEvent: PointerEvent): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const next = clamp(startWidth + (upEvent.clientX - startX) / zoom, SHEET_LIMITS.minColumnWidth, SHEET_LIMITS.maxColumnWidth);
      setColumnDrag(null);
      const targetSheet = activeSheet;
      commit(current => setColumnWidthInWorkbook(current, targetSheet, column, next));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const displayedWidths = useMemo<Widths>(() => {
    if (columnDrag === null) return widths;
    const widthsCopy = widths.widths.slice();
    widthsCopy[columnDrag.column] = columnDrag.width * zoom;
    const starts: number[] = [];
    let total = 0;
    for (const width of widthsCopy) {
      starts.push(total);
      total += width;
    }
    starts.push(total);
    return { widths: widthsCopy, starts, total };
  }, [widths, columnDrag, zoom]);

  const displayWidths = displayedWidths;
  // The frozen first column leaves the scroll pane, so every body position and
  // hit test is measured from column B and the frozen layer renders column A.
  const bodyOffset = freezeColumn ? (displayedWidths.widths[0] ?? DEFAULT_COLUMN_WIDTH * zoom) : 0;
  const bodyViewportWidth = Math.max(120, viewport.width - bodyOffset);
  const firstBodyColumn = freezeColumn ? 1 : 0;

  const addSheet = (): void => {
    if (workbook === null || !editable) return;
    const name = nextSheetName(workbook);
    commit(current => addSheetToWorkbook(current, name));
    setActiveSheet(workbook.sheets.length);
  };

  const startRename = (index: number): void => {
    if (workbook === null || !editable) return;
    const target = workbook.sheets[index];
    if (target === undefined) return;
    setRenaming({ index, text: target.name });
  };

  const commitRename = (): void => {
    if (renaming === null || workbook === null) return;
    const name = renaming.text.trim();
    const index = renaming.index;
    setRenaming(null);
    if (name === '' || name === workbook.sheets[index]?.name) return;
    commit(current => renameSheetInWorkbook(current, index, name));
  };

  const deleteSheet = (): void => {
    if (workbook === null || workbook.sheets.length <= 1) return;
    const index = activeSheet;
    setConfirmDelete(false);
    commit(current => deleteSheetFromWorkbook(current, index));
    setActiveSheet(Math.max(0, index - 1));
  };

  const onScroll = (): void => {
    const element = scrollRef.current;
    if (element === null) return;
    setScroll({ top: element.scrollTop, left: element.scrollLeft });
  };

  const totals = useMemo(() => {
    if (sheet === undefined || evaluated === null) return { count: 0, numbers: 0, sum: 0, average: 0 };
    const results = evaluated.results[sheet.name] ?? {};
    let count = 0;
    let numbers = 0;
    let sum = 0;
    for (const ref of Object.keys(sheet.cells)) {
      const index = parseCellRef(ref);
      if (index === undefined) continue;
      if (index.row < range.row1 || index.row > range.row2) continue;
      if (index.column < range.column1 || index.column > range.column2) continue;
      const value = results[ref]?.value;
      if (value === null || value === undefined || value === '') continue;
      count += 1;
      if (typeof value === 'number' && results[ref]?.error === undefined) {
        numbers += 1;
        sum += value;
      }
    }
    return { count, numbers, sum, average: numbers === 0 ? 0 : sum / numbers };
  }, [sheet, evaluated, range, activeSheet]);

  const rowStart = Math.max(0, rowAt(scroll.top) - 2);
  const rowEnd = Math.min(SHEET_LIMITS.maxRows - 1, rowAt(scroll.top + viewport.height) + 1);
  const columnStart = Math.max(firstBodyColumn, columnAt(displayWidths.starts, scroll.left + bodyOffset) - 1);
  const columnEnd = Math.min(SHEET_LIMITS.maxColumns - 1, columnAt(displayWidths.starts, scroll.left + bodyOffset + bodyViewportWidth) + 1);
  const canvasWidth = Math.max(0, displayWidths.total - bodyOffset);
  const canvasHeight = rowStarts[SHEET_LIMITS.maxRows] ?? 0;
  const maxScrollLeft = Math.max(0, canvasWidth - bodyViewportWidth);
  const showHScroll = maxScrollLeft > 1;
  const hThumbWidth = showHScroll ? Math.max(40, (bodyViewportWidth * bodyViewportWidth) / canvasWidth) : 0;
  const hThumbLeft = showHScroll ? (Math.min(scroll.left, maxScrollLeft) / maxScrollLeft) * (bodyViewportWidth - hThumbWidth) : 0;

  useEffect(() => {
    const element = scrollRef.current;
    if (element !== null) element.scrollLeft = Math.min(element.scrollLeft, maxScrollLeft);
  }, [freezeColumn, maxScrollLeft, bodyViewportWidth]);

  const setHorizontalScroll = (left: number): void => {
    const element = scrollRef.current;
    if (element !== null) element.scrollLeft = clamp(left, 0, maxScrollLeft);
  };

  const onHScrollPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button > 0) return;
    event.preventDefault();
    const track = event.currentTarget;
    if (event.target === track) {
      const rect = track.getBoundingClientRect();
      const ratio = clamp((event.clientX - rect.left - hThumbWidth / 2) / Math.max(1, bodyViewportWidth - hThumbWidth), 0, 1);
      setHorizontalScroll(ratio * maxScrollLeft);
      return;
    }
    const startX = event.clientX;
    const startLeft = scroll.left;
    const rangePx = Math.max(1, bodyViewportWidth - hThumbWidth);
    const move = (moveEvent: PointerEvent): void => {
      setHorizontalScroll(startLeft + ((moveEvent.clientX - startX) / rangePx) * maxScrollLeft);
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const onFillPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button > 0 || !editable) return;
    event.preventDefault();
    event.stopPropagation();
    const anchor = selection.anchor;
    const start = range;
    let current = selection.focus;
    const move = (moveEvent: PointerEvent): void => {
      const cell = cellFromPoint(moveEvent.clientX, moveEvent.clientY);
      if (cell === null) return;
      if (cell.row === current.row && cell.column === current.column) return;
      current = cell;
      setSelection({ anchor, focus: cell });
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (current.row <= start.row2 && current.column <= start.column2) return;
      const target = rangeOf({ anchor, focus: current });
      const source = sheet?.cells[formatCellRef(anchor.row, anchor.column)];
      const targetSheet = activeSheet;
      commit(currentWorkbook => fillFromCell(currentWorkbook, targetSheet, target, source));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const bandColumn1 = Math.max(range.column1, firstBodyColumn);
  const frozenSelectedStyle: CSSProperties | null = range.row1 === 1 && bandColumn1 <= range.column2 ? {
    left: (displayWidths.starts[bandColumn1] ?? 0) - bodyOffset,
    top: 0,
    width: (displayWidths.starts[range.column2 + 1] ?? 0) - (displayWidths.starts[bandColumn1] ?? 0),
    height: rowHeightAt(1),
  } : null;
  const frozenActiveStyle: CSSProperties | null = selection.focus.row === 1 && selection.focus.column >= firstBodyColumn ? {
    left: (displayWidths.starts[selection.focus.column] ?? 0) - bodyOffset,
    top: 0,
    width: displayWidths.widths[selection.focus.column] ?? DEFAULT_COLUMN_WIDTH * zoom,
    height: rowHeightAt(1),
  } : null;
  const bodyColumn1 = Math.max(range.column1, firstBodyColumn);
  const selectedDisplayStyle: CSSProperties | null = bodyColumn1 <= range.column2 ? {
    left: (displayWidths.starts[bodyColumn1] ?? 0) - bodyOffset,
    top: rowTop(range.row1),
    width: (displayWidths.starts[range.column2 + 1] ?? 0) - (displayWidths.starts[bodyColumn1] ?? 0),
    height: rowTop(range.row2 + 1) - rowTop(range.row1),
  } : null;
  const activeDisplayStyle: CSSProperties | null = selection.focus.column >= firstBodyColumn ? {
    left: (displayWidths.starts[selection.focus.column] ?? 0) - bodyOffset,
    top: rowTop(selection.focus.row),
    width: displayWidths.widths[selection.focus.column] ?? DEFAULT_COLUMN_WIDTH * zoom,
    height: rowHeightAt(selection.focus.row),
  } : null;
  const showFrozenSelection = freezeColumn && range.column1 === 0;
  const frozenColumnSelectedStyle: CSSProperties | null = showFrozenSelection && range.row2 >= 2 ? {
    left: 0,
    width: bodyOffset,
    top: rowTop(Math.max(range.row1, 2)),
    height: rowTop(range.row2 + 1) - rowTop(Math.max(range.row1, 2)),
  } : null;
  const frozenColumnActiveStyle: CSSProperties | null = freezeColumn && selection.focus.column === 0 && selection.focus.row >= 2 ? {
    left: 0,
    width: bodyOffset,
    top: rowTop(selection.focus.row),
    height: rowHeightAt(selection.focus.row),
  } : null;

  const onFrozenPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button > 0) return;
    if (event.target instanceof HTMLElement && event.target.closest('input') !== null) return;
    event.preventDefault();
    event.stopPropagation();
    if (editing !== null) commitEdit(null);
    const rect = event.currentTarget.getBoundingClientRect();
    const columnAtPointer = (clientX: number): number => columnAt(displayWidths.starts, clientX - rect.left + bodyOffset);
    const column = columnAtPointer(event.clientX);
    const merge = mergeCovering(1, column);
    const target = positionOf(1, merge?.column1 ?? column);
    const anchor = event.shiftKey ? selection.anchor : target;
    setSelection({ anchor, focus: target });
    scrollRef.current?.focus();
    const move = (moveEvent: PointerEvent): void => {
      const next = columnAtPointer(moveEvent.clientX);
      const covered = mergeCovering(1, next);
      setSelection({ anchor, focus: positionOf(1, covered?.column1 ?? next) });
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const onFrozenDoubleClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (!editable) return;
    if (event.target instanceof HTMLElement && event.target.closest('input') !== null) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const column = columnAt(displayWidths.starts, event.clientX - rect.left + bodyOffset);
    const merge = mergeCovering(1, column);
    beginEdit(1, merge?.column1 ?? column);
  };
  const onFrozenContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (workbook === null) return;
    if (editing !== null) commitEdit(null);
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const column = columnAt(displayWidths.starts, event.clientX - rect.left + bodyOffset);
    const merge = mergeCovering(1, column);
    const target = { row: 1, column: merge?.column1 ?? column };
    setSelection({ anchor: target, focus: target });
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  /** The sheet row under a pointer in the frozen column, or null below the last row. */
  const frozenRowAt = (clientY: number): number | null => {
    const layer = frozenColumnRef.current;
    if (layer === null) return null;
    const y = clientY - layer.getBoundingClientRect().top;
    if (y < rowHeightAt(1)) return 1;
    const contentY = y + (scrollRef.current?.scrollTop ?? 0);
    if (contentY >= (rowStarts[SHEET_LIMITS.maxRows] ?? 0)) return null;
    return clamp(rowAt(contentY), 2, SHEET_LIMITS.maxRows);
  };
  const onFrozenColumnPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button > 0) return;
    if (event.target instanceof HTMLElement && event.target.closest('input') !== null) return;
    event.preventDefault();
    event.stopPropagation();
    if (editing !== null) commitEdit(null);
    const row = frozenRowAt(event.clientY);
    if (row === null) return;
    const target = positionOf(row, 0);
    const anchor = event.shiftKey ? selection.anchor : target;
    setSelection({ anchor, focus: target });
    scrollRef.current?.focus();
    const move = (moveEvent: PointerEvent): void => {
      const next = frozenRowAt(moveEvent.clientY);
      if (next !== null) setSelection({ anchor, focus: positionOf(next, 0) });
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const onFrozenColumnDoubleClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (!editable) return;
    if (event.target instanceof HTMLElement && event.target.closest('input') !== null) return;
    event.preventDefault();
    event.stopPropagation();
    const row = frozenRowAt(event.clientY);
    if (row !== null) beginEdit(row, 0);
  };
  const onFrozenColumnContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (workbook === null) return;
    if (editing !== null) commitEdit(null);
    event.preventDefault();
    event.stopPropagation();
    const row = frozenRowAt(event.clientY);
    if (row === null) return;
    const target = { row, column: 0 };
    setSelection({ anchor: target, focus: target });
    setContextMenu({ x: event.clientX, y: event.clientY });
  };


  const cellNode = (rowIndex: number, columnIndex: number, top: number, left?: number): ReactNode => {
    const ref = formatCellRef(rowIndex + 1, columnIndex);
    const merge = mergeCovering(rowIndex + 1, columnIndex);
    if (merge !== undefined && (merge.row1 !== rowIndex + 1 || merge.column1 !== columnIndex)) return null;
    const cell = sheet?.cells[ref];
    const result = sheet === undefined || evaluated === null ? undefined : evaluated.results[sheet.name]?.[ref];
    const display = result?.display ?? '';
    const style = cell?.style;
    const cellStyle: CSSProperties = {
      left: left ?? (displayWidths.starts[columnIndex] ?? 0) - bodyOffset,
      top,
      width: merge === undefined
        ? displayWidths.widths[columnIndex] ?? DEFAULT_COLUMN_WIDTH * zoom
        : (displayWidths.starts[merge.column2 + 1] ?? 0) - (displayWidths.starts[merge.column1] ?? 0),
      height: merge === undefined ? rowHeightAt(rowIndex + 1) : rowTop(merge.row2 + 1) - rowTop(merge.row1),
    };
    const fontScale = (style?.fontSize ?? SHEET_TEXT_METRICS.fontSize) / SHEET_TEXT_METRICS.fontSize;
    cellStyle.fontSize = String(SHEET_TEXT_METRICS.fontSize * fontScale * zoom) + 'px';
    cellStyle.lineHeight = String(SHEET_TEXT_METRICS.lineHeight * fontScale * zoom) + 'px';
    if (style?.wrap === true) {
      cellStyle.whiteSpace = 'pre-wrap';
      cellStyle.overflowWrap = 'anywhere';
    }
    // A merge taller than the viewport cannot centre its text: centred text
    // would sit hundreds of pixels below the visible top edge.
    if (merge !== undefined && merge.row2 > merge.row1) cellStyle.alignItems = 'flex-start';
    const textColor = panelTextColor(style);
    if (textColor !== undefined) cellStyle.color = textColor;
    if (style?.background !== undefined) cellStyle.background = style.background;
    if (style?.bold === true) cellStyle.fontWeight = 600;
    if (style?.italic === true) cellStyle.fontStyle = 'italic';
    if (style?.underline === true || style?.strike === true) cellStyle.textDecoration = (style.underline === true ? 'underline ' : '') + (style.strike === true ? 'line-through' : '');
    if (style?.align !== undefined) cellStyle.textAlign = style.align;
    else if (typeof result?.value === 'number') cellStyle.textAlign = 'right';
    return (
      <div
        className="art-sheet-cell"
        key={ref}
        style={cellStyle}
        role="gridcell"
        aria-rowindex={rowIndex + 1}
        aria-colindex={columnIndex + 1}
        data-cell={ref}
        data-match={matchRefs.has(ref) ? (ref === currentMatch ? 'current' : 'true') : undefined}
      >
        {display}
      </div>
    );
  };

  const frozenCells: ReactNode[] = [];
  for (let columnIndex = Math.max(firstBodyColumn, columnStart); columnIndex <= columnEnd; columnIndex += 1) {
    const node = cellNode(0, columnIndex, 0);
    if (node !== null) frozenCells.push(node);
  }
  const visibleCells: ReactNode[] = [];
  for (let rowIndex = Math.max(1, rowStart); rowIndex <= rowEnd; rowIndex += 1) {
    if (isRowHidden(rowIndex + 1)) continue;
    for (let columnIndex = columnStart; columnIndex <= columnEnd; columnIndex += 1) {
      const node = cellNode(rowIndex, columnIndex, rowTop(rowIndex + 1));
      if (node !== null) visibleCells.push(node);
    }
  }
  const frozenColumnCells: ReactNode[] = [];
  if (freezeColumn) {
    for (let rowIndex = Math.max(1, rowStart); rowIndex <= rowEnd; rowIndex += 1) {
      if (isRowHidden(rowIndex + 1)) continue;
      const node = cellNode(rowIndex, 0, rowTop(rowIndex + 1), 0);
      if (node !== null) frozenColumnCells.push(node);
    }
  }

  const columnHeaders = [];
  for (let columnIndex = columnStart; columnIndex <= columnEnd; columnIndex += 1) {
    const active = columnIndex >= range.column1 && columnIndex <= range.column2;
    columnHeaders.push(
      <div className="art-sheet-colhead" key={columnIndex} data-active={active ? 'true' : undefined} style={{ left: (displayWidths.starts[columnIndex] ?? 0) - bodyOffset, width: displayWidths.widths[columnIndex] ?? DEFAULT_COLUMN_WIDTH * zoom }} onContextMenu={(event) => onColumnHeaderContextMenu(event, columnIndex)}>
        <button type="button" className="art-sheet-headbutton" aria-label={t('sheet.selectColumn', { name: columnName(columnIndex) })} onClick={() => setSelection({ anchor: { row: 1, column: columnIndex }, focus: { row: SHEET_LIMITS.maxRows, column: columnIndex } })}>{columnName(columnIndex)}</button>
        {editable ? (
          <span
            className="art-sheet-resize"
            role="separator"
            aria-orientation="vertical"
            title={t('sheet.fitColumn')}
            onPointerDown={(event) => beginColumnResize(event, columnIndex)}
            onDoubleClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              fitColumn(columnIndex);
            }}
          />
        ) : null}
      </div>,
    );
  }

  const rowHeaders = [];
  for (let rowIndex = Math.max(1, rowStart); rowIndex <= rowEnd; rowIndex += 1) {
    if (isRowHidden(rowIndex + 1)) continue;
    const active = rowIndex + 1 >= range.row1 && rowIndex + 1 <= range.row2;
    rowHeaders.push(
      <div className="art-sheet-rowhead" key={rowIndex} data-active={active ? 'true' : undefined} style={{ top: rowTop(rowIndex + 1), height: rowHeightAt(rowIndex + 1) }} onContextMenu={(event) => onRowHeaderContextMenu(event, rowIndex + 1)}>
        <button type="button" className="art-sheet-headbutton" aria-label={t('sheet.selectRow', { row: rowIndex + 1 })} onClick={() => setSelection({ anchor: { row: rowIndex + 1, column: 0 }, focus: { row: rowIndex + 1, column: SHEET_LIMITS.maxColumns - 1 } })}>{rowIndex + 1}</button>
      </div>,
    );
  }

  const selectedRowCount = range.row2 - range.row1 + 1;
  const selectedColumnCount = range.column2 - range.column1 + 1;
  const rowWord = t(selectedRowCount === 1 ? 'sheet.row' : 'sheet.rows');
  const columnWord = t(selectedColumnCount === 1 ? 'sheet.column' : 'sheet.columns');
  const contextEntries: MenuEntry[] = [];
  if (contextMenu !== null) {
    if (!editable) {
      contextEntries.push({ id: 'copy', label: t('sheet.copy') });
    } else {
      contextEntries.push(
        { id: 'cut', label: t('sheet.cut') },
        { id: 'copy', label: t('sheet.copy') },
        { id: 'paste', label: t('sheet.paste') },
        { type: 'separator', id: 'context-clipboard' },
        { id: 'insert-rows-above', label: t('sheet.insertRowsAbove', { count: selectedRowCount, rows: rowWord }) },
        { id: 'insert-rows-below', label: t('sheet.insertRowsBelow', { count: selectedRowCount, rows: rowWord }), disabled: range.row2 >= SHEET_LIMITS.maxRows },
        { id: 'insert-columns-left', label: t('sheet.insertColumnsLeft', { count: selectedColumnCount, columns: columnWord }) },
        { id: 'insert-columns-right', label: t('sheet.insertColumnsRight', { count: selectedColumnCount, columns: columnWord }), disabled: range.column2 >= SHEET_LIMITS.maxColumns - 1 },
        { type: 'separator', id: 'context-structure' },
        { id: 'delete-rows', label: t('sheet.deleteRows', { count: selectedRowCount, rows: rowWord }) },
        { id: 'delete-columns', label: t('sheet.deleteColumns', { count: selectedColumnCount, columns: columnWord }) },
        { id: 'clear-contents', label: t('sheet.clearContents') },
        { id: 'move-rows-up', label: t('sheet.moveRowsUp', { count: selectedRowCount, rows: rowWord }), disabled: range.row1 <= 1 },
        { id: 'move-rows-down', label: t('sheet.moveRowsDown', { count: selectedRowCount, rows: rowWord }), disabled: range.row2 >= SHEET_LIMITS.maxRows },
        { id: 'move-columns-left', label: t('sheet.moveColumnsLeft', { count: selectedColumnCount, columns: columnWord }), disabled: range.column1 <= 0 },
        { id: 'move-columns-right', label: t('sheet.moveColumnsRight', { count: selectedColumnCount, columns: columnWord }), disabled: range.column2 >= SHEET_LIMITS.maxColumns - 1 },
      );
      if (canMerge || canUnmerge) {
        contextEntries.push({ type: 'separator', id: 'context-merge' });
        if (canMerge) contextEntries.push({ id: 'merge', label: t('sheet.merge') });
        if (canUnmerge) contextEntries.push({ id: 'unmerge', label: t('sheet.unmerge') });
      }
    }
  }

  const runContextAction = (id: string): void => {
    setContextMenu(null);
    switch (id) {
      case 'cut': void cutToClipboard(); return;
      case 'copy': void copyToClipboard(); return;
      case 'paste': void pasteFromClipboard(); return;
      case 'insert-rows-above': insertRows(true, selectedRowCount); return;
      case 'insert-rows-below': insertRows(false, selectedRowCount); return;
      case 'insert-columns-left': insertColumns(true, selectedColumnCount); return;
      case 'insert-columns-right': insertColumns(false, selectedColumnCount); return;
      case 'delete-rows': deleteRows(selectedRowCount); return;
      case 'delete-columns': deleteColumns(selectedColumnCount); return;
      case 'clear-contents': clearSelection(); return;
      case 'move-rows-up': moveRows(-1); return;
      case 'move-rows-down': moveRows(1); return;
      case 'move-columns-left': moveColumns(-1); return;
      case 'move-columns-right': moveColumns(1); return;
      case 'merge': mergeSelection(); return;
      case 'unmerge': unmergeSelection(); return;
      default: return;
    }
  };

  const numberEntries: MenuEntry[] = NUMBER_FORMATS.map((format) => ({ id: format, label: t(FORMAT_LABELS[format]) }));
  const insertEntries: MenuEntry[] = [
    { id: 'rows-above', label: t('sheet.insertRowsAbove', { count: selectedRowCount, rows: rowWord }), disabled: !editable },
    { id: 'rows-below', label: t('sheet.insertRowsBelow', { count: selectedRowCount, rows: rowWord }), disabled: !editable || range.row2 >= SHEET_LIMITS.maxRows },
    { id: 'columns-left', label: t('sheet.insertColumnsLeft', { count: selectedColumnCount, columns: columnWord }), disabled: !editable },
    { id: 'columns-right', label: t('sheet.insertColumnsRight', { count: selectedColumnCount, columns: columnWord }), disabled: !editable || range.column2 >= SHEET_LIMITS.maxColumns - 1 },
  ];
  const deleteEntries: MenuEntry[] = [
    { id: 'rows', label: t('sheet.deleteRows', { count: selectedRowCount, rows: rowWord }), disabled: !editable },
    { id: 'columns', label: t('sheet.deleteColumns', { count: selectedColumnCount, columns: columnWord }), disabled: !editable },
  ];
  const runInsert = (id: string): void => {
    setCommandMenu(null);
    if (id === 'rows-above') insertRows(true, selectedRowCount);
    else if (id === 'rows-below') insertRows(false, selectedRowCount);
    else if (id === 'columns-left') insertColumns(true, selectedColumnCount);
    else if (id === 'columns-right') insertColumns(false, selectedColumnCount);
  };
  const runDelete = (id: string): void => {
    setCommandMenu(null);
    if (id === 'rows') deleteRows(selectedRowCount);
    else if (id === 'columns') deleteColumns(selectedColumnCount);
  };
  const fontSizeEntries: MenuEntry[] = [
    ...FONT_SIZES.map((size): MenuEntry => ({
      id: 'size-' + String(size),
      label: ((activeStyle?.fontSize ?? SHEET_TEXT_METRICS.fontSize) === size ? '✓ ' : '') + String(size),
      disabled: !editable,
    })),
    { type: 'separator', id: 'size-gap' },
    { id: 'size-default', label: (activeStyle?.fontSize === undefined ? '✓ ' : '') + t('sheet.fontSizeDefault'), disabled: !editable },
  ];
  const runFontSize = (id: string): void => {
    setCommandMenu(null);
    if (id === 'size-default') {
      applyPatch({ fontSize: null });
      return;
    }
    const size = Number(id.slice(5));
    if (Number.isFinite(size)) applyPatch({ fontSize: size });
  };
  const canSort = editable && sortRows() !== null;
  const filterValue = filter !== null && filter.column === selection.focus.column ? filter.value : '';
  const dataEntries: MenuEntry[] = [
    { type: 'label', id: 'data-sort', text: t('sheet.sort') },
    { id: 'sort-asc', label: t('sheet.sortAsc'), disabled: !canSort },
    { id: 'sort-desc', label: t('sheet.sortDesc'), disabled: !canSort },
    { type: 'separator', id: 'data-filter-gap' },
    { type: 'label', id: 'data-filter', text: t('sheet.filterColumn', { column: columnName(selection.focus.column) }) },
    { id: 'filter-all', label: (filter === null ? '✓ ' : '') + t('sheet.filterAll') },
    ...filterChoices.map((value, index): MenuEntry => ({
      id: 'filter-' + String(index),
      label: (filterValue === value ? '✓ ' : '') + value,
    })),
    { type: 'separator', id: 'data-freeze-gap' },
    { id: 'freeze-column', label: (freezeColumn ? '✓ ' : '') + t('sheet.freezeFirstColumn') },
  ];
  const runDataEntry = (id: string): boolean => {
    if (id === 'sort-asc' || id === 'sort-desc') {
      setCommandMenu(null);
      sortData(id === 'sort-desc');
      return true;
    }
    if (id === 'filter-all') {
      applyFilter(null);
      return true;
    }
    if (id === 'freeze-column') {
      setCommandMenu(null);
      setFreezeColumn(value => !value);
      return true;
    }
    if (id.startsWith('filter-')) {
      const value = filterChoices[Number(id.slice(7))];
      if (value !== undefined) applyFilter({ column: selection.focus.column, value });
      return true;
    }
    return false;
  };
  const moreEntries: MenuEntry[] = [
    { type: 'label', id: 'more-clipboard', text: t('sheet.clipboard') },
    { id: 'cut', label: t('sheet.cut'), disabled: !editable },
    { id: 'copy', label: t('sheet.copy') },
    { id: 'paste', label: t('sheet.paste'), disabled: !editable },
    { type: 'separator', id: 'more-alignment-gap' },
    { type: 'label', id: 'more-alignment', text: t('sheet.alignment') },
    { id: 'align-left', label: t('sheet.alignLeft'), disabled: !editable },
    { id: 'align-center', label: t('sheet.alignCenter'), disabled: !editable },
    { id: 'align-right', label: t('sheet.alignRight'), disabled: !editable },
    { id: 'wrap', label: t('sheet.wrap'), disabled: !editable },
    { type: 'separator', id: 'more-number-gap' },
    { type: 'label', id: 'more-number', text: t('sheet.numberFormat') },
    ...NUMBER_FORMATS.map((format): MenuEntry => ({
      id: 'format-' + format,
      label: ((activeStyle?.numberFormat ?? 'general') === format ? '✓ ' : '') + t(FORMAT_LABELS[format]),
      disabled: !editable,
    })),
    { type: 'separator', id: 'more-cells-gap' },
    { type: 'label', id: 'more-cells', text: t('sheet.cells') },
    { id: 'merge', label: t('sheet.merge'), disabled: !canMerge },
    { id: 'unmerge', label: t('sheet.unmerge'), disabled: !canUnmerge },
    { id: 'insert-rows-above', label: t('sheet.insertRowsAbove', { count: selectedRowCount, rows: rowWord }), disabled: !editable },
    { id: 'insert-rows-below', label: t('sheet.insertRowsBelow', { count: selectedRowCount, rows: rowWord }), disabled: !editable || range.row2 >= SHEET_LIMITS.maxRows },
    { id: 'insert-columns-left', label: t('sheet.insertColumnsLeft', { count: selectedColumnCount, columns: columnWord }), disabled: !editable },
    { id: 'insert-columns-right', label: t('sheet.insertColumnsRight', { count: selectedColumnCount, columns: columnWord }), disabled: !editable || range.column2 >= SHEET_LIMITS.maxColumns - 1 },
    { id: 'delete-rows', label: t('sheet.deleteRows', { count: selectedRowCount, rows: rowWord }), disabled: !editable },
    { id: 'delete-columns', label: t('sheet.deleteColumns', { count: selectedColumnCount, columns: columnWord }), disabled: !editable },
    { id: 'clear-contents', label: t('sheet.clearContents'), disabled: !editable },
    { id: 'clear-formatting', label: t('sheet.clearFormatting'), disabled: !editable },
    { type: 'separator', id: 'more-data-gap' },
    { type: 'label', id: 'more-data', text: t('sheet.data') },
    ...dataEntries,
    { type: 'separator', id: 'more-find-gap' },
    { id: 'find', label: t('sheet.find') },
  ];
  const runMore = (id: string): void => {
    setCommandMenu(null);
    if (id.startsWith('size-')) {
      runFontSize(id);
      return;
    }
    if (runDataEntry(id)) return;
    if (id.startsWith('format-')) {
      const format = id.slice(7);
      if (isNumberFormat(format)) applyPatch({ numberFormat: format === 'general' ? null : format });
      return;
    }
    switch (id) {
      case 'cut': void cutToClipboard(); return;
      case 'copy': void copyToClipboard(); return;
      case 'paste': void pasteFromClipboard(); return;
      case 'align-left': applyPatch({ align: 'left' }); return;
      case 'align-center': applyPatch({ align: 'center' }); return;
      case 'align-right': applyPatch({ align: 'right' }); return;
      case 'wrap': applyPatch({ wrap: activeStyle?.wrap === true ? null : true }); return;
      case 'merge': mergeSelection(); return;
      case 'unmerge': unmergeSelection(); return;
      case 'insert-rows-above': insertRows(true, selectedRowCount); return;
      case 'insert-rows-below': insertRows(false, selectedRowCount); return;
      case 'insert-columns-left': insertColumns(true, selectedColumnCount); return;
      case 'insert-columns-right': insertColumns(false, selectedColumnCount); return;
      case 'delete-rows': deleteRows(selectedRowCount); return;
      case 'delete-columns': deleteColumns(selectedColumnCount); return;
      case 'clear-contents': clearSelection(); return;
      case 'clear-formatting': clearFormatting(); return;
      case 'find': openFind(false); return;
      default: return;
    }
  };
  const sheetEntries: MenuEntry[] = [
    { id: 'rename', label: t('sheet.renameSheet') },
    { id: 'delete', label: t('sheet.deleteSheet'), danger: true, disabled: workbook === null || workbook.sheets.length <= 1 },
  ];
  const editingStyle = editing === null ? undefined : sheet?.cells[formatCellRef(editing.row, editing.column)]?.style;
  const findCountText = findQuery === ''
    ? ''
    : matches.length === 0
      ? t('sheet.findNoMatch')
      : t('sheet.findMatchOf', { index: Math.max(1, currentMatchIndex + 1), count: matches.length });

  const editorInput = (top: number, left?: number): ReactNode => {
    if (editing === null) return null;
    const editingScale = (editingStyle?.fontSize ?? SHEET_TEXT_METRICS.fontSize) / SHEET_TEXT_METRICS.fontSize;
    return (
      <input
        ref={editingRef}
        className="art-sheet-cell-input"
        aria-label={t('sheet.editCell', { ref: formatCellRef(editing.row, editing.column) })}
        style={{
          left: left ?? (displayWidths.starts[editing.column] ?? 0) - bodyOffset,
          top,
          width: displayWidths.widths[editing.column] ?? DEFAULT_COLUMN_WIDTH * zoom,
          height: rowHeightAt(editing.row),
          fontSize: String(SHEET_TEXT_METRICS.fontSize * editingScale * zoom) + 'px',
          fontWeight: editingStyle?.bold === true ? 600 : undefined,
          fontStyle: editingStyle?.italic === true ? 'italic' : undefined,
          background: editingStyle?.background,
          color: panelTextColor(editingStyle),
        }}
        value={editing.draft}
        spellCheck={false}
        onChange={(event) => setEditing({ ...editing, draft: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commitEdit(event.shiftKey ? 'up' : 'down');
          } else if (event.key === 'Tab') {
            event.preventDefault();
            commitEdit(event.shiftKey ? 'left' : 'right');
          } else if (event.key === 'Escape') {
            event.preventDefault();
            cancelEdit();
          }
        }}
        onBlur={() => {
          if (editing !== null) commitEdit(null);
        }}
      />
    );
  };

  return (
    <div
      className="art-sheet-editor"
      style={tokenStyle}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && findOpen && !(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
          closeFind();
          return;
        }
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === 'f') {
          event.preventDefault();
          openFind(false);
        } else if (key === 'h' && editable) {
          event.preventDefault();
          openFind(true);
        }
      }}
    >
      <div className="art-sheet-toolbar" role="toolbar" aria-label={t('sheet.toolbar')}>
        <div className="art-sheet-formula">
          <span className="art-sheet-ref" title={t('sheet.selection')}>{selectedText}</span>
          <input
            className="art-sheet-formula-input"
            aria-label={t('sheet.formulaBar')}
            value={editing === null ? barDraft : editing.draft}
            readOnly={!editable}
            spellCheck={false}
            onChange={(event) => {
              if (!editable) return;
              if (editing === null) {
                setEditing({ row: selection.focus.row, column: selection.focus.column, draft: event.target.value, initial: barDraft });
              } else {
                setEditing({ ...editing, draft: event.target.value });
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitEdit('down');
              } else if (event.key === 'Escape') {
                event.preventDefault();
                cancelEdit();
              } else if (event.key === 'Tab') {
                event.preventDefault();
                commitEdit('right');
              }
            }}
            onBlur={() => {
              if (editing !== null) commitEdit(null);
            }}
          />
          <div
            className="art-sheet-ask"
            ref={askRef}
            onKeyDown={(event) => {
              if (!askOpen || event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              closeAsk(true);
            }}
          >
            <Button
              ref={askButtonRef}
              size="sm"
              variant="outline"
              className="art-sheet-ask-button"
              icon={<IconSparkleRegular size={14} />}
              aria-label={t('sheet.askAgent')}
              aria-haspopup="dialog"
              aria-expanded={askOpen}
              onClick={() => setAskOpen(open => !open)}
            >
              <span className="art-sheet-ask-label">{t('sheet.askAgent')}</span>
            </Button>
            {askOpen ? (
              <div
                className="art-sheet-ask-popover"
                ref={askPopoverRef}
                role="dialog"
                aria-label={t('sheet.askTitle')}
              >
                <div className="art-sheet-ask-head">
                  <span className="art-sheet-ask-ref">{selectedText}</span>
                  <Button size="sm" variant="ghost" className="art-sheet-ask-close" aria-label={t('tab.dismiss')} onClick={() => closeAsk(true)}><IconCloseOutlineRegular size={14} /></Button>
                </div>
                <pre className="art-sheet-ask-quote">{liveQuote === '' ? t('sheet.askEmpty') : liveQuote}</pre>
                <p className="art-sheet-ask-hint">{t('sheet.askHint')}</p>
                <div className="art-sheet-ask-actions">
                  <Button size="sm" variant="outline" icon={<IconCopyOutlineRegular size={14} />} onClick={() => void copyQuote()}>{t('sheet.copyQuote')}</Button>
                  <Button size="sm" variant="primary" icon={<IconSparkleRegular size={14} />} onClick={() => { live.current.onAskAgent(liveQuote); setAskOpen(false); }}>{t('sheet.askAdd')}</Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
        <div className="art-sheet-commandbar" ref={commandBarRef}>
          <div className="art-sheet-cmd-block" data-cmd="history">
            <div className="art-sheet-cmd-group">
              <CommandButton label={t('sheet.undo')} disabled={!editable || !canUndo} onClick={undo}><IconUndo size={16} /></CommandButton>
              <CommandButton label={t('sheet.redo')} disabled={!editable || !canRedo} onClick={redo}><IconRedo size={16} /></CommandButton>
            </div>
          </div>
          <div className="art-sheet-cmd-block" data-cmd="clipboard">
            <span className="art-sheet-cmd-divider" aria-hidden="true" />
            <div className="art-sheet-cmd-group">
              <CommandButton label={t('sheet.cut')} disabled={!editable} onClick={() => void cutToClipboard()}><CutGlyph /></CommandButton>
              <CommandButton label={t('sheet.copy')} onClick={() => void copyToClipboard()}><CopyGlyph /></CommandButton>
              <CommandButton label={t('sheet.paste')} disabled={!editable} onClick={() => void pasteFromClipboard()}><PasteGlyph /></CommandButton>
            </div>
          </div>
          <div className="art-sheet-cmd-block" data-cmd="font">
            <span className="art-sheet-cmd-divider" aria-hidden="true" />
            <div className="art-sheet-cmd-group">
              <CommandButton text label={t('sheet.bold')} pressed={activePressed('bold')} disabled={!editable} onClick={() => toggleFormat('bold')}><span style={{ fontWeight: 700 }}>B</span></CommandButton>
              <CommandButton text label={t('sheet.italic')} pressed={activePressed('italic')} disabled={!editable} onClick={() => toggleFormat('italic')}><span style={{ fontStyle: 'italic', fontFamily: 'serif' }}>I</span></CommandButton>
              <CommandButton text label={t('sheet.underline')} pressed={activePressed('underline')} disabled={!editable} onClick={() => toggleFormat('underline')}><span style={{ textDecoration: 'underline' }}>U</span></CommandButton>
              <CommandButton text label={t('sheet.strike')} pressed={activePressed('strike')} disabled={!editable} onClick={() => toggleFormat('strike')}><span style={{ textDecoration: 'line-through' }}>S</span></CommandButton>
              <label className="art-sheet-color" title={t('sheet.textColor')}>
                <input type="color" aria-label={t('sheet.textColor')} value={activeStyle?.color ?? '#1f2933'} disabled={!editable} onChange={(event) => applyPatch({ color: event.target.value })} />
                <span className="art-sheet-color-swatch art-sheet-color-letter" style={{ color: activeStyle?.color, background: activeStyle?.color === undefined ? undefined : readableTextColor(activeStyle.color) }} aria-hidden="true">A</span>
              </label>
              <label className="art-sheet-color" title={t('sheet.fillColor')}>
                <input type="color" aria-label={t('sheet.fillColor')} value={activeStyle?.background ?? '#ffffff'} disabled={!editable} onChange={(event) => applyPatch({ background: event.target.value })} />
                <span className="art-sheet-color-swatch" style={{ background: activeStyle?.background ?? 'transparent' }} aria-hidden="true" />
              </label>
              <Menu
                open={commandMenu === 'fontSize'}
                onClose={() => setCommandMenu(null)}
                items={fontSizeEntries}
                onSelect={runFontSize}
                align="start"
                portal
                autoFocus
                anchor={<Button size="sm" variant="ghost" className="art-sheet-tool art-sheet-size" aria-label={t('sheet.fontSize')} aria-haspopup="menu" aria-expanded={commandMenu === 'fontSize'} disabled={!editable} onClick={() => setCommandMenu(commandMenu === 'fontSize' ? null : 'fontSize')}>{String(activeStyle?.fontSize ?? SHEET_TEXT_METRICS.fontSize)}</Button>}
              />
            </div>
          </div>
          <div className="art-sheet-cmd-block" data-cmd="alignment">
            <span className="art-sheet-cmd-divider" aria-hidden="true" />
            <div className="art-sheet-cmd-group">
              <CommandButton label={t('sheet.alignLeft')} pressed={activeStyle?.align === 'left'} disabled={!editable} onClick={() => applyPatch({ align: 'left' })}><AlignGlyph align="left" /></CommandButton>
              <CommandButton label={t('sheet.alignCenter')} pressed={activeStyle?.align === 'center'} disabled={!editable} onClick={() => applyPatch({ align: 'center' })}><AlignGlyph align="center" /></CommandButton>
              <CommandButton label={t('sheet.alignRight')} pressed={activeStyle?.align === 'right'} disabled={!editable} onClick={() => applyPatch({ align: 'right' })}><AlignGlyph align="right" /></CommandButton>
              <CommandButton label={t('sheet.wrap')} pressed={activeStyle?.wrap === true} disabled={!editable} onClick={() => applyPatch({ wrap: activeStyle?.wrap === true ? null : true })}><WrapGlyph /></CommandButton>
            </div>
          </div>
          <div className="art-sheet-cmd-block" data-cmd="number">
            <span className="art-sheet-cmd-divider" aria-hidden="true" />
            <div className="art-sheet-cmd-group">
              <Menu
                open={commandMenu === 'number'}
                onClose={() => setCommandMenu(null)}
                items={numberEntries}
                onSelect={(entry) => {
                  setCommandMenu(null);
                  if (isNumberFormat(entry)) applyPatch({ numberFormat: entry === 'general' ? null : entry });
                }}
                align="start"
                portal
                autoFocus
                anchor={<Button size="sm" variant="ghost" className="art-sheet-tool art-sheet-format-label" aria-label={t('sheet.numberFormat')} aria-haspopup="menu" aria-expanded={commandMenu === 'number'} disabled={!editable} onClick={() => setCommandMenu(commandMenu === 'number' ? null : 'number')}>{t(FORMAT_LABELS[activeStyle?.numberFormat ?? 'general'])}</Button>}
              />
            </div>
          </div>
          <div className="art-sheet-cmd-block" data-cmd="cells">
            <span className="art-sheet-cmd-divider" aria-hidden="true" />
            <div className="art-sheet-cmd-group">
              <CommandButton label={t('sheet.merge')} disabled={!canMerge} onClick={mergeSelection}><MergeGlyph reverse={false} /></CommandButton>
              <CommandButton label={t('sheet.unmerge')} disabled={!canUnmerge} onClick={unmergeSelection}><MergeGlyph reverse /></CommandButton>
              <Menu
                open={commandMenu === 'insert'}
                onClose={() => setCommandMenu(null)}
                items={insertEntries}
                onSelect={runInsert}
                align="start"
                portal
                autoFocus
                anchor={<Button size="sm" variant="ghost" className="art-sheet-tool" aria-label={t('sheet.insertCells')} aria-haspopup="menu" aria-expanded={commandMenu === 'insert'} disabled={!editable} onClick={() => setCommandMenu(commandMenu === 'insert' ? null : 'insert')}><IconPlusOutlineRegular size={16} /></Button>}
              />
              <Menu
                open={commandMenu === 'delete'}
                onClose={() => setCommandMenu(null)}
                items={deleteEntries}
                onSelect={runDelete}
                align="start"
                portal
                autoFocus
                anchor={<Button size="sm" variant="ghost" className="art-sheet-tool" aria-label={t('sheet.deleteCells')} aria-haspopup="menu" aria-expanded={commandMenu === 'delete'} disabled={!editable} onClick={() => setCommandMenu(commandMenu === 'delete' ? null : 'delete')}><IconTrashOutlineRegular size={16} /></Button>}
              />
              <CommandButton label={t('sheet.clearFormatting')} disabled={!editable} onClick={clearFormatting}><IconCloseOutlineRegular size={14} /></CommandButton>
            </div>
          </div>
          <div className="art-sheet-cmd-block" data-cmd="data">
            <span className="art-sheet-cmd-divider" aria-hidden="true" />
            <div className="art-sheet-cmd-group">
              <Menu
                open={commandMenu === 'data'}
                onClose={() => setCommandMenu(null)}
                items={dataEntries}
                onSelect={runDataEntry}
                align="start"
                portal
                autoFocus
                anchor={<Button size="sm" variant="ghost" className="art-sheet-tool" aria-label={t('sheet.data')} aria-haspopup="menu" aria-expanded={commandMenu === 'data'} onClick={() => setCommandMenu(commandMenu === 'data' ? null : 'data')}><DataGlyph /></Button>}
              />
            </div>
          </div>
          <div className="art-sheet-cmd-block" data-cmd="find">
            <span className="art-sheet-cmd-divider" aria-hidden="true" />
            <div className="art-sheet-cmd-group">
              <CommandButton label={t('sheet.find')} expanded={findOpen} disabled={workbook === null} onClick={() => (findOpen ? closeFind() : openFind(false))}><IconSearchOutlineRegular size={16} /></CommandButton>
            </div>
          </div>
          <Menu
            open={commandMenu === 'more'}
            onClose={() => setCommandMenu(null)}
            items={moreEntries}
            onSelect={runMore}
            align="start"
            portal
            autoFocus
            listClassName="art-sheet-cmd-more-menu"
            anchor={<Button ref={moreButtonRef} size="sm" variant="ghost" className="art-sheet-tool art-sheet-cmd-more" aria-label={t('sheet.moreTools')} aria-haspopup="menu" aria-expanded={commandMenu === 'more'} onClick={() => setCommandMenu(commandMenu === 'more' ? null : 'more')}><IconEllipsisOutlineRegular size={16} /></Button>}
          />
        </div>
      </div>
      {error !== null ? (
        <div className="art-sheet-error" role="alert">
          <p>{t('sheet.invalid')}</p>
          <p className="art-sheet-error-detail">{error}</p>
        </div>
      ) : null}
      <div className="art-sheet-gridwrap" ref={viewportRef}>
        <div className="art-sheet-corner" aria-hidden="true" />
        <div className="art-sheet-colheads" aria-hidden="true">
          {freezeColumn ? (
            <div
              className="art-sheet-colhead art-sheet-frozencolhead"
              data-active={range.column1 === 0 ? 'true' : undefined}
              style={{ left: 0, width: bodyOffset }}
              onContextMenu={(event) => onColumnHeaderContextMenu(event, 0)}
            >
              <button type="button" className="art-sheet-headbutton" aria-label={t('sheet.selectColumn', { name: columnName(0) })} onClick={() => setSelection({ anchor: { row: 1, column: 0 }, focus: { row: SHEET_LIMITS.maxRows, column: 0 } })}>{columnName(0)}</button>
              {editable ? (
                <span
                  className="art-sheet-resize"
                  role="separator"
                  aria-orientation="vertical"
                  title={t('sheet.fitColumn')}
                  onPointerDown={(event) => beginColumnResize(event, 0)}
                  onDoubleClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    fitColumn(0);
                  }}
                />
              ) : null}
            </div>
          ) : null}
          <div className="art-sheet-colheads-window" style={{ left: bodyOffset }}>
            <div className="art-sheet-colheads-inner" style={{ width: canvasWidth, transform: 'translateX(' + String(-scroll.left) + 'px)' }}>
              {columnHeaders}
            </div>
          </div>
        </div>
        <div className="art-sheet-rowheads" aria-hidden="true">
          <div className="art-sheet-rowheads-inner" style={{ height: canvasHeight, transform: 'translateY(' + String(-scroll.top) + 'px)' }}>
            {rowHeaders}
          </div>
          <div className="art-sheet-rowhead art-sheet-frozen-rowhead" data-active={range.row1 === 1 ? 'true' : undefined} style={{ top: 0, height: rowHeightAt(1) }} onContextMenu={(event) => onRowHeaderContextMenu(event, 1)}>
            <button type="button" className="art-sheet-headbutton" aria-label={t('sheet.selectRow', { row: 1 })} onClick={() => setSelection({ anchor: { row: 1, column: 0 }, focus: { row: 1, column: SHEET_LIMITS.maxColumns - 1 } })}>1</button>
          </div>
        </div>
        <div
          className="art-sheet-scroll"
          ref={scrollRef}
          style={{ left: ROW_HEADER_WIDTH + bodyOffset }}
          role="grid"
          tabIndex={0}
          aria-label={options.label}
          aria-rowcount={SHEET_LIMITS.maxRows}
          aria-colcount={SHEET_LIMITS.maxColumns}
          onScroll={onScroll}
          onKeyDown={onGridKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onContextMenu={onGridContextMenu}
          onDoubleClick={(event) => {
            const cell = cellFromPoint(event.clientX, event.clientY);
            if (cell !== null && editable) beginEdit(cell.row, cell.column);
          }}
          onCopy={onCopy}
          onCut={onCut}
          onPaste={onPaste}
        >
          <div className="art-sheet-canvas" style={{ width: canvasWidth, height: canvasHeight }}>
            <div
              className="art-sheet-frozenrow"
              style={{ height: rowHeightAt(1), width: canvasWidth }}
              onPointerDown={onFrozenPointerDown}
              onDoubleClick={onFrozenDoubleClick}
              onContextMenu={onFrozenContextMenu}
            >
              {frozenCells}
              {frozenSelectedStyle === null ? null : <div className="art-sheet-selected" style={frozenSelectedStyle} aria-hidden="true" />}
              {frozenActiveStyle === null ? null : <div className="art-sheet-active" style={frozenActiveStyle} aria-hidden="true" />}
              {editing !== null && editing.row === 1 && editing.column >= firstBodyColumn ? editorInput(0) : null}
            </div>
            {visibleCells}
            {selectedDisplayStyle === null ? null : <div className="art-sheet-selected" style={selectedDisplayStyle} aria-hidden="true" />}
            {activeDisplayStyle === null ? null : <div className="art-sheet-active" style={activeDisplayStyle} aria-hidden="true" />}
            {editable && editing === null && range.column2 >= firstBodyColumn ? (
              <div
                className="art-sheet-fillhandle"
                style={{
                  left: (displayWidths.starts[range.column2] ?? 0) - bodyOffset + (displayWidths.widths[range.column2] ?? DEFAULT_COLUMN_WIDTH * zoom) - 4,
                  top: rowTop(range.row2 + 1) - 4,
                }}
                aria-hidden="true"
                onPointerDown={onFillPointerDown}
              />
            ) : null}
            {editing === null || editing.row === 1 || editing.column < firstBodyColumn ? null : editorInput(rowTop(editing.row))}
          </div>
        </div>
        {freezeColumn ? (
          <div
            className="art-sheet-frozencol"
            ref={frozenColumnRef}
            style={{ width: bodyOffset }}
            onPointerDown={onFrozenColumnPointerDown}
            onDoubleClick={onFrozenColumnDoubleClick}
            onContextMenu={onFrozenColumnContextMenu}
          >
            <div className="art-sheet-frozencol-corner" style={{ height: rowHeightAt(1) }}>
              {cellNode(0, 0, 0, 0)}
              {showFrozenSelection && range.row1 === 1 ? <div className="art-sheet-selected" style={{ left: 0, top: 0, width: bodyOffset, height: rowHeightAt(1) }} aria-hidden="true" /> : null}
              {selection.focus.column === 0 && selection.focus.row === 1 ? <div className="art-sheet-active" style={{ left: 0, top: 0, width: bodyOffset, height: rowHeightAt(1) }} aria-hidden="true" /> : null}
              {editable && editing === null && range.column2 === 0 && range.row2 === 1 ? (
                <div className="art-sheet-fillhandle" style={{ left: bodyOffset - 7, top: rowHeightAt(1) - 7 }} aria-hidden="true" onPointerDown={onFillPointerDown} />
              ) : null}
              {editing !== null && editing.row === 1 && editing.column === 0 ? editorInput(0, 0) : null}
            </div>
            <div className="art-sheet-frozencol-inner" style={{ height: canvasHeight, transform: 'translateY(' + String(-scroll.top) + 'px)' }}>
              {frozenColumnCells}
              {frozenColumnSelectedStyle === null ? null : <div className="art-sheet-selected" style={frozenColumnSelectedStyle} aria-hidden="true" />}
              {frozenColumnActiveStyle === null ? null : <div className="art-sheet-active" style={frozenColumnActiveStyle} aria-hidden="true" />}
              {editable && editing === null && range.column2 === 0 && range.row2 >= 2 ? (
                <div className="art-sheet-fillhandle" style={{ left: bodyOffset - 7, top: rowTop(range.row2 + 1) - 4 }} aria-hidden="true" onPointerDown={onFillPointerDown} />
              ) : null}
              {editing !== null && editing.column === 0 && editing.row >= 2 ? editorInput(rowTop(editing.row), 0) : null}
            </div>
          </div>
        ) : null}
        {showHScroll ? (
          <div
            className="art-sheet-hscroll"
            style={{ left: ROW_HEADER_WIDTH + bodyOffset, width: bodyViewportWidth }}
            aria-hidden="true"
            onPointerDown={onHScrollPointerDown}
          >
            <div className="art-sheet-hthumb" style={{ width: hThumbWidth, transform: 'translateX(' + String(hThumbLeft) + 'px)' }} />
          </div>
        ) : null}
        {findOpen ? (
          <div
            className="art-sheet-find"
            role="search"
            aria-label={t('sheet.findAndReplace')}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                closeFind();
              }
            }}
          >
            <div className="art-sheet-find-row">
              <input
                ref={findInputRef}
                className="art-sheet-find-input"
                type="text"
                aria-label={t('sheet.find')}
                placeholder={t('sheet.findPlaceholder')}
                value={findQuery}
                spellCheck={false}
                onChange={(event) => changeFindQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    stepFind(event.shiftKey ? -1 : 1);
                  }
                }}
              />
              <span className="art-sheet-find-count" role="status" aria-live="polite">{findCountText}</span>
              <Button size="sm" variant="ghost" className="art-sheet-find-tool" aria-label={t('sheet.findPrevious')} disabled={matches.length === 0} onClick={() => stepFind(-1)}><span aria-hidden="true">↑</span></Button>
              <Button size="sm" variant="ghost" className="art-sheet-find-tool" aria-label={t('sheet.findNext')} disabled={matches.length === 0} onClick={() => stepFind(1)}><span aria-hidden="true">↓</span></Button>
              {editable ? <Tooltip label={t('sheet.findAndReplace')} side="bottom" portal><Button size="sm" variant="ghost" className="art-sheet-find-tool" aria-label={t('sheet.findAndReplace')} aria-expanded={replaceOpen} onClick={() => setReplaceOpen((open) => !open)}><IconChevronDownOutlineRegular size={14} /></Button></Tooltip> : null}
              <Button size="sm" variant="ghost" className="art-sheet-find-tool" aria-label={t('sheet.closeFind')} onClick={closeFind}><IconCloseOutlineRegular size={14} /></Button>
            </div>
            {replaceOpen && editable ? (
              <div className="art-sheet-find-row">
                <input
                  className="art-sheet-find-input"
                  type="text"
                  aria-label={t('sheet.replaceWith')}
                  placeholder={t('sheet.replaceWith')}
                  value={replacement}
                  spellCheck={false}
                  onChange={(event) => setReplacement(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      replaceCurrentMatch();
                    }
                  }}
                />
                <Button size="sm" variant="ghost" className="art-sheet-find-action" disabled={currentMatchIndex === -1} onClick={replaceCurrentMatch}>{t('sheet.replaceOne')}</Button>
                <Button size="sm" variant="ghost" className="art-sheet-find-action" disabled={matches.length === 0} onClick={replaceAllMatches}>{t('sheet.replaceAll')}</Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="art-sheet-tabs">
        <div className="art-sheet-tablist" role="tablist" aria-label={t('sheet.sheets')}>
          {(workbook?.sheets ?? []).map((item, index) => (
            <div className="art-sheet-tab" key={item.name + ':' + String(index)}>
              {renaming !== null && renaming.index === index ? (
                <input
                  className="art-sheet-tab-input"
                  aria-label={t('sheet.sheetName')}
                  value={renaming.text}
                  autoFocus
                  onChange={(event) => setRenaming({ index, text: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitRename();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      setRenaming(null);
                    }
                  }}
                  onBlur={commitRename}
                />
              ) : (
                <button
                  type="button"
                  role="tab"
                  className="art-sheet-tab-button"
                  aria-selected={index === activeSheet}
                  onClick={() => setActiveSheet(index)}
                  onDoubleClick={() => startRename(index)}
                >
                  {item.name}
                </button>
              )}
            </div>
          ))}
        </div>
        {editable ? <Button size="sm" variant="ghost" className="art-sheet-add" aria-label={t('sheet.addSheet')} onClick={addSheet}><IconPlusOutlineRegular size={16} /></Button> : null}
        {editable ? (
          <Menu
            open={sheetMenu}
            onClose={() => setSheetMenu(false)}
            items={sheetEntries}
            onSelect={(entry) => {
              setSheetMenu(false);
              if (entry === 'rename') startRename(activeSheet);
              else if (entry === 'delete') setConfirmDelete(true);
            }}
            side="top"
            align="end"
            portal
            autoFocus
            anchor={<Button size="sm" variant="ghost" className="art-sheet-tab-more" aria-label={t('sheet.sheetActions')} aria-haspopup="menu" aria-expanded={sheetMenu} onClick={() => setSheetMenu((open) => !open)}><IconEllipsisOutlineRegular size={16} /></Button>}
          />
        ) : null}
      </div>
      <div className="art-sheet-status" role="status" aria-label={t('sheet.summary')}>
        <span className="art-sheet-status-ref">{selectedText}</span>
        <span className="art-sheet-status-item">{t('sheet.count')} {formatNumberText(totals.count)}</span>
        {totals.numbers === 0 ? null : (
          <>
            <span className="art-sheet-status-item">{t('sheet.sum')} {formatNumberText(totals.sum)}</span>
            <span className="art-sheet-status-item">{t('sheet.average')} {formatNumberText(totals.average)}</span>
          </>
        )}
        {filter === null ? null : (
          <span className="art-sheet-status-filter" title={t('sheet.filterActive', { column: columnName(filter.column), value: filter.value })}>
            <span className="art-sheet-status-filter-text">{t('sheet.filterActive', { column: columnName(filter.column), value: filter.value })}</span>
            <button type="button" className="art-sheet-status-clear" onClick={() => applyFilter(null)}>{t('sheet.filterClear')}</button>
          </span>
        )}
        <span className="art-sheet-status-gap" aria-hidden="true" />
        <div className="art-sheet-zoom">
          <Button size="sm" variant="ghost" className="art-sheet-zoom-button" aria-label={t('sheet.zoomOut')} disabled={zoom <= 0.25} onClick={() => applyZoom(zoom / ZOOM_STEP)}><span aria-hidden="true">−</span></Button>
          <button type="button" className="art-sheet-zoom-value" aria-label={t('sheet.zoomReset')} title={t('sheet.zoomReset')} onClick={() => applyZoom(1)}>{String(Math.round(zoom * 100))}%</button>
          <Button size="sm" variant="ghost" className="art-sheet-zoom-button" aria-label={t('sheet.zoomIn')} disabled={zoom >= 4} onClick={() => applyZoom(zoom * ZOOM_STEP)}><span aria-hidden="true">+</span></Button>
        </div>
      </div>
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t('sheet.deleteSheet')}
        closeLabel={t('sheet.cancel')}
        description={t('sheet.deleteConfirm', { name: workbook?.sheets[activeSheet]?.name ?? '' })}
        footer={<>
          <Button variant="outline" onClick={() => setConfirmDelete(false)}>{t('sheet.cancel')}</Button>
          <Button variant="primary" onClick={deleteSheet}>{t('sheet.delete')}</Button>
        </>}
      />
      <Menu
        key={contextMenu === null ? 'closed' : String(contextMenu.x) + ':' + String(contextMenu.y)}
        open={contextMenu !== null}
        anchor={null}
        anchorPoint={contextMenu ?? undefined}
        contextual
        portal
        autoFocus
        returnFocus={() => scrollRef.current}
        items={contextEntries}
        onSelect={runContextAction}
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}
