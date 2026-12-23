import {it,expect} from 'vitest';
import {focusPrintPreview,printPreview,type PreviewInput} from './print-preview';
const base:PreviewInput={style:'sheets',mode:'grains',result:false,readOnly:false,loading:false,hasGrains:true,imagesReady:true,pixels:false,pixelsError:'',missingAreas:false,opening:{busy:false,stage:'Planning',error:'',stopped:false},screen:null};
it('chooses one usable notice for the complete mode/loading/error table',()=>{
  let rows=0;
  for(const style of ['sheets','spots','layout','picklist'] as const)
  for(const mode of ['grains','whole'] as const)
  for(let bits=0;bits<512;bits++)
  for(const opening of ['idle','busy','stopped','error'] as const)
  for(const screen of ['idle','busy','stopped','error'] as const) {
    const v:PreviewInput={...base,style,mode,result:!!(bits&1),readOnly:!!(bits&2),loading:!!(bits&4),hasGrains:!!(bits&8),imagesReady:!!(bits&16),pixels:!!(bits&32),pixelsError:bits&64?'Stopped.':'',missingAreas:!!(bits&128),
      opening:{busy:opening==='busy',stage:'Planning',error:opening==='error'?'Failed':'',stopped:opening==='stopped'},screen:screen==='idle'?null:{stage:screen==='busy'?'Drawing':'',error:screen==='error'?'Failed':'',stopped:screen==='stopped'}};
    const actual=printPreview(v);rows++;
    if(!((style==='sheets'||style==='spots')&&mode==='grains')) {
      const whole=(style==='sheets'||style==='spots')&&mode==='whole';
      expect(actual?.id ?? null).toBe(v.loading||v.pixels?'print-loading':whole&&opening==='busy'?'print-opening':whole&&opening==='error'?'print-opening-error':whole&&opening==='stopped'?'print-stopped':v.result?null:'print-empty');continue;
    }
    const expected=v.loading?'print-loading':v.pixels?'print-loading':!v.hasGrains?'print-no-grains':!v.imagesReady?'print-loading':opening==='busy'?'print-opening':opening==='error'?'print-opening-error':opening==='stopped'?'print-stopped':v.result&&screen==='error'?'print-opening-error':v.result&&screen==='stopped'?'print-preview-stopped':v.result&&screen==='busy'?'print-screen-progress':v.result?null:'print-empty';
    expect(actual?.id ?? null).toBe(expected);
    if(actual) {expect(actual.message.length).toBeGreaterThan(0);if(actual.action)expect(actual.label).toBeTruthy();}
    if(v.pixels&&!v.loading)expect(actual?.action).toBeUndefined();
  }
  expect(rows).toBe(65536);
});
it('read-only, loading-before-grains, and unstitched areas have explicit previews',()=>{
  expect(printPreview({...base,readOnly:true})?.action).toBe('retry-opening');
  expect(printPreview({...base,loading:true,hasGrains:false})?.message).toBe('Loading project…');
  expect(printPreview({...base,imagesReady:false,missingAreas:true})?.message).toBe('Stitch all grain areas before making print sheets.');
});

it('keeps focus on a replacement action or preview, without stealing it from another control',()=>{
  const body={} as HTMLElement,elsewhere={} as Element;let focused='';
  const button={focus:()=>{focused='button';}},host={contains:(el:Element)=>el===button as unknown as Element,querySelector:()=>button,focus:()=>{focused='preview';}} as unknown as HTMLElement;
  expect(focusPrintPreview(host,body,body)).toBe(true);expect(focused).toBe('button');
  expect(focusPrintPreview(host,elsewhere,body)).toBe(false);expect(focused).toBe('button');
  host.querySelector=()=>null;focusPrintPreview(host,body,body);expect(focused).toBe('preview');
});
it('names a pending sharp-image wait even when geometry and tile access are available',()=>{
 const v={...base,result:true,screen:{stage:'Waiting for mount images…',error:'',stopped:false}};
 expect(printPreview(v)).toMatchObject({id:'print-loading',message:'Waiting for mount images…',action:'stop-screen'});
});
