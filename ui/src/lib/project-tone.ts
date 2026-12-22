import type { Project, ToneParams } from './core/types.ts';
import { DISPLAY_DEFAULTS } from './tone-controls.ts';

/** Own membership records intent, including an explicit neutral tone. Effective
 * tones remain in the ordinary tone map for every screen, export and old reader. */
export interface ProjectToneState { own: string[]; default: ToneParams | null; carried?: string[] }
export function readProjectTone(project: Project): ProjectToneState {
  const ui = project.grainatlas_ui as { tone_defaults?: ProjectToneState; tone?: Record<string, ToneParams> } | undefined;
  if (ui?.tone_defaults) return { own: [...ui.tone_defaults.own], ...(ui.tone_defaults.carried?.length ? { carried: [...ui.tone_defaults.carried] } : {}), default: ui.tone_defaults.default ? JSON.parse(JSON.stringify(ui.tone_defaults.default)) : null };
  // Legacy neutral display entries do not record an intentional edit.
  // Processing stays per area and is never changed by display inheritance.
  const own = project.areas.filter(a => hasDisplayTone(ui?.tone?.[a.id]) || hasDisplayTone(a.params.tone)).map(a => a.id);
  return { own, default: null };
}
export function projectToneUI(state: ProjectToneState) {
  return { tone_defaults: state };
}

/** Carry display operators only. Base processing and per-grain references
 * belong to their source area and must never trigger a re-stitch elsewhere. */
export function displayTone(tone: ToneParams) {
  return { ...Object.fromEntries(Object.entries(DISPLAY_DEFAULTS).map(([k,v]) => [k, tone[k as keyof ToneParams] ?? v])) as typeof DISPLAY_DEFAULTS, extended_range: tone.extended_range ?? false };
}

/** Neutral display is unset in legacy records, regardless of base processing. */
export function hasDisplayTone(tone: ToneParams | null | undefined): boolean {
  return !!tone && Object.entries(DISPLAY_DEFAULTS).some(([k,v]) => (tone[k as keyof ToneParams] ?? v) !== v);
}

export type ToneScope = 'sample' | 'project';
type ToneArea = Pick<Project['areas'][number], 'id' | 'name' | 'sample' | 'params'>;
export function effectiveAreaTone(area: ToneArea, tones: Record<string, ToneParams>, state: ProjectToneState): ToneParams {
  const base = tones[area.id] ?? area.params.tone;
  return state.own.includes(area.id) ? base : { ...base, ...(state.default ? displayTone(state.default) : { ...DISPLAY_DEFAULTS, extended_range: false }) };
}
/** Compare display operators only, at the core's numeric precision. */
export function displayToneKey(tone: ToneParams): string {
  const display = displayTone(tone);
  // The extended interpretation only changes values outside the legacy range.
  if (Math.abs(display.exposure) <= 2 && display.contrast <= 100) display.extended_range = false;
  return JSON.stringify(Object.values(display).map(v => typeof v === 'number' ? Math.fround(v) : v));
}
export function toneApplication(areas: ToneArea[], tones: Record<string, ToneParams>, state: ProjectToneState, source: string, scope: ToneScope) {
  const area = areas.find(a => a.id === source);
  if (!area) return null;
  const own = new Set(state.own), carried = new Set(state.carried);
  const effective = (a: ToneArea) => own.has(a.id) ? tones[a.id] ?? a.params.tone : { ...(tones[a.id] ?? a.params.tone), ...(state.default ? displayTone(state.default) : { ...DISPLAY_DEFAULTS, extended_range: false }) };
  const tone = effective(area), key = displayToneKey(tone);
  const sample = (a: ToneArea) => a.sample || a.name || a.id;
  const targets = areas.filter(a => scope === 'project' || sample(a) === sample(area));
  const different = targets.filter(a => displayToneKey(effective(a)) !== key);
  const differentIds = new Set(different.map(a => a.id));
  const changed = targets.filter(a => !own.has(a.id) || carried.has(a.id) || differentIds.has(a.id));
  return { tone, targets: targets.map(a => a.id), changed: changed.map(a => a.id), different: different.length, overwrite: different.filter(a => own.has(a.id)).length };
}
/** One metadata pass, independent of image decoding, rendering and grain count.
 * Ties use the first tone in project order, so markers do not depend on the view. */
export function toneOutliers(areas: ToneArea[], tones: Record<string, ToneParams>, state: ProjectToneState): Set<string> {
  const own = new Set(state.own), groups = new Map<string, string[]>();
  for (const area of areas) {
    const base = tones[area.id] ?? area.params.tone;
    const key = displayToneKey(own.has(area.id) ? base : { ...base, ...(state.default ? displayTone(state.default) : { ...DISPLAY_DEFAULTS, extended_range: false }) });
    const ids = groups.get(key);
    if (ids) ids.push(area.id); else groups.set(key, [area.id]);
  }
  let common: string | undefined, count = 0;
  for (const [key, ids] of groups) if (ids.length > count) { common = key; count = ids.length; }
  return new Set([...groups].filter(([key]) => key !== common).flatMap(([,ids]) => ids));
}
