import { createHash } from 'node:crypto';
import { DIGEST_PATTERN } from '../../contract.js';
import type { GenerationSummary } from '../../contract.js';
import { parseRecipe } from './recipes.js';
import type { Recipe } from './recipes.js';
import { ArtifactError } from './errors.js';

export interface Generation {
  schemaVersion: 2;
  recipe: Recipe | null;
  kit: string | null;
  conventionsHash: string;
}
export const generationHash = (text: string): string => 'sha256:' + createHash('sha256').update(text).digest('hex');
export function parseGeneration(value: unknown): Generation {
  if (value === null || typeof value !== 'object') throw new ArtifactError('artifact/corrupt', 'Invalid generation snapshot.');
  const row: Record<string, unknown> = { ...value };
  if (row.schemaVersion !== 2
    || row.kit !== null && (typeof row.kit !== 'string' || row.kit.length > 20)
    || typeof row.conventionsHash !== 'string' || !DIGEST_PATTERN.test(row.conventionsHash)) {
    throw new ArtifactError('artifact/corrupt', 'Unsupported or invalid generation snapshot.');
  }
  return { schemaVersion: 2, recipe: row.recipe === null ? null : parseRecipe(row.recipe), kit: row.kit, conventionsHash: row.conventionsHash };
}
export function generationText(value: Generation): string {
  const text = JSON.stringify(parseGeneration(value));
  if (Buffer.byteLength(text) > 65536) throw new ArtifactError('artifact/too-large', 'Generation snapshot exceeds 64 KiB.');
  return text;
}
export function generationSummary(value: Generation): GenerationSummary {
  const text = generationText(value);
  return { hash: generationHash(text), bytes: Buffer.byteLength(text), recipe: value.recipe?.id ?? null, kit: value.kit };
}
