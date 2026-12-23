import type { Project } from './core/types.ts';
import { canonicalJson } from './sync-hash.ts';

// Missing extension fields and their neutral defaults have identical pixels.
function displayKey(value:unknown):unknown {
  if(!value || typeof value!=='object')return value;
  const tone={...value} as Record<string,unknown>;
  for(const key of ['exposure','contrast','highlights','shadows','whites','blacks','invert','extended_range'])
    if(tone[key]===0 || tone[key]===false)delete tone[key];
  return tone;
}
// Reviewing/pinning records intent only; it must not make identical pixels dirty.
function toneDefaultKey(value: unknown): unknown {
  return value && typeof value === 'object' ? { default: displayKey((value as { default?: unknown }).default ?? null) } : value;
}
const hasToneDefault=(value:unknown)=>!!value && typeof value==='object' && (value as {default?:unknown}).default!=null;
/** Published pixels depend on mosaics and display tone. A re-stitch or correction
 * changes the mosaic hash; its controls alone do not change published images.
 * Excludes segmentation, spots, annotations and print settings. Published images can carry an additional tone overlay. */
export function pixelSignature(project: Project): string {
  const ui = project.grainatlas_ui as { tone_defaults?: unknown; tone?: Record<string, unknown>; bundle_tone?: Record<string, { curve: unknown; display: unknown }> } | undefined;
  return canonicalJson(project.areas.filter(a => a.mosaic).sort((a,b)=>a.id.localeCompare(b.id)).map((a,i) => ({ id: a.id, ...(i === 0 && ui?.tone_defaults ? { tone_defaults: toneDefaultKey(ui.tone_defaults) } : {}), ...(project.image_edits ? { image_edits: project.image_edits.areas[a.id] ?? null } : {}), sha256: a.mosaic?.sha256, w: a.mosaic?.w, h: a.mosaic?.h, um_per_px: a.mosaic?.um_per_px, tone: displayKey(ui?.tone?.[a.id] ?? a.params.tone), bundle_tone: ui?.bundle_tone?.[a.id] ? { curve: displayKey(ui.bundle_tone[a.id].curve), display: displayKey(ui.bundle_tone[a.id].display) } : null })).sort((a, b) => a.id.localeCompare(b.id)));
}

/** Match the core's f32 values without changing integer controls or text. */
function f32Numbers(value: unknown): unknown {
  if (typeof value === 'number') return Number.isInteger(value) ? value : Math.fround(value);
  if (Array.isArray(value)) return value.map(f32Numbers);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, f32Numbers(v)]));
  return value;
}

/** Read both legacy signatures (with processing controls) and current keys. */
export function comparablePixelKey(stored: string | null | undefined): string | null {
  if (stored == null) return null;
  try {
    const areas: unknown = JSON.parse(stored);
    if (!Array.isArray(areas)) return null;
    const keys = areas.map(a => {
      if (!a || typeof a.id !== 'string' || typeof a.sha256 !== 'string'
        || typeof a.w !== 'number' || typeof a.h !== 'number' || typeof a.um_per_px !== 'number'
        || !a.tone || typeof a.tone !== 'object'
        || (a.bundle_tone != null && (!a.bundle_tone.curve || !a.bundle_tone.display))) throw new Error('Invalid pixel key');
      return { id: a.id, ...('tone_defaults' in a ? { tone_defaults: f32Numbers(toneDefaultKey(a.tone_defaults)) } : {}), ...('image_edits' in a ? { image_edits: a.image_edits } : {}), sha256: a.sha256, w: a.w, h: a.h, um_per_px: f32Numbers(a.um_per_px), tone: f32Numbers(displayKey(a.tone)),
        bundle_tone: a.bundle_tone ? f32Numbers({ curve: displayKey(a.bundle_tone.curve), display: displayKey(a.bundle_tone.display) }) : null };
    });
    // A missing inheritance policy and the explicit empty policy are identical.
    for(const key of keys)if(!hasToneDefault(key.tone_defaults))delete key.tone_defaults;
    return canonicalJson(keys.sort((a, b) => a.id.localeCompare(b.id)));
  } catch { return null; }
}
