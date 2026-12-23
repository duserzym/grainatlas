import {it,expect} from 'vitest';
import {mountBandPicture} from './print-band-picture';
it('drag previews mount the exact decoded picture once and only update its transform style',()=>{
  let writes=0;
  const image={complete:true,naturalWidth:2048,style:{cssText:''},parentElement:null as unknown,remove(){this.parentElement=null;}};
  const host={replaceChildren(p:typeof image){writes++;p.parentElement=this;}};
  const action=mountBandPicture(host as unknown as HTMLElement,{picture:image as unknown as HTMLImageElement,style:'width:100%'});
  expect(writes).toBe(1);expect(image.parentElement).toBe(host);expect(image.complete).toBe(true);
  for(let i=0;i<30;i++)action.update({picture:image as unknown as HTMLImageElement,style:`left:${i}px;width:100%`});
  expect(writes).toBe(1);expect(image.naturalWidth).toBe(2048);action.destroy();expect(image.parentElement).toBe(null);
});
