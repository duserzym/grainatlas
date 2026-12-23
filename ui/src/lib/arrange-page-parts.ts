import type {SheetPlan} from './core/types';
import {keyId} from './strip-edit';

/** Screen-only wrappers for the already rendered automatic page. They let the
 * first Arrange gesture move its sharp pictures without entering the engine.
 * Renderer frames delimit pieces; page items and page furniture stay outside.
 * The engine's saved plan, SVGs and export job are never rewritten. */
export function automaticPieceMarkup(svg:string,plan:SheetPlan):string {
  if(svg.includes('data-piece='))return svg;
  const keys=new Map<number,string>();let band=0;
  for(const strip of plan.strips)if(!strip.hidden){keys.set(band,keyId(strip.key));band+=strip.bands.length;}
  const frame=/<image\b[^>]*\bdata-band-frame="true"[^>]*\/>/g;
  const matches=[...svg.matchAll(frame)];
  if(!matches.length)return svg;
  let out='',at=0;
  for(let i=0;i<matches.length;i++) {
    const start=matches[i].index!,id=matches[i][0].match(/grainatlas-frame:(\d+)/)?.[1],key=id===undefined?undefined:keys.get(Number(id));
    const next=matches[i+1]?.index ?? svg.lastIndexOf('</svg>');
    const items=svg.indexOf('<g data-page-items=',start);
    const end=items>=0 && items<next?items:next;
    out+=svg.slice(at,start);
    const piece=svg.slice(start,end);
    out+=key?`<g data-piece="${key.replaceAll('&','&amp;').replaceAll('"','&quot;')}">${piece}</g>`:piece;
    at=end;
  }
  return out+svg.slice(at);
}
