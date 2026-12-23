export interface PreviewInput {
  style: 'sheets'|'spots'|'layout'|'picklist'; mode: 'grains'|'whole'; result: boolean;
  readOnly: boolean; loading: boolean; hasGrains: boolean; imagesReady: boolean;
  pixels: boolean; pixelsError: string; missingAreas: boolean;
  opening: {busy:boolean;stage:string;error:string;stopped:boolean};
  screen: {stage:string;error:string;stopped:boolean}|null;
}
export interface PreviewNotice { id:string; message:string; action?:'stop-opening'|'retry-opening'|'retry-screen'|'stop-screen'; label?:string; alert?:boolean; quiet?:boolean }
/** One ordered choice for every preview mode and loading/failure combination. */
export function printPreview(v: PreviewInput): PreviewNotice | null {
  const sheets=(v.style==='sheets'||v.style==='spots')&&v.mode==='grains';
  const whole=(v.style==='sheets'||v.style==='spots')&&v.mode==='whole';
  if(v.loading) return {id:'print-loading',message:'Loading project…',quiet:true};
  if(v.pixels) return {id:'print-loading',message:v.pixelsError?'Mount images stopped loading.':'Waiting for mount images…',quiet:true};
  if(whole && v.opening.busy) return {id:'print-opening',message:v.opening.stage,action:'stop-opening',label:'Cancel'};
  if(whole && v.opening.error) return {id:'print-opening-error',message:v.opening.error,action:'retry-opening',label:'Try again',alert:true};
  if(whole && v.opening.stopped) return {id:'print-stopped',message:'Sheet preview paused.',action:'retry-opening',label:'Resume preview'};
  if (!sheets) {
    if(v.result) return null;
    return {id:'print-empty',message:v.style==='picklist'?'Choose a set or batch, then click Preview pick list.':v.style==='layout'?'Choose grains or areas, paper and scale, then click Lay out pages.':'Choose an area, paper and scale, then click Make whole-area sheet.'};
  }
  if(!v.hasGrains) return {id:'print-no-grains',message:'No grains found yet. Open Area to find grains, or choose Whole area.'};
  if(!v.imagesReady && v.missingAreas) return {id:'print-loading',message:'Stitch all grain areas before making print sheets.'};
  if(!v.imagesReady) return {id:'print-loading',message:'Waiting for mount images…',quiet:true};
  if(v.opening.busy) return {id:'print-opening',message:v.opening.stage,action:'stop-opening',label:'Cancel'};
  if(v.opening.error) return {id:'print-opening-error',message:v.opening.error,action:'retry-opening',label:'Try again',alert:true};
  if(v.opening.stopped) return {id:'print-stopped',message:'Sheet preview paused.',action:'retry-opening',label:'Resume preview'};
  if(v.result && v.screen?.error) return {id:'print-opening-error',message:v.screen.error,action:'retry-screen',label:'Try again',alert:true};
  if(v.result && v.screen?.stopped) return {id:'print-preview-stopped',message:'Sheet preview paused.',action:'retry-screen',label:'Resume preview'};
  if(v.result && v.screen?.stage) return {id:v.screen.stage==='Waiting for mount images…'?'print-loading':'print-screen-progress',message:v.screen.stage,action:'stop-screen',label:'Cancel'};
  if(!v.result) return {id:'print-empty',message:v.readOnly?'Preview print sheets for this read-only project.':'Ready to make print sheets.',action:'retry-opening',label:'Make print sheets'};
  return null;
}

/** Do not steal focus if the user has already moved to another control. */
export function focusPrintPreview(host: HTMLElement | undefined, active: Element | null, body: HTMLElement) {
  if (!host || active && active!==body && !host.contains(active)) return false;
  (host.querySelector<HTMLButtonElement>('.preview-notice button') ?? host).focus({preventScroll:true});
  return true;
}
