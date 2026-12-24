import {isPrintEditSnapshot} from './core/print-edit-snapshot.ts';
import type { Project } from './core/types.ts';

/** Project-level print presentation, independent of registered elements and pixels.
 * Add new keys here so draft snapshots and core record refreshes agree. */
export const PROJECT_PRINT_KEYS = ['print_sheets', 'print_items', 'print_settings', 'sample_metadata'] as const;
export type PrintRecipe = Partial<Pick<Project, typeof PROJECT_PRINT_KEYS[number]>> & Record<string, unknown>;

// Saved JSON can be a Svelte proxy; use the same representation as project storage.
const copyPrintJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The keys have different value types; copying one key between records keeps its own type. */
const put = (to: Record<string, unknown>, key: string, value: unknown) => { to[key] = value; };

/** Missing additive fields are not resets. Only the page-edit key has the older
 * explicit-reset contract; keep opaque future fields through an older client. */
export function projectPrintRecipe(project: Project, previous?: PrintRecipe): PrintRecipe {
  const recipe: PrintRecipe = { ...previous };
  for (const key of PROJECT_PRINT_KEYS) {
    if (project[key] !== undefined) put(recipe, key, project[key]);
    else if (key === 'print_sheets' || key === 'print_items') delete recipe[key];
  }
  // Older recipe envelopes never knew about page items. Only a writer that
  // previously stored them may issue an explicit reset; preserve opaque newer data.
  if (project.print_items !== undefined) delete recipe.print_items_reset;
  else if (previous?.print_items !== undefined) recipe.print_items_reset = true;
  const sheets=recipe.print_sheets as Record<string,unknown> | null | undefined;
  if(sheets && typeof sheets==='object' && Object.isFrozen(sheets) && sheets.base_plan) {
    // A v3 base is an immutable engine result, shared with undo. Copy the small
    // envelope; serialization still owns the exact JSON boundary.
    const {base_plan,...small}=sheets;
    const edits=Array.isArray(small.edits) && small.edits.every(isPrintEditSnapshot) ? small.edits : undefined;
    const value=copyPrintJson({...recipe,print_sheets:edits?{...small,edits:[]}:small});
    if(edits)(value.print_sheets as Record<string,unknown>).edits=edits.slice();
    value.print_sheets=Object.freeze({...value.print_sheets!,base_plan});return value;
  }
  return copyPrintJson(recipe);
}

/** Apply an envelope without borrowing registered rows from a stored project. */
export function applyPrintRecipe(project: Project, recipe: PrintRecipe, resetPages = false): Project {
  if (resetPages && recipe.print_sheets === undefined) delete project.print_sheets;
  if (resetPages && recipe.print_items_reset === true) delete project.print_items;
  const snapshot = copyPrintJson(recipe);
  // Unknown envelope fields remain opaque in the draft. They must not overwrite
  // registered project data just because a newer writer added a field.
  for (const key of PROJECT_PRINT_KEYS) if (snapshot[key] !== undefined) put(project as unknown as Record<string, unknown>, key, snapshot[key]);
  return project;
}

export function keepProjectPrint(record: Project, current: Project): void {
  for (const key of PROJECT_PRINT_KEYS) {
    if (current[key] !== undefined) put(record as unknown as Record<string, unknown>, key, current[key]);
    else delete record[key];
  }
}
