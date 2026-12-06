import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_TOKENS, isDesignInfo, scopeOfId, tokensToCss } from '../../contract.js';
import { PAGE_CSP, composePage } from '../../render.js';
import type {
  ArtifactPayload,
  ArtifactType,
  DesignInfo,
  DesignNodeChanges,
  DesignNodeInfo,
  DesignNodeMatch,
  ExportFormat,
  ExportedFile,
  ListResult,
  Manifest,
  PreviewResult,
  Scope,
  TransferMode,
  VersionEntry,
  VersionSource,
} from '../../contract.js';
import { DESIGN_RENDER_VERSION, DesignRenderer, PREVIEW_MAX_SIDE } from './design-render.js';
import type { DesignImage, ImportedFig, RenderedPreview } from './design-render.js';
import { generationHash, generationSummary } from './generation.js';
import type { Generation } from './generation.js';
import { declaredKit, getKit } from '../../kit.js';
import { composeBrief, composeSheetBrief } from './brief.js';
import { ArtifactError, errnoCode } from './errors.js';
import { imageInfo } from './image-info.js';
import { docToHtml, sheetToPrintableHtml, writeExport } from './export.js';
import { findRecipe, readGuide, saveGuide } from './guide.js';
import type { Guide, GuideLayers, GuidePatch } from './guide.js';
import type { ResolvedRecipe } from './recipes.js';
import { assertPlainPath, assertWithin, withLock, writeAtomic } from './fsutil.js';
import { artifactDir, assertPlainFile, libraryRoot, requireWorkspace, workspaceRoot, workspaceRootExisting } from './paths.js';
import type { RootConfig, ScopeRoot } from './paths.js';
import { ArtifactStore, applyEdits, hashOf } from './store.js';
import { parseSheetWorkbook, serializeSheetWorkbook } from '../../sheet/index.js';
import type { ListInput, TextEdit } from './store.js';
import type { WorkspaceRegistry } from './types.js';

/** The caller's scope context: an optional workspace and an optional explicit scope. */
export interface Target {
  readonly workspaceId?: string;
  readonly scope?: Scope;
}

/** What one design layer read returns: one layer, or a bounded set of matches. */
type DesignLayerRead =
  | { manifest: Manifest; version: number; node: DesignNodeInfo }
  | { manifest: Manifest; version: number; matches: DesignNodeMatch[]; truncated: boolean };

/** Where a cached preview lives, keyed by the source's content hash. */
interface PreviewPaths {
  dir: string;
  png: string;
  meta: string;
}

/**
 * Validate and canonicalise sheet content. A malformed workbook never reaches
 * the store, and an accepted one always has stable ordering and formatting.
 * @param content the JSON source.
 * @returns the canonical JSON.
 */
