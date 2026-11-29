# FEAT-008 Sheet workspace and command bar

Status: shipped. Slices 1-6 are in, including the font-size field and the Data group. A follow-up adds double-click column auto-fit. Parth still needs to run the heavy client suite. A clickable prototype lives at [docs/prototypes/sheet-workspace/index.html](<docs/prototypes/sheet-workspace/index.html>).
Date: 2026-11-28.

## Outcome

A sheet artifact opens as a first-class workspace instead of a 647 px side panel. The surface gives the grid room, exposes the commands a person expects in a spreadsheet, and keeps the existing JSON workbook, evaluator, versioning, and export.

Out of scope: charts, pivot tables, conditional formatting, XLSX import, formula engine changes, and collaboration. A sheet still exports CSV and XLSX exactly as it does today.

## What is wrong today

The live audit at 1,440 px opened the sheet in a 647 px right panel. The grid got 599 px, the columns total 9,784 px, and Total and Share were cut off. The command bar is one row of icon buttons with no font controls, borders, sort, filter, freeze, or formula help. The grid has no fill handle, no sticky data header, and no always-visible horizontal scrollbar. The selection quote floats over the grid. The editor feels like an internal tool because the surface was designed as a preview, not an editor.

## Rules

1. A user click on a sheet opens it in the workspace by default. An automatic result and the session's right-sidebar gallery keep the review tab, which has an Open full sheet action and the same grid, command bar, and formula rail.
2. The workspace header shows the artifact title, project, saved version, save state, history, export, Edit with agent, and More. It never uses the sheet tab name as the artifact title.
3. The command bar groups History, Clipboard, Font, Alignment, Number, Cells, Data, and Find. It wraps to a second row when the groups do not fit, as at the 647 px panel, and stays one row at 700 px and wider. Below 520 px, a More menu holds the hidden groups.
4. Column letters stay fixed at the top. Row 1 is the data header and freezes by default below the letters; the first data column can freeze from the Freeze menu.
5. The active cell has a 2 px business-blue border. The active row and column headers use the same accent as a 2 px edge, not only a tint.
6. The selection can be filled from a visible handle at its bottom-right; dragging the handle copies the anchor cell's value and style over the range.
7. A horizontal scrollbar is always visible at the bottom of the grid when the columns overflow; it stays in the viewport while the rows scroll vertically.
8. The formula rail shows the active range, a formula input, and an Ask agent action. The action opens a popover with the selected range quote and a request that is copied, never sent.
9. Editing a calculated cell is refused with a message that names the input cells. The production editor keeps formulas editable; the prototype locks calculated cells to keep its demo coherent.
10. Every visible string is localized in EN and ZH. Every chrome color comes from a Harness token; artifact cell fills stay artifact content.
11. The grid keeps the existing virtualized 5,000 by 100 address space. The prototype's table is a fidelity device, not the production structure.
12. Undo, redo, autosave, versions, and export behavior do not change.
13. Double-clicking a column boundary fits that column to its widest displayed line; an empty column returns to the default width.

## Flow

1. The user clicks a sheet in a chat card, the composer's recent list, or the full-page gallery. The sheet opens in the workspace. An automatic result and the session's right-sidebar gallery open the review tab instead.
2. The header shows the artifact, version, and save state. The review tab carries Open full sheet.
3. The user selects a cell or range. The formula rail, command bar state, and status bar follow.
4. The user edits in the cell or formula bar. Enter commits down, Tab commits right, Escape cancels.
5. The agent request uses the selected range quote and the existing chat insertion path.
6. The user can open the same sheet in the review tab from the session's right-sidebar gallery. The draft is shared, so neither surface loses unsaved work.

## Approach

The sheet model, formula engine, operations, export, and host tools stay unchanged. This is a chrome and interaction change. The one-file reader should start in [src/client/sheet/editor.tsx](<src/client/sheet/editor.tsx>); the current chrome is in [src/client/styles.ts](<src/client/styles.ts>), the tab shell in [src/client/artifact-tab.tsx](<src/client/artifact-tab.tsx>), and the lazy mount in [src/client/sheet-view.tsx](<src/client/sheet-view.tsx>).

Keep the absolute-positioned virtualized cell layer. The prototype uses a table because 400 cells are enough to judge type, density, and states; the production grid must not become a table. Add the data-header band and the fixed horizontal scrollbar as siblings of the existing cell canvas, driven by the existing scroll values.

Reuse the shared Button, Menu, Tooltip, Input, and Switch primitives. The toolbar state derives from the active cell and the range. The agent popover reuses the selection quote in [src/client/review.ts](<src/client/review.ts>) and the tab's existing input insertion behavior; it never submits or sets a draft.

The layout uses a ResizeObserver on the sheet surface to set a layout attribute. The command bar wraps in CSS. The prototype proves the 679 px panel and the 1,440 px workspace.

