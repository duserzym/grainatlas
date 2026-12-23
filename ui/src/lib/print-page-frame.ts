import {releasePicture,type PrintPicture} from './print-picture';
import type {PrintScreen} from './print-screen';

/** One shared last frame across preview/editor mounts. Picture references use
 * the existing global decoded-byte cap; no raster is copied or decoded again. */
export class PrintPageFrame {
  private value:{markup:string;label:string;screen:PrintScreen;pictures:Map<string,PrintPicture>}|null=null;
  remember(markup:string,screen:PrintScreen,label:string) {
    const pictures=new Map<string,PrintPicture>();
    for(const key of new Set(markup.match(/grainatlas-(?:band|frame):\d+/g))) {
      const picture=screen.retain(key);
      if(picture)pictures.set(key,picture);
    }
    this.clear();this.value={markup,label,screen,pictures};
  }
  read(label:string,screen:PrintScreen|undefined) {
    const value=this.value;
    if(!value || value.label!==label || value.screen!==screen)return;
    return value.markup.slice(value.markup.indexOf('<svg'));
  }
  mount(root:ShadowRoot):{label:string;release:()=>void}|undefined {
    const value=this.value;if(!value)return;
    const staged=document.createElement('div');staged.innerHTML=value.markup;
    const held=[...value.pictures.values()];held.forEach(p=>p.refs++);
    for(const image of staged.querySelectorAll('image')) {
      const key=image.getAttribute('href') ?? image.getAttributeNS('http://www.w3.org/1999/xlink','href') ?? '';
      const picture=value.pictures.get(key);if(!picture)continue;
      image.setAttribute('data-screen-image',key);
      image.setAttribute('href',picture.url);image.setAttributeNS('http://www.w3.org/1999/xlink','href',picture.url);
      image.setAttribute('data-source-width',String(picture.width));image.setAttribute('data-source-height',String(picture.height));
    }
    root.replaceChildren(...staged.childNodes);
    return {label:value.label,release:()=>held.forEach(releasePicture)};
  }
  clear(){if(this.value){this.value.pictures.forEach(releasePicture);this.value=null;}}
}