function canonicalSheet(content: string): string {
  try {
    return serializeSheetWorkbook(parseSheetWorkbook(content));
  } catch (error) {
    throw new ArtifactError('artifact/invalid-sheet', 'The sheet content is not a valid workbook.', {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/** The largest .fig file an import reads, in bytes. */
const FIG_IMPORT_MAX_BYTES = 128 * 1024 * 1024;

/** The tokens every page, document, print copy, and export is styled from. */
const BUILT_IN = { tokens: DEFAULT_TOKENS, css: tokensToCss(DEFAULT_TOKENS) };

/**
 * One facade over the store, the scope roots, the design
 * renderer, and export. The route and the tools both call it, so both scopes
 * share every rule.
 */
export class ArtifactService {
  readonly store: ArtifactStore;

  private readonly config: RootConfig;

  private readonly registry: WorkspaceRegistry;

  private readonly now: () => Date;

  private readonly designs: DesignRenderer;

  /**
   * @param config root locations.
   * @param registry the workspace registry.
   * @param store the store.
   * @param now the clock.
   * @param designs the design renderer.
   */
  constructor(
    config: RootConfig,
    registry: WorkspaceRegistry,
    store = new ArtifactStore(),
    now = () => new Date(),
    designs = new DesignRenderer(),
  ) {
    this.config = config;
    this.registry = registry;
    this.store = store;
    this.now = now;
    this.designs = designs;
  }

  /**
   * Resolve a scope root. An id decides its own scope; a workspace scope needs a workspace id.
   * @param target the caller's context.
   * @param id an artifact id, when the call names one.
   * @returns the scope root.
   */
  async root(target: Target, id?: string): Promise<ScopeRoot> {
    const fromId = id === undefined ? undefined : scopeOfId(id);
    if (id !== undefined && fromId === undefined) {
      throw new ArtifactError('artifact/forbidden-path', 'The artifact id is malformed.', { id });
    }
    if (fromId !== undefined && target.scope !== undefined && fromId !== target.scope) {
      throw new ArtifactError('artifact/unknown-scope', `The id ${id ?? ''} belongs to the ${fromId} scope.`, {
        id,
        scope: target.scope,
      });
    }
    const scope = fromId ?? target.scope ?? 'workspace';
    if (scope === 'library') return libraryRoot(this.config);
    if (target.workspaceId === undefined) {
      throw new ArtifactError('artifact/no-workspace', 'A workspace artifact needs a workspace.');
    }
    return workspaceRoot(this.config, requireWorkspace(this.registry, target.workspaceId));
  }

  /**
   * The workspace root of a target, when it already exists. Reading tokens must not create one.
   * @param target the caller's context.
   * @returns the root, or undefined.
   */
  private async optionalWorkspaceRoot(target: Target): Promise<ScopeRoot | undefined> {
    if (target.scope === 'library' || target.workspaceId === undefined) return undefined;
    return workspaceRootExisting(this.config, requireWorkspace(this.registry, target.workspaceId));
  }

  /**
   * The guides in force for a target. Reading never creates a workspace store.
   * @param target the caller's context.
   * @returns the workspace and library guides.
   */
  async guides(target: Target): Promise<GuideLayers> {
    return {
      workspace: await readGuide(await this.optionalWorkspaceRoot(target)),
      library: await readGuide(await libraryRoot(this.config)),
    };
  }

  /**
   * Change one scope's guide.
   * @param target the caller's context; `scope` picks the guide.
   * @param patch the change.
   * @returns the saved guide and its scope.
   */
  async saveGuide(target: Target, patch: GuidePatch): Promise<{ scope: Scope; guide: Guide }> {
    const root = await this.root(target);
    return { scope: root.scope, guide: await saveGuide(root, patch) };
  }

  /**
   * Resolve a recipe id for an artifact type, or refuse it.
   * @param target the caller's context.
   * @param id the recipe id.
   * @param type the artifact type.
   * @returns the recipe.
   */
  async recipe(target: Target, id: string, type: ArtifactType): Promise<ResolvedRecipe> {
    const recipe = findRecipe(await this.guides(target), id);
    if (recipe === undefined) {
      throw new ArtifactError('artifact/unknown-recipe', `No recipe "${id}". Call artifact_brief without a recipe to list them.`, { recipe: id });
    }
    if (!recipe.types.includes(type)) {
      throw new ArtifactError('artifact/unknown-recipe', `The ${id} recipe is for ${recipe.types.join(', ')}, not ${type}.`, { recipe: id, type });
    }
    return recipe;
  }

  /**
   * The recipe a stored artifact follows, when it names one that still resolves.
   * @param target the caller's context.
   * @param manifest the artifact.
   * @returns the recipe, or undefined.
   */
  async recipeOf(target: Target, manifest: Manifest): Promise<ResolvedRecipe | undefined> {
    if (manifest.generation !== undefined) {
      const pinned = (await this.store.read(await this.root(target, manifest.id), manifest.id, manifest.version)).generation?.recipe;
      return pinned ? { ...pinned, source: manifest.scope } : undefined;
    }
    if (manifest.recipe === undefined) return undefined;
    const recipe = findRecipe(await this.guides({ ...target, scope: manifest.scope }), manifest.recipe);
    return recipe !== undefined && recipe.types.includes(manifest.type) ? recipe : undefined;
  }

  /**
   * Assemble the brief for a new artifact.
   * @param target the caller's context.
   * @param type the artifact type.
   * @param recipeId the recipe, when the caller chose one.
   * @returns the brief and the recipe it used.
   */
  async brief(target: Target, type: ArtifactType, recipeId?: string): Promise<{ brief: string; recipe?: ResolvedRecipe }> {
    const layers = await this.guides(target);
    if (type === 'sheet') {
      if (recipeId !== undefined) {
        throw new ArtifactError('artifact/unknown-recipe', 'Sheets do not use recipes.', { recipe: recipeId, type });
      }
      return { brief: composeSheetBrief(layers) };
    }
    const recipe = recipeId === undefined ? undefined : findRecipe(layers, recipeId);
    if (recipeId !== undefined && (recipe === undefined || !recipe.types.includes(type))) {
      throw new ArtifactError('artifact/unknown-recipe', 'No compatible recipe for this artifact type.', { recipe: recipeId, type });
    }
    const root = target.scope === 'library' ? await libraryRoot(this.config) : await this.optionalWorkspaceRoot(target);
    const siblings = recipe === undefined || root === undefined
      ? []
      : (await this.store.list(root, { type, recipe: recipe.id, limit: 3 })).items;
    return { brief: composeBrief({ type, recipe, layers, tokens: DEFAULT_TOKENS, siblings }), recipe };
  }

  private async freeze(target: Target, type: ArtifactType, content: string, recipeId?: string): Promise<Generation> {
    const recipe = recipeId === undefined ? null : await this.recipe(target, recipeId, type);
    const kit = type === 'page' ? declaredKit(content) ?? null : null;
    if (kit !== null && !getKit(kit)) throw new ArtifactError('artifact/unsupported-kit', 'The selected kit release is not installed.');
    return { schemaVersion: 2, recipe, kit, conventionsHash: generationHash(JSON.stringify(await this.guides(target))) };
  }

  /**
   * Create an artifact. A design is compiled before anything is written, so an
   * invalid source never creates a directory or a version.
   * @param target the caller's context.
   * @param input type, title, content, and source.
   * @returns the manifest.
   */
  async create(
    target: Target,
    input: { type: ArtifactType; title: string; content: string; source: VersionSource; recipe?: string },
  ): Promise<Manifest> {
    if (input.type === 'sheet' && input.recipe !== undefined) {
      throw new ArtifactError('artifact/bad-request', 'Sheets do not use recipes.', { recipe: input.recipe, type: input.type });
    }
    if (input.recipe !== undefined) await this.recipe(target, input.recipe, input.type);
    const root = await this.root(target);
    const content = input.type === 'sheet' ? canonicalSheet(input.content) : input.content;
    const info = input.type === 'design' ? await this.designs.inspect(content) : undefined;
    const generation = input.type === 'design' || input.type === 'sheet'
      ? undefined
      : await this.freeze({ ...target, scope: root.scope }, input.type, content, input.recipe);
    const manifest = await this.store.create(root, { ...input, content, generation });
    if (info !== undefined) await this.writeInfo(root, manifest.id, content, info);
    return manifest;
  }

  /**
   * Read an artifact. A design carries its compiled summary when one can be
   * produced; a failure there never hides the source.
   * @param target the caller's context.
   * @param id the artifact id.
   * @param version an earlier version, when the caller named one.
   * @returns the payload.
   */
  async read(target: Target, id: string, version?: number): Promise<ArtifactPayload> {
    const root = await this.root(target, id);
    const result = await this.store.read(root, id, version);
    const payload: ArtifactPayload = {
      manifest: result.manifest, content: result.content, version: result.version,
      ...(result.generation ? { generation: generationSummary(result.generation) } : {}),
    };
    if (result.manifest.type === 'design') {
      const info = await this.infoFor(root, id, result.content);
      if (info !== undefined) payload.designInfo = info;
    }
    return payload;
  }

  /**
   * Read one layer of a saved design, or the layers a query matches. The
   * summary cache is not used: the read compiles the requested version's
   * source once and returns no content.
   * @param target the caller's context.
   * @param id the artifact id.
   * @param input the version and either the layer path or the query.
   * @returns the layer, or the matches and whether more exist.
   */
  async readNode(
    target: Target,
    id: string,
    input: { version?: number; page?: string; path: string } | { version?: number; page?: string; query: string },
  ): Promise<DesignLayerRead> {
    const root = await this.root(target, id);
    const result = await this.store.read(root, id, input.version);
    if (result.manifest.type !== 'design') {
      throw new ArtifactError('artifact/unsupported-type', 'Only a design has layers to read.', { type: result.manifest.type });
    }
    const images = await this.imagesFor(root, id, result.content);
    if ('path' in input) {
      return { manifest: result.manifest, version: result.version, node: await this.designs.readNode(result.content, input.path, images, input.page) };
    }
    const matches = await this.designs.queryNodes(result.content, input.query, images, input.page);
    return { manifest: result.manifest, version: result.version, matches: matches.matches, truncated: matches.truncated };
  }

  /**
   * Save a new version. A design update resolves the final source first, so
   * edits are validated after they are applied and the committed content is
   * exactly what the renderer accepted.
   * @param target the caller's context.
   * @param id the artifact id.
   * @param input the update.
   * @returns the new manifest.
   */
  async update(
    target: Target,
    id: string,
    input: { baseVersion: number; content?: string; edits?: readonly TextEdit[]; title?: string; recipe?: string; source: VersionSource },
  ): Promise<Manifest> {
    const root = await this.root(target, id);
    const current = await this.store.manifest(root, id);
    const existing = await this.store.read(root, id);
    if (current.type === 'sheet') {
      if (input.recipe !== undefined) {
        throw new ArtifactError('artifact/bad-request', 'Sheets do not use recipes.', { type: current.type });
      }
      if (input.content !== undefined && input.edits !== undefined) {
        throw new ArtifactError('artifact/bad-request', 'Send either content or edits, not both.');
      }
      let next = input.content;
      if (next === undefined && input.edits !== undefined) next = applyEdits(existing.content, input.edits);
      if (next !== undefined) next = canonicalSheet(next);
      return this.store.update(root, id, { ...input, content: next, edits: undefined });
    }
    if (current.type !== 'design') {
      let generation = existing.generation;
      if (!generation) throw new ArtifactError('artifact/corrupt', 'The saved version has no generation snapshot.');
      if (input.recipe !== undefined && input.recipe !== generation.recipe?.id) {
        generation = { ...generation, recipe: await this.recipe({ ...target, scope: root.scope }, input.recipe, current.type) };
      }
      return this.store.update(root, id, { ...input, generation });
    }
    if (input.recipe !== undefined) await this.recipe({ ...target, scope: root.scope }, input.recipe, current.type);
    let next = input.content;
    if (next === undefined && input.edits !== undefined) next = applyEdits(existing.content, input.edits);
    if (next === undefined) return this.store.update(root, id, input);
    const images = await this.imagesFor(root, id, next);
    const info = await this.designs.inspect(next, images);
    const manifest = await this.store.update(root, id, { ...input, content: next, edits: undefined });
    await this.writeInfo(root, id, next, info, images);
    return manifest;
  }

  private async imagesFor(root: ScopeRoot, id: string, source: string): Promise<DesignImage[]> {
    const dir = path.join(await artifactDir(root, id), 'assets');
    await assertPlainPath(root.root, dir);
    let names: string[];
    try { names = await fs.readdir(dir); }
    catch (error) { if (errnoCode(error) !== 'ENOENT') throw error; return []; }
    const images: DesignImage[] = [];
    for (const hash of names) {
      if (!/^[0-9a-f]{40}$/.test(hash) || !source.includes(hash)) continue;
      images.push({ hash, bytes: await this.store.readAsset(root, id, hash) });
    }
    return images;
  }

  async addAsset(target: Target, id: string, input: { bytes: Buffer; sourcePath: string }): Promise<{ hash: string; mediaType: string; width: number; height: number; bytes: number }> {
    const info = imageInfo(input.bytes);
    if (info === undefined) throw new ArtifactError('artifact/bad-request', 'The file is not a supported PNG, JPEG, WebP, or GIF image.', { path: input.sourcePath });
    const hash = await this.store.addAsset(await this.root(target, id), id, input.bytes);
    return { hash, ...info, bytes: input.bytes.length };
  }

  async readAsset(target: Target, id: string, hash: string): Promise<{ mediaType: string; width: number; height: number; bytes: string }> {
    const bytes = await this.store.readAsset(await this.root(target, id), id, hash);
    const info = imageInfo(bytes);
    if (info === undefined) throw new ArtifactError('artifact/corrupt', 'The stored image asset is invalid.', { hash });
    return { ...info, bytes: bytes.toString('base64') };
  }

  /**
   * Import a .fig file as a new design. The file's first page with elements
   * becomes the stored mockup; later pages are named in warnings. The host
   * reads the file, and the renderer child never touches the filesystem.
   * @param target the caller's context.
   * @param input the path, optional title, and write source.
   * @returns the new manifest.
   */
  async importDesign(target: Target, input: { path: string; title?: string; source: VersionSource }): Promise<Manifest> {
    let bytes: Buffer;
    try {
      bytes = await fs.readFile(input.path);
    } catch (error) {
      throw new ArtifactError('artifact/bad-request', `The .fig file was not readable: ${error instanceof Error ? error.message : String(error)}`, { path: input.path });
    }
    if (bytes.byteLength > FIG_IMPORT_MAX_BYTES) {
      throw new ArtifactError('artifact/bad-request', 'The .fig file is too large; imports accept up to 128 MB.', { path: input.path });
    }
    const imported: ImportedFig = await this.designs.importFig(bytes);
    const name = path.basename(input.path).replace(/\.(fig|pen)$/i, '');
    const title = input.title ?? (name === '' ? 'Imported design' : name);
    const manifest = await this.create(target, { type: 'design', title, content: imported.source, source: input.source });
    const root = await this.root(target, manifest.id);
    let invalidNames = 0;
    for (const image of imported.images) {
      if (!/^[0-9a-f]{40}$/.test(image.hash)) { invalidNames += 1; continue; }
      await this.store.addAsset(root, manifest.id, image.bytes, image.hash);
    }
    const images = await this.imagesFor(root, manifest.id, imported.source);
    const info = await this.designs.inspect(imported.source, images);
    if (invalidNames > 0) info.warnings.push('Skipped ' + invalidNames + ' image(s) with invalid asset names.');
    info.warnings.push(...imported.info.warnings.filter((warning) => warning.startsWith('Skipped ') || warning.startsWith('The file holds ')));
    await this.writeInfo(root, manifest.id, imported.source, info, images);
    return manifest;
  }

  /**
   * Apply one patch to a design and store the result as a new version. The
   * patch replaces the layer or changes its properties at the dotted path; the
   * whole design re-serializes, so a design holding component instances is
   * refused, because the JSX writer would downgrade them.
   * @param target the caller's context.
   * @param id the artifact id.
   * @param input the base version, target layer path, and JSX or property changes.
   * @returns the new manifest.
   */
  async patchDesign(
    target: Target,
    id: string,
    input: { baseVersion: number; patch?: string; changes?: DesignNodeChanges; targetPath: string; page?: string; source: VersionSource },
  ): Promise<Manifest> {
    const root = await this.root(target, id);
    const current = await this.store.manifest(root, id);
    if (current.type !== 'design') {
      throw new ArtifactError('artifact/unsupported-type', 'Only a design takes a patch.', { type: current.type });
    }
    const existing = await this.store.read(root, id);
    const images = await this.imagesFor(root, id, existing.content + (input.patch ?? ''));
    const patched = await this.designs.patch(existing.content, { targetPath: input.targetPath, patch: input.patch, changes: input.changes }, images, input.page);
    const manifest = await this.store.update(root, id, {
      baseVersion: input.baseVersion,
      content: patched.source,
      source: input.source,
    });
    await this.writeInfo(root, id, patched.source, patched.info, images.filter((image) => patched.source.includes(image.hash)));
    return manifest;
  }

  /**
   * Restore an earlier version.
   * @param target the caller's context.
   * @param id the artifact id.
   * @param version the version to restore.
   * @param source who restored it.
   * @param baseVersion the version the caller saw, if it checks.
   * @returns the new manifest.
   */
  async restore(target: Target, id: string, version: number, source: VersionSource, baseVersion?: number): Promise<Manifest> {
    const root = await this.root(target, id);
    return this.store.restore(root, id, version, source, baseVersion);
  }

  async history(target: Target, id: string): Promise<VersionEntry[]> {
    return this.store.history(await this.root(target, id), id);
  }

  async list(target: Target, input: ListInput): Promise<ListResult> {
    return this.store.list(await this.root(target), input);
  }

  async remove(target: Target, id: string): Promise<{ trashed: true; trashPath: string }> {
    return this.store.remove(await this.root(target, id), id);
  }

  /**
   * Copy or move a workspace artifact into another registered workspace. The
   * destination gets a new id, and a move trashes the source after the copy
   * lands. Library artifacts are shared by design and stay where they are.
   * @param target the caller's context, naming the source workspace.
   * @param id the artifact id.
   * @param input the destination workspace and whether to leave a copy.
   * @returns the manifest in the destination.
   */
  async transfer(target: Target, id: string, input: { targetWorkspaceId: string; mode: TransferMode }): Promise<Manifest> {
    const source = await this.root(target, id);
    if (source.scope !== 'workspace' || source.workspaceId === undefined) {
      throw new ArtifactError('artifact/unsupported-type', 'Only a workspace artifact can move to another workspace.', { id });
    }
    if (source.workspaceId === input.targetWorkspaceId) {
      throw new ArtifactError('artifact/same-workspace', 'Choose a different workspace.', { workspaceId: input.targetWorkspaceId });
    }
    const destination = await workspaceRoot(this.config, requireWorkspace(this.registry, input.targetWorkspaceId));
    return this.store.transfer(source, id, destination, input.mode);
  }

  /**
   * A print copy of the selected saved page or document.
   * @param target the caller's context.
   * @param id the artifact id.
   * @returns printable HTML.
   */
  async printable(target: Target, id: string, version?: number): Promise<{ html: string }> {
    const result = await this.store.read(await this.root(target, id), id, version);
    const { manifest, content } = result;
    if (manifest.type === 'design') {
      throw new ArtifactError('artifact/unsupported-format', 'A design cannot be printed.', { type: manifest.type });
    }
    if (manifest.type === 'sheet') {
      let workbook;
      try {
        workbook = parseSheetWorkbook(content);
      } catch {
        throw new ArtifactError('artifact/corrupt', 'The saved sheet content cannot be read.', { id: manifest.id });
      }
      return { html: sheetToPrintableHtml(workbook, BUILT_IN.css, manifest.title) };
    }
    return { html: manifest.type === 'page'
      ? composePage(content, BUILT_IN.css, PAGE_CSP, manifest.title)
      : docToHtml(manifest.title, content, BUILT_IN.css, true) };
  }

  /**
   * Export a saved version. A design is rendered from its source at that
   * version; the preview cache is never used as the export source.
   * @param target the caller's context.
   * @param id the artifact id.
   * @param format the format.
   * @param version the version, when the caller named one.
   * @param sheet the sheet a CSV exports; the first sheet when omitted.
   * @param layerPath the dotted design layer to export instead of the whole artifact.
   * @returns the exported file.
   */
  async export(target: Target, id: string, format: ExportFormat, version?: number, sheet?: string, layerPath?: string, page?: string): Promise<ExportedFile> {
    const root = await this.root(target, id);
    const result = await this.store.read(root, id, version);
    const { manifest, content, version: readVersion } = result;
    return writeExport(root, { ...manifest, version: readVersion }, content, format, BUILT_IN, this.now(), this.designs, sheet, layerPath, manifest.type === 'design' ? await this.imagesFor(root, id, content) : [], page);
  }

  /**
   * Render a design, or return its cached preview for the same source. A named
   * layer is always rendered, because the cache holds the whole design only.
   * @param target the caller's context.
   * @param id the artifact id.
   * @param version the version, when the caller named one.
   * @param layerPath the dotted design layer to render instead of the whole design.
   * @param page the page to render by name; the first page when omitted.
   * @returns the preview.
   */
  async preview(target: Target, id: string, version?: number, layerPath?: string, page?: string): Promise<PreviewResult> {
    const root = await this.root(target, id);
    const { manifest, content } = await this.store.read(root, id, version);
    if (manifest.type !== 'design') {
      throw new ArtifactError('artifact/unsupported-type', 'Only a design has a rendered preview.', { type: manifest.type });
    }
    const images = await this.imagesFor(root, id, content);
    const cached = layerPath === undefined && page === undefined ? await this.readPreview(root, id, content, images) : undefined;
    if (cached !== undefined) return cached;
    const rendered = await this.designs.preview(content, PREVIEW_MAX_SIDE, layerPath, images, page);
    if (layerPath === undefined && page === undefined) await this.writePreview(root, id, content, rendered, images);
    return {
      mediaType: 'image/png',
      data: rendered.bytes.toString('base64'),
      width: rendered.width,
      height: rendered.height,
      scale: rendered.scale,
      info: rendered.info,
      ...(rendered.name === undefined ? {} : { name: rendered.name }),
    };
  }

  /**
   * Render a design source that is not saved, so a draft can be checked before
   * its first write. Nothing is stored: no version, no manifest, no cache.
   * @param content the Design JSX source.
   * @param layerPath the dotted design layer to render instead of the whole design.
   * @returns the preview.
   */
  async previewSource(content: string, layerPath?: string, target?: Target, id?: string, page?: string): Promise<PreviewResult> {
    if (content.trim() === '') {
      throw new ArtifactError('artifact/bad-request', 'A preview of unsaved content needs the Design JSX source.');
    }
    const images = target !== undefined && id !== undefined ? await this.imagesFor(await this.root(target, id), id, content) : [];
    const rendered = await this.designs.preview(content, PREVIEW_MAX_SIDE, layerPath, images, page);
    return {
      mediaType: 'image/png',
      data: rendered.bytes.toString('base64'),
      width: rendered.width,
      height: rendered.height,
      scale: rendered.scale,
      info: rendered.info,
      ...(rendered.name === undefined ? {} : { name: rendered.name }),
    };
  }

  /**
   * The cache location of a source's preview.
   * @param root the scope root.
   * @param id the artifact id.
   * @param content the design source.
   * @returns the paths.
   */
  private previewPaths(root: ScopeRoot, id: string, content: string, images: DesignImage[]): PreviewPaths {
    const dir = path.join(root.root, id, 'preview');
    const hashes = images.map((image) => image.hash).sort();
    const key = hashOf(`v${String(DESIGN_RENDER_VERSION)}\n${content}${hashes.length === 0 ? '' : '\n' + hashes.join('\n')}`).slice('sha256:'.length);
    return { dir, png: path.join(dir, `${key}.png`), meta: path.join(dir, `${key}.json`) };
  }

  /**
   * Read a cached preview, when both files are plain and agree on the size.
   * @param root the scope root.
   * @param id the artifact id.
   * @param content the design source.
   * @returns the preview, or undefined.
   */
  private async readPreview(root: ScopeRoot, id: string, content: string, images: DesignImage[]): Promise<PreviewResult | undefined> {
    try {
      const paths = this.previewPaths(root, id, content, images);
      await assertWithin(root.root, paths.dir);
      if (!(await assertPlainFile(paths.png)) || !(await assertPlainFile(paths.meta))) return undefined;
      const parsed: unknown = JSON.parse(await fs.readFile(paths.meta, 'utf8'));
      if (parsed === null || typeof parsed !== 'object') return undefined;
      const fields: Record<string, unknown> = { ...parsed };
      if (!isDesignInfo(fields.info) || typeof fields.width !== 'number' || typeof fields.height !== 'number' || typeof fields.scale !== 'number') return undefined;
      const bytes = await fs.readFile(paths.png);
      return {
        mediaType: 'image/png',
        data: bytes.toString('base64'),
        width: fields.width,
        height: fields.height,
        scale: fields.scale,
        info: fields.info,
      };
    } catch {
      return undefined;
    }
  }

  /**
   * The summary of a design, from the cache or a compile.
   * @param root the scope root.
   * @param id the artifact id.
   * @param content the design source.
   * @returns the summary, or undefined when the renderer is unavailable.
   */
  private async infoFor(root: ScopeRoot, id: string, content: string): Promise<DesignInfo | undefined> {
    const images = await this.imagesFor(root, id, content);
    const cached = await this.readCachedInfo(root, id, content, images);
    if (cached !== undefined) return cached;
    try {
      const info = await this.designs.inspect(content, images);
      await this.writeInfo(root, id, content, info, images);
      return info;
    } catch (error) {
      console.warn('[dsh-artifact-studio] design summary failed', id, error instanceof Error ? error.message : error);
      return undefined;
    }
  }

  /**
   * Read a cached summary.
   * @param root the scope root.
   * @param id the artifact id.
   * @param content the design source.
   * @returns the summary, or undefined.
   */
  private async readCachedInfo(root: ScopeRoot, id: string, content: string, images: DesignImage[]): Promise<DesignInfo | undefined> {
    try {
      const paths = this.previewPaths(root, id, content, images);
      await assertWithin(root.root, paths.dir);
      if (!(await assertPlainFile(paths.meta))) return undefined;
      const parsed: unknown = JSON.parse(await fs.readFile(paths.meta, 'utf8'));
      if (parsed === null || typeof parsed !== 'object') return undefined;
      const fields: Record<string, unknown> = { ...parsed };
      return isDesignInfo(fields.info) ? fields.info : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Cache a summary for a source hash.
   * @param root the scope root.
   * @param id the artifact id.
   * @param content the design source.
   * @param info the summary.
   */
  private async writeInfo(root: ScopeRoot, id: string, content: string, info: DesignInfo, images: DesignImage[] = []): Promise<void> {
    try {
      const paths = this.previewPaths(root, id, content, images);
      await assertWithin(root.root, paths.dir);
      await withLock(paths.dir, async () => {
        await fs.mkdir(paths.dir, { recursive: true });
        await assertWithin(root.root, paths.meta);
        await writeAtomic(paths.meta, `${JSON.stringify({ info }, null, 2)}\n`);
        await this.prunePreview(paths.dir, path.basename(paths.png));
      });
    } catch (error) {
      // The artifact is saved; a cache failure only costs the next reader a compile.
      console.warn('[dsh-artifact-studio] design cache failed', id, error instanceof Error ? error.message : error);
    }
  }

  /**
   * Cache a rendered preview.
   * @param root the scope root.
   * @param id the artifact id.
   * @param content the design source.
   */
  private async writePreview(
    root: ScopeRoot,
    id: string,
    content: string,
    { info, width, height, scale, bytes }: RenderedPreview,
    images: DesignImage[],
  ): Promise<void> {
    try {
      const paths = this.previewPaths(root, id, content, images);
      await assertWithin(root.root, paths.dir);
      await withLock(paths.dir, async () => {
        await fs.mkdir(paths.dir, { recursive: true });
        await assertWithin(root.root, paths.png);
        await writeAtomic(paths.png, bytes);
        await assertWithin(root.root, paths.meta);
        await writeAtomic(paths.meta, `${JSON.stringify({ info, width, height, scale }, null, 2)}\n`);
        await this.prunePreview(paths.dir, path.basename(paths.png));
      });
    } catch (error) {
      console.warn('[dsh-artifact-studio] design preview cache failed', id, error instanceof Error ? error.message : error);
    }
  }

  /**
   * Drop cache files that do not belong to the current source hash.
   * @param dir the preview directory.
   * @param keep the file name to keep.
   */
  private async prunePreview(dir: string, keep: string): Promise<void> {
    const prefix = keep.replace(/\.png$/, '');
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(prefix)) continue;
      await fs.rm(path.join(dir, entry.name), { force: true });
    }
  }
}