## Slice 1, shipped

A user click on a sheet in a chat card, the composer's recent list, or the page's own gallery opens it in the full-page Artifacts page. An automatic card result, for a create or an update, stays in the right-sidebar review tab, so a tool result never moves the center away from the conversation. The page header is unchanged. The right-sidebar gallery keeps opening a sheet as a review tab, and that tab carries the last header control, Open full sheet, which routes the sheet to the page; selecting the page makes the shell collapse the right sidebar. The action is hidden while an old version is open, because the page would show the current version instead, and it is hidden in a shell with no layout service, because no page exists there.

`openInWorkspace` in [src/client/workspace.ts](<src/client/workspace.ts>) carries the request from the independent card and composer mounts to the page. The request is a shared store cell from `store.ts`, and the page clears it only when it still matches the address it selected, so a newer request is not dropped. A shell without the layout service falls back to the right sidebar, so the artifact still opens.

Live check at 1,440 and 700 px, light and dark: the page sheet measured 1,160 and 700 px wide, with a 60 px header, a 712 and 664 px grid, and no page errors. The 647 px review tab showed Open full sheet as a 28 by 28 px control with no header overflow. The sheet card click, composer, and review-tab paths each opened the page, while a page card click in the same session still opened the 647 px review tab. The version picker listed 22 versions, and the export menu listed CSV, Excel, and print. Checks: `npm run typecheck`, `npm run lint`, `npm run build`, and `node --test tests/sheet.test.mjs` (19 pass). The added client tests cover the page hand-off, the header action on the current and an old version, an automatic result staying in the side tab, and a shell without a page falling back to the tab. Parth has not run the heavy client suite.

## Slice 2, shipped

The command bar groups History, Clipboard, Font, Alignment, Number, Cells, and Find. It reuses the existing style and structure actions, adds cut, copy, paste, strikethrough, clear formatting, and insert and delete menus, and derives pressed state from the active cell. It is one 28 px row at 1,440 and 700 px, and two rows (57 px) at the 647 px panel, which costs about 29 px of grid height there. Below 520 px, History, Font, and a More menu stay visible; the More menu holds the hidden groups and scrolls at 560 px. A resize that crosses 520 px closes an open command menu and moves focus from a hidden group to More.

At this point the stored style had no font family, font size, or border, so the bar exposed the existing style controls only. Slice 6 adds the optional font size; family and borders stay out for the reasons in Decisions.

Live check at 1,440, 700, and 500 px: one row at 1,440 and 700, two rows at the 647 px panel, one 28 px row at 500 with History, Font, and More. The More menu was 560 px and scrollable with 24 items. The number, insert, and delete menus listed their formats and row and column actions. The toolbar Find is named Find; the find row's replace toggle keeps Find and replace, so the two controls have distinct names. No page errors. Checks: `npm run typecheck`, `npm run lint`, `npm run build`, and `node --test tests/sheet.test.mjs` (19 pass). Parth has not run the heavy client suite.

## Slice 3, shipped

The active column and row headers keep their tint and add a 2 px business-blue edge. Row 1 and its row header are frozen by default: the row 1 cells render in a sticky band inside the virtualized canvas, the scrolling cells and row headers start at row 2, and the band stays at the scroll viewport top. A pointerdown, drag, double click, and context menu in the band map to row 1 without scrolling the grid; typing or the formula bar edits row 1 in the band, and Escape cancels without a write.

The selection has a 7 px fill handle at its bottom-right. Dragging it extends the selection and copies the selection anchor's value, formula, and style over the range in one history step; an empty anchor clears the range. A copied formula stays verbatim, without relative-reference adjustment, because the prototype and this slice do not define that behavior.

A 12 px horizontal scrollbar sits at the bottom of the grid whenever the columns overflow. The native horizontal bar is hidden, the custom thumb follows the scroll state, the track centers the thumb on a click, and dragging the thumb scrolls the grid. The native vertical scrollbar stays.

Live check at 1,440 and the 647 px panel in dark: the frozen row and row header stayed at the scroll top after scrollTop 300 while row 2 left the viewport; B1 editing opened the input inside the frozen band and Escape returned to B1 with the version unchanged; the horizontal bar moved scrollLeft from 0 to 2,148 and the thumb followed; no page errors. Checks: `npm run typecheck`, `npm run lint`, `npm run build`, and `node --test tests/sheet.test.mjs` (19 pass). Parth has not run the heavy client suite. The independent review of this slice failed before returning, so it never had a dedicated second-agent review; the later review of the wider change reported no fault in the frozen row band.

## Slice 4, shipped

