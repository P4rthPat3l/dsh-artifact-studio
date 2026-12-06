# Images and assets in mockups

Status: shipped.
Date: 2026-12-06.

## Outcome and scope

A mockup can show a raster image: a product screenshot, a logo, or a photo. The agent copies a workspace file into the artifact, references its content hash in the Design JSX, and the image appears in the panel canvas, the preview, PNG and SVG, the two HTML viewers, and `.fig`, then survives versioning and artifact copy or move.

In scope:

- PNG, JPEG, WebP, and GIF, drawn as their first frame.
- A per-artifact, content-addressed asset folder beside `content/design.jsx`.
- A new `artifact_asset` tool with a workspace-confined path.
- Image fills authored as the engine's structured paint. No new JSX tag, helper, or dialect.
- Worker, panel canvas, preview, exports, the missing-asset warning, and the images a `.fig` import carries.
- Versioning, restore, copy, move, cache invalidation, docs, and tests.

Out of scope: network images, SVG files, drag-and-drop or paste upload in the panel, cropping or editing, alt text, asset deletion or garbage collection, animated GIF playback, and images in pages, documents, or sheets.

## Rules

1. An asset lives at `assets/<sha1>` inside the artifact, named by the lowercase hex SHA-1 of its bytes. That is the name the engine and Figma use, so `.fig` export and Figma interop keep working. The source names it as `imageHash`.
2. `artifact_asset` copies one file from the session workspace into a design artifact. It refuses a path outside the workspace, a non-design, an unsupported signature, a file over 5 MiB, and a design over 20 MiB. It returns the hash, media type, byte count, pixel width and height, and a ready image-fill snippet. It creates no version.
3. An image is a structured fill on a layer: `{ type: 'IMAGE', color, opacity: 1, visible: true, imageHash, imageScaleMode: 'FILL' | 'FIT' | 'TILE' | 'CROP' }`. The engine's JSX writer round-trips it. No new tag, helper, or dialect.
4. Every compile path resolves the asset bytes the source names and gives them to the worker before render: create, update, patch, read, outline, preview, and export. The worker sets `graph.images`; the existing raster, SVG, `.fig`, and viewer paths then carry the image. Only hashes present in the source travel.
5. Adding an asset invalidates the artifact's derived preview and summary caches. The source and the saved version do not change.
6. The panel canvas asks the tab for the bytes over the existing authenticated RPC, registers them in its graph, and redraws. A source change fetches the hashes it now names. The canvas never fetches a file itself.
7. A `.fig` import stores the file's images in the same folder, so an imported design keeps them on preview, export, restore, copy, and move.
8. A source that names an unstored hash saves with the warning `Image asset <hash> is not stored; add it with artifact_asset`. An import over the cap skips the over-cap images and names them in a warning. The worker applies the 5 MiB per-image and 20 MiB total caps before sending an import's images, so the response stays under the worker's output limit. Warnings never block a save.
9. Copy, move, trash, and restore carry the asset folder with the artifact. Assets are kept for the artifact's life; there is no automatic garbage collection in this slice.
10. No network access at render time. The worker sandbox still reads only its package and installed modules; image bytes travel in the request. The source content cap stays 2 MiB.
11. Designs without images are unchanged.

## Flow

1. The agent creates the mockup shell, or opens an existing one.
2. For each image, it calls `artifact_asset` with the design id and a workspace path.
3. The tool validates, hashes, stores, and returns the hash and the fill snippet.
4. The agent writes the layer with the snippet through `artifact_create`, `artifact_update`, or `artifact_patch`.
5. The host compiles with the named images; the preview, summary, and warnings come back.
6. The panel draws the images, exports carry them, and later edits reuse the assets.

## Where it lives

- [store.ts](<../../src/host/lib/store.ts>) and [service.ts](<../../src/host/lib/service.ts>) store assets and resolve referenced images for rendering.
- [tools.ts](<../../src/host/lib/tools.ts>) provides intake; [rpc.ts](<../../src/host/lib/rpc.ts>) serves bytes through the admitted route.
- [design-render.ts](<../../src/host/lib/design-render.ts>) and [design-worker.ts](<../../src/host/worker/design-worker.ts>) pass images into the sandboxed renderer.
- [artifact-tab.tsx](<../../src/client/artifact-tab.tsx>) loads assets through [api.ts](<../../src/client/api.ts>); [entry.ts](<../../src/client/canvas/entry.ts>) installs them in the canvas graph.

## Decisions needing approval

