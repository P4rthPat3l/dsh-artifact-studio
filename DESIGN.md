---
name: Artifact Studio
description: Compact Harness-native controls around editable artifacts.
colors:
  primary: "var(--dsw-alias-brand-primary)"
  surface: "var(--dsw-alias-bg-base)"
  panel: "var(--dsw-alias-bg-layer-1)"
  card: "var(--dsw-alias-card-fill)"
  text: "var(--dsw-alias-label-primary)"
  secondary-text: "var(--dsw-alias-label-secondary)"
  border: "var(--dsw-alias-border-l2)"
  hover: "var(--dsw-alias-interactive-bg-hover)"
  selected: "var(--dsw-alias-interactive-bg-hover-accent)"
  focus: "var(--dsw-alias-state-business-primary)"
typography:
  metadata:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "11px"
    lineHeight: "14px"
    fontWeight: 400
  control:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "12px"
    lineHeight: "18px"
    fontWeight: 400
  body:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "13px"
    lineHeight: "20px"
    fontWeight: 400
  title:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "14px"
    lineHeight: "22px"
    fontWeight: 500
rounded:
  inline: "4px"
  control: "8px"
  container: "12px"
  card: "16px"
spacing:
  micro: "2px"
  tight: "4px"
  related: "6px"
  control: "8px"
  group: "12px"
  section: "16px"
  surface: "24px"
components:
  button-small:
    height: "28px"
    rounded: "{rounded.control}"
    typography: "{typography.control}"
  select:
    height: "28px"
    rounded: "{rounded.control}"
    typography: "{typography.control}"
  search:
    height: "36px"
    rounded: "{rounded.container}"
    typography: "{typography.control}"
---

# Artifact Studio design system

## Overview

**Creative North Star: "The Quiet Workbench"**

The plugin is a workbench. Its chrome borrows the DeepSeek Harness visual language so artifacts feel native to the app, then gets out of the way: compact controls at the edges, the artifact holding the remaining space. A page, document, spreadsheet, or Mockup can carry its own colors, type, and rhythm, and the plugin chrome never competes with them.

Two rules follow. Chrome values come from Harness tokens, so light, dark, and font preferences stay in sync with the host. Artifact values stay artifact content, so restyling the plugin never changes what an artifact says. [The stylesheet](<src/client/styles.ts>) adds only the spacing, control sizes, and grid rules the host does not provide.

**Key Characteristics:**
- Harness-native chrome with no palette of its own.
- Artifact-first layout: headers and toolbars stay compact.
- Dense controls at 20, 28, and 36 pixels.
- Light and dark parity from semantic tokens.
- A clear boundary between plugin chrome and artifact content.

## Colors

The palette is the Harness theme, addressed by job through semantic variables. The theme changes on body[data-ds-dark-theme]; the plugin never reads the theme itself.

- Text uses --dsw-alias-label-primary or --dsw-alias-label-secondary.
- Resting surfaces use --dsw-alias-bg-base or --dsw-alias-bg-layer-1. The canvas uses --dsw-alias-bg-document-preview.
- Cards use --dsw-alias-card-fill and --dsw-alias-card-fill-hover.
- Hover uses --dsw-alias-interactive-bg-hover. Selected and pressed controls use --dsw-alias-interactive-bg-hover-accent. Never use layer backgrounds for an interaction: several resolve to the same white in light mode.
- Keyboard outlines use --dsw-focus-ring-width and --dsw-focus-ring-color, falling back to --dsw-alias-state-business-primary. Grid selection and the active cell use that business-blue role.
- Hairline dividers use border-l2. Fields use border-l4. Quiet card boundaries use border-l1.

Artifact colors are a separate system. Pages and Documents take one fixed built-in set, DEFAULT_TOKENS in [src/contract.ts](<src/contract.ts>), exposed as --artifact-color-*. There are no named catalogs, workspace overrides, or per-artifact token choices. A Page opts into dark artifact colors only with a color-scheme meta tag whose content is light dark; without that tag it keeps its light colors inside a dark host. Mockups use authored literal values, and Sheets keep their cell styles. A saved Page or Document version pins its recipe and page kit, never tokens.

**The Two Palettes Rule.** Chrome tokens never paint artifact content, and artifact tokens never paint chrome.

## Typography

Use host font shorthands or their size and line-height pairs: --dsw-font-xxxs-11, --dsw-font-xxs-12, --dsw-font-xs-13, and --dsw-font-s-14. Strong labels use weight 500. Metadata uses 11px; controls and compact lists use 12px; explanatory text uses 13px; section titles use 14px.

Code uses --ds-font-family-code. Do not add another monospace stack. Miniature gallery covers may use 8px, 9px, and 10px text because they are thumbnails, not reading surfaces. Document typography and bold spreadsheet content remain artifact content.