The selection quote leaves the floating bar for sheets. The formula rail ends with Ask agent, which opens a popover holding the selected range, its bounded quote, and two actions: Copy, and Add to chat. Add to chat runs the same path as the header Edit with agent: it saves pending edits, builds the artifact reference, and inserts the quote into the session composer. It never submits and never sets a draft. The popover takes focus on open, and Escape closes it and returns focus to the trigger. A surface without a composer copies the same text. The header action keeps working from the same reported selection, and pages keep the floating bar.

A single cell now quotes as `Sheet!B2` with its value, not `B2:B2`. `selectionQuote` accepts a cell reference as well as a range.

Live check at 1,440, the 647 px review tab, and 380 px: the popover was 420 by 174 px at most and fitted the surface at each width, 356 px and icon-only at 380; the quote read `Effort!B2` with the cell text; Copy and Add to chat were present; no page errors. Checks: typecheck, lint, build, and 20 sheet unit tests. Parth has not run the heavy client suite.

## Slice 5, shipped

The command bar adds a Data menu: Sort A to Z, Sort Z to A, a filter list of the active column's distinct values, All rows, and Freeze first column. Sort moves whole used rows for the selected row range, or the whole used table below row 1 when one cell or a column header is selected, keyed by the active column. Every used column moves with its row, so a sort cannot separate a row's cells; blanks stay last, a range with a merge is refused, and formulas move verbatim like the fill handle. Filter is view state: non-matching rows get zero height, so positions, hit tests, keyboard movement, and the scrollbar stay consistent, and Find only walks visible rows. Any structural edit or sheet change clears the filter, and copy, cut, and clear skip hidden rows so a filtered-out cell is not copied or deleted. Freeze is view state: column A renders in its own layer with its own header and corner, the scroll pane starts at column B, and the horizontal bar starts after A. The header band clips the scrolling letters at the freeze edge.

Live check at 1,440 in light and dark: the frozen layer was 130 px, the scroll pane started at 178, A1 stayed pinned at scrollLeft 300, and the hscroll started after A. The filter by Common left row labels 1, 2, 16-19 and hid A3; the chip read "Filtered: A = Common" with Clear, and clearing restored A3. Descending sort put the Total row first, which is the documented whole-table behavior; undo restored A2 to Common. A column-header sort moved whole rows (A2 Total, A3 Pay per post), and a wheel over the frozen column scrolled the grid. An 18 px A1 produced a 34 px row in the cell, row header, corner, and B2 top. At 700 the bar is one row; at the 647 px panel it is two.

## Slice 6, shipped

Font size is the one model change. `SheetStyle.fontSize` is an optional whole number from 8 to 72, in pixels at 100% zoom; absent means 12. The grid scales the cell text and line box, `sheetRowHeights` grows a wrapped or large-text row from the same size, the print copy sets `font-size`, and XLSX writes the size in points. A sheet without the field serializes exactly as before. Font family and borders stay out, so the Font group shows size and the existing controls only.

Below 760 px the clipboard group moves into More, so the command bar stays one row at 700; below 520 the remaining groups join it. The Ask agent label becomes an icon below 420. The filter status has a keyboard-focusable Clear. Sheet chrome disables transitions and animation under prefers-reduced-motion. Every new string has EN and ZH entries.

Live at 1,440, 700, 647, and 380 in light and dark: one-row bar at 1,440 and 700 (28 px), two rows at 647 (57 px), one row at 380 with History, Font, and More; the More menu held the 33 fallback entries and scrolled at 560 px; no page errors. Checks: typecheck, lint, build, 20 sheet unit tests. Parth has not run the heavy client suite.

## Follow-up, column auto-fit

Double-clicking the resize handle at a column boundary fits the column to the widest line it displays, measured with the same character width as wrapped-row height plus the cell padding. Bold text gets a little more room, a formula cell uses its computed display, merged cells are skipped, and an empty column returns to the default width. The fit is one history step, so Undo restores the previous width, and the handle carries a "Double-click to fit the column" title.

Live in the running GUI: double-clicking the A boundary of the Effort sheet narrowed the column from 130 px to 102 px, its widest display being "Embedded form"; Undo restored 130 px without a new version. The client test SHEET-AC-133 covers a long cell that grows the column and the stored width. Parth has not run the heavy client suite.

## Decisions

