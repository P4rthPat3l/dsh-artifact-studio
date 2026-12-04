/** The shared workflow; format manuals come from artifact_brief. */

export interface BundledSkill {
  readonly name: string;
  readonly description: string;
  readonly whenToUse: string;
  readonly source: string;
  readonly content: string;
}

const CONTENT = `# Artifact design

Use artifact_create when the user asks for an artifact. Match the requested type: page is self-contained HTML, doc is Markdown, sheet is a workbook, and design is a Mockup or wireframe.

1. Call artifact_brief with the type, for example artifact_brief({ type: "design" }). The brief gives the format rules and checks. Recipes are optional and sheets do not use them.
2. For an edit, read the saved artifact and pass its baseVersion. After a stale-write refusal, reread and reapply the change. Each version pins its recipe and page kit; change a recipe by passing it to artifact_update.
3. Check the result against the request and the brief. Review returned warnings and batch any needed corrections. If a Mockup cannot be rendered because of a plugin error, report it rather than switching formats.

When you call artifact_create or artifact_update from run_code, write the content as a template literal, escape its backslashes, backticks, and dollar signs as artifact_brief describes, and never drop content to avoid escaping.

Use artifact_guide_update only when the user asks to save a convention or recipe. Workspace guides apply to one project. Library guides are shared across projects.
`;

/** Registered separately so tools work without the skill service. */
export const ARTIFACT_DESIGN_SKILL: BundledSkill = {
  name: 'artifact-design',
  description:
    'Create and edit artifact pages, documents, spreadsheets, and mockups: choose the type, load its authoring brief, follow its quality checks, and preserve user edits and versions.',
  whenToUse: 'Use for guidance when creating or editing an artifact or saving reusable artifact conventions.',
  source: 'bundled',
  content: CONTENT,
};