1. **Intake.** A new `artifact_asset` tool with a workspace-confined path (recommended). Alternatives: a base64 argument on an existing tool, or panel upload only. The tool count goes to 12. The path is confined, unlike `artifact_import`, which reads the absolute file the user names; an agent-supplied path must not read arbitrary home files.
2. **Worker transport.** Only the hashes named in the source, base64, in the worker request (recommended). Alternative: grant the worker read access to the artifact asset folder. The recommendation keeps the sandbox unchanged; every compile pays for the images it uses.
3. **Canvas transport.** One RPC endpoint returning base64, with the tab passing a loader to the canvas (recommended). Alternatives: inline data URLs in the source, which bloat every version, or a new binary GET route.
4. **Limits and retention.** 5 MiB per image, 20 MiB per design, assets kept for the artifact's life, no garbage collection (recommended). Alternative: smaller caps plus collection by referenced versions.
5. **Formats.** PNG, JPEG, WebP, and GIF, first frame (recommended). Alternative: PNG only.

## Risks and probes

Probe: the engine carries an authored image fill from JSX to SVG, `.fig`, and the raster. Run from the repo root:

```
node .scratch/image-probe.mjs
```

Output:

```
results 1 frame Shot photo Photo
fill hash true mode FILL
jsx roundtrip has hash true has imageHash true
svg bytes 501 image data url true
fig bytes 29419 images 1 has hash true
decoded image 1 1
raster bytes 765
```

The probe used a 1x1 PNG. The over-cap import and the panel canvas are verified. Still open:

- The import response cap: the worker applies the asset caps before transport, so a 128 MiB `.fig` cannot overflow the 64 MiB worker response with base64 images. A source text alone over the cap still fails as before; that is out of scope.
- A real 2 to 5 MiB screenshot: worker request time and memory, and the RPC response size. Measure before fixing the cap.
- An image fill on a Frame with children: the canvas draws the fill under the children, and the SVG writer must keep the same order. Test both; the brief can steer to a leaf Rectangle behind a transparent frame.
- The verbose paint object in the source: a patch must keep it intact. Test a full save, revert, restore, and patch round-trip.
- A `.fig` import with many images: the import response carries them, and the 20 MiB cap may be exceeded. Test the skip warning.
- The canvas loader after `setSource` and on an old version.
- Copy, move, trash, and restore with assets. The store copies the whole artifact directory, so the asset folder travels with it, but no image-specific transfer test was added.
- The asset endpoint refuses a non-owner, an unknown id, a bad hash, and a hash with a path separator.

## Done when

- `artifact_asset` copies a PNG, JPEG, WebP, or GIF and returns the hash, type, bytes, dimensions, and snippet; it refuses a path outside the workspace, a non-design, a bad signature, and both caps.
- A design with a stored image renders it in the panel canvas in View and Edit, in the preview PNG, the SVG, the `.fig`, and both HTML viewers. `artifact_read` shows the fill, and a patch, restore, copy, and move keep the image.
- An unstored hash warns and does not block the save. A stored hash does not warn.
- The `.fig` import keeps its images.
- Checks: `npm run typecheck`, `npm run lint`, `npm run build`, the design suite filtered and full, the client suite run here, `tests/sheet.test.mjs` as the unaffected neighbor, and a live GUI check with `npm run webcheck`.
- Docs: this document, the FEAT-007 pointer, README, and the mockup brief.

## Acceptance criteria

- AC-001: Raster headers identify PNG, JPEG, WebP, and GIF dimensions and reject unknown signatures.
- AC-002: Import selection sorts hashes and applies both image limits, counting skipped images and bytes.

- AC-003: The asset tool stores a workspace image by SHA-1, returns its dimensions and image fill, and leaves the artifact version unchanged.
- AC-004: Intake refuses paths outside the workspace, non-design artifacts, unsupported bytes, images above 5 MiB, and designs above 20 MiB.
- AC-005: The asset service and RPC return stored bytes and dimensions; malformed hashes and missing assets are refused.

- AC-006: Stored images appear in preview, SVG, and .fig, and node reads retain the image fill.
- AC-007: A missing image warns without blocking a save; a stored image does not warn.
- AC-008: Importing a .fig preserves its image assets and clears missing warnings.
- AC-009: Importing a .fig with an over-limit image saves its source and reports the skipped and missing image.
- AC-010: A named asset whose key differs from its bytes' SHA-1 is served and rendered.
- AC-011: The panel canvas receives an asset loader that fetches and decodes bytes through the API.

## Checks

Checks on 2026-12-06: `npm run typecheck`, `npm run lint`, and `npm run build` pass. `tests/image-assets.test.mjs` passes 2, `tests/design.test.mjs` 61, `tests/client.test.mjs` 135, `npm test` 356, and `npm run check` 356. `tests/sheet.test.mjs` passes inside the full suite. A live GUI pass opened the current version of an artifact holding a 64x64 checker image: the canvas reached ready state and drew the image, with no page errors or failed requests (`npm run webcheck -- --click 'text=Artifacts' --click 'text=Image assets live check' --expect '.art-canvas-mount[data-ready="1"]' --out .scratch/web-check/live-canvas.png`). The temporary artifact was moved to the trash.
