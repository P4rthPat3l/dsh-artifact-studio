/**
 * Recipes: named content structures for an intent, such as a client scope of
 * work or an internal feature spec. A recipe says who reads the artifact, which
 * sections it has, and the content rules. It says nothing about colors or
 * components; tokens and the kit own those.
 */

import { RECIPE_PATTERN, isArtifactType } from '../../contract.js';
import type { ArtifactType } from '../../contract.js';
import { ArtifactError } from './errors.js';

interface RecipeSection {
  readonly key: string;
  readonly title: string;
  readonly purpose: string;
  readonly required: boolean;
}

export interface Recipe {
  readonly id: string;
  readonly name: string;
  readonly types: readonly ArtifactType[];
  readonly audience: string;
  readonly purpose: string;
  readonly sections: readonly RecipeSection[];
  readonly rules: readonly string[];
}

export interface ResolvedRecipe extends Recipe {
  readonly source: 'workspace' | 'library';
}

export const RECIPE_ID = RECIPE_PATTERN;
const SECTION_KEY = /^[a-z][a-z0-9-]{0,39}$/;
export const MAX_RECIPES = 30;

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(message: string, field: string): ArtifactError {
  return new ArtifactError('artifact/invalid-guide', message, { field });
}

function text(value: unknown, field: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && value.trim() === '')) {
    throw invalid(field + ' must be text of 1 to ' + String(max) + ' characters.', field);
  }
  return value.trim();
}

/**
 * Validate one recipe from a tool call or a saved guide file.
 * @param value the candidate.
 * @param field the field path for errors.
 * @returns the recipe.
 */
export function parseRecipe(value: unknown, field = 'recipe'): Recipe {
  if (!isFields(value)) throw invalid(field + ' must be an object.', field);
  const id = value.id;
  if (typeof id !== 'string' || !RECIPE_ID.test(id)) {
    throw invalid(field + '.id must be 2 to 40 lowercase letters, digits, or hyphens, starting with a letter.', field + '.id');
  }
  const types = value.types;
  const recipeTypes: readonly ArtifactType[] = ['page', 'doc', 'design'];
  if (!Array.isArray(types) || types.length === 0 || !types.every((type) => isArtifactType(type) && recipeTypes.includes(type))) {
    throw invalid(field + '.types must list one or more of page, doc, design; sheets do not use recipes.', field + '.types');
  }
  const rawSections = value.sections ?? [];
  if (!Array.isArray(rawSections) || rawSections.length > 20) throw invalid(field + '.sections must be a list of up to 20 sections.', field + '.sections');
  const keys = new Set<string>();
  const sections = rawSections.map((item: unknown, index): RecipeSection => {
    const at = field + '.sections[' + String(index) + ']';
    if (!isFields(item)) throw invalid(at + ' must be an object.', at);
    const key = item.key;
    if (typeof key !== 'string' || !SECTION_KEY.test(key) || keys.has(key)) {
      throw invalid(at + '.key must be a unique lowercase key such as "scope".', at + '.key');
    }
    keys.add(key);
    if (item.required !== undefined && typeof item.required !== 'boolean') throw invalid(at + '.required must be true or false.', at + '.required');
    return {
      key,
      title: text(item.title, at + '.title', 80),
      purpose: text(item.purpose ?? '', at + '.purpose', 400, true),
      required: item.required !== false,
    };
  });
  const rawRules = value.rules ?? [];
  if (!Array.isArray(rawRules) || rawRules.length > 20) throw invalid(field + '.rules must be a list of up to 20 rules.', field + '.rules');
  return {
    id,
    name: text(value.name, field + '.name', 80),
    types: [...new Set(types)],
    audience: text(value.audience ?? '', field + '.audience', 300, true),
    purpose: text(value.purpose, field + '.purpose', 400),
    sections,
    rules: rawRules.map((rule: unknown, index) => text(rule, field + '.rules[' + String(index) + ']', 400)),
  };
}