- Full-width default for sheets, with the panel as an explicit review mode. The alternative keeps the panel default and adds a full-screen action.
- A grouped command bar that wraps to two rows at panel widths. The alternative hides groups in More at every narrow width. Wrapping keeps formatting visible at the 680 px panel.
- Keep the virtualized grid and the existing model. The alternative is a third-party grid, which would change the model and the export contract.
- Status colors remain cell fills in phase 1. A chip renderer is a later cell-rendering feature.
- Font size only in the stored style. Size is the control a table needs for a title or a note, and one optional field carries it through the grid, row heights, print, and XLSX. Family belongs to the artifact's design system; a per-cell family would fight the typography and add an XLSX font name for little value. Borders need four edges plus a color per edge and interact with merges, fills, print, and XLSX; a rushed model would disagree between the grid and the exports. Borders are their own feature.
- Sort whole used rows: the selected row range, or the used table below row 1 for a one-cell or whole-column selection. A single-column selection still moves its whole rows, so rows stay intact. It also moves a trailing Total row, so select the data range when the table has one.
- Filter and freeze are view state in the mounted editor. They reset on a sheet switch and on a new document, and no version stores them.
- Below 760 px the clipboard group moves into More so the bar stays one row at 700. The alternative keeps cut, copy, and paste visible and wraps to a second row 29 px high.

## Risks

- The data-header band, freeze, and the fixed horizontal scrollbar need geometry tests. The scroll transforms and sticky bands can desynchronise; verify at 1,440, 1,024, 700, and 380 px in both themes.
- The command bar is one 28 px row at 700 and wider, 57 px at the 647 px panel, and one 28 px row at 380 with History, Font, and More. The clipboard is in More below 760 px.
- The More menu carries every group, so at 700 it has 33 entries and scrolls at 560 px.
- A filter is view state. Copy, cut, and clear skip hidden rows, so a hidden cell is neither copied nor deleted. Paste and fill still address the whole rectangle, including hidden rows.
- Sorting with one cell selected moves the whole used table below row 1, including a trailing Total row. Select the data range when the table has a total.
- A merge that crosses row 1 or the frozen column boundary is clipped by the pinned band. The grid does not split a merge across the freeze line.
- jsdom cannot verify layout. Keep behavior tests in the client suite and use the webcheck screenshots for geometry, focus, hover, and contrast.
- The heavy client suite is Parth's to run. The safe checks are typecheck, lint, build, and the sheet suite.
- The agent popover must preserve the current edit-with-agent behavior: save pending edits first, then insert the quote and a reference; never submit.

## Done when

- npm run typecheck, npm run lint, npm run build, and node --test tests/sheet.test.mjs pass.
- A live webcheck at 1,440, 700, 647, and 380 px in light and dark shows the workspace, the one- and two-row command bar, the sticky data header and first-column freeze, the active row/column accent, the fill handle, the fixed horizontal scrollbar, the filter status, and the agent popover.
- The sheet still opens from a chat card and the gallery, autosaves, restores a version, and exports CSV and XLSX.
- The command bar actions match the existing operations: bold, italic, underline, align, wrap, fill, text color, font size, number formats, clear formatting, insert and delete rows, sort, filter, freeze, find, undo, redo. Borders are a separate feature.
- Double-clicking a column boundary fits the column to its content, and Undo restores the previous width.
- Parth runs the heavy client suite and records the result in this document.

## Build order

1. Layout and header: the workspace/panel shell, the sheet branch in the artifact tab, the header actions, and the panel's Open full sheet action. No grid changes.
2. Command bar: render the groups, wire the existing actions, derive pressed state from the active cell, and implement the 1,040/760/520 responsive rules.
3. Grid affordances: active row and column accent, sticky data header, fill handle, and the fixed horizontal scrollbar.
4. Formula rail and agent popover: move the selection quote out of the floating chip and into the rail.
5. Sort, filter, and freeze: sort writes cells through the existing write path; filter is a view state; freeze is a view state.
6. Visual and accessibility pass: tokens, EN/ZH, focus, keyboard, reduced motion, contrast, and the live screenshots.

## Prototype

Open [docs/prototypes/sheet-workspace/index.html](<docs/prototypes/sheet-workspace/index.html>) from a local static server, for example python3 -m http.server 4794 in that folder. The prototype has no build step and no network.

What works: workspace and 680 px panel, light and dark, cell selection and editing, fill handle, formula rail, bold/italic/underline, font family and size, align, wrap, fill and text colors, borders, number formats, clear formatting, insert and delete rows, sort, filter, freeze, find, Ask agent with a range quote, CSV download, sheet tabs, add and duplicate sheet, zoom, chat drawer, and the fixed horizontal scrollbar.

What is simulated: formula evaluation is limited to the demo budget formulas, XLSX export and version restore show placeholders, the chat reply is canned, and the cells are a 400-cell table rather than the virtualized 5,000-row grid.

Evidence from the prototype run: 34 rows by 11 columns, 22 command controls visible, command bar 44 px in the workspace and 67 px wrapped in the 679 px panel, horizontal scrollbar thumb 298 px at the panel width, number format and font style applied to C2, undo kept C2 selected, fill copied A2 over A3:A4, filter showed only the two In progress rows, sort put Analytics and reporting first, freeze reported row 1 and column A, find showed 1 of 2, and insert moved the total to row 9 with the note at row 11.
