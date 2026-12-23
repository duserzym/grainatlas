import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compile} from 'svelte/compiler';
import {render} from 'svelte/server';
import '../../../scripts/perf/store-loader.mjs';
import {createScreenPage,revokeScreenPage} from './print-page-urls.ts';
const {screenPageMarkup}=await import('./print-screen-markup.ts');
const source=readFileSync(new URL('../components/PrintPage.svelte',import.meta.url),'utf8');
const code=compile(source,{filename:'PrintPage.svelte',generate:'server'}).js.code
  .replaceAll("'svelte'",JSON.stringify(import.meta.resolve('svelte')))
  .replaceAll("'svelte/internal/server'",JSON.stringify(import.meta.resolve('svelte/internal/server')))
  .replaceAll("'../lib/print-opening-pages'",JSON.stringify(new URL('./print-opening-pages.ts',import.meta.url).href))
  .replaceAll("'../lib/print-screen-markup'",JSON.stringify(new URL('./print-screen-markup.ts',import.meta.url).href))
  .replaceAll("'../lib/print-zoom'",JSON.stringify(new URL('./print-zoom.ts',import.meta.url).href))
  .replaceAll("'../lib/cancellation'",JSON.stringify(new URL('./cancellation.ts',import.meta.url).href))
  .replaceAll("'../lib/print-screen-images'",JSON.stringify(new URL('./print-screen-images.ts',import.meta.url).href))
  .replaceAll("'../lib/print-page-urls'",JSON.stringify(new URL('./print-page-urls.ts',import.meta.url).href));
const {default:Page}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
test('shared screen thumbnails are decorative; named pages keep their accessible name and test id',()=>{
  const src=createScreenPage('<svg>grainatlas-band:0</svg>',{});
  try {
    const thumbnail=render(Page,{props:{src,alt:''}}).body;
    assert.match(thumbnail,/aria-hidden="true"/);assert.doesNotMatch(thumbnail,/role="img"/);
    const page=render(Page,{props:{src,alt:'Page 3','data-testid':'page'}}).body;
    assert.match(page,/alt="Page 3"/);assert.match(page,/role="img"/);assert.match(page,/aria-label="Page 3"/);assert.match(page,/data-testid="page"/);
  }finally{revokeScreenPage(src);}
});

const {bindScreenImages}=await import('./print-screen-images.ts');
test('the real Arrange mount effect binds its inline SVG to the page image source',()=>{
 const source=readFileSync(new URL('../components/ArrangePage.svelte',import.meta.url),'utf8');
 const effect=[...source.matchAll(/\$effect\(\(\) => \{([\s\S]*?)\n  \}\);/g)].find(m=>m[1].includes('bindScreenImages(root'))[1];
 const attrs=new Map([['href','grainatlas-band:2']]);
 const image={getAttribute:k=>attrs.get(k)??null,getAttributeNS:()=>null,setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),setAttributeNS:(_n,k,v)=>attrs.set(k,v)};
 const make=()=>{const attrs=new Map([['href','grainatlas-band:2']]);return {attrs,localName:'image',querySelector:()=>null,getAttribute:k=>attrs.get(k)??null,getAttributeNS:()=>null,setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),setAttributeNS:(_n,k,v)=>attrs.set(k,v)};};
 let images=[image],written,disconnected=false,subscriptions=0;
 const paper={querySelectorAll:()=>images},screen={image:()=> 'blob:picture',subscribeImages:()=>{subscriptions++;return()=>{subscriptions--;};}};
 class MutationObserver {constructor(fn){written=fn;}observe(){}disconnect(){disconnected=true;}}
 const FakeElement=class {static [Symbol.hasInstance](node){return !!node?.localName;}};
 const cleanup=new Function('paper','screenPage','bindScreenImages','MutationObserver','Element',`const svg={},shown=[],preparedOwner=screenPage().screen;${effect}`)(paper,()=>({screen}),bindScreenImages,MutationObserver,FakeElement);
 assert.equal(attrs.get('href'),'blob:picture');
 // A later write of the pieces (the first nudge) brings new image elements.
 const later=make();images=[later];written([{addedNodes:[later]}]);
 assert.equal(later.attrs.get('href'),'blob:picture','new images get their pictures before the next frame');
 assert.equal(subscriptions,1,'the earlier subscription is released');
 cleanup();assert.equal(disconnected,true);assert.equal(subscriptions,0);
});

test('a thumbnail handoff keeps the old sharp main host; legacy SVG replacement waits for decode',async()=>{
 const ts=await import('typescript');
 const start=source.indexOf('  $effect(() => {\n    if (!host'),end=source.indexOf('</script>',start);
 assert.ok(start>=0&&end>start);
 const effect=ts.default.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.default.ScriptTarget.ESNext}}).outputText;
 const root={childNodes:['old sharp page'],shown:['old sharp page'],replaceChildren(...nodes){this.shown=nodes;},append(node){this.shown.push(node);}};
 const host={shadowRoot:root};let releases=0,decode,decodes=0;
 class Image {async decode(){decodes++;await new Promise(resolve=>decode=resolve);}}
 const document={createElement:()=>({setAttribute(){}})};
 const run=new Function('host','src','fetch','Image','document','release','screenPageMarkup',`let gesture,entry=null,alt='Page 2',ready=false,shownSrc='',shownLabel='',frame=null,mountedMarkup='',mountedScreen,cleanup;const EMPTY_PRINT_THUMBNAIL='',untrack=f=>f();let releaseMounted=release;const $effect=fn=>cleanup=fn();${effect}return {cancel:()=>cleanup(),get ready(){return ready;}};`);
 const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
 const tiny=run(host,'blob:tiny',async()=>new Response('tiny',{headers:{'content-type':'image/png'}}),Image,document,()=>releases++,screenPageMarkup);
 await flush();assert.deepEqual(root.shown,['old sharp page']);assert.equal(decodes,0);assert.equal(tiny.ready,false);tiny.cancel();
 const legacy=run(host,'blob:page',async()=>new Response('<svg/>',{headers:{'content-type':'image/svg+xml'}}),Image,document,()=>releases++,screenPageMarkup);
 await flush();assert.equal(decodes,1);assert.deepEqual(root.shown,['old sharp page']);
 decode();await flush();assert.ok(root.shown[1] instanceof Image);assert.equal(legacy.ready,true);assert.equal(releases,1);legacy.cancel();
});

test('the actual decorative thumbnail markup carries no main-page spot-label identity',async()=>{
 const ts=await import('typescript');
 const start=source.indexOf('    const decorative='),end=source.indexOf('    const rect=',start);
 const fragment=ts.default.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.default.ScriptTarget.ESNext}}).outputText;
 const svg='<svg><text data-spot-label="invented-spot" x="2">Invented</text></svg>';
 const actual=new Function('svg',`${fragment};return style+decorative(svg);`)(svg);
 assert.doesNotMatch(actual,/data-spot-label=/,'a rail thumbnail cannot become a second main-page label');
 assert.match(actual,/>Invented<\/text>/,'the thumbnail still paints its small copy');
});
