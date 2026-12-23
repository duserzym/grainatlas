/** Mount the very image that decoded, rather than asking a fresh <img> to load
 * after the source band has already been erased for a drag preview. */
export function mountBandPicture(host:HTMLElement,value:{picture:HTMLImageElement;style:string}) {
  let current:HTMLImageElement;
  const install=(next:typeof value)=>{current=next.picture;current.alt='';if(current.style.cssText!==next.style)current.style.cssText=next.style;if(current.parentElement!==host)host.replaceChildren(current);};
  install(value);
  return {update:install,destroy(){if(current.parentElement===host)current.remove();}};
}

import type {PrintScreen} from './print-screen';
import {releasePicture,type PrintPicture} from './print-picture.ts';

/** Follow only visible bands. A new density is decoded before it can become
 * a drag picture; the sharp page remains mounted while an old overlay waits. */
export function followBandPictures(screen:PrintScreen,keys:Map<number,string>,current:(key:string)=>string|undefined,
  waiting:(key:string)=>void,publish:(key:string,picture:PrintPicture,image:HTMLImageElement)=>void,failed:(error:unknown)=>void) {
  let closed=false;const sequence=new Map<string,number>();
  const refresh=(id:string)=>{
    const match=/^grainatlas-band:(\d+)$/.exec(id),key=match && keys.get(Number(match[1]));if(!key || closed)return;
    const picture=screen.retain(id);if(!picture)return;
    if(current(key)===picture.url){releasePicture(picture);return;}
    const token=(sequence.get(key)??0)+1;sequence.set(key,token);waiting(key);
    const image=new Image();image.src=picture.url;
    void image.decode().then(()=>{
      if(closed || sequence.get(key)!==token){releasePicture(picture);return;}
      publish(key,picture,image);
    },error=>{releasePicture(picture);if(!closed && sequence.get(key)===token)failed(error);});
  };
  const unsubscribe=screen.subscribeImages(refresh);
  for(const index of keys.keys())refresh(`grainatlas-band:${index}`);
  return ()=>{closed=true;unsubscribe();};
}
