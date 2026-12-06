# Mockup pages

A mockup carries several screens in one source, each a named page, so a flow reads as one artifact instead of one artifact per screen.

Status: shipped.

## Outcome and scope

- In scope: a `// page: Name` marker that starts a page in a design source; one engine page per marker with that name; a summary that counts and names every page; `page` on `artifact_read`, `artifact_patch`, `artifact_preview`, and `artifact_export`; every page kept on a patch save, a canvas save, and a `.fig` export; `.fig` import that keeps every named page.
- Out of scope: per-page PNG batches in one call, reordering or renaming pages from the panel, per-page export from the panel's export menu, page thumbnails in the gallery, and pages in a page, document, or sheet artifact.

## Rules

1. A line matching `// page: Name`, with any indentation and any text after the colon, starts a new page. The name is the trimmed text after the colon.
2. A source with no marker is one page named `Page 1`, exactly as before. It is not rewritten on save, so an existing design keeps its source bytes.
3. Layers before the first marker are refused with `artifact/design-invalid`. So are a marker with no name, an empty page, and two pages with the same name.
4. Compilation renders each section into its own engine page with that name. Page order follows source order.
5. `DesignInfo.pages` counts the pages and `DesignInfo.pageNames` lists them in order. `nodes`, `types`, `fonts`, missing-image warnings, and layout warnings cover every page. The outline lists the selected page.
6. `page` selects the page a request reads, patches, previews, or exports. An unknown name is refused with `artifact/design-invalid` and the message names the pages that exist. Omitting it selects the first page.
7. A layer path and a layer query are relative to the selected page, starting at that page. They do not carry the page name.
8. A patch or a canvas save re-serializes every page and writes each marker back, so a save never drops a page. A source that had no marker stays unmarked.
9. `fig` and `html` export every page. `png`, `svg`, `html-svg`, and `tokens` export the selected page. A layer `path` keeps working inside the selected page for `png` and `svg`.
10. A `.fig` import keeps every page that holds elements and marks each one. A file whose pages share a name is refused, because the markers could not tell them apart. A single non-empty page is imported unmarked, as before.
11. The whole-design preview cache holds only the default page. A named-page preview is rendered every time, like a layer preview, so two pages that render alike can never serve each other's image.
12. `DESIGN_RENDER_VERSION` is bumped, so a preview or summary cached under the one-page model is never reused.
13. A named-page export adds the page slug to its file name, so exporting two pages of one version in the same second does not collide. `.fig` and `html` export every page and carry no page slug.
14. The tab shows a page menu when the design holds more than one page. It names the page it shows and lists every page in source order. Picking one switches the canvas with the engine's own page action, and the PNG fallback requests that page through the preview route.
15. A design with one page shows no page menu, and its preview keeps the whole-design cache. A page is never selected by index, so the same name always means the same page.

## Flow

1. The agent writes a source with one `// page: Name` line before each screen and saves it with `artifact_create` or `artifact_update`.
2. The worker splits the source, renders each section into its engine page, and returns a summary that names every page.
3. The panel previews the first page until the page menu picks another. A tool preview or export that names a page renders that page.
4. A patch, or a save from the canvas, serializes every page in order with its marker, so the next read sees the same pages.
5. `.fig` export writes the whole document; `.fig` import reads every page back into marked sections.

## Where it lives

- `src/design-pages.ts`: `splitDesignPages` and `joinDesignPages`, the shared marker rules. Open this file first.
- `src/host/worker/design-worker.ts`: `compile` renders one engine page per section, `summarize` covers every page, `serializeDesign` writes them back, and `handleImport` reads a `.fig` into marked sections.
- `src/host/worker/protocol.ts`: the `page` request field.
- `src/host/lib/design-render.ts`: the `page` argument on `readNode`, `queryNodes`, `preview`, `patch`, `exportContent`, and `pageModel`.
- `src/host/lib/service.ts`: `preview`, `previewSource`, `export`, `readNode`, and `patchDesign` pass the page; the preview cache is skipped for a named page.
- `src/host/lib/tools.ts`: the `page` parameter on `artifact_read`, `artifact_patch`, `artifact_preview`, and `artifact_export`, and `pageNames` in the read summary.
- `src/host/lib/brief.ts`: the page syntax and the tool behavior in the mockup brief.
- `src/client/canvas/entry.ts`: the canvas compiles every page and saves them all back.
- `src/client/canvas/bridge.ts`: the snapshot's `pageName`, which the tab and the canvas mount report.
- `src/client/design-canvas-view.tsx`: opens the requested page and follows a page change, exposing it as `data-page` on the canvas mount.
- `src/client/artifact-tab.tsx`: the page state and the page menu in the tab header.
- `src/client/design-view.tsx` and `src/client/api.ts`: the PNG fallback and the preview call carry the page.
- `src/host/lib/rpc.ts`: the preview endpoint accepts `page`.

## Decisions

- The marker is a plain comment line, not a `<Page>` element. `Page` is an alias for `Frame` in Design JSX 0.16.0 and no engine page is created by it, so a new element would have changed the meaning of existing sources without gaining a page.
- The marker lives in the stored source rather than in the manifest, so a version diff shows the page structure and a restore restores it.
- Page selection is a name, not an index, so inserting a page does not silently retarget a request. Duplicate names are refused for the same reason.
- A path stays page-relative, so existing outlines and patches keep their paths and the page is named once per request.
- A single unmarked source keeps one page and is not rewritten, so every existing mockup and its cached summary stay valid. The render version bump only retires the cache.
- The worker places sections with `renderJSX(..., { parentId })` and `addPage`, the engine route that already existed; no engine fork or patch is needed.

## Risks

- Source mode shows the whole source with no page context, and the page menu keeps the selection for when the canvas returns. The gallery cover is the first page.
- The outline lists one page, so an agent that reads without `page` sees the first page's layers only. The read summary names the pages, so the omission is visible.
- `.fig` files that name two pages alike are refused rather than renamed automatically, which asks the user for one manual decision.
- Per-page previews are uncached, so a busy multi-page design re-renders on every preview call.
- The 1654-node Longshore board is single-page; no busy multi-page document was measured.

## Checks

- `tests/mockup-pages.test.mjs`: AC-001 splits and joins, and refuses bad markers; AC-002 reports page names and every page node; AC-003 previews a named page and the first page by default; AC-004 reads tokens from one page only; AC-005 patches one page and keeps every marker; AC-006 leaves an unmarked source untouched; AC-007 refuses an unmarked prefix and duplicate names; AC-008 round-trips a two-page `.fig`; AC-009 renders a named page through the preview route.
- `tests/design-pages-browser.mjs`: a live GUI pass against the running Harness. It creates a mockup, saves a two-page source, checks that a one-page mockup shows no menu, switches to the second page, checks the canvas page and the layer tree follow it, draws on that page, saves from the canvas, and checks both markers survive in order. It then deletes the mockup it created.
- `npm run typecheck`, `npm run lint`, and `npm run build` pass.
- `npm run build` regenerates `client.js` and `client.canvas.js`; the canvas chunk is rebuilt with the page split and join.
- Not run here: `tests/client.test.mjs` and the full `npm test` suite, which AGENTS.md reserves for Parth's machine.
- The live pass ran on 2026-12-06 against the Web GUI at `http://127.0.0.1:40837` and every step passed with no page errors.
