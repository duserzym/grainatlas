import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {compileModule} from 'svelte/compiler';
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
 export function arrange(owner){
  const pages=['invented-page'],page=0,plan={},screen=owner,urls=[];
  let pageFrame,prepared=$state.raw(null),releasePrepared=()=>{};
  const screenPage=()=>null,releasePicture=()=>{},gesture={defer:(_slot,f)=>f(),forget(){}};
  ${arrangeEffect}
  return {get ready(){return prepared?.source===pages[page] && prepared?.plan===plan;}};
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
