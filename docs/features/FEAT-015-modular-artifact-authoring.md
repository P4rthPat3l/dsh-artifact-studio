# Modular artifact authoring

Status: in progress

## Outcome and scope

Artifact Studio provides a technical brief for Pages, Documents, Spreadsheets, and Mockups. Users can add their own task workflows and visual preferences without choosing any to get started.

The authoring and workflow slices leave stored data, the browser editor, and the catalog unchanged. No migration or compatibility mode is planned for removed defaults or legacy settings. Do not modify existing profiles as part of this work.

## Rules

1. A call to `artifact_brief` with only an artifact type returns that type’s technical guidance and applicable settings. The core tools do not require the skill service.
2. Recipes describe content structure. A supported type can use one explicitly or omit it. Spreadsheets still reject recipe IDs.
3. A Page can use its own styles with the injected variables. Only its source can opt into the kit. Recipe checks still report missing sections, regardless of the kit.
4. Creates, version-checked edits, and exports continue to use the shared artifact service. An ordinary edit does not change the saved design settings.
5. The bundle registers only the core `artifact-design` skill and ships no recipes. The Harness discovers user and project skills. A workspace recipe replaces the entire library recipe with the same ID. If there are no compatible saved recipes, the brief omits the recipe menu.

## Flow

1. The user asks for one of the four types. The agent calls `artifact_brief` with that type.
2. The brief returns the format manual and lists compatible recipes when any are available. If the user or workflow selects a recipe, the agent can load its details.
3. The agent creates the artifact and reports warnings. A subsequent edit reads the saved version and supplies its version number.

## Approach

Follow the existing authoring path in [brief.ts](<../../src/host/lib/brief.ts>), the tool entry points in [tools.ts](<../../src/host/lib/tools.ts>), and Page diagnostics in [checks.ts](<../../src/host/lib/checks.ts>). Keep Harness skill registration separate from the core tools. Use the existing scoped guides and catalog rather than adding a loader.

## Decisions

- Keep technical instructions in the brief. The `artifact-design` skill can point to it, but the tools do not need that skill to explain their use.
- Keep the versioned Page kit as an opt-in feature. Do not add a flag to retain recipe-first briefs or required kit warnings.
- Remove personal defaults without a compatibility pack or legacy ID aliases. Keep current artifact formats and pinned snapshots unless a later slice has a specific reason to change them.

## Risks and checks

- The live baseline call `artifact_brief` with `type: page` and `scope: library` returned `recipe: null`, a recipe menu, and no Page authoring guide. The same call for `sheet` returned workbook instructions. Test both through the actual tool handlers after the change.
- A recipe could accidentally activate the kit or stop checking its required sections. Test a kit-free Page with and without a recipe, and retain the declared-kit and missing-section tests.
- Tests use disposable artifact roots rather than the running profile. Run typecheck, lint, and the focused generation, host, Page reference, snapshot, design, and sheet suites after compiling.

## Build order

1. Done in this branch: make authoring briefs usable without a recipe or skill. The focused tests verify a Page from brief through create, edit, and HTML export with no kit or named system. This supersedes the recipe-menu-only brief described in FEAT-002.
2. Done in this branch: remove personal skills and recipes from the bundle. Users add workflows through Harness skills and recipes through scoped guides. No removed recipe IDs resolve unless a user defines them.
3. Show exact design revisions in the agent flow and isolate reads and exports that do not use them. Remove the legacy singleton settings path rather than carrying both formats.
4. Add single-revision design import and export when there is a concrete external design system to test.
