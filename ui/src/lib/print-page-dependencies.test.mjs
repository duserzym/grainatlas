import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {compileModule,parse} from 'svelte/compiler';
import ts from 'typescript';
import {effect_root} from 'svelte/internal/client';

// Run the production mount effects with Svelte's actual dependency tracking.
// A source provider reads reactive area state synchronously, as tile requests do.
const clientEntry=new URL('index-client.js',import.meta.resolve('svelte')).href;
const moduleUrl=new URL('./print-page-dependencies-harness.svelte.ts',import.meta.url).href;
function mountEffect(name,needle) {
 const text=readFileSync(new URL(`../components/${name}.svelte`,import.meta.url),'utf8');
 const script=text.slice(text.indexOf('>')+1,text.indexOf('</script>'));
 const ast=ts.createSourceFile(name+'.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 return ts.transpileModule(ast.statements.find(n=>ts.isExpressionStatement(n)&&n.expression.expression?.getText(ast)==='$effect'&&n.getText(ast).includes(needle)).getText(ast),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
}
const pageEffect=mountEffect('PrintPage','root.replaceChildren'),arrangeEffect=mountEffect('ArrangePage','owner.complete');
// Read the actual SVG host bindings from ArrangePage, rather than duplicating
// its readiness/accessible-label expressions in the test.
const arrangeSource=readFileSync(new URL('../components/ArrangePage.svelte',import.meta.url),'utf8');
function svgHost(node){
 if(!node||typeof node!=='object')return;
 if(node.name==='svg'&&node.attributes?.some(a=>a.name==='data-testid'&&a.value?.[0]?.data==='page'))return node;
 for(const value of Object.values(node))if(value&&typeof value==='object'){
  if(Array.isArray(value)){for(const entry of value){const found=svgHost(entry);if(found)return found;}}
  else {const found=svgHost(value);if(found)return found;}
 }
}
const bindings=svgHost(parse(arrangeSource,{modern:true})).attributes.filter(a=>a.type==='Attribute').map(a=>{
 const value=(Array.isArray(a.value)?a.value:[a.value]).map(part=>part.type==='Text'?JSON.stringify(part.data):`(${arrangeSource.slice(part.expression.start,part.expression.end)})`).join('+');
 return `host.attribute(${JSON.stringify(a.name)},String(${value}));`;
}).join('\n');
const hooks=registerHooks({
 resolve(specifier,context,next){if(specifier==='svelte')return {url:clientEntry,shortCircuit:true};if(specifier===moduleUrl)return {url:specifier,shortCircuit:true};return next(specifier,context);},
 load(url,context,next){if(url!==moduleUrl)return next(url,context);return {format:'module',shortCircuit:true,source:compileModule(`
 import {untrack,tick} from 'svelte';
 export function model(){let area=$state(0);return {get area(){return area;},set area(v){area=v;}};}
 export function page(host,entry,bindScreenImages,screenPageMarkup){
  let src=$state('invented-page'),alt='Page 1',frame,gesture;
  let ready=$state(false),shownSrc='',shownLabel='',mountedMarkup='',mountedScreen,releaseMounted=()=>{};
  const EMPTY_PRINT_THUMBNAIL='',preparePrintZoom=()=>()=>{};
  ${pageEffect}
  return {get ready(){return ready;}};
 }
 export function arrange(owner,result,state,host){
  const displayed=$derived.by(()=>{if(!result)return null;state.area;return owner.display(result,0);});
  const pages=$derived(displayed?.pages??['invented-page']),page=0,plan=$derived(displayed?.plan??{}),screen=owner,urls=[];
  let pageFrame,prepared=$state.raw(null),releasePrepared=()=>{};
  const screenPage=()=>null,releasePicture=()=>{},gesture={defer:(_slot,f)=>f(),forget(){}};
  ${arrangeEffect}
  const pageReady=$derived(prepared?.source===pages[page] && prepared?.plan===plan),viewportReady=true,PX=6;
  let markup='';
  $effect(()=>{if(!host||!prepared)return;${bindings}if(markup!==prepared.svg){markup=prepared.svg;host.children(markup);}});
  return {get ready(){return pageReady;}};
 }`,{filename:'dependencies.svelte.ts',generate:'client'}).js.code};}
});
const {flushSync}=await import('svelte'),{model,page,arrange}=await import(moduleUrl);
test.after(()=>hooks.deregister());
test('six late area loads and density arrivals never re-run either completed visible-page mount',async()=>{
 const state=model(),svg='<svg viewBox="0 0 210 297"><text>Invented complete page</text></svg>';
 let reads=0,swaps=0;
 const owner={resolved(){reads++;state.area;return svg;},retain:()=>[],ready:async()=>{},subscribeImages:()=>()=>{}};
 const root={childNodes:[],replaceChildren(...children){swaps++;this.childNodes=children;}};
 const host={shadowRoot:root,getBoundingClientRect:()=>({width:900,height:650})};
 const old={document:globalThis.document,window:globalThis.window,IntersectionObserver:globalThis.IntersectionObserver,devicePixelRatio:globalThis.devicePixelRatio};
 globalThis.document={createElement:()=>({childNodes:['style','svg']})};globalThis.window=new EventTarget();globalThis.devicePixelRatio=1;
 globalThis.IntersectionObserver=class {observe(){}disconnect(){}};
 let visible,arranged;
 const stop=effect_root(()=>{visible=page(host,{svg,screen:owner},()=>()=>{},s=>s);arranged=arrange(owner);});
 try{
  flushSync();await Promise.resolve();flushSync();assert.equal(visible.ready,true);assert.equal(arranged.ready,true);assert.equal(swaps,1);assert.equal(reads,2);
  for(let area=1;area<=8;area++){state.area=area;flushSync();await Promise.resolve();flushSync();assert.equal(visible.ready,true);assert.equal(arranged.ready,true);}
  assert.equal(reads,2,'background pixels must not become visible-page effect dependencies');assert.equal(swaps,1,'one completed page installation');
 }finally{stop();Object.assign(globalThis,old);}
});

test('production Arrange preparation and host attributes survive six area arrivals that fill the real metadata cache',async()=>{
 await import('./print-publication.test-support.mjs'); // TypeScript loader for the real PrintScreen.
 const {PrintScreen,SCREEN_PAGE_BUDGET}=await import('./print-screen.ts');
 const state=model(),padding=' '.repeat(Math.floor(SCREEN_PAGE_BUDGET/8));
 const result={pages:Array.from({length:33},(_,i)=>`<svg data-print-deferred-sheet="${i+1}"/>`),plan:{params:{},paper_mm:[431.8,279.4],strips:[],item_context:{spot_pages:[]}}};
 const core={printTask:async(_job,_action,page=0)=>new TextEncoder().encode(JSON.stringify({svg:`<svg><text>Invented ${page}</text>${padding}</svg>`,items:{sheet:page+1,svg:'<svg/>'},spot_page:{sheet:page+1,markers:[]}}))};
 const owner=new PrintScreen(core,1,()=>{},result),attrs=new Map(),writes=[];
 const host={attribute(key,value){if(attrs.get(key)!==value){attrs.set(key,value);writes.push(['attribute',key,value]);}},children(value){writes.push(['children',value.length]);}};
 await owner.show(result.pages[0],0,33,()=>{});let view;
 const stop=effect_root(()=>view=arrange(owner,result,state,host));
 try{
  flushSync();await Promise.resolve();flushSync();assert.equal(view.ready,true);const initial=writes.length;
  for(let area=1;area<=6;area++){
   await owner.complete(result.pages[area],160);state.area=area;flushSync();await Promise.resolve();flushSync();
   assert.equal(view.ready,true);assert.equal(writes.length,initial,`area ${area}: no attribute or child changes on the Arrange page host`);
  }
 }finally{stop();owner.release();}
});
