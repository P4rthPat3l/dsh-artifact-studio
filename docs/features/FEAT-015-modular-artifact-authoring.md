# Modular artifact authoring

Status: implemented. Client suite not run here.

## Outcome and scope

Pages, Documents, Spreadsheets, and Mockups each have a self-contained technical brief. Users can bring their own workflows and recipes. The core tools require none of them.

The bundle registers only the short `artifact-design` skill. Harness discovers user and project skills. The plugin ships no recipes. It adds no compatibility pack, aliases, or migration for removed defaults.

## Rules

1. Call `artifact_brief` with the type. It returns the format manual and lists only compatible saved recipes, if any. A workspace recipe replaces the entire library definition with the same ID. Spreadsheets reject recipe IDs.
2. A Page can use the injected variables with its own CSS. Only the source can opt into the kit. Recipe section checks work with or without the kit.
3. Pages and Documents take their CSS variables from one fixed built-in token set, `DEFAULT_TOKENS` in `src/contract.ts`. Nothing overrides it: there is no catalog, editor, or per-artifact choice. Mockups use literal colors and fonts, so the tokens never restyle one.
4. A Page or Document version pins its recipe and page kit, never tokens. `artifact_update` with a recipe changes the pinned recipe, and a missing generation snapshot causes an error instead of a fallback.
5. A brand for a single page lives in page-local custom properties. A rule that must hold across artifacts belongs in project conventions or a skill. Spreadsheet print uses the built-in tokens around the table and keeps the workbook cell styles.

## Where it lives

- [brief.ts](<../../src/host/lib/brief.ts>) owns format guidance. [tools.ts](<../../src/host/lib/tools.ts>) exposes the tools and their payloads.
- [guide.ts](<../../src/host/lib/guide.ts>) resolves optional recipes. [skill-plugin.ts](<../../src/host/skill-plugin.ts>) registers only the core skill.
- [contract.ts](<../../src/contract.ts>) owns `DEFAULT_TOKENS` and the CSS emitters. [service.ts](<../../src/host/lib/service.ts>) pins recipe and kit. [generation.ts](<../../src/host/lib/generation.ts>) parses the snapshot and [store.ts](<../../src/host/lib/store.ts>) validates saved versions.

## Decisions

- Named design systems were removed because one fixed token set plus conventions and skills covers real use. Old catalogs and older generation snapshots were migrated by a one-off script, not by code.

## Checks

Build, typecheck, and lint passed. The focused host, generation, snapshot, design-system, Page reference, Mockup, Spreadsheet, viewer, and package suites passed 187 tests. These cover a Page created and exported with the built-in token CSS, a pinned recipe across its guide being replaced and removed, crash and link recovery, restore, and Mockup and Spreadsheet exports. `tests/client.test.mjs` was not run here because it exhausts this machine's memory; run it on a larger machine.

Design-system file interchange is outside this implementation. There is no import or export of a token set.
