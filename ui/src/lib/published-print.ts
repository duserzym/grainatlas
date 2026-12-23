import {TilePrintCrops, loadedPrintCrops, setPrintScreenSource, type PrintScreenSource, type PrintCropRequest} from './print-crops';
import {neutralTone, isNeutral, overlayFor, storedBundleTones} from './bundle-tone';
import {areaImageEdits, printViewGrains} from './image-edits';
import {publishedAreaReady, requirePublishedAreas} from './published-pixels';
import {revision} from './print-cache';
import {transportSnapshot} from './core/transport';
import type {AppState} from './store.svelte';
import type {Grain, ToneParams} from './core/types';

/** A publication is the source, not a new print/export job. No dirty state. */
export function installPublishedPrintSource(app: AppState): () => void {
  const remote=app.remote;
  if (!remote || app.readOnly || !app.project) {setPrintScreenSource(app,null);app.printSourceVersion=(app.printSourceVersion??0)+1;return ()=>{};}
  const session=app.core;
  const check=()=>{if(app.core!==session || app.remote?.atlas!==remote.atlas || app.readOnly)throw new Error('Published print source changed. Open the preview again.');};
  const raster={
    printCropPlan:async (...args:Parameters<import('./core/core').Core['printCropPlan']>)=>(await session).printCropPlan(...args),
    printCropPixels:async (...args:Parameters<import('./core/core').Core['printCropPixels']>)=>(await session).printCropPixels(...args),
  };
  const grains=new Map<string,{rows:Grain[];edits:string;value:Grain[]}>();
  const requireArea=async (id:string,_reason:string,signal:AbortSignal)=>{
    check();await requirePublishedAreas(app,[id],signal);check();
    const core=await session;
    const resident=loadedPrintCrops(core,app.stitched[id].mosaic.tile_size);
    return {crop: (request:PrintCropRequest,signal:AbortSignal)=>resident.crop(source.request(id,request.rect_um,request.needed_um_per_px),signal)};
  };
  const tiles=new TilePrintCrops(raster,{
    tileSize:remote.atlas.tile_size,
    read:async (id,level,col,row,signal)=>{check();const image=await app.remoteTiles!.pyramidTile(id,level,col,row,signal);signal.throwIfAborted();check();return image;},
    processingReason:request=>{
      if(publishedAreaReady(app,request.area))return 'Use the exact resident source';
      // Independently lossy pyramid levels are not the pyramid reconstructed
      // from decoded level zero. Never claim those two pictures are identical.
      if(remote.atlas.tile_encoding!=='lossless' && request.max_level>0 && request.needed_um_per_px>=2*request.source_um_per_px)return 'This publication needs its exact full-area source';
      const overlay=storedBundleTones(app.project!)[request.area];
      if(overlay && !isNeutral(overlay.curve))return 'Changed base processing needs the full area';
      if(overlay && overlay.on_sha256!==remote.atlas.areas.find(a=>a.id===request.area)?.mosaic_sha256)return 'Check the saved tone against its full-area source';
      return null;
    },
    requireArea,
  });
  const source:PrintScreenSource={provider:{crop:async(request,signal)=>{
    if(publishedAreaReady(app,request.area))return (await requireArea(request.area,'',signal)).crop(request,signal);
    return tiles.crop(request,signal);
  }},
    requireArea:async (id,reason,signal)=>{await requireArea(id,reason,signal);},
    request:(id,rect,needed)=>{
      check();const area=remote.atlas.areas.find(a=>a.id===id);
      if(!area)throw new Error(`Published area ${id} is missing.`);
      // Core resident pyramids stop at a single 512 px tile. Published bundles
      // use 256 px tiles and may have an extra level: do not choose that level.
      let maximum=0;while(Math.ceil(area.w/2**maximum)>512 || Math.ceil(area.h/2**maximum)>512)maximum++;
      const hash=app.publishedAreas[id]?.sha256 ?? area.mosaic_sha256 ?? '';
      const display=app.tone[id] ?? overlayFor(app.project!,id,hash).display ?? neutralTone();
      return {area:id,w:area.w,h:area.h,source_um_per_px:area.um_per_px,needed_um_per_px:needed,rect_um:rect,
        tone:transportSnapshot(display),edits:transportSnapshot(areaImageEdits(app.project,id)),max_level:Math.min(maximum,Math.max(0,...area.levels.map(l=>l.z)))};
    },
    grains:id=>{
      const rows=app.grains[id] ?? [],area=remote.atlas.areas.find(a=>a.id===id);
      if(!area)throw new Error(`Published area ${id} is missing.`);
      const edits=areaImageEdits(app.project,id),key=JSON.stringify(edits),cached=grains.get(id);
      if(cached?.rows===rows && cached.edits===key)return cached.value;
      // Background estimation needs the same oriented bounds, never outlines.
      const value=printViewGrains(rows.map(g=>({...g,polygon_um:[]})),edits,[area.w*area.um_per_px,area.h*area.um_per_px]);
      grains.set(id,{rows,edits:key,value});return value;
    },
  };
  setPrintScreenSource(app,source);app.printSourceVersion=(app.printSourceVersion??0)+1;
  return ()=>{setPrintScreenSource(app,null);app.printSourceVersion++;grains.clear();};
}

/** Published pixels already include the publication's curve and display LUT.
 * A metadata-only job must capture the same overlay LUT as a loaded-area job. */
/** The engine omits `extended_range` when it is off; a loaded area fills it in.
 * Both mean the same picture, so one form keeps print keys stable on arrival. */
export function canonicalTone(tone:ToneParams):ToneParams {
  if(tone?.extended_range!==false)return tone;
  const {extended_range:_,...rest}=tone;
  return rest as ToneParams;
}
export function publishedPrintTones(app:AppState):Record<string,ToneParams> {
  const tones=!app.remote || !app.project ? app.tone
    : Object.fromEntries(app.project.areas.map(area=>[area.id,app.tone[area.id] ?? overlayFor(app.project!,area.id,
      app.publishedAreas[area.id]?.sha256 ?? app.remote!.atlas.areas.find(a=>a.id===area.id)?.mosaic_sha256 ?? '').display]));
  return Object.fromEntries(Object.entries(tones).map(([id,tone])=>[id,canonicalTone(tone)]));
}

/** Overlay binding can only be verified against the reconstructed level-zero
 * hash. Older publications without that hash require just the affected area. */
export async function preparePublishedPrintTones(app:AppState,signal?:AbortSignal) {
  if(!app.remote || !app.project)return;
  const stored=storedBundleTones(app.project);
  const ids=Object.keys(stored).filter(id=>!publishedAreaReady(app,id) && stored[id].on_sha256!==app.remote!.atlas.areas.find(a=>a.id===id)?.mosaic_sha256);
  if(ids.length)await requirePublishedAreas(app,ids,signal);
}
/** Shared by idle and foreground pages; never share picture history across
 * projects, geometry, processing, orientation or display tone revisions. */
export function printScreenIdentities(app:AppState):Record<string,string> {
  const tones=publishedPrintTones(app);
  return Object.fromEntries((app.project?.areas ?? []).map(a=>[a.id,JSON.stringify([app.id,app.project?.uuid,tones[a.id],revision(app.grains[a.id]),
    app.params[a.id]?.tone,app.project?.image_edits?.areas[a.id],app.remote?.atlas.areas.find(v=>v.id===a.id)?.mosaic_sha256 ?? app.stitched[a.id]?.mosaic.sha256 ?? a.mosaic?.sha256])]));
}
