# Design tokens export

A mockup hands off the colors, type, and spacing it actually paints as one W3C DTCG JSON file, so a handoff names real values instead of a screenshot.

Status: shipped.

## Outcome and scope

- In scope: `artifact_export` format `tokens` for a design, writing one DTCG 2025.10 JSON file into the artifact's `exports/` folder. The panel export menu lists it for mockups.
- Out of scope: CSS custom properties, a Tailwind config, or a zip bundle; tokens from variables and styles (Design JSX cannot author variables, so a literal mockup has none); merging near-identical colors; semantic names such as `primary`; tokens for one layer, a page, a document, or a sheet; a Figma variables import format.

## Rules

1. `tokens` is accepted only for a design. A page, document, or sheet is refused with `artifact/unsupported-format`, and a layer `path` is refused with `artifact/bad-request`, because tokens describe the whole design.
2. Only visible layers count. A layer under a hidden frame, including a hidden review note, contributes no color, text style, or spacing.
3. Only a solid paint and a visible drop or inner shadow contribute colors. Gradient, image, and pattern paints, and blur effects, contribute nothing.
4. A color plays one role per use: `text` for a text layer's fill, `border` for a solid stroke, `shadow` for a shadow color, `other` for a fill on vector artwork (vector, boolean, line, star, polygon), and `surface` for any other fill. One hex may appear under several roles.
5. A color token is named `<role>-<hex>` in the `color` group, with the lowercase six-digit hex and no `#`. A translucent use adds `-a<percent>`, so one hex at two alphas gets two tokens. Its value is the DTCG sRGB object `{ colorSpace, components, alpha, hex }`, with the alpha the paint is drawn at.
6. A text style is named `<family>-<size>-<weight>` in the `type` group, with the family lowercased and spaces as dashes. A declared line height adds `-lh<px>`, and a non-zero letter spacing adds `-ls<px>`, so styles that differ only there get separate tokens. Its value holds `fontFamily`, `fontSize` and `letterSpacing` as px dimensions, `fontWeight`, and `lineHeight` as a unitless multiplier. An undeclared line height is written as 1.2.
7. A spacing token is named `gap-<px>` or `padding-<px>` in the `space` group and holds a px dimension. A zero gap or padding is not a token. Each padding side counts as one use.
8. Within a group, tokens are ordered by use count, most first, and then by name, so one design always writes the same bytes.
9. An empty group is left out. A design with no visible values writes `{}`.
10. The file is named like every other export, with the extension `json` and media type `application/json`. It creates no version, and `version` exports that saved version.
11. The file reads back through the engine's DTCG reader with no issues, and its typography tokens read as composites.

## Flow

1. An agent or the panel asks for `tokens` on a design.
2. The service reads the stored source and its referenced images, then asks the worker for the format.
3. The worker compiles the source, walks the visible layers, and collects their colors, text styles, and spacing.
4. `designTokenDocument` turns the collected uses into the DTCG document.
5. The host writes `exports/<title>-v<version>-<stamp>.json` and returns the path and byte count.

## Where it lives

- `src/design-tokens.ts`: the pure mapping from collected uses to the DTCG document. Open this file first.
- `src/host/worker/design-worker.ts`: `tokenUsageOf` walks the graph and skips hidden layers.
- `src/host/lib/export.ts`: the media type, the `json` extension, and the design branch of `writeExport`.
- `src/contract.ts`: the format in `EXPORT_FORMATS` and the design entry in `FORMATS_BY_TYPE`, which also drives the panel menu.
- `src/client/locale.ts`: the `export.tokens` label in EN and ZH.

## Decisions

- Names carry every field the value holds, with suffixes for line height, letter spacing, and alpha. Rules 5 and 6 of the first plan named only the base fields. Without the suffixes, two styles that differ only in line height would share a name and the first value would silently win.
- The typography group is named `type` and the spacing group `space`, as the rule names say. The first plan's example wrote the typography group as `typography`, which is the DTCG type, not the group name.
- Value-based names, not ranked names such as `text-1`, because a ranked name renames tokens when an unrelated layer changes the order.
- One DTCG JSON file, not CSS or a zip, because the export contract writes one file per call.
- The worker walks the graph itself. The engine's `analyze_colors` counts hidden layers, and `exportDesignTokens` reads variables only, so a literal design yields `{}`.
- No cap on colors, so two mockups produce comparable files.

## Risks

- A role is read from the layer, not declared by the author. A card background is `surface` even when its intent is a brand color. Checked by the role tests in `tests/design-tokens.test.mjs`.
- A busy board produces a long palette. Not measured on the 1654-node Longshore board; no cap was added.
- A value change renames its token, so a consumer must re-read the file rather than assume names are stable.
- The tokens are not a Figma variables import, because Figma reads variables rather than a plain token file. Checked only by the engine reader, which accepts the file, not by importing it into Figma.
- The 1.2 line height for an undeclared value matches the engine's writer, not the painted leading. A consumer that sets its own line height gets a near match.

## Checks

- `tests/design-tokens.test.mjs`: AC-001 (colors group by role, name their hex, and order by use) and AC-002 (type names carry line height and letter spacing, spacing names, the empty case).
- `tests/design.test.mjs`: AC-003 exports a card's visible colors, type, and spacing, omits a hidden layer, and reads back through the engine's DTCG reader; AC-004 refuses a document and a layer path.
- `npm run typecheck`, `npm run lint`, and `npm run build` pass. `tests/design.test.mjs` and `tests/host.test.mjs` pass in full, and `tests/image-assets.test.mjs` passes.
- Not run here: `tests/client.test.mjs` and the full `npm test` suite, which AGENTS.md reserves for Parth's machine. The new locale keys are covered by the existing AC-023 check there.
- Not run here: a live GUI export from the panel menu.
