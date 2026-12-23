import { transportSnapshot } from './core/transport.ts';
import { DISPLAY_DEFAULTS } from './tone-controls.ts';
import { displayTone } from './project-tone.ts';
import type { AreaParams, Project, ToneParams } from './core/types.ts';

export interface BundleSource { rawCurve: ToneParams; rawDisplay: ToneParams; sha256: string }
export interface BundleTone { curve: ToneParams; display: ToneParams; on_sha256: string }
export type BundleSources = Record<string, BundleSource>;
export type BundleTones = Record<string, BundleTone>;

export function neutralTone(): ToneParams {
  return { ...DISPLAY_DEFAULTS, low_pct: 0, high_pct: 100, black: 0, white: 1, gamma: 1, clahe: false, clahe_tile: 64, clahe_clip: 2.5,
    grain_norm: { enabled: false, strength: 0.8, reference: null, feather_um: 4 } };
}

/** Display handles never alter the base curve of a published source. */
export function curveTone(tone: ToneParams): ToneParams {
  return { ...tone, ...DISPLAY_DEFAULTS, ...(tone.extended_range !== undefined ? { extended_range: false } : {}) };
}

// Match the core neutral value, including defaults of the disabled controls.
export function isNeutral(t: ToneParams): boolean {
  return Object.entries(DISPLAY_DEFAULTS).every(([k, v]) => (t[k as keyof ToneParams] ?? v) === v) && t.low_pct === 0 && t.high_pct === 100 && t.black === 0 && t.white === 1 && t.gamma === 1 && !t.clahe && t.clahe_tile === 64 && t.clahe_clip === 2.5 && !t.grain_norm.enabled && Math.fround(t.grain_norm.strength) === Math.fround(0.8) && t.grain_norm.reference === null && t.grain_norm.feather_um === 4;
}

export function bundlePixels(app: { remote: { readOnly: boolean } | null; bundle: BundleSources | null; readOnly: boolean }): boolean {
  return !!app.remote && !app.readOnly && !app.remote.readOnly && app.bundle !== null;
}

export function storedBundleTones(project: Project): BundleTones {
  return (project.grainatlas_ui as { bundle_tone?: BundleTones } | undefined)?.bundle_tone ?? {};
}

/** Publication metadata describes the same source before and after residency.
 * Loading is a cache transition, never an image-edit revision. */
export function publishedAreaTone(app: {
  project: Project | null; remote: {atlas:{areas:{id:string;mosaic_sha256?:string|null}[]}} | null;
  bundle?: BundleSources | null; publishedAreas?: BundleSources;
  params: Record<string, AreaParams>; tone: Record<string,ToneParams>;
}, id:string): {curve:ToneParams;display:ToneParams} {
  const source=app.bundle?.[id] ?? app.publishedAreas?.[id];
  const area=app.project!.areas.find(a=>a.id===id)!;
  const hash=source?.sha256 ?? app.remote?.atlas.areas.find(a=>a.id===id)?.mosaic_sha256 ?? area.mosaic?.sha256 ?? '';
  const overlay=overlayFor(app.project!,id,hash);
  const current=app.params[id]?.tone;
  const edited=current && JSON.stringify(current)!==JSON.stringify(area.params?.tone);
  return {curve:source || edited ? current ?? overlay.curve : overlay.curve,display:app.tone[id] ?? overlay.display};
}

/** Small image-only projection: no placements, outlines or loaded pixel bytes. */
export function livePixelProject(app: {
  project:Project; remote:{atlas:{areas:{id:string;mosaic_sha256?:string|null}[]}} | null;
  bundle:BundleSources | null; publishedAreas?:BundleSources;
  params:Record<string,AreaParams>;tone:Record<string,ToneParams>;toneState:unknown;
  stitched:Record<string,{mosaic:Project['areas'][number]['mosaic']}>;
}):Project {
  const adopted=app.project;
  const p={areas:adopted.areas.map(a=>({id:a.id,mosaic:a.mosaic,params:{tone:a.params.tone}})),image_edits:adopted.image_edits,
    grainatlas_ui:{tone:app.tone,tone_defaults:app.toneState}} as unknown as Project;
  if(app.remote) {
    const sources:BundleSources={},params:Record<string,AreaParams>={},tones:Record<string,ToneParams>={};
    const raw=(adopted.grainatlas_ui as {tone?:Record<string,ToneParams>})?.tone;
    for(const a of adopted.areas) {
      if(!a.mosaic)continue;
      const effective=publishedAreaTone(app,a.id);
      sources[a.id]={rawCurve:a.params.tone,rawDisplay:raw?.[a.id] ?? a.params.tone,
        sha256:app.bundle?.[a.id]?.sha256 ?? app.publishedAreas?.[a.id]?.sha256 ?? app.remote.atlas.areas.find(v=>v.id===a.id)?.mosaic_sha256 ?? a.mosaic.sha256};
      params[a.id]={tone:effective.curve} as AreaParams;tones[a.id]=effective.display;
    }
    saveBundleTones(p,sources,params,tones,adopted);
  } else {
    saveBundleTones(p,app.bundle,app.params,app.tone,adopted);
    if(!app.bundle)p.areas=p.areas.map(a=>({...a,params:app.params[a.id] ?? a.params,mosaic:app.stitched[a.id]?.mosaic ?? a.mosaic}));
  }
  return p;
}

export function overlayFor(project: Project, id: string, sha256: string): { curve: ToneParams; display: ToneParams } {
  const overlay = storedBundleTones(project)[id];
  const state = (project.grainatlas_ui as { tone_defaults?: { own: string[]; default: ToneParams | null } } | undefined)?.tone_defaults;
  const inherited = state?.default && !state.own.includes(id) ? state.default : neutralTone();
  const current = transportSnapshot(overlay?.on_sha256 === sha256 ? overlay : { curve: neutralTone(), display: inherited });
  if (state && !state.own.includes(id)) current.display = { ...current.display, ...displayTone(inherited) };
  return current;
}

/** Called by fullProject after collecting UI data. Raw record and identifiers stay intact. */
export function saveBundleTones(project: Project, bundle: BundleSources | null, params: Record<string, AreaParams>, tone: Record<string, ToneParams>, adopted: Project): void {
  const ui = project.grainatlas_ui as { tone: Record<string, ToneParams>; bundle_tone?: BundleTones };
  const rawDisplays = (adopted.grainatlas_ui as { tone?: Record<string, ToneParams> } | undefined)?.tone ?? {};
  ui.tone = { ...transportSnapshot(rawDisplays), ...ui.tone };
  const overlays = transportSnapshot(storedBundleTones(adopted));
  if (bundle) for (const a of project.areas) {
    const source = bundle[a.id];
    if (!source) continue;
    a.params.tone = transportSnapshot(source.rawCurve);
    ui.tone[a.id] = transportSnapshot(source.rawDisplay);
    const curve = params[a.id].tone;
    const display = tone[a.id] ?? curve;
    if (isNeutral(curve) && isNeutral(display)) delete overlays[a.id];
    else overlays[a.id] = { curve: transportSnapshot(curve), display: transportSnapshot(display), on_sha256: source.sha256 };
  }
  if (Object.keys(overlays).length) ui.bundle_tone = overlays;
  else delete ui.bundle_tone;
}