**The Host Voice Rule.** Chrome speaks in the host font family and scale. A Mockup's font and a document's typography belong to the artifact.

## Layout

Use the local spacing steps of 2, 4, 6, 8, 12, 16, and 24 pixels through --art-space-*. Keep fixed canvas geometry, sheet row sizes, hit areas, and viewport constraints separate from spacing tokens.

Small controls are 28px, inline row actions are 20px, and the gallery search matches the 36px filter track. Shared Inputs keep their native 32px height except where a dense row needs 20px or 28px. Primary icon controls expand to 44px touch targets.

The gallery caps at 860px. Editor titles truncate before pushing actions to another row. The panel is a container, so its breakpoints follow the panel width, not the window. Below 600px the editor header stacks; below 520px the gallery stacks search and filters. The sheet command bar folds Clipboard into More below 760px, then Alignment, Number, Cells, Data, and Find below 520px; its Ask agent label drops at 420px. Keep type filters scrollable when labels cannot fit. A narrow inspector overlays the artifact and traps focus; a wide inspector reserves 300px beside it.

Saved-version identity lives in header metadata, not a second toolbar. Warnings and conflicts keep visible banners.

## Elevation & Depth

Floating selection bars, the document format toolbar, the canvas dock, and the sheet Find and Ask agent popovers use --dsw-elevation-panel, no extra border, a layer-1 background, and the container radius. Document pages use the host stroke and level-1 shadow. A Mockup note card uses the host level-2 shadow. Never tint shadows with the text color: it produces pale halos in dark mode. Leave host scrollbars to the Harness scrollbar stylesheet.

## Shapes

Use --dsw-radius-xs for inline edits and tiny swatches, --dsw-radius-sm for small controls, --dsw-radius-md for containers and floating bars, and --dsw-radius-lg for chat cards. Do not introduce 5px, 6px, 7px, or 10px corners. Note pins are fully rounded rings, not squares.

## Components

Use @deepseek-ai/dsh-client-ui-primitives for Button, Input, Menu, Modal, Tag, SegmentedControl, Switch, Tooltip, ZoomControls, and TextShimmer. [The declarations](<src/client/primitives.d.ts>) mirror only the props this plugin consumes.

- Inputs render a wrapper and a native input. Put layout dimensions on the wrapper, not another border on its inner input.
- Native selects share art-select for geometry, colors, focus, and typography. Keep browser keyboard behavior.
- Actions use small Buttons in toolbars. Modal actions go in the footer with normal-sized Buttons. Cancel and retry use outline; the committing action uses primary.
- View/Edit/Code and Layers/Properties use SegmentedControl. Preserve tab IDs, panel relationships, arrow navigation, and keyboard focus.
- Loading surfaces expose a status and TextShimmer. Errors expose an alert and a recovery action where one exists. Center full-surface states; keep contextual notes near their controls.
- Prefer shared icons. Plugin-only icons use the 24-unit grid and 1.5 stroke in [icons.tsx](<src/client/icons.tsx>). Sheet and canvas undo/redo share glyphs.
- Flatten embedded ZoomControls only to join the canvas dock; do not override its buttons or menu.
- Page previews report wheel and key zoom through their frame and clamp it to the shared range. The zoom readout is a 56px tabular button so the number does not shift the dock.
- A hidden Note layer becomes a numbered note, not painted design art: a dashed business-blue pill that solidifies on hover or focus, and a 320px card with the host level-2 shadow. The pin keeps a minimum screen box; the card flips and clamps inside the pane.
- The sheet workspace groups History, Clipboard, Font, Alignment, Number, Cells, Data, and Find in one wrapping bar. Hidden groups move to More; the formula rail keeps the active range, the formula input, and Ask agent together.

Transitions use --ds-transition-duration-fast and --ds-ease-in-out. Authored motion runs only under prefers-reduced-motion: no-preference.

## Do's and Don'ts

### Do:
- **Do** verify 380px, 700px, and a wide pane in light and dark, including long names, hover, keyboard focus, pressed controls, errors, and loading.
- **Do** preserve stored artifact colors. Spreadsheet text without a fill can need a display-only contrast correction against the host grid; saving must not change its style.
- **Do** localize visible strings in both locale dictionaries, and call a design artifact a Mockup.
- **Do** keep chrome on Harness tokens and artifact content on its own tokens or authored values.

### Don't:
- **Don't** hard-code chrome palettes or fonts, add a parallel component library, or use a surface token for pressed state.
- **Don't** restyle artifact content while changing chrome. Pages and Documents share DEFAULT_TOKENS, and a saved version pins its recipe and kit, never tokens.
- **Don't** assume this file drives artifact generation. The brief is standalone and resolves optional saved recipes; DESIGN.md import and export need a separate host contract.
- **Don't** paint the Note layer as design content; it is view chrome in the canvas and in the HTML export.
