import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compile} from 'svelte/compiler';
import {render} from 'svelte/server';
import '../../../scripts/perf/store-loader.mjs';
import {createScreenPage,revokeScreenPage} from './print-page-urls.ts';
const source=readFileSync(new URL('../components/PrintPage.svelte',import.meta.url),'utf8');
const code=compile(source,{filename:'PrintPage.svelte',generate:'server'}).js.code
  .replaceAll("'svelte'",JSON.stringify(import.meta.resolve('svelte')))
  .replaceAll("'svelte/internal/server'",JSON.stringify(import.meta.resolve('svelte/internal/server')))
  .replaceAll("'../lib/print-screen-images'",JSON.stringify(new URL('./print-screen-images.ts',import.meta.url).href))
  .replaceAll("'../lib/print-page-urls'",JSON.stringify(new URL('./print-page-urls.ts',import.meta.url).href));
const {default:Page}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
test('shared screen thumbnails are decorative; named pages keep their accessible name and test id',()=>{
  const src=createScreenPage('<svg>grainatlas-band:0</svg>',{});
  try {
    const thumbnail=render(Page,{props:{src,alt:''}}).body;
    assert.match(thumbnail,/aria-hidden="true"/);assert.doesNotMatch(thumbnail,/role="img"/);
    const page=render(Page,{props:{src,alt:'Page 3','data-testid':'page'}}).body;
    assert.match(page,/role="img"/);assert.match(page,/aria-label="Page 3"/);assert.match(page,/data-testid="page"/);
  }finally{revokeScreenPage(src);}
});

const {bindScreenImages}=await import('./print-screen-images.ts');
test('the real Arrange mount effect binds its inline SVG to the page image source',()=>{
 const source=readFileSync(new URL('../components/ArrangePage.svelte',import.meta.url),'utf8');
 const effect=source.match(/\$effect\(\(\) => \{([\s\S]*?)\n  \}\);/)[1];
 const attrs=new Map([['href','grainatlas-band:2']]);
 const image={getAttribute:k=>attrs.get(k)??null,getAttributeNS:()=>null,setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),setAttributeNS:(_n,k,v)=>attrs.set(k,v)};
 const paper={querySelectorAll:()=>[image]},screen={image:()=> 'blob:picture',subscribeImages:()=>()=>{}};
 new Function('paper','screenPage','bindScreenImages',`const svg={},shown=[],urls=['page-key'],page=0;${effect}`)(paper,()=>({screen}),bindScreenImages);
 assert.equal(attrs.get('href'),'blob:picture');
});
