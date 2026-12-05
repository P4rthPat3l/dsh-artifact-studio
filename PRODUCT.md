# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers and technical teams using DeepSeek Harness with a local workspace and an agent conversation. They ask the agent for an artifact, then review, edit, compare versions, and export it beside the chat. The panel is the daily surface; the full Artifacts page is for browsing a project.

## Product Purpose

Artifact Studio keeps agent-created pages, documents, spreadsheets, and mockups as versioned files in a Harness workspace, so a person can preview, edit, compare, restore, and export them beside the conversation. The gallery replaces hunting for generated files, and the review tab keeps an artifact and its history together.

## Positioning

The artifact is an ordinary file in the user's workspace, not a record in a hosted service. The agent tools and the browser editor read and write the same versioned content, so the work needs no account, no network round trip, and no second copy in a vendor database. A product with a proprietary canvas could copy the features but not the file ownership.

## Operating Context

The plugin runs inside the Harness Web UI. Artifacts open beside the conversation, in the full Artifacts page, or in the session's right-sidebar gallery. A project scope stores artifacts with a workspace; a library scope keeps them available across projects. Pages and mockups open in a tab with a mode switch, documents open in a rich-text editor, and sheets open in a grid workspace. A result that arrives automatically stays in the review tab and never takes the center view.

## Capabilities and Constraints

- Page artifacts store self-contained HTML and export as HTML. Document artifacts store Markdown, edit as rich text, and export as Markdown, DOCX, or HTML. Sheet artifacts store one JSON workbook with values, styles, and formulas, edit in a virtualized grid, and export as CSV or XLSX. Mockup artifacts store Design JSX, edit on a canvas, and export as PNG, SVG, FIG, HTML, or HTML-SVG. A single frame, component, or layer exports as PNG or SVG.
- Saved versions can be previewed, restored, and exported. A requested version never falls back to the latest one.
- Unsaved edits stay in the panel while its tab is hidden. A stale version is refused instead of overwritten, and writes are serialized per artifact.
- Edit with agent saves pending edits, then inserts the selected text and an artifact reference into the conversation's input. It never sends the message. The full Artifacts page copies the same text because it has no conversation.
- Page previews run in a sandboxed frame without same-origin access and without network access.
- Chrome uses Harness tokens. Visible interface text is available in English and Chinese. The user-facing name for a design artifact is Mockup (原型); the stored type stays design.
- The plugin adds artifacts to the Harness Web app and does not replace the surrounding navigation.

## Brand Commitments

Keep the Artifact Studio name and the Harness theme integration. The plugin ships no palette, logo, or typeface of its own inside its chrome; it inherits the host's. Mockup is the user-facing name for a design artifact.

## Product Principles

- Give the artifact priority over its controls.
- Keep the artifact's project and saved-version identity clear.
- Protect edits when navigating, switching tabs, or producing output.
- Keep agent-edit requests under the user's control; never send one automatically.
- Keep the artifact an ordinary workspace file, with no hosted copy and no account.
