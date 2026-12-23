import type { Page } from '@playwright/test';

/** Runs in the page. Read the painted SVG, never the backing frame or a DIV's
 * nonexistent src. Strip's measured layer is a separate visible SVG. */
export async function displayedPageSvg(host: Element, options: {inlinePictures?:boolean} = {}): Promise<string> {
  let svg: SVGSVGElement | null;
  const bitmap=host instanceof HTMLImageElement ? host : host.shadowRoot?.querySelector('img');
  if (bitmap) {
    const source = bitmap.currentSrc || bitmap.src;
    if (!source) throw new Error('Displayed print page has no image source');
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Displayed print page: ${response.status}`);
    const doc = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
    if (doc.querySelector('parsererror')) throw new Error('Displayed print page is not SVG');
    svg = doc.documentElement as unknown as SVGSVGElement;
  } else {
    const root = host.shadowRoot ?? host;
    svg = host instanceof SVGSVGElement ? host : root.querySelector('svg');
  }
  if (!svg) throw new Error('Displayed print page has no SVG yet');
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const content = host.closest('[data-view] > .content');
  for (const layer of content?.querySelectorAll('.measured-layer svg') ?? []) {
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('data-displayed-layer', 'measured');
    for (const child of layer.childNodes) group.append(child.cloneNode(true));
    copy.append(group);
  }
  // Selection and gesture affordances are not page content.
  copy.querySelectorAll('[data-testid="strip-block"], .selection, .handle, .selection-readout, .box, .guide').forEach(node => node.remove());
  if(options.inlinePictures!==false) {
    const pending=new Map<string,Promise<string>>();
    for(const image of copy.querySelectorAll('image')) {
      const href=image.getAttributeNS('http://www.w3.org/1999/xlink','href') ?? image.getAttribute('href') ?? '';
      if(/^grainatlas-/.test(href))throw new Error('Displayed print page pictures are not ready');
      if(!href.startsWith('blob:'))continue;
      let data=pending.get(href);
      if(!data) {
        data=(async()=>{
          const response=await fetch(href);
          if(!response.ok)throw new Error(`Displayed page picture: ${response.status}`);
          const blob=await response.blob();
          return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
        })();pending.set(href,data);
      }
      const value=await data;image.setAttribute('href',value);image.setAttributeNS('http://www.w3.org/1999/xlink','href',value);
    }
  }
  return new XMLSerializer().serializeToString(copy);
}
export function readDisplayedPageSvg(page: Page, inlinePictures=true): Promise<string> {
  return page.getByTestId('page').evaluate(displayedPageSvg,{inlinePictures});
}
