import test from 'node:test';
import assert from 'node:assert/strict';
import {displayedPageSvg} from '../../e2e/displayed-page.ts';

test('shared page reader reads shadow, inline Arrange and blob pages, including measured content',async t=>{
 class Svg {
  constructor(markup){this.markup=markup;this.childNodes=[];}
  cloneNode(){return new Svg(this.markup);}
  querySelectorAll(){return [];}
  append(group){this.markup=this.markup.replace('</svg>',group.markup+'</svg>');}
 }
 class Img {closest(){return null;}}
 const before={};for(const key of ['SVGSVGElement','HTMLImageElement','DOMParser','XMLSerializer','document'])before[key]=globalThis[key];
 Object.assign(globalThis,{
  SVGSVGElement:Svg,HTMLImageElement:Img,
  DOMParser:class {parseFromString(text){return {documentElement:new Svg(text),querySelector:()=>null};}},
  XMLSerializer:class {serializeToString(node){return node.markup;}},
  document:{createElementNS:()=>({markup:'',setAttribute(){},append(node){this.markup+=node.markup;}})},
 });
 t.after(()=>{for(const [key,value] of Object.entries(before)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}});
 t.mock.method(globalThis,'fetch',async()=>new Response('<svg><circle data-spot-marker="placed-spot"/></svg>'));
 const scene='<svg><image href="data:image/png;base64,invented"/><circle data-spot-marker="placed-spot"/></svg>';
 const shadow={shadowRoot:{querySelector:selector=>selector==='svg'?new Svg(scene):null},closest:()=>null};
 const inline=new Svg(scene);inline.closest=()=>null;
 const blob=new Img();blob.currentSrc='blob:invented-page';
 assert.equal(await displayedPageSvg(shadow,{inlinePictures:false}),scene);
 assert.equal(await displayedPageSvg(inline,{inlinePictures:false}),scene);
 assert.match(await displayedPageSvg(blob,{inlinePictures:false}),/placed-spot/);
 const nested={shadowRoot:{querySelector:selector=>selector==='img'?blob:null},closest:()=>null};
 assert.match(await displayedPageSvg(nested,{inlinePictures:false}),/placed-spot/);
 const measured={childNodes:[{cloneNode:()=>({markup:'<text data-page-item="spotname.placed-spot">S1-001</text>'})}]};
 shadow.closest=()=>({querySelectorAll:()=>[measured]});
 assert.match(await displayedPageSvg(shadow,{inlinePictures:false}),/S1-001/);
 await assert.rejects(displayedPageSvg({shadowRoot:{querySelector:()=>null},closest:()=>null},{inlinePictures:false}),/no SVG yet/);
 t.mock.method(globalThis,'fetch',async()=>new Response('unavailable',{status:503}));
 await assert.rejects(displayedPageSvg(blob,{inlinePictures:false}),/503/);
});
