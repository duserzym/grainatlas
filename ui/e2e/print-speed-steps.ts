import type {Project,Spot} from '../src/lib/core/types';
/** The saved record is authoritative; a painted page may contain no spots
 * while a template or page switch is still preparing. */
export function savedPrintSpots(project:Project):Spot[] {
 const ui=project.grainatlas_ui as {spots?:Spot[];grains?:Record<string,{id:string;artifact?:unknown}[]>}|undefined;
 const areas=new Set(project.areas.map(a=>a.id));
 return (ui?.spots??[]).filter(spot=>areas.has(spot.area_id) && Number.isFinite(spot.x_um) && Number.isFinite(spot.y_um) && spot.diameter_um>0
  && (!spot.grain_id || ui?.grains?.[spot.area_id]?.some(g=>g.id===spot.grain_id && !g.artifact)));
}
export function arrangeSpeedValues(values:{x:number;y:number;width:number;height:number;scale:number}) {
 // A small piece leaves room for both right-angle rotations. Each measured
 // operation is undone back to this same position and size.
 const factor=Math.min(.8,50/Math.max(values.width,values.height));
 const width=values.width*factor,height=values.height*factor;
 return {setupWidth:width,fields:[['Position x (mm)',values.x+1],['Position y (mm)',values.y+1],['Width (mm)',width*.9],['Height (mm)',height*.9],['Piece rotation',5],['Piece scale',values.scale/factor*1.05]] as [string,number][]};
}
/** Preparation, action and verification can each fail independently. Report
 * each failure and return control to the category so its later steps run. */
export async function runPrintSpeedStep<T,U>(arm:()=>Promise<void>,action:()=>Promise<unknown>,finish:(error?:unknown)=>Promise<T>,failed:(error:unknown)=>U):Promise<T|U> {
 try {await arm();}catch(error){return failed(error);}
 let error:unknown;
 try {await action();}catch(value){error=value;}
 try {return await finish(error);}catch(value){return failed(value);}
}

/** Page membership comes from the accepted plan replay, never from page one. */
export function firstSpotPage(pageAreas:string[][],spots:Spot[],named=false):number {
 const areas=new Set(spots.filter(s=>!named || s.name?.trim()).map(s=>s.area_id));
 return pageAreas.findIndex(ids=>ids.some(id=>areas.has(id)));
}
/** Every JSON line has the same keys, including failed preparation and N/A. */
export function printSpeedRecord(value:Record<string,unknown>):Record<string,unknown> {
 const record:Record<string,unknown>={};
 for(const key of ['name','rate','status','error','refused','failure','settled','visible','sharp','first_response','longest_ui_task','blurred','blank','missing','frames','content_matched','content_changed','started','source_resolution','marks','settled_definition','content_note'])record[key]=value[key] ?? null;
 return record;
}
