/* Sheet workspace prototype. No framework, no network, no build step. */
(function () {
  'use strict';

  var ROW_COUNT = 34;
  var COLS = 11;
  var FONT_CSS = { system: 'var(--font)', georgia: 'Georgia, Times New Roman, serif', mono: 'var(--mono)' };
  var FMT_LABEL = { general: 'General', number: 'Number', integer: 'Whole', currency: 'Currency', percent: 'Percent', date: 'Date' };
  var FILL_COLORS = ['#ffffff', '#f1f3f5', '#fff2cc', '#fde2e1', '#d9f2e6', '#dbeafe', '#ede9fe', '#fef3c7'];
  var TEXT_COLORS = ['#0f1115', '#61666b', '#b42318', '#a16207', '#0f7b5c', '#2f5fd0', '#6d28d9', '#9a3412'];
  var STATUS_CLASS = { 'Done': 'status-done', 'In progress': 'status-progress', 'At risk': 'status-risk' };

  var state = null;
  var el = {};
  var saveTimer = null;
  var toastTimer = null;
  var drag = null;
  var raf = 0;

  function $(selector, root) { return (root || document).querySelector(selector); }
  function $$(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }
  function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;');
  }
  function icon(name) { return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"></use></svg>'; }
  function colName(c) { return String.fromCharCode(65 + c); }
  function activeSheet() { return state.sheets[state.active]; }
  function keyOf(r, c) { return r + ':' + c; }
  function rangeOf() {
    var s = state.sel;
    return { r1: Math.min(s.ar, s.fr), c1: Math.min(s.ac, s.fc), r2: Math.max(s.ar, s.fr), c2: Math.max(s.ac, s.fc) };
  }
  function inRange(r, c, range) { return r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2; }
  function rangeRef() {
    var s = rangeOf();
    if (s.r1 === s.r2 && s.c1 === s.c2) return colName(s.c1) + s.r1;
    return colName(s.c1) + s.r1 + ':' + colName(s.c2) + s.r2;
  }
  function activeCell() { return { r: state.sel.fr, c: state.sel.fc }; }
  function getCell(sheet, r, c) { return sheet.cells[keyOf(r, c)] || { v: '' }; }
  function ensureCell(sheet, r, c) {
    var key = keyOf(r, c);
    if (!sheet.cells[key]) sheet.cells[key] = {};
    return sheet.cells[key];
  }
  function hasCell(sheet, r, c) { return !!sheet.cells[keyOf(r, c)]; }
  function isCalcCell(r, c) {
    var sheet = activeSheet();
    if (!sheet) return false;
    if (sheet.totalRow && r === sheet.totalRow) return true;
    if (sheet.totalRow && r >= 2 && r < sheet.totalRow && (sheet.calcCols || []).indexOf(c) !== -1) return true;
    return false;
  }
  function headerLabel(c) {
    var cell = activeSheet().cells[keyOf(1, c)];
    return cell && cell.v !== undefined ? String(cell.v) : (activeSheet().cols[c] ? activeSheet().cols[c].label || '' : '');
  }
  function cellStyle(sheet, r, c) {
    var cell = sheet.cells[keyOf(r, c)];
    return cell && cell.style ? cell.style : {};
  }
  function num(value) {
    if (typeof value === 'number' && isFinite(value)) return value;
    if (typeof value === 'string' && value !== '') {
      var n = Number(value);
      if (isFinite(n)) return n;
    }
    return 0;
  }
  function isNumberCell(value) { return typeof value === 'number' && isFinite(value); }

  function sumData(col) {
    var sheet = activeSheet();
    var total = 0;
    for (var r = 2; r < sheet.totalRow; r += 1) total += num(displayValue(r, col));
    return total;
  }
  function displayValue(r, c) {
    var sheet = activeSheet();
    var cell = sheet.cells[keyOf(r, c)];
    if (isCalcCell(r, c)) {
      if (r === sheet.totalRow) {
        var totalCell = sheet.cells[keyOf(r, c)];
        if (!totalCell) return '';
        if (c === 2) return sumData(2);
        if (c === 3) return sumData(3);
        if (c === 4) return sumData(4);
        if (c === 5) return 1;
      } else {
        var rowTotal = num(getCell(sheet, r, 2).v) + num(getCell(sheet, r, 3).v);
        if (c === 4) return rowTotal;
        if (c === 5) {
          var totalE = sumData(4);
          return totalE === 0 ? 0 : rowTotal / totalE;
        }
      }
    }
    if (r === 1) return cell && cell.v !== undefined ? cell.v : (sheet.cols[c] ? sheet.cols[c].label || '' : '');
    return cell ? (cell.v === undefined ? '' : cell.v) : '';
  }
  function formulaText(r, c) {
    var sheet = activeSheet();
    var cell = sheet.cells[keyOf(r, c)];
    if (isCalcCell(r, c)) {
      if (r === sheet.totalRow) {
        if (c === 2) return '=SUM(C2:C' + (sheet.totalRow - 1) + ')';
        if (c === 3) return '=SUM(D2:D' + (sheet.totalRow - 1) + ')';
        if (c === 4) return '=SUM(E2:E' + (sheet.totalRow - 1) + ')';
        if (c === 5) return '=100%';
      }
      if (c === 4) return '=C' + r + '+D' + r;
      if (c === 5) return '=E' + r + '/$E$' + sheet.totalRow;
    }
    if (cell && cell.f) return cell.f;
    return cell && cell.v !== undefined ? String(cell.v) : '';
  }
  function formatValue(value, fmt) {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    if (typeof value !== 'number' || !isFinite(value)) return String(value);
    if (fmt === 'currency') {
      var sign = value < 0 ? '-' : '';
      return sign + '$' + Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    if (fmt === 'percent') return (value * 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
    if (fmt === 'number') return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (fmt === 'integer') return Math.round(value).toLocaleString('en-US');
    if (fmt === 'date') {
      if (value <= 0) return String(value);
      var ms = Date.UTC(1899, 11, 30) + value * 86400000;
      var d = new Date(ms);
      var pad = function (n) { return String(n).padStart(2, '0'); };
      return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
    }
    if (Number.isInteger(value)) return String(value);
    return String(Number(value.toPrecision(12)));
  }
  function displayText(r, c) {
    var sheet = activeSheet();
    var value = displayValue(r, c);
    var style = cellStyle(sheet, r, c);
    return formatValue(value, style.fmt);
  }
  function summaryFormat(range) {
    for (var r = range.r1; r <= range.r2; r += 1) {
      for (var c = range.c1; c <= range.c2; c += 1) {
        var value = displayValue(r, c);
        if (typeof value === 'number' && isFinite(value)) {
          var fmt = cellStyle(activeSheet(), r, c).fmt;
          if (fmt) return fmt;
        }
      }
    }
    return 'general';
  }

  function parseInput(raw) {
    var t = String(raw).trim();
    if (t === '') return '';
    if (t.toUpperCase() === 'TRUE') return true;
    if (t.toUpperCase() === 'FALSE') return false;
    var s = t.split(',').join('');
    if (s.charAt(0) === '$') s = s.slice(1);
    if (s.charAt(0) === '+') s = s.slice(1);
    if (s.charAt(s.length - 1) === '%') {
      var p = Number(s.slice(0, -1));
      return isFinite(p) ? p / 100 : raw;
    }
    if (/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) {
      var n = Number(s);
      if (isFinite(n)) return n;
    }
    return raw;
  }

  function makeRolloutSheet() {
    var sheet = {
      name: 'Rollout budget',
      cols: [
        { label: 'Workstream', width: 220 },
        { label: 'Owner', width: 126 },
        { label: 'Design', width: 106 },
        { label: 'Build', width: 106 },
        { label: 'Total', width: 118 },
        { label: 'Share', width: 96 },
        { label: 'Status', width: 132 },
        { label: 'Notes', width: 200 },
        { label: '', width: 96 },
        { label: '', width: 96 },
        { label: '', width: 96 }
      ],
      cells: {},
      totalRow: 8,
      noteRow: 10,
      calcCols: [4, 5],
      filter: null,
      freezeRow: true,
      freezeCol: false
    };
    var header = ['Workstream', 'Owner', 'Design', 'Build', 'Total', 'Share', 'Status', 'Notes'];
    for (var c = 0; c < header.length; c += 1) sheet.cells[keyOf(1, c)] = { v: header[c], style: { bold: true } };
    var rows = [
      ['Checkout flow design', 'S. Malik', 18000, 12000, 'Done', 'Pilot scope'],
      ['Frontend build', 'J. Ortiz', 0, 42000, 'In progress', 'Ships with API'],
      ['Payments integration', 'A. Chen', 0, 16000, 'In progress', 'Needs sandbox key'],
      ['QA and device lab', 'R. Nair', 0, 9000, 'At risk', 'Device pool booked'],
      ['Analytics and reporting', 'T. Weber', 3000, 4000, 'Done', 'Dashboard handoff'],
      ['Contingency', 'S. Malik', 2000, 4000, 'Done', 'Approved reserve']
    ];
    for (var i = 0; i < rows.length; i += 1) {
      var r = i + 2;
      sheet.cells[keyOf(r, 0)] = { v: rows[i][0] };
      sheet.cells[keyOf(r, 1)] = { v: rows[i][1] };
      sheet.cells[keyOf(r, 2)] = { v: rows[i][2], style: { fmt: 'currency' } };
      sheet.cells[keyOf(r, 3)] = { v: rows[i][3], style: { fmt: 'currency' } };
      sheet.cells[keyOf(r, 4)] = { style: { fmt: 'currency' } };
      sheet.cells[keyOf(r, 5)] = { style: { fmt: 'percent' } };
      sheet.cells[keyOf(r, 6)] = { v: rows[i][4] };
      sheet.cells[keyOf(r, 7)] = { v: rows[i][5] };
    }
    sheet.cells[keyOf(8, 0)] = { v: 'Total', style: { bold: true } };
    sheet.cells[keyOf(8, 2)] = { style: { fmt: 'currency', bold: true } };
    sheet.cells[keyOf(8, 3)] = { style: { fmt: 'currency', bold: true } };
    sheet.cells[keyOf(8, 4)] = { style: { fmt: 'currency', bold: true } };
    sheet.cells[keyOf(8, 5)] = { style: { fmt: 'percent', bold: true } };
    sheet.cells[keyOf(10, 0)] = { v: 'Approved', style: { bold: true } };
    return sheet;
  }

  function makeRatesSheet() {
    var sheet = {
      name: 'Rates',
      cols: [
        { label: 'Role', width: 220 },
        { label: 'Rate', width: 126 },
        { label: 'Hours', width: 106 },
        { label: 'Cost', width: 118 },
        { label: 'Effective', width: 106 },
        { label: '', width: 96 },
        { label: '', width: 96 },
        { label: '', width: 96 },
        { label: '', width: 96 },
        { label: '', width: 96 },
        { label: '', width: 96 }
      ],
      cells: {},
      totalRow: 6,
      noteRow: 8,
      calcCols: [],
      filter: null,
      freezeRow: true,
      freezeCol: false
    };
    var header = ['Role', 'Rate', 'Hours', 'Cost', 'Effective'];
    for (var c = 0; c < header.length; c += 1) sheet.cells[keyOf(1, c)] = { v: header[c], style: { bold: true } };
    var rows = [
      ['Design', 180, 100, 18000, 'Blended'],
      ['Build', 140, 300, 42000, 'Blended'],
      ['QA', 95, 95, 9025, 'Blended'],
      ['Contingency', 160, 20, 3200, 'Reserve']
    ];
    for (var i = 0; i < rows.length; i += 1) {
      var r = i + 2;
      sheet.cells[keyOf(r, 0)] = { v: rows[i][0] };
      sheet.cells[keyOf(r, 1)] = { v: rows[i][1], style: { fmt: 'currency' } };
      sheet.cells[keyOf(r, 2)] = { v: rows[i][2], style: { fmt: 'integer' } };
      sheet.cells[keyOf(r, 3)] = { v: rows[i][3], style: { fmt: 'currency', bold: true } };
      sheet.cells[keyOf(r, 4)] = { v: rows[i][4] };
    }
    sheet.cells[keyOf(6, 0)] = { v: 'Total', style: { bold: true } };
    sheet.cells[keyOf(6, 3)] = { v: 72225, style: { fmt: 'currency', bold: true } };
    sheet.cells[keyOf(8, 0)] = { v: 'Rates are illustrative', style: { italic: true } };
    return sheet;
  }

  function makeBlankSheet(name) {
    var sheet = {
      name: name,
      cols: [],
      cells: {},
      totalRow: 0,
      noteRow: 0,
      calcCols: [],
      filter: null,
      freezeRow: true,
      freezeCol: false
    };
    for (var c = 0; c < COLS; c += 1) sheet.cols.push({ label: '', width: c === 0 ? 220 : 110 });
    return sheet;
  }

  function init() {
    state = {
      sheets: [makeRolloutSheet(), makeRatesSheet()],
      active: 0,
      artifactTitle: 'Checkout rollout budget',
      sel: { ar: 1, ac: 0, fr: 1, fc: 0 },
      editing: null,
      history: [],
      future: [],
      clipboard: '',
      find: { query: '', matches: [], index: 0, open: false },
      zoom: 100,
      saving: false,
      renaming: -1,
      theme: 'light',
      view: 'workspace'
    };
    cacheElements();
    renderToolbar();
    bind();
    setView('workspace');
    setTheme('light');
    renderAll();
    updateLayout();
    window.__proto = { get state() { return state; }, get sheet() { return activeSheet(); }, getCell: getCell, displayText: displayText, cellStyle: cellStyle, setTheme: setTheme, setView: setView };
  }

  function cacheElements() {
    el.app = $('#app');
    el.chatPane = $('#chatPane');
    el.sheetSurface = $('#sheetSurface');
    el.sheetTitle = $('#sheetTitle');
    el.sheetVersion = $('#sheetVersion');
    el.saveState = $('#saveState');
    el.commandBar = $('#commandBar');
    el.formulaInput = $('#formulaInput');
    el.formulaActions = $('#formulaEditActions');
    el.formulaCancel = $('#formulaCancel');
    el.formulaCommit = $('#formulaCommit');
    el.nameBox = $('#nameBox');
    el.askRange = $('#askRange');
    el.gridScroll = $('#gridScroll');
    el.hScroll = $('#hScroll');
    el.hThumb = $('#hThumb');
    el.sheetGrid = $('#sheetGrid');
    el.sheetCols = $('#sheetCols');
    el.sheetHead = $('#sheetHead');
    el.sheetBody = $('#sheetBody');
    el.tabList = $('#tabList');
    el.addSheet = $('#addSheet');
    el.tabMore = $('#tabMore');
    el.statusRange = $('#statusRange');
    el.statusCount = $('#statusCount');
    el.statusSum = $('#statusSum');
    el.statusAvg = $('#statusAvg');
    el.statusFrozen = $('#statusFrozen');
    el.statusFrozenText = $('#statusFrozenText');
    el.statusSaved = $('#statusSaved');
    el.filterChip = $('#filterChip');
    el.filterChipText = $('#filterChipText');
    el.zoomValue = $('#zoomValue');
    el.zoomOut = $('#zoomOut');
    el.zoomIn = $('#zoomIn');
    el.floating = $('#floatingLayer');
    el.toast = $('#toast');
    el.modalLayer = $('#modalLayer');
    el.chatInput = $('#chatInput');
    el.chatStream = $('#chatStream');
    el.chatCompose = $('#chatCompose');
    el.protoBar = $('#protoBar');
  }

  function pushHistory() {
    state.history.push(JSON.parse(JSON.stringify({ sheets: state.sheets, active: state.active, sel: state.sel })));
    if (state.history.length > 40) state.history.shift();
    state.future = [];
  }

  function restoreHistory(snapshot) {
    state.sheets = snapshot.sheets;
    state.active = clamp(snapshot.active, 0, state.sheets.length - 1);
    state.editing = null;
    state.find.matches = [];
    var sel = snapshot.sel || { ar: 1, ac: 0, fr: 1, fc: 0 };
    state.sel = { ar: clamp(sel.ar, 1, ROW_COUNT), ac: clamp(sel.ac, 0, COLS - 1), fr: clamp(sel.fr, 1, ROW_COUNT), fc: clamp(sel.fc, 0, COLS - 1) };
    renderAll();
    updateLayout();
  }

  function undo() {
    if (!state.history.length) return;
    state.future.push(JSON.parse(JSON.stringify({ sheets: state.sheets, active: state.active, sel: state.sel })));
    restoreHistory(state.history.pop());
    markDirty();
  }

  function redo() {
    if (!state.future.length) return;
    state.history.push(JSON.parse(JSON.stringify({ sheets: state.sheets, active: state.active, sel: state.sel })));
    restoreHistory(state.future.pop());
    markDirty();
  }

  function setCellValue(r, c, value) {
    var sheet = activeSheet();
    var cell = ensureCell(sheet, r, c);
    cell.v = value;
    delete cell.f;
    if ((value === '' || value === null || value === undefined) && !cell.style) delete sheet.cells[keyOf(r, c)];
    if (r === 1) {
      if (value === '' || value === null) delete sheet.cells[keyOf(r, c)];
    }
    markDirty();
  }

  function setCellStyle(r, c, patch) {
    var sheet = activeSheet();
    var current = cellStyle(sheet, r, c);
    var next = Object.assign({}, current);
    Object.keys(patch).forEach(function (key) {
      var value = patch[key];
      if (value === null || value === undefined || value === false || (key === 'fmt' && value === 'general')) delete next[key];
      else next[key] = value;
    });
    var cell = ensureCell(sheet, r, c);
    if (Object.keys(next).length === 0) delete cell.style;
    else cell.style = next;
  }

  function clearCell(r, c) {
    var sheet = activeSheet();
    var cell = sheet.cells[keyOf(r, c)];
    if (!cell) return;
    delete cell.v;
    delete cell.f;
    if (!cell.style) delete sheet.cells[keyOf(r, c)];
  }

  function renderAll() {
    renderHeader();
    renderGrid();
    renderTabs();
    renderFormula();
    renderStatus();
    syncToolbar();
    renderFilterChip();
  }

  function renderHeader() {
    var sheet = activeSheet();
    el.sheetTitle.textContent = state.artifactTitle || sheet.name;
    el.sheetVersion.textContent = 'v2';
    renderSaveState();
  }

  function renderSaveState() {
    var text = state.saving ? 'Saving…' : 'Saved';
    el.saveState.innerHTML = '<span class="save-dot' + (state.saving ? ' saving' : '') + '"></span>' + text;
    el.statusSaved.textContent = state.saving ? 'Saving…' : 'All changes saved';
  }

  function renderGrid() {
    var sheet = activeSheet();
    var range = rangeOf();
    var active = activeCell();
    var scrollTop = el.gridScroll.scrollTop;
    var scrollLeft = el.gridScroll.scrollLeft;

    var cols = '<col style="width:' + 44 + 'px">';
    for (var c = 0; c < COLS; c += 1) cols += '<col style="width:' + (sheet.cols[c] ? sheet.cols[c].width : 100) + 'px">';
    el.sheetCols.innerHTML = cols;

    var head = '<tr>';
    head += '<th class="col-letter corner" scope="col" aria-label="Select all"></th>';
    for (var hc = 0; hc < COLS; hc += 1) {
      var letterActive = hc >= range.c1 && hc <= range.c2;
      head += '<th class="col-letter' + (letterActive ? ' active' : '') + '" scope="col" data-col="' + hc + '" aria-label="Select column ' + colName(hc) + '">' + colName(hc) + '</th>';
    }
    head += '</tr>';
    el.sheetHead.innerHTML = head;

    var body = '';
    for (var r = 1; r <= ROW_COUNT; r += 1) {
      var rowClass = '';
      if (r === 1) rowClass = 'head-row';
      else if (r === sheet.totalRow) rowClass = 'total-row';
      else if (r === sheet.noteRow) rowClass = 'note-row';
      var filtered = false;
      if (sheet.filter && r >= 2 && r < sheet.totalRow) {
        var filterValue = displayText(r, sheet.filter.col);
        filtered = filterValue !== sheet.filter.value;
      }
      if (filtered) rowClass += ' filtered-row';
      var rowActive = r >= range.r1 && r <= range.r2;
      body += '<tr class="' + rowClass + '" data-row="' + r + '">';
      body += '<th class="rowhead' + (rowActive ? ' active' : '') + '" scope="row" data-row="' + r + '" aria-label="Select row ' + r + '">' + r + '</th>';
      for (var cc = 0; cc < COLS; cc += 1) {
        var value = displayValue(r, cc);
        var style = cellStyle(sheet, r, cc);
        var text = formatValue(value, style.fmt);
        var classes = [];
        var isActive = active.r === r && active.c === cc;
        var isSelected = inRange(r, cc, range);
        if (typeof value === 'number' && !style.align) classes.push('num');
        if (style.align === 'center') classes.push('center');
        if (style.wrap) classes.push('wrap');
        if (isSelected && !isActive) classes.push('cell-selected');
        if (isActive) classes.push('cell-active');
        if (style.border && !isActive) classes.push('border-all');
        if (r === 1 && style.bg) classes.push('head-cell');
        if (isActive && state.editing) classes.push('cell-editing');
        var statusClass = r > 1 && STATUS_CLASS[String(value)] ? ' ' + STATUS_CLASS[String(value)] : '';
        if (r === sheet.noteRow && cc === 0) classes.push('note-mark');
        if (state.find.query && state.find.matches.indexOf(keyOf(r, cc)) !== -1) {
          classes.push('find-hit');
          if (state.find.matches[state.find.index] === keyOf(r, cc)) classes.push('current');
        }
        if (filtered) classes.push('filtered-out');
        var cellCss = '';
        if (style.bg) cellCss += 'background:' + style.bg + ';';
        if (style.color) cellCss += 'color:' + style.color + ';';
        if (style.bold) cellCss += 'font-weight:600;';
        if (style.italic) cellCss += 'font-style:italic;';
        if (style.underline) cellCss += 'text-decoration:underline;';
        if (style.strike) cellCss += 'text-decoration:line-through;';
        if (style.font) cellCss += 'font-family:' + (FONT_CSS[style.font] || FONT_CSS.system) + ';';
        if (style.size) cellCss += 'font-size:' + style.size + 'px;';
        if (style.align) cellCss += 'text-align:' + style.align + ';';
        var cellHtml = '<div class="cell-text">' + esc(text) + '</div>';
        if (isActive && state.editing) {
          cellHtml += '<input class="cell-input" data-cell-input="1" type="text" spellcheck="false" autocomplete="off" value="' + esc(state.editing.value) + '" aria-label="Edit ' + colName(cc) + r + '">';
        }
        if (isActive && !state.editing) cellHtml += '<span class="fill-handle" data-fill-handle="1" aria-hidden="true"></span>';
        body += '<td class="' + classes.join(' ') + statusClass + '" data-r="' + r + '" data-c="' + cc + '" role="gridcell" aria-rowindex="' + r + '" aria-colindex="' + (cc + 1) + '" aria-selected="' + (isActive ? 'true' : 'false') + '" style="' + cellCss + '">' + cellHtml + '</td>';
      }
      body += '</tr>';
    }
    el.sheetBody.innerHTML = body;
    el.sheetGrid.className = 'sheet-grid' + (sheet.freezeRow ? ' freeze-row' : '') + (sheet.freezeCol ? ' freeze-col' : '');
    el.sheetGrid.style.zoom = String(state.zoom / 100);
    el.gridScroll.scrollTop = scrollTop;
    el.gridScroll.scrollLeft = scrollLeft;
    requestAnimationFrame(updateHScroll);

    var input = $('.cell-input', el.sheetBody);
    if (input) {
      input.focus();
      var length = input.value.length;
      input.setSelectionRange(length, length);
    }
  }

  function renderTabs() {
    var html = '';
    for (var i = 0; i < state.sheets.length; i += 1) {
      if (state.renaming === i) {
        html += '<span class="tab"><input class="tab-input" data-rename="' + i + '" value="' + esc(state.sheets[i].name) + '" aria-label="Sheet name"></span>';
      } else {
        html += '<button type="button" class="tab" role="tab" data-tab="' + i + '" aria-selected="' + (i === state.active ? 'true' : 'false') + '">' + esc(state.sheets[i].name) + '</button>';
      }
    }
    el.tabList.innerHTML = html;
    var rename = $('[data-rename]', el.tabList);
    if (rename) { rename.focus(); rename.select(); }
  }

  function renderFormula() {
    var active = activeCell();
    var calc = isCalcCell(active.r, active.c);
    el.nameBox.textContent = rangeRef();
    el.askRange.textContent = rangeRef();
    if (state.editing) {
      el.formulaInput.value = state.editing.value;
      el.formulaInput.readOnly = false;
      el.formulaActions.hidden = false;
    } else {
      el.formulaInput.value = formulaText(active.r, active.c);
      el.formulaInput.readOnly = calc;
      el.formulaActions.hidden = true;
    }
  }

  function renderStatus() {
    var sheet = activeSheet();
    var range = rangeOf();
    var count = 0;
    var sum = 0;
    var numbers = 0;
    for (var r = range.r1; r <= range.r2; r += 1) {
      for (var c = range.c1; c <= range.c2; c += 1) {
        var value = displayValue(r, c);
        if (value !== '' && value !== null && value !== undefined) count += 1;
        if (typeof value === 'number' && isFinite(value)) { sum += value; numbers += 1; }
      }
    }
    var fmt = summaryFormat(range);
    el.statusRange.textContent = rangeRef();
    el.statusCount.textContent = 'Count ' + count;
    if (numbers > 0) {
      el.statusSum.textContent = 'Sum ' + formatValue(sum, fmt);
      el.statusAvg.textContent = 'Avg ' + formatValue(sum / numbers, fmt);
    } else {
      el.statusSum.textContent = '';
      el.statusAvg.textContent = '';
    }
    var frozen = [];
    if (sheet.freezeRow) frozen.push('row 1');
    if (sheet.freezeCol) frozen.push('column A');
    el.statusFrozen.hidden = frozen.length === 0;
    el.statusFrozenText.textContent = frozen.length ? 'Frozen: ' + frozen.join(', ') : '';
    el.zoomValue.textContent = state.zoom + '%';
  }

  function renderFilterChip() {
    var sheet = activeSheet();
    if (!sheet.filter) { el.filterChip.hidden = true; return; }
    el.filterChip.hidden = false;
    el.filterChipText.textContent = headerLabel(sheet.filter.col) + ' = ' + sheet.filter.value;
  }

  function syncToolbar() {
    var active = activeCell();
    var style = cellStyle(activeSheet(), active.r, active.c);
    var pressed = ['bold', 'italic', 'underline'];
    pressed.forEach(function (key) {
      var button = $('[data-action="' + key + '"]', el.commandBar);
      if (button) button.setAttribute('aria-pressed', style[key] ? 'true' : 'false');
    });
    var align = style.align || 'left';
    ['left', 'center', 'right'].forEach(function (value) {
      var button = $('[data-action="align-' + value + '"]', el.commandBar);
      if (button) button.setAttribute('aria-pressed', String(align === value));
    });
    var wrapButton = $('[data-action="wrap"]', el.commandBar);
    if (wrapButton) wrapButton.setAttribute('aria-pressed', style.wrap ? 'true' : 'false');
    var formatLabel = $('#formatLabel', el.commandBar);
    if (formatLabel) formatLabel.textContent = FMT_LABEL[style.fmt || 'general'];
    var fontSelect = $('#fontFamily', el.commandBar);
    if (fontSelect) fontSelect.value = style.font || 'system';
    var sizeSelect = $('#fontSize', el.commandBar);
    if (sizeSelect) sizeSelect.value = String(style.size || 13);
    var fillBar = $('[data-swatch="fill"]', el.commandBar);
    if (fillBar) fillBar.style.background = style.bg || 'transparent';
    var textBar = $('[data-swatch="text"]', el.commandBar);
    if (textBar) textBar.style.background = style.color || 'var(--text-2)';
    var undo = $('[data-action="undo"]', el.commandBar);
    var redo = $('[data-action="redo"]', el.commandBar);
    if (undo) undo.disabled = state.history.length === 0;
    if (redo) redo.disabled = state.future.length === 0;
  }

  function renderToolbar() {
    var groups = [
      [
        { action: 'undo', icon: 'undo', tip: 'Undo (Ctrl+Z)', priority: 1 },
        { action: 'redo', icon: 'redo', tip: 'Redo (Ctrl+Shift+Z)', priority: 1 },
        { action: 'paint', icon: 'paint', tip: 'Paint format', priority: 3 }
      ],
      [
        { type: 'fontFamily', priority: 3 },
        { type: 'fontSize', priority: 2 },
        { action: 'bold', glyph: 'B', tip: 'Bold (Ctrl+B)', priority: 1 },
        { action: 'italic', glyph: 'I', cls: 'italic', tip: 'Italic (Ctrl+I)', priority: 1 },
        { action: 'underline', glyph: 'U', cls: 'underline', tip: 'Underline (Ctrl+U)', priority: 1 },
        { action: 'strike', glyph: 'S', cls: 'strike', tip: 'Strikethrough', priority: 3 },
        { action: 'textColor', icon: 'A', tip: 'Text color', priority: 2, color: 'text' },
        { action: 'fillColor', icon: 'fill', tip: 'Fill color', priority: 2, color: 'fill' }
      ],
      [
        { action: 'align-left', icon: 'align-left', tip: 'Align left', priority: 1 },
        { action: 'align-center', icon: 'align-center', tip: 'Align center', priority: 2 },
        { action: 'align-right', icon: 'align-right', tip: 'Align right', priority: 1 },
        { action: 'wrap', icon: 'wrap', tip: 'Wrap text', priority: 3 }
      ],
      [
        { action: 'borders', icon: 'borders', tip: 'Borders', menu: 'borders', priority: 2 },
        { action: 'numberFormat', label: 'General', tip: 'Number format', menu: 'number', priority: 1, format: true },
        { action: 'insert', icon: 'insert', tip: 'Insert rows', menu: 'insert', priority: 3 },
        { action: 'delete', icon: 'delete', tip: 'Delete row', menu: 'delete', priority: 3 }
      ],
      [
        { action: 'sort', icon: 'sort', tip: 'Sort', menu: 'sort', priority: 2 },
        { action: 'filter', icon: 'filter', tip: 'Filter', menu: 'filter', priority: 2 },
        { action: 'freeze', icon: 'freeze', tip: 'Freeze panes', menu: 'freeze', priority: 2 }
      ]
    ];
    var html = '';
    groups.forEach(function (group, index) {
      if (index > 0) html += '<span class="cmd-sep" aria-hidden="true"></span>';
      html += '<div class="cmd-group">';
      group.forEach(function (item) {
        html += renderToolItem(item);
      });
      html += '</div>';
    });
    html += '<span class="cmd-spacer"></span>';
    html += renderToolItem({ action: 'find', icon: 'find', tip: 'Find (Ctrl+F)', priority: 1 });
    html += renderToolItem({ action: 'toolbarMore', icon: 'more', tip: 'More tools', priority: 1 });
    el.commandBar.innerHTML = html;
  }

  function renderToolItem(item) {
    var priority = item.priority || 1;
    var common = ' data-priority="' + priority + '"';
    if (item.type === 'fontFamily' || item.type === 'fontSize') {
      var isFont = item.type === 'fontFamily';
      var options = isFont
        ? '<option value="system">System</option><option value="georgia">Serif</option><option value="mono">Mono</option>'
        : '<option>10</option><option>11</option><option>12</option><option>13</option><option>14</option><option>16</option>';
      return '<span class="' + (isFont ? 'font-select' : 'size-select') + '"' + common + '>' +
        '<select id="' + (isFont ? 'fontFamily' : 'fontSize') + '" aria-label="' + (isFont ? 'Font family' : 'Font size') + '">' + options + '</select>' +
        icon('chevron') + '</span>';
    }
    if (item.color) {
      var glyph = item.color === 'text' ? '<span class="glyph">A</span><span class="swatch-bar" data-swatch="text"></span>' : icon('fill') + '<span class="swatch-bar" data-swatch="fill"></span>';
      return '<button type="button" class="btn ghost tool color-btn" data-action="' + item.action + '" data-tip="' + item.tip + '" aria-label="' + item.tip + '"' + common + '>' + glyph + '</button>';
    }
    var inner = '';
    if (item.format) inner = '<span id="formatLabel">' + item.label + '</span>' + icon('chevron');
    else if (item.glyph) inner = '<span class="glyph ' + (item.cls || '') + '">' + item.glyph + '</span>';
    else inner = icon(item.icon);
    var attrs = ' data-priority="' + priority + '"';
    if (item.menu) attrs += ' data-menu="' + item.menu + '"';
    if (item.format) attrs += ' data-action="numberFormat"';
    else attrs += ' data-action="' + item.action + '"';
    return '<button type="button" class="btn ghost tool' + (item.format ? ' format-btn' : '') + '"' + attrs + ' data-tip="' + item.tip + '" aria-label="' + item.tip + '">' + inner + '</button>';
  }

  function selectCell(r, c, extend) {
    r = clamp(r, 1, ROW_COUNT);
    c = clamp(c, 0, COLS - 1);
    if (extend) {
      state.sel.fr = r;
      state.sel.fc = c;
    } else {
      state.sel.ar = r;
      state.sel.ac = c;
      state.sel.fr = r;
      state.sel.fc = c;
    }
    state.editing = null;
    renderAll();
  }

  function selectRange(r1, c1, r2, c2) {
    state.sel.ar = clamp(r1, 1, ROW_COUNT);
    state.sel.ac = clamp(c1, 0, COLS - 1);
    state.sel.fr = clamp(r2, 1, ROW_COUNT);
    state.sel.fc = clamp(c2, 0, COLS - 1);
    state.editing = null;
    renderAll();
  }

  function moveActive(dr, dc, extend) {
    var active = activeCell();
    selectCell(active.r + dr, active.c + dc, extend);
    scrollActiveIntoView();
  }

  function scrollActiveIntoView() {
    var active = activeCell();
    var cell = $('td[data-r="' + active.r + '"][data-c="' + active.c + '"]', el.sheetBody);
    if (cell) cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function beginEdit(r, c, value, source) {
    if (r === 1) {
      value = value || '';
    }
    if (isCalcCell(r, c)) {
      toast('This cell is calculated. Edit Design or Build instead.');
      return;
    }
    state.editing = { r: r, c: c, value: String(value === undefined || value === null ? '' : value), source: source || 'cell' };
    renderAll();
    if (source === 'bar') {
      el.formulaInput.focus();
      var len = el.formulaInput.value.length;
      el.formulaInput.setSelectionRange(len, len);
    }
  }

  function commitEdit(move) {
    if (!state.editing) return;
    var e = state.editing;
    var value = e.value;
    if (String(value).charAt(0) === '=' && !isCalcCell(e.r, e.c)) {
      toast('Formula editing is unchanged; this prototype evaluates only the demo formulas.');
      return;
    }
    pushHistory();
    if (e.r === 1) {
      var cell = ensureCell(activeSheet(), 1, e.c);
      cell.v = value;
    } else {
      setCellValue(e.r, e.c, parseInput(value));
    }
    state.editing = null;
    if (move === 'down') {
      state.sel.ar = clamp(e.r + 1, 1, ROW_COUNT);
      state.sel.ac = e.c;
      state.sel.fr = state.sel.ar;
      state.sel.fc = state.sel.ac;
    } else if (move === 'right') {
      state.sel.ar = e.r;
      state.sel.ac = clamp(e.c + 1, 0, COLS - 1);
      state.sel.fr = state.sel.ar;
      state.sel.fc = state.sel.ac;
    }
    renderAll();
    scrollActiveIntoView();
    markDirty();
  }

  function cancelEdit() {
    state.editing = null;
    renderAll();
    el.gridScroll.focus();
  }

  function applyStyle(patch) {
    var range = rangeOf();
    pushHistory();
    for (var r = range.r1; r <= range.r2; r += 1) {
      for (var c = range.c1; c <= range.c2; c += 1) setCellStyle(r, c, patch);
    }
    renderAll();
    markDirty();
  }

  function toggleStyle(key) {
    var active = activeCell();
    var style = cellStyle(activeSheet(), active.r, active.c);
    var patch = {};
    patch[key] = !style[key];
    applyStyle(patch);
  }

  function applyAlign(value) {
    applyStyle({ align: value });
  }

  function applyFormat(fmt) {
    applyStyle({ fmt: fmt });
  }

  function applyBorder() {
    var active = activeCell();
    var style = cellStyle(activeSheet(), active.r, active.c);
    applyStyle({ border: style.border ? null : true });
  }

  function clearFormatting() {
    var range = rangeOf();
    pushHistory();
    for (var r = range.r1; r <= range.r2; r += 1) {
      for (var c = range.c1; c <= range.c2; c += 1) {
        var cell = activeSheet().cells[keyOf(r, c)];
        if (cell) {
          delete cell.style;
          if (!cell.v && !cell.f) delete activeSheet().cells[keyOf(r, c)];
        }
      }
    }
    renderAll();
    markDirty();
  }

  function copySelection() {
    var range = rangeOf();
    var lines = [];
    for (var r = range.r1; r <= range.r2; r += 1) {
      var cells = [];
      for (var c = range.c1; c <= range.c2; c += 1) cells.push(displayText(r, c));
      lines.push(cells.join('\t'));
    }
    state.clipboard = lines.join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(state.clipboard).catch(function () {});
    toast('Copied ' + rangeRef());
  }

  function pasteSelection() {
    if (!state.clipboard) { toast('Nothing to paste'); return; }
    var rows = state.clipboard.split('\n');
    var active = activeCell();
    var range = rangeOf();
    pushHistory();
    for (var r = 0; r < rows.length; r += 1) {
      var cols = rows[r].split('\t');
      for (var c = 0; c < cols.length; c += 1) {
        var rr = active.r + r;
        var cc = active.c + c;
        if (rr > ROW_COUNT || cc >= COLS) continue;
        if (isCalcCell(rr, cc)) continue;
        var cell = ensureCell(activeSheet(), rr, cc);
        cell.v = parseInput(cols[c]);
        delete cell.f;
      }
    }
    if (rows.length === 1 && rows[0].split('\t').length === 1 && range.r2 > range.r1) {
      for (var rr2 = range.r1; rr2 <= range.r2; rr2 += 1) {
        for (var cc2 = range.c1; cc2 <= range.c2; cc2 += 1) {
          if (rr2 === active.r && cc2 === active.c) continue;
          if (isCalcCell(rr2, cc2)) continue;
          var target = ensureCell(activeSheet(), rr2, cc2);
          target.v = parseInput(rows[0]);
          delete target.f;
        }
      }
    }
    state.editing = null;
    renderAll();
    markDirty();
  }

  function deleteSelection() {
    var range = rangeOf();
    pushHistory();
    for (var r = range.r1; r <= range.r2; r += 1) {
      for (var c = range.c1; c <= range.c2; c += 1) {
        if (r === 1 || isCalcCell(r, c)) continue;
        clearCell(r, c);
      }
    }
    renderAll();
    markDirty();
  }

  function selectAll() { selectRange(ROW_COUNT, COLS - 1, 1, 0); }

  function openMenu(anchor, items, options) {
    options = options || {};
    closeFloating();
    var menu = document.createElement('div');
    menu.className = 'menu';
    menu.setAttribute('role', 'menu');
    items.forEach(function (item) {
      if (item.type === 'label') {
        var label = document.createElement('div');
        label.className = 'menu-label';
        label.textContent = item.text;
        menu.appendChild(label);
        return;
      }
      if (item.type === 'separator') {
        var sep = document.createElement('div');
        sep.className = 'menu-sep';
        menu.appendChild(sep);
        return;
      }
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'menu-item';
      button.setAttribute('role', 'menuitem');
      if (item.disabled) button.setAttribute('aria-disabled', 'true');
      var check = item.checked ? icon('check') : '<span style="width:14px;height:14px;display:inline-block"></span>';
      button.innerHTML = check + (item.icon ? icon(item.icon) : '') + '<span>' + esc(item.label) + '</span>' + (item.hint ? '<span class="menu-hint">' + esc(item.hint) + '</span>' : '');
      button.addEventListener('click', function () {
        if (item.disabled) return;
        closeFloating();
        if (item.action) item.action();
      });
      menu.appendChild(button);
    });
    el.floating.appendChild(menu);
    positionFloating(menu, anchor, options.align);
    bindFloatingDismiss(anchor);
    var first = menu.querySelector('button:not([aria-disabled="true"])');
    if (first) first.focus();
    menu.addEventListener('keydown', function (event) {
      var buttons = $$('button:not([aria-disabled="true"])', menu);
      var index = buttons.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') { event.preventDefault(); buttons[(index + 1) % buttons.length].focus(); }
      if (event.key === 'ArrowUp') { event.preventDefault(); buttons[(index - 1 + buttons.length) % buttons.length].focus(); }
      if (event.key === 'Escape') { event.preventDefault(); closeFloating(); }
    });
    return menu;
  }

  function openPopover(anchor, build, options) {
    options = options || {};
    closeFloating();
    var pop = document.createElement('div');
    pop.className = 'popover';
    pop.setAttribute('role', 'dialog');
    if (options.width) pop.style.width = options.width + 'px';
    build(pop);
    el.floating.appendChild(pop);
    positionFloating(pop, anchor, options.align);
    bindFloatingDismiss(anchor);
    var focusable = pop.querySelector('[data-autofocus]') || pop.querySelector('input, textarea, button');
    if (focusable) focusable.focus();
    return pop;
  }

  function positionFloating(node, anchor, align) {
    var rect = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 12, right: 12, top: 12, bottom: 12 };
    var width = node.offsetWidth;
    var height = node.offsetHeight;
    var left = align === 'right' ? rect.right - width : rect.left;
    var top = rect.bottom + 6;
    if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
    if (left < 8) left = 8;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
    node.style.left = left + 'px';
    node.style.top = top + 'px';
  }

  function bindFloatingDismiss(anchor) {
    setTimeout(function () {
      document.addEventListener('pointerdown', onFloatingOutside);
      document.addEventListener('keydown', onFloatingKey);
    }, 0);
    function onFloatingOutside(event) {
      if (el.floating.contains(event.target) || (anchor && anchor.contains(event.target))) return;
      closeFloating();
    }
    function onFloatingKey(event) {
      if (event.key === 'Escape') { event.preventDefault(); closeFloating(); }
    }
    el.floating._outside = onFloatingOutside;
    el.floating._key = onFloatingKey;
  }

  function closeFloating() {
    if (el.floating._outside) document.removeEventListener('pointerdown', el.floating._outside);
    if (el.floating._key) document.removeEventListener('keydown', el.floating._key);
    el.floating._outside = null;
    el.floating._key = null;
    el.floating.innerHTML = '';
  }

  function showNumberMenu(anchor) {
    var active = activeCell();
    var current = cellStyle(activeSheet(), active.r, active.c).fmt || 'general';
    var items = ['general', 'number', 'integer', 'currency', 'percent', 'date'].map(function (fmt) {
      return { label: FMT_LABEL[fmt], checked: current === fmt, action: function () { applyFormat(fmt); } };
    });
    openMenu(anchor, [{ type: 'label', text: 'Number format' }].concat(items));
  }

  function showBorderMenu(anchor) {
    var active = activeCell();
    var current = cellStyle(activeSheet(), active.r, active.c).border;
    openMenu(anchor, [
      { type: 'label', text: 'Borders' },
      { label: 'All borders', checked: !!current, action: applyBorder },
      { label: 'No borders', action: function () { applyStyle({ border: null }); } }
    ]);
  }

  function showInsertMenu(anchor) {
    openMenu(anchor, [
      { type: 'label', text: 'Rows' },
      { label: 'Insert row above', icon: 'insert', action: function () { insertRow(true); } },
      { label: 'Insert row below', icon: 'insert', action: function () { insertRow(false); } },
      { type: 'separator' },
      { label: 'Insert column', icon: 'insert', disabled: true, hint: 'Phase 2' }
    ]);
  }

  function showDeleteMenu(anchor) {
    openMenu(anchor, [
      { type: 'label', text: 'Delete' },
      { label: 'Delete row', icon: 'delete', action: deleteRow },
      { label: 'Delete column', icon: 'delete', disabled: true, hint: 'Phase 2' }
    ]);
  }

  function showSortMenu(anchor) {
    openMenu(anchor, [
      { type: 'label', text: 'Sort by ' + headerLabel(activeCell().c) },
      { label: 'Sort A to Z', icon: 'sort', action: function () { sortSheet(1); } },
      { label: 'Sort Z to A', icon: 'sort', action: function () { sortSheet(-1); } }
    ]);
  }

  function showFilterMenu(anchor) {
    var sheet = activeSheet();
    var col = activeCell().c;
    var values = [];
    if (sheet.totalRow) {
      for (var r = 2; r < sheet.totalRow; r += 1) {
        var value = displayText(r, col);
        if (value !== '' && values.indexOf(value) === -1) values.push(value);
      }
    }
    if (!values.length) {
      openMenu(anchor, [{ type: 'label', text: 'Filter' }, { label: 'No values in this column', disabled: true }]);
      return;
    }
    var items = values.slice(0, 8).map(function (value) {
      var checked = sheet.filter && sheet.filter.col === col && sheet.filter.value === value;
      return { label: String(value), checked: checked, action: function () { applyFilter(col, String(value)); } };
    });
    var menu = [{ type: 'label', text: 'Filter by ' + headerLabel(col) }].concat(items);
    if (sheet.filter) menu.push({ type: 'separator' }, { label: 'Clear filter', action: clearFilter });
    openMenu(anchor, menu);
  }

  function showFreezeMenu(anchor) {
    var sheet = activeSheet();
    openMenu(anchor, [
      { type: 'label', text: 'Freeze panes' },
      { label: 'Freeze first row', checked: sheet.freezeRow, action: function () { sheet.freezeRow = !sheet.freezeRow; renderAll(); } },
      { label: 'Freeze first column', checked: sheet.freezeCol, action: function () { sheet.freezeCol = !sheet.freezeCol; renderAll(); } },
      { label: 'Unfreeze', action: function () { sheet.freezeRow = false; sheet.freezeCol = false; renderAll(); } }
    ]);
  }

  function showColorPicker(anchor, kind) {
    var colors = kind === 'text' ? TEXT_COLORS : FILL_COLORS;
    var active = activeCell();
    var current = kind === 'text' ? cellStyle(activeSheet(), active.r, active.c).color : cellStyle(activeSheet(), active.r, active.c).bg;
    openPopover(anchor, function (pop) {
      pop.style.width = '196px';
      var title = document.createElement('p');
      title.className = 'popover-title';
      title.textContent = kind === 'text' ? 'Text color' : 'Fill color';
      pop.appendChild(title);
      var grid = document.createElement('div');
      grid.className = 'color-grid';
      var none = document.createElement('button');
      none.type = 'button';
      none.className = 'swatch none';
      none.setAttribute('aria-label', 'No color');
      none.setAttribute('aria-pressed', current ? 'false' : 'true');
      none.addEventListener('click', function () { applyStyle(kind === 'text' ? { color: null } : { bg: null }); closeFloating(); });
      grid.appendChild(none);
      colors.forEach(function (color) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'swatch';
        button.style.background = color;
        button.setAttribute('aria-label', color);
        button.setAttribute('aria-pressed', current === color ? 'true' : 'false');
        button.addEventListener('click', function () {
          applyStyle(kind === 'text' ? { color: color } : { bg: color });
          closeFloating();
        });
        grid.appendChild(button);
      });
      pop.appendChild(grid);
    }, { width: 196 });
  }

  function showExportMenu(anchor) {
    openMenu(anchor, [
      { type: 'label', text: 'Export' },
      { label: 'CSV (this sheet)', icon: 'export', hint: '.csv', action: downloadCsv },
      { label: 'XLSX (all sheets)', icon: 'export', hint: 'Unchanged', action: function () { toast('XLSX export is unchanged in the production plugin.'); } },
      { label: 'Print preview', icon: 'sheet', action: function () { toast('Print uses the same surface in the production plugin.'); } }
    ], { align: 'right' });
  }

  function showHeaderMore(anchor) {
    openMenu(anchor, [
      { type: 'label', text: 'Artifact' },
      { label: 'Version history', icon: 'history', action: function () { openHistory(anchor); } },
      { label: 'Keyboard shortcuts', icon: 'keyboard', action: openShortcuts },
      { type: 'separator' },
      { label: state.theme === 'dark' ? 'Use light theme' : 'Use dark theme', icon: state.theme === 'dark' ? 'sun' : 'moon', action: function () { setTheme(state.theme === 'dark' ? 'light' : 'dark'); } },
      { label: state.view === 'workspace' ? 'Open panel view' : 'Open full sheet', icon: state.view === 'workspace' ? 'collapse' : 'expand', action: function () { setView(state.view === 'workspace' ? 'panel' : 'workspace'); } },
      { type: 'separator' },
      { label: 'About this prototype', icon: 'sheet', action: openAbout }
    ], { align: 'right' });
  }

  function showToolbarMore(anchor) {
    var style = cellStyle(activeSheet(), activeCell().r, activeCell().c);
    var font = style.font || 'system';
    var size = style.size || 13;
    var items;
    if (window.innerWidth <= 520) {
      items = [
        { type: 'label', text: 'Font' },
        { label: 'System', checked: font === 'system', action: function () { applyStyle({ font: 'system' }); } },
        { label: 'Serif', checked: font === 'georgia', action: function () { applyStyle({ font: 'georgia' }); } },
        { label: 'Mono', checked: font === 'mono', action: function () { applyStyle({ font: 'mono' }); } },
        { label: '12 px', checked: size === 12, action: function () { applyStyle({ size: 12 }); } },
        { label: '13 px', checked: size === 13, action: function () { applyStyle({ size: 13 }); } },
        { label: '14 px', checked: size === 14, action: function () { applyStyle({ size: 14 }); } },
        { label: '16 px', checked: size === 16, action: function () { applyStyle({ size: 16 }); } },
        { type: 'separator' },
        { type: 'label', text: 'Text' },
        { label: 'Text color', action: function () { showColorPicker(anchor, 'text'); } },
        { label: 'Fill color', icon: 'fill', action: function () { showColorPicker(anchor, 'fill'); } },
        { label: 'Borders', icon: 'borders', action: function () { showBorderMenu(anchor); } },
        { label: 'Wrap text', checked: !!style.wrap, action: function () { toggleStyle('wrap'); } },
        { label: 'Strikethrough', checked: !!style.strike, action: function () { toggleStyle('strike'); } },
        { type: 'separator' },
        { type: 'label', text: 'Data' },
        { label: 'Sort', icon: 'sort', action: function () { showSortMenu(anchor); } },
        { label: 'Filter', icon: 'filter', action: function () { showFilterMenu(anchor); } },
        { label: 'Freeze panes', icon: 'freeze', action: function () { showFreezeMenu(anchor); } },
        { type: 'separator' },
        { type: 'label', text: 'Rows' },
        { label: 'Insert row above', icon: 'insert', action: function () { insertRow(true); } },
        { label: 'Insert row below', icon: 'insert', action: function () { insertRow(false); } },
        { label: 'Delete row', icon: 'delete', action: deleteRow },
        { type: 'separator' },
        { type: 'label', text: 'Format' },
        { label: 'Clear formatting', icon: 'close', action: clearFormatting },
        { type: 'separator' },
        { type: 'label', text: 'Later' },
        { label: 'Merge cells', icon: 'merge', disabled: true, hint: 'Phase 2' },
        { label: 'Conditional formatting', icon: 'filter', disabled: true, hint: 'Phase 2' },
        { label: 'Charts', icon: 'sort', disabled: true, hint: 'Phase 2' },
        { type: 'separator' },
        { label: 'Keyboard shortcuts', icon: 'keyboard', action: openShortcuts },
        { label: 'Reset prototype', icon: 'history', action: function () { location.reload(); } }
      ];
    } else {
      items = [
        { type: 'label', text: 'Format' },
        { label: 'Clear formatting', icon: 'close', action: clearFormatting },
        { type: 'separator' },
        { label: 'Keyboard shortcuts', icon: 'keyboard', action: openShortcuts },
        { type: 'separator' },
        { type: 'label', text: 'Later' },
        { label: 'Merge cells', icon: 'merge', disabled: true, hint: 'Phase 2' },
        { label: 'Conditional formatting', icon: 'filter', disabled: true, hint: 'Phase 2' },
        { label: 'Charts', icon: 'sort', disabled: true, hint: 'Phase 2' },
        { type: 'separator' },
        { label: 'Reset prototype', icon: 'history', action: function () { location.reload(); } }
      ];
    }
    openMenu(anchor, items, { align: 'right' });
  }

  function showTabMore(anchor) {
    openMenu(anchor, [
      { label: 'Rename sheet', icon: 'sheet', action: function () { state.renaming = state.active; renderTabs(); } },
      { label: 'Duplicate sheet', icon: 'copy', action: duplicateSheet },
      { label: 'Delete sheet', icon: 'delete', disabled: state.sheets.length < 2, action: deleteSheet }
    ], { align: 'right' });
  }

  function applyFilter(col, value) {
    var sheet = activeSheet();
    sheet.filter = { col: col, value: value };
    var range = rangeOf();
    if (range.r1 >= 2 && range.r1 < sheet.totalRow && displayText(range.r1, col) !== value) {
      state.sel.ar = 2;
      state.sel.ac = 0;
      state.sel.fr = 2;
      state.sel.fc = 0;
    }
    renderAll();
    toast('Filtered by ' + headerLabel(col));
  }

  function clearFilter() {
    activeSheet().filter = null;
    renderAll();
  }

  function sortSheet(direction) {
    var sheet = activeSheet();
    var active = activeCell();
    if (!sheet.totalRow || active.r < 2 || active.r >= sheet.totalRow) { toast('Select a data row to sort'); return; }
    var col = active.c;
    var rows = [];
    for (var r = 2; r < sheet.totalRow; r += 1) {
      var row = { cells: {}, value: displayText(r, col) };
      for (var c = 0; c < COLS; c += 1) row.cells[c] = sheet.cells[keyOf(r, c)] || null;
      rows.push(row);
    }
    rows.sort(function (a, b) {
      var left = a.value;
      var right = b.value;
      if (typeof left === 'number' && typeof right === 'number') return (left - right) * direction;
      return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' }) * direction;
    });
    pushHistory();
    for (var i = 0; i < rows.length; i += 1) {
      for (var c2 = 0; c2 < COLS; c2 += 1) {
        var key = keyOf(i + 2, c2);
        if (rows[i].cells[c2]) sheet.cells[key] = rows[i].cells[c2];
        else delete sheet.cells[key];
      }
    }
    renderAll();
    markDirty();
    toast('Sorted by ' + headerLabel(col));
  }


  function insertRow(above) {
    var sheet = activeSheet();
    if (!sheet.totalRow) { toast('Insert a header first in the production editor.'); return; }
    var at = clamp(activeCell().r, 2, sheet.totalRow);
    if (!above && at < sheet.totalRow) at += 1;
    if (at > sheet.totalRow) at = sheet.totalRow;
    pushHistory();
    var next = {};
    Object.keys(sheet.cells).forEach(function (key) {
      var parts = key.split(':');
      var r = Number(parts[0]);
      var c = parts[1];
      next[keyOf(r >= at ? r + 1 : r, c)] = sheet.cells[key];
    });
    sheet.cells = next;
    sheet.cells[keyOf(at, 4)] = { style: { fmt: 'currency' } };
    sheet.cells[keyOf(at, 5)] = { style: { fmt: 'percent' } };
    sheet.totalRow += 1;
    sheet.noteRow += 1;
    state.sel.ar = at;
    state.sel.ac = 0;
    state.sel.fr = at;
    state.sel.fc = 0;
    renderAll();
    markDirty();
    toast('Row inserted');
  }

  function deleteRow() {
    var sheet = activeSheet();
    var r = activeCell().r;
    if (!sheet.totalRow || r < 2 || r >= sheet.totalRow) { toast('Select a data row to delete'); return; }
    pushHistory();
    var next = {};
    Object.keys(sheet.cells).forEach(function (key) {
      var parts = key.split(':');
      var row = Number(parts[0]);
      var c = parts[1];
      if (row === r) return;
      next[keyOf(row > r ? row - 1 : row, c)] = sheet.cells[key];
    });
    sheet.cells = next;
    sheet.totalRow -= 1;
    sheet.noteRow -= 1;
    state.sel.ar = clamp(r, 2, Math.max(2, sheet.totalRow - 1));
    state.sel.ac = 0;
    state.sel.fr = state.sel.ar;
    state.sel.fc = 0;
    renderAll();
    markDirty();
    toast('Row deleted');
  }

  function downloadCsv() {
    var sheet = activeSheet();
    var rows = [];
    var lastRow = sheet.noteRow || sheet.totalRow || 1;
    for (var r = 1; r <= lastRow; r += 1) {
      var cells = [];
      for (var c = 0; c < COLS; c += 1) {
        var text = displayText(r, c);
        if (text.indexOf(',') !== -1 || text.indexOf('"') !== -1 || text.indexOf('\n') !== -1) text = '"' + text.split('"').join('""') + '"';
        cells.push(text);
      }
      rows.push(cells.join(','));
    }
    var blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = sheet.name + '.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('CSV downloaded');
  }

  function openFind(anchor) {
    var pop = openPopover(anchor, function (node) {
      node.className = 'popover find-card';
      node.innerHTML = '<div class="find-row"><input class="find-input" data-autofocus type="search" placeholder="Find in sheet" aria-label="Find in sheet" value="' + esc(state.find.query) + '"><span class="find-count" id="findCount">0 of 0</span><button type="button" class="btn ghost icon" id="findPrev" aria-label="Previous match">' + icon('chevron-up') + '</button><button type="button" class="btn ghost icon" id="findNext" aria-label="Next match">' + icon('chevron-right') + '</button><button type="button" class="btn ghost icon" id="findClose" aria-label="Close find">' + icon('close') + '</button></div>';
      var input = $('.find-input', node);
      var count = $('#findCount', node);
      var updateCount = function () {
        count.textContent = state.find.matches.length ? (state.find.index + 1) + ' of ' + state.find.matches.length : 'No matches';
      };
      input.addEventListener('input', function () {
        state.find.query = input.value;
        state.find.index = 0;
        computeMatches();
        renderGrid();
        updateCount();
        scrollToMatch();
      });
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') { event.preventDefault(); stepFind(event.shiftKey ? -1 : 1); updateCount(); }
        if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
      });
      $('#findPrev', node).addEventListener('click', function () { stepFind(-1); updateCount(); });
      $('#findNext', node).addEventListener('click', function () { stepFind(1); updateCount(); });
      $('#findClose', node).addEventListener('click', closeFind);
      state.find.open = true;
      computeMatches();
      updateCount();
    }, { width: 340 });
    var gridRect = el.gridScroll.getBoundingClientRect();
    pop.style.top = (gridRect.top + 8) + 'px';
    pop.style.left = Math.max(8, gridRect.right - pop.offsetWidth - 12) + 'px';
    return pop;
  }

  function computeMatches() {
    state.find.matches = [];
    var query = state.find.query.toLowerCase();
    if (!query) return;
    for (var r = 1; r <= ROW_COUNT; r += 1) {
      for (var c = 0; c < COLS; c += 1) {
        if (displayText(r, c).toLowerCase().indexOf(query) !== -1) state.find.matches.push(keyOf(r, c));
      }
    }
  }

  function stepFind(delta) {
    if (!state.find.matches.length) return;
    state.find.index = (state.find.index + delta + state.find.matches.length) % state.find.matches.length;
    renderGrid();
    scrollToMatch();
    var count = $('#findCount');
    if (count) count.textContent = (state.find.index + 1) + ' of ' + state.find.matches.length;
  }

  function scrollToMatch() {
    var key = state.find.matches[state.find.index];
    if (!key) return;
    var parts = key.split(':');
    var cell = $('td[data-r="' + parts[0] + '"][data-c="' + parts[1] + '"]', el.sheetBody);
    if (cell) cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function closeFind() {
    state.find.query = '';
    state.find.matches = [];
    state.find.index = 0;
    state.find.open = false;
    closeFloating();
    renderAll();
  }

  function openAgent(anchor) {
    var range = rangeOf();
    var quote = selectionQuote(range);
    var suggestion = range.c1 <= 5 && range.c2 >= 5
      ? 'Make the Share column easier to compare. Keep the formulas and the stored values, right-align the numbers, and improve the header.'
      : 'Make this range easier to scan. Keep the formulas and the stored values, and align the numbers.';
    openPopover(anchor, function (node) {
      node.className = 'popover agent-card';
      node.innerHTML =
        '<p class="popover-title">Edit with agent</p>' +
        '<p class="popover-note">The agent receives the selected range, not the whole workbook.</p>' +
        '<div style="margin:8px 0 0"><span class="agent-range">' + icon('sheet') + esc(activeSheet().name) + '!' + esc(rangeRef()) + '</span></div>' +
        '<pre class="agent-quote" aria-label="Selected range quote">' + esc(quote) + '</pre>' +
        '<textarea class="agent-textarea" data-autofocus aria-label="Request">' + esc(suggestion) + '</textarea>' +
        '<div class="agent-actions"><button type="button" class="btn ghost" data-action="agent-cancel">Cancel</button><button type="button" class="btn outline" data-action="agent-chat">Open chat</button><button type="button" class="btn primary" data-action="agent-copy">Copy request</button></div>';
      var area = $('.agent-textarea', node);
      $('[data-action="agent-cancel"]', node).addEventListener('click', closeFloating);
      $('[data-action="agent-copy"]', node).addEventListener('click', function () { copyAgentRequest(area.value); closeFloating(); });
      $('[data-action="agent-chat"]', node).addEventListener('click', function () { openAgentChat(area.value); closeFloating(); });
    }, { width: 360 });
  }

  function selectionQuote(range) {
    var sheet = activeSheet();
    var lines = [sheet.name + '!' + rangeRef()];
    var lastRow = Math.min(range.r2, range.r1 + 4);
    for (var r = range.r1; r <= lastRow; r += 1) {
      var cells = [];
      for (var c = range.c1; c <= Math.min(range.c2, range.c1 + 5); c += 1) cells.push(displayText(r, c));
      lines.push(cells.join(' | '));
    }
    if (range.r2 > lastRow) lines.push('…');
    return lines.join('\n');
  }

  function copyAgentRequest(text) {
    var done = function () { toast('Request copied. Paste it into chat to send.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(done);
    else done();
  }

  function openAgentChat(text) {
    setView('workspace');
    el.app.setAttribute('data-chat', 'open');
    updateLayout();
    el.chatInput.value = text;
    el.chatInput.focus();
    el.chatInput.setSelectionRange(el.chatInput.value.length, el.chatInput.value.length);
  }

  function openHistory(anchor) {
    openPopover(anchor, function (node) {
      node.className = 'popover';
      node.innerHTML = '<p class="popover-title">Version history</p>' +
        '<div class="menu-item" style="height:auto;padding:6px 8px;align-items:flex-start"><span class="menu-check">' + icon('check') + '</span><span><b>v2</b><br><span class="popover-note">Current · just now</span></span></div>' +
        '<div class="menu-item" style="height:auto;padding:6px 8px;align-items:flex-start"><span class="menu-check"></span><span><b>v1</b><br><span class="popover-note">1 day ago · 8 cells changed</span></span></div>' +
        '<div class="popover-actions"><button type="button" class="btn outline" data-restore>Restore v1</button></div>';
      $('[data-restore]', node).addEventListener('click', function () { closeFloating(); toast('Restore is a placeholder in this prototype.'); });
    });
  }

  function openShortcuts() {
    openModal('Keyboard shortcuts',
      '<div class="shortcut-grid">' +
      '<span>Move the active cell</span><span class="kbd">Arrow keys</span>' +
      '<span>Extend the selection</span><span class="kbd">Shift + Arrow</span>' +
      '<span>Edit the active cell</span><span class="kbd">F2</span>' +
      '<span>Commit and move down</span><span class="kbd">Enter</span>' +
      '<span>Commit and move right</span><span class="kbd">Tab</span>' +
      '<span>Cancel an edit</span><span class="kbd">Esc</span>' +
      '<span>Copy / paste</span><span class="kbd">Ctrl C / Ctrl V</span>' +
      '<span>Undo / redo</span><span class="kbd">Ctrl Z / Ctrl Shift Z</span>' +
      '<span>Find</span><span class="kbd">Ctrl F</span>' +
      '<span>Bold / italic / underline</span><span class="kbd">Ctrl B / I / U</span>' +
      '<span>Clear contents</span><span class="kbd">Delete</span>' +
      '<span>Select all</span><span class="kbd">Ctrl A</span>' +
      '</div>' +
      '<p class="modal-note">The prototype keeps the production keyboard model. Formula evaluation is unchanged; the demo evaluates the budget formulas.</p>'
    );
  }

  function openAbout() {
    openModal('About this prototype',
      '<p class="popover-note" style="font-size:12px">A clickable prototype for the sheet workspace. The full-width layout, command bar, formula rail, grid selection and editing, formatting, sort, filter, freeze, find, agent request, CSV export, theme, and panel/workspace behavior all work.</p>' +
      '<p class="modal-note">Simulated here: formula evaluation is limited to the demo data, XLSX export and version restore show placeholders, and the chat reply is canned. The production plugin keeps its existing JSON model, evaluator, versioning, and export.</p>'
    );
  }

  function openModal(title, body) {
    el.modalLayer.hidden = false;
    el.modalLayer.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><div class="modal-head"><div class="modal-title">' + esc(title) + '</div><button type="button" class="btn ghost icon modal-close" aria-label="Close">' + icon('close') + '</button></div><div class="modal-body">' + body + '</div></div>';
    var close = function () { el.modalLayer.hidden = true; el.modalLayer.innerHTML = ''; };
    $('.modal-close', el.modalLayer).addEventListener('click', close);
    el.modalLayer.onpointerdown = function (event) { if (event.target === el.modalLayer) close(); };
    el.modalLayer._close = close;
    setTimeout(function () { $('.modal-close', el.modalLayer).focus(); }, 0);
  }

  function closeModal() {
    if (el.modalLayer._close) el.modalLayer._close();
  }

  function setTheme(theme) {
    state.theme = theme;
    if (theme === 'dark') document.body.setAttribute('data-ds-dark-theme', '');
    else document.body.removeAttribute('data-ds-dark-theme');
    $$('[data-proto-theme]').forEach(function (button) { button.classList.toggle('is-on', button.getAttribute('data-proto-theme') === theme); });
  }

  function setView(view) {
    state.view = view;
    el.app.setAttribute('data-view', view);
    if (view === 'workspace') el.app.removeAttribute('data-chat');
    $$('[data-proto-view]').forEach(function (button) { button.classList.toggle('is-on', button.getAttribute('data-proto-view') === view); });
    var expand = $('[data-action="expand"]', el.sheetSurface);
    if (expand) {
      expand.setAttribute('data-tip', view === 'workspace' ? 'Collapse to panel' : 'Open full sheet');
      expand.setAttribute('aria-label', view === 'workspace' ? 'Collapse to panel' : 'Open full sheet');
    }
    updateLayout();
  }

  function updateLayout() {
    var width = el.sheetSurface ? el.sheetSurface.clientWidth : window.innerWidth;
    var layout = width < 760 ? 'narrow' : width < 1040 ? 'compact' : 'full';
    if (el.sheetSurface) el.sheetSurface.setAttribute('data-layout', layout);
    requestAnimationFrame(updateHScroll);
  }

  function updateHScroll() {
    if (!el.hScroll) return;
    var scroll = el.gridScroll;
    var max = scroll.scrollWidth - scroll.clientWidth;
    if (max <= 1) { el.hScroll.hidden = true; return; }
    el.hScroll.hidden = false;
    var track = el.hScroll.clientWidth;
    var thumb = Math.max(40, Math.round(track * scroll.clientWidth / scroll.scrollWidth));
    var left = Math.round((scroll.scrollLeft / max) * (track - thumb));
    el.hThumb.style.width = thumb + 'px';
    el.hThumb.style.left = clamp(left, 0, track - thumb) + 'px';
  }

  function markDirty() {
    state.saving = true;
    renderSaveState();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      state.saving = false;
      renderSaveState();
    }, 650);
  }

  function toast(message) {
    clearTimeout(toastTimer);
    el.toast.textContent = message;
    el.toast.classList.add('show');
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); }, 2200);
  }

  function addSheet() {
    pushHistory();
    var name = 'Sheet ' + (state.sheets.length + 1);
    state.sheets.push(makeBlankSheet(name));
    state.active = state.sheets.length - 1;
    state.sel = { ar: 1, ac: 0, fr: 1, fc: 0 };
    state.editing = null;
    renderAll();
    markDirty();
    toast(name + ' added');
  }

  function duplicateSheet() {
    pushHistory();
    var copy = JSON.parse(JSON.stringify(activeSheet()));
    copy.name = copy.name + ' copy';
    state.sheets.push(copy);
    state.active = state.sheets.length - 1;
    renderAll();
    markDirty();
    toast('Sheet duplicated');
  }

  function deleteSheet() {
    if (state.sheets.length < 2) return;
    pushHistory();
    state.sheets.splice(state.active, 1);
    state.active = clamp(state.active, 0, state.sheets.length - 1);
    state.sel = { ar: 1, ac: 0, fr: 1, fc: 0 };
    renderAll();
    markDirty();
    toast('Sheet deleted');
  }

  function startRename(index) {
    state.renaming = index;
    renderTabs();
  }

  function commitRename(input) {
    var index = Number(input.getAttribute('data-rename'));
    var value = input.value.trim();
    if (value) state.sheets[index].name = value;
    state.renaming = -1;
    renderAll();
    markDirty();
  }

  function bind() {
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        if (!el.modalLayer.hidden) { event.preventDefault(); closeModal(); return; }
        if (state.editing) { event.preventDefault(); cancelEdit(); }
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '/') {
        event.preventDefault();
        openShortcuts();
      }
    });

    $$('[data-proto-view]').forEach(function (button) {
      button.addEventListener('click', function () { setView(button.getAttribute('data-proto-view')); });
    });
    $$('[data-proto-theme]').forEach(function (button) {
      button.addEventListener('click', function () { setTheme(button.getAttribute('data-proto-theme')); });
    });
    $('#protoReset').addEventListener('click', function () { location.reload(); });

    el.sheetSurface.addEventListener('click', function (event) {
      var button = event.target.closest('[data-action]');
      if (!button) return;
      var action = button.getAttribute('data-action');
      if (action === 'chat') {
        if (state.view === 'panel') { el.chatInput.focus(); }
        else {
          if (el.app.getAttribute('data-chat') === 'open') el.app.removeAttribute('data-chat');
          else el.app.setAttribute('data-chat', 'open');
          updateLayout();
        }
      }
      if (action === 'history') openHistory(button);
      if (action === 'export') showExportMenu(button);
      if (action === 'agent') openAgent(button);
      if (action === 'more') showHeaderMore(button);
      if (action === 'expand') setView(state.view === 'workspace' ? 'panel' : 'workspace');
    });

    el.commandBar.addEventListener('click', function (event) {
      var button = event.target.closest('[data-action]');
      if (!button) return;
      var action = button.getAttribute('data-action');
      if (action === 'undo') { undo(); return; }
      if (action === 'redo') { redo(); return; }
      if (action === 'paint') { toast('Paint format is a Phase 2 item.'); return; }
      if (action === 'bold' || action === 'italic' || action === 'underline') { toggleStyle(action); return; }
      if (action === 'strike') { toggleStyle('strike'); return; }
      if (action === 'textColor') { showColorPicker(button, 'text'); return; }
      if (action === 'fillColor') { showColorPicker(button, 'fill'); return; }
      if (action.indexOf('align-') === 0) { applyAlign(action.slice(6)); return; }
      if (action === 'wrap') { toggleStyle('wrap'); return; }
      if (action === 'borders') { showBorderMenu(button); return; }
      if (action === 'numberFormat') { showNumberMenu(button); return; }
      if (action === 'insert') { showInsertMenu(button); return; }
      if (action === 'delete') { showDeleteMenu(button); return; }
      if (action === 'sort') { showSortMenu(button); return; }
      if (action === 'filter') { showFilterMenu(button); return; }
      if (action === 'freeze') { showFreezeMenu(button); return; }
      if (action === 'find') { openFind(button); return; }
      if (action === 'toolbarMore') { showToolbarMore(button); return; }
    });

    el.commandBar.addEventListener('change', function (event) {
      var target = event.target;
      if (target.id === 'fontFamily') applyStyle({ font: target.value });
      if (target.id === 'fontSize') applyStyle({ size: Number(target.value) });
    });

    el.formulaInput.addEventListener('focus', function () {
      if (state.editing) return;
      var active = activeCell();
      if (isCalcCell(active.r, active.c)) return;
      beginEdit(active.r, active.c, formulaText(active.r, active.c), 'bar');
    });
    el.formulaInput.addEventListener('input', function () {
      if (!state.editing) return;
      state.editing.value = el.formulaInput.value;
      var cellInput = $('.cell-input', el.sheetBody);
      if (cellInput) cellInput.value = el.formulaInput.value;
    });
    el.formulaInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); commitEdit('down'); }
      if (event.key === 'Tab') { event.preventDefault(); commitEdit('right'); }
      if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); }
    });
    el.formulaInput.addEventListener('blur', function () {
      if (!state.editing || state.editing.source !== 'bar') return;
      setTimeout(function () {
        if (document.activeElement === el.formulaInput || document.activeElement === el.formulaCancel || document.activeElement === el.formulaCommit) return;
        if (state.editing) commitEdit(null);
      }, 80);
    });
    el.formulaCancel.addEventListener('click', cancelEdit);
    el.formulaCommit.addEventListener('click', function () { commitEdit(null); el.gridScroll.focus(); });
    el.nameBox.addEventListener('click', function () { toast('Type A1 or A1:F8 to jump in the production editor.'); });
    el.askRange.parentElement.addEventListener('click', function () { openAgent($('#askAgentBtn')); });

    el.gridScroll.addEventListener('mousedown', function (event) {
      if (event.target.closest('.cell-input')) return;
      var fill = event.target.closest('[data-fill-handle]');
      if (fill) {
        event.preventDefault();
        drag = { mode: 'fill', r: activeCell().r, c: activeCell().c };
        document.addEventListener('mousemove', onGridMouseMove);
        document.addEventListener('mouseup', onGridMouseUp, { once: true });
        return;
      }
      var td = event.target.closest('td[data-r]');
      if (td) {
        event.preventDefault();
        if (state.editing) commitEdit(null);
        var r = Number(td.getAttribute('data-r'));
        var c = Number(td.getAttribute('data-c'));
        selectCell(r, c, event.shiftKey);
        drag = { mode: 'select', ar: state.sel.ar, ac: state.sel.ac };
        document.addEventListener('mousemove', onGridMouseMove);
        document.addEventListener('mouseup', onGridMouseUp, { once: true });
        el.gridScroll.focus();
        return;
      }
      var rowhead = event.target.closest('th[data-row]');
      if (rowhead) {
        event.preventDefault();
        if (state.editing) commitEdit(null);
        var row = Number(rowhead.getAttribute('data-row'));
        selectRange(row, COLS - 1, row, 0);
        return;
      }
      var colhead = event.target.closest('th[data-col]');
      if (colhead) {
        event.preventDefault();
        if (state.editing) commitEdit(null);
        var column = Number(colhead.getAttribute('data-col'));
        selectRange(ROW_COUNT, column, 1, column);
        return;
      }
      var corner = event.target.closest('.col-letter.corner');
      if (corner) { event.preventDefault(); selectAll(); }
    });

    el.gridScroll.addEventListener('scroll', updateHScroll);
    el.hScroll.addEventListener('pointerdown', function (event) {
      if (event.target === el.hThumb) return;
      var rect = el.hScroll.getBoundingClientRect();
      var track = el.hScroll.clientWidth;
      var thumb = el.hThumb.offsetWidth;
      var max = el.gridScroll.scrollWidth - el.gridScroll.clientWidth;
      if (max <= 0) return;
      var ratio = (event.clientX - rect.left - thumb / 2) / Math.max(1, track - thumb);
      el.gridScroll.scrollLeft = clamp(ratio, 0, 1) * max;
      updateHScroll();
    });
    el.hThumb.addEventListener('pointerdown', function (event) {
      event.preventDefault();
      event.stopPropagation();
      var startX = event.clientX;
      var startLeft = el.gridScroll.scrollLeft;
      var track = el.hScroll.clientWidth - el.hThumb.offsetWidth;
      var max = el.gridScroll.scrollWidth - el.gridScroll.clientWidth;
      var move = function (ev) {
        var delta = ev.clientX - startX;
        el.gridScroll.scrollLeft = clamp(startLeft + (delta / Math.max(1, track)) * max, 0, max);
        updateHScroll();
      };
      var up = function () {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });

    el.gridScroll.addEventListener('dblclick', function (event) {
      var td = event.target.closest('td[data-r]');
      if (!td) return;
      var r = Number(td.getAttribute('data-r'));
      var c = Number(td.getAttribute('data-c'));
      if (isCalcCell(r, c)) { toast('This cell is calculated. Edit Design or Build instead.'); return; }
      selectCell(r, c, false);
      beginEdit(r, c, formulaText(r, c), 'cell');
    });

    el.gridScroll.addEventListener('keydown', onGridKeyDown);

    el.gridScroll.addEventListener('input', function (event) {
      if (event.target.classList.contains('cell-input') && state.editing) {
        state.editing.value = event.target.value;
        el.formulaInput.value = event.target.value;
      }
    });
    el.gridScroll.addEventListener('keydown', function (event) {
      if (event.target.classList.contains('cell-input')) {
        if (event.key === 'Enter') { event.preventDefault(); commitEdit(event.shiftKey ? 'up' : 'down'); }
        if (event.key === 'Tab') { event.preventDefault(); commitEdit(event.shiftKey ? 'left' : 'right'); }
        if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); }
      }
    });
    el.gridScroll.addEventListener('focusout', function (event) {
      if (!event.target.classList.contains('cell-input')) return;
      if (state.editing && state.editing.value !== null) {
        var next = event.relatedTarget;
        if (next === el.formulaInput || (next && next.closest && next.closest('.formula-rail'))) return;
        setTimeout(function () { if (state.editing) commitEdit(null); }, 60);
      }
    });

    el.tabList.addEventListener('click', function (event) {
      var tab = event.target.closest('[data-tab]');
      if (!tab) return;
      state.active = Number(tab.getAttribute('data-tab'));
      state.sel = { ar: 1, ac: 0, fr: 1, fc: 0 };
      state.editing = null;
      state.find.matches = [];
      renderAll();
      updateLayout();
    });
    el.tabList.addEventListener('dblclick', function (event) {
      var tab = event.target.closest('[data-tab]');
      if (!tab) return;
      startRename(Number(tab.getAttribute('data-tab')));
    });
    el.tabList.addEventListener('keydown', function (event) {
      if (event.target.classList.contains('tab-input')) {
        if (event.key === 'Enter') { event.preventDefault(); commitRename(event.target); }
        if (event.key === 'Escape') { event.preventDefault(); state.renaming = -1; renderTabs(); }
      }
    });
    el.addSheet.addEventListener('click', addSheet);
    el.tabMore.addEventListener('click', function () { showTabMore(el.tabMore); });

    el.zoomOut.addEventListener('click', function () { state.zoom = Math.max(70, state.zoom - 10); renderGrid(); renderStatus(); });
    el.zoomIn.addEventListener('click', function () { state.zoom = Math.min(160, state.zoom + 10); renderGrid(); renderStatus(); });
    el.zoomValue.addEventListener('click', function () { state.zoom = 100; renderGrid(); renderStatus(); });
    $('#filterChipClear').addEventListener('click', clearFilter);

    el.chatCompose.addEventListener('submit', function (event) {
      event.preventDefault();
      var text = el.chatInput.value.trim();
      if (!text) return;
      appendChat('user', text);
      el.chatInput.value = '';
      setTimeout(function () { appendChat('agent', 'Got it. I kept the Share formulas and the stored values. I will update the selected range and leave the rest untouched.'); }, 600);
    });

    window.addEventListener('resize', updateLayout);
    if (window.ResizeObserver) new ResizeObserver(updateLayout).observe(el.sheetSurface);
  }

  function onGridMouseMove(event) {
    if (!drag) return;
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      var td = document.elementFromPoint(event.clientX, event.clientY);
      if (!td) return;
      var cell = td.closest('td[data-r]');
      if (!cell) return;
      var r = Number(cell.getAttribute('data-r'));
      var c = Number(cell.getAttribute('data-c'));
      if (drag.mode === 'select') {
        if (state.sel.fr === r && state.sel.fc === c) return;
        state.sel.fr = r;
        state.sel.fc = c;
        renderAll();
      }
      if (drag.mode === 'fill') {
        if (state.sel.fr === r && state.sel.fc === c) return;
        state.sel.fr = r;
        state.sel.fc = c;
        renderAll();
      }
    });
  }

  function onGridMouseUp() {
    document.removeEventListener('mousemove', onGridMouseMove);
    if (drag && drag.mode === 'fill') {
      var source = { r: drag.r, c: drag.c };
      var range = rangeOf();
      pushHistory();
      var sourceCell = activeSheet().cells[keyOf(source.r, source.c)];
      for (var r = range.r1; r <= range.r2; r += 1) {
        for (var c = range.c1; c <= range.c2; c += 1) {
          if (r === source.r && c === source.c) continue;
          if (isCalcCell(r, c)) continue;
          var target = ensureCell(activeSheet(), r, c);
          if (sourceCell && sourceCell.style) target.style = Object.assign({}, sourceCell.style);
          if (sourceCell && sourceCell.v !== undefined) target.v = sourceCell.v;
          if (sourceCell && sourceCell.f) target.f = sourceCell.f;
        }
      }
      state.editing = null;
      renderAll();
      markDirty();
      toast('Filled ' + rangeRef());
    }
    drag = null;
  }

  function onGridKeyDown(event) {
    if (event.target.classList.contains('cell-input') || event.target.classList.contains('formula-input')) return;
    var meta = event.ctrlKey || event.metaKey;
    var active = activeCell();
    if (meta) {
      var key = event.key.toLowerCase();
      if (key === 'c') { event.preventDefault(); copySelection(); return; }
      if (key === 'v') { event.preventDefault(); pasteSelection(); return; }
      if (key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
      if (key === 'y') { event.preventDefault(); redo(); return; }
      if (key === 'f') { event.preventDefault(); openFind($('[data-action="find"]', el.commandBar) || el.gridScroll); return; }
      if (key === 'b') { event.preventDefault(); toggleStyle('bold'); return; }
      if (key === 'i') { event.preventDefault(); toggleStyle('italic'); return; }
      if (key === 'u') { event.preventDefault(); toggleStyle('underline'); return; }
      if (key === 'a') { event.preventDefault(); selectAll(); return; }
    }
    if (event.key === 'ArrowUp') { event.preventDefault(); moveActive(-1, 0, event.shiftKey); return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); moveActive(1, 0, event.shiftKey); return; }
    if (event.key === 'ArrowLeft') { event.preventDefault(); moveActive(0, -1, event.shiftKey); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); moveActive(0, 1, event.shiftKey); return; }
    if (event.key === 'Enter') { event.preventDefault(); moveActive(event.shiftKey ? -1 : 1, 0, false); return; }
    if (event.key === 'Tab') { event.preventDefault(); moveActive(0, event.shiftKey ? -1 : 1, false); return; }
    if (event.key === 'Escape') { event.preventDefault(); selectCell(active.r, active.c, false); return; }
    if (event.key === 'F2') { event.preventDefault(); beginEdit(active.r, active.c, formulaText(active.r, active.c), 'cell'); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelection(); return; }
    if (event.key === 'Home') { event.preventDefault(); selectCell(active.r, 0, event.shiftKey); return; }
    if (event.key === 'End') { event.preventDefault(); selectCell(active.r, COLS - 1, event.shiftKey); return; }
    if (!meta && !event.altKey && event.key.length === 1) {
      event.preventDefault();
      if (isCalcCell(active.r, active.c)) { toast('This cell is calculated. Edit Design or Build instead.'); return; }
      beginEdit(active.r, active.c, event.key, 'cell');
    }
  }

  function appendChat(role, text) {
    var wrap = document.createElement('div');
    wrap.className = 'msg msg-' + role;
    wrap.innerHTML = '<div class="msg-body">' + esc(text) + '</div><div class="msg-meta">' + (role === 'user' ? 'You' : 'Artifact Studio') + ' <span class="dot-sep"></span> just now</div>';
    el.chatStream.appendChild(wrap);
    el.chatStream.scrollTop = el.chatStream.scrollHeight;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
