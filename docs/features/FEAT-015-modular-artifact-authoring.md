# Modular artifact authoring

Status: implemented. Live settings editor and full client suite not yet verified.

## Outcome and scope

Pages, Documents, Spreadsheets, and Mockups each have a self-contained technical brief. Users can bring their own workflows, recipes, and design systems. The core tools require none of them.

The bundle registers only the short `artifact-design` skill. Harness discovers user and project skills. The plugin ships no recipes. It adds no compatibility pack, aliases, or migration for removed defaults.

## Rules

1. Call `artifact_brief` with the type. It returns the format manual and lists only compatible saved recipes, if any. A workspace recipe replaces the entire library definition with the same ID. Spreadsheets reject recipe IDs.
2. A Page can use the injected variables with its own CSS. Only the source can opt into the kit. Recipe section checks work with or without the kit.
3. Design settings live only in the named catalog. Saves require a catalog revision and either `createNew` or `systemId`. Clearing a workspace default changes the pointer, not its saved revisions. New Pages and Documents use the explicit choice, workspace default, library default, or neutral built-in tokens in that order.
4. A named selection in a brief includes its ID, scope, and revision. Pass those values to create or rebase to apply the exact revision. A Page or Document read reports the settings for the requested saved version. Ordinary edits do not adopt live tokens. Rebase changes the design, recipe, or both as requested and leaves content unchanged.
5. Old singleton design files are ignored. A missing Page or Document generation snapshot causes an error instead of a fallback. Existing named revisions and pinned snapshots are not rewritten.
6. Mockup and Spreadsheet reads and exports do not depend on the design catalog. Spreadsheet print uses neutral page styling and keeps the workbook cell styles.

## Where it lives

- [brief.ts](<../../src/host/lib/brief.ts>) owns format guidance. [tools.ts](<../../src/host/lib/tools.ts>) exposes the selected and saved design context.
- [guide.ts](<../../src/host/lib/guide.ts>) resolves optional recipes. [skill-plugin.ts](<../../src/host/skill-plugin.ts>) registers only the core skill.
- [design-catalog.ts](<../../src/host/lib/design-catalog.ts>) owns named systems and defaults. [service.ts](<../../src/host/lib/service.ts>) decides when to pin or rebase. [store.ts](<../../src/host/lib/store.ts>) validates saved versions.

## Checks

Build, typecheck, and lint passed. The focused host, generation, snapshot, design-system, Page reference, Mockup, Spreadsheet, and package suites passed 181 tests. These cover a Page created and exported without optional settings, exact revision selection across a catalog change, rebase with a removed recipe, and Mockup and Spreadsheet outputs with an invalid catalog.

For the live editor check, save the inherited style as a workspace system, save a new revision, and clear the default. Confirm the workspace inherits again and that an already open Page keeps its pinned style. Run the full client suite on a machine that can handle it.

Design-system file interchange is outside this implementation. Add a single-revision import and export only when there is a concrete external format and fixture to test.
