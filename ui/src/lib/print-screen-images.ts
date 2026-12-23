import {releasePicture, type PrintPicture} from './print-picture';
import type { PrintScreen } from './print-screen';

/** Bind both inline Arrange SVGs and shadow pages to the same image source.
 * Each arrival touches only nodes that reference that band or frame. */
export function bindScreenImages(root: ParentNode, screen: PrintScreen) {
  const nodes = new Map<string, SVGImageElement[]>();
  for (const image of root.querySelectorAll<SVGImageElement>('image')) {
    const key = image.getAttribute('data-screen-image') ?? image.getAttribute('href') ?? image.getAttributeNS('http://www.w3.org/1999/xlink','href') ?? '';
    if (!/^grainatlas-(band|frame):/.test(key)) continue;
    if(image.getAttribute('data-screen-image')!==key)image.setAttribute('data-screen-image',key);
    const list=nodes.get(key) ?? []; list.push(image); nodes.set(key,list);
  }
  const held=new Map<string,PrintPicture>();
  const refresh = (key: string) => {
    const images=nodes.get(key); if(!images) return;
    const url=screen.image(key);
    if(!url) return;
    const next=screen.retain?.(key),old=held.get(key);
    if(next) held.set(key,next);
    for(const image of images) {
      if(image.getAttributeNS('http://www.w3.org/1999/xlink','href')!==url) image.setAttributeNS('http://www.w3.org/1999/xlink','href',url);
      const size=screen.dimensions?.(key);
      if(size) {for(const [attribute,value] of [['data-source-width',String(size[0])],['data-source-height',String(size[1])]])if(image.getAttribute(attribute)!==value)image.setAttribute(attribute,value);}
      const memory=screen.memoryResolution?.(key) ? 'true' : 'false';
      if(image.getAttribute('data-preview-resolution-limited')!==memory)image.setAttribute('data-preview-resolution-limited',memory);
      const limited=screen.sourceResolution?.(key) ? 'true' : 'false';
      if(image.getAttribute('data-source-resolution')!==limited)image.setAttribute('data-source-resolution',limited);
      if(image.getAttribute('style')!=='image-rendering:auto')image.setAttribute('style','image-rendering:auto');
    }
    if(old)releasePicture(old);
  };
  for(const key of nodes.keys()) refresh(key);
  const unsubscribe=screen.subscribeImages(refresh);
  return ()=>{unsubscribe();for(const p of held.values())releasePicture(p);};
}
