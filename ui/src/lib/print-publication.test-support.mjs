// Compile production effects with Svelte's real scheduler; only DOM/pixel I/O is
// supplied by the harness. No hand-written replacement publication algorithm.
import {readFileSync} from 'node:fs';
import {resolveObjectURL} from 'node:buffer';
import ts from 'typescript';
import {compileModule} from 'svelte/compiler';
import {registerHooks} from 'node:module';
import {effect_root} from 'svelte/internal/client';
import '../../../scripts/perf/store-loader.mjs';
import {isCancellation} from './cancellation.ts';
import {PrintGesture} from './print-gesture.ts';
import {screenPageMarkup} from './print-screen-markup.ts';
import {createScreenPage,revokeScreenPage,screenPage} from './print-page-urls.ts';
registerHooks({load(url,context,next){if(url.endsWith('/print-screen.ts'))return {format:'module',shortCircuit:true,source:ts.transpileModule(readFileSync(new URL(url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText};return next(url,context);}});
const {separatePage,itemPages}=await import('./page-items/adapter.ts');
const {emptyItems,readItems}=await import('./page-items/model.ts');
const {flushSync,untrack,tick}=await import(new URL('index-client.js',import.meta.resolve('svelte')).href);
function script(name){const s=readFileSync(new URL('../components/'+name+'.svelte',import.meta.url),'utf8');return ts.createSourceFile(name+'.ts',s.slice(s.indexOf('>')+1,s.indexOf('</script>')),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);}
function effect(ast,needle){return ast.statements.find(n=>ts.isExpressionStatement(n)&&n.expression.expression?.getText(ast)==='$effect'&&n.getText(ast).includes(needle)).getText(ast);}
function named(ast,names){return ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>names.includes(d.name.getText(ast)))).map(n=>n.getText(ast).replace(/^export /,'')).join('\n');}
const strip=script('StripPage'),items=script('page-items/PageItemsEditor'),page=script('PrintPage'),layer=script('page-items/MeasuredLayer');
const layerBody=layer.statements.filter(n=>!ts.isImportDeclaration(n)&&!n.getText(layer).includes('$props()')&&!/^let host:/.test(n.getText(layer))).map(n=>n.getText(layer)).join('\n');
const body=`
 const {PrintGesture,isCancellation,untrack,tick,screenPageMarkup,createScreenPage,revokeScreenPage,screenPage,separatePage,itemPages,emptyItems,readItems}=globalThis.__publication;
 export function model(initial,initialScreen,core,initialPage=0){
  let requestedResult=$state.raw(initial),screen=$state.raw(initialScreen),page=$state(initialPage),raw=$state.raw(initial.plan.params.print_items);
  const requestedPlan=$derived(requestedResult.plan),urls=[];
  const gesture=new PrintGesture();
  ${named(strip,['plan','itemBackground','lastBackground','labelledFrameReady','background'])}
  ${effect(strip,'plan=layout')}
  const itemControls={},commitItems=()=>{},split=false;
  ${named(strip,['hasItemEditor'])}
  let releaseBackground=()=>{};
  let measured=$state.raw(null),livePage=$state.raw(null),draft=$state.raw({}),previewPage=$state.raw(null),liveBase,drag=null,disposed=false,measurementSequence=0,fontsReady=false,note='';
  const planInput=$derived(plan),result=$derived(itemResult),frameReady=$derived(labelledFrameReady);
  const app={core:Promise.resolve(core)},loadFonts=async()=>{},measurePage=(core,source,r,sheet,idle)=>core.printPageItems(source,r,sheet,idle);
  const renderedPage=$derived(itemPages(result).find(p=>p.sheet===page+1));
  ${named(items,['layers'])}
  const onbackground=background;
  ${effect(items,'const background=').replace('$effect(() => {','$effect(() => { if(!hasItemEditor)return;')}
  ${effect(items,'measurePage').replace('$effect(() => {','$effect(() => { if(!hasItemEditor)return;')}
  // StripPage unmounts PageItemsEditor for spots and uses the full page.
  let fallback=$state.raw(null);
  $effect(()=>{if(hasItemEditor)return;const source=itemResult.pages[page],owner=screen,index=page,url=createScreenPage(source,owner);fallback={url,source,owner,page:index};return()=>revokeScreenPage(url);});
  let src=$derived(hasItemEditor ? itemBackground?.page===page?itemBackground.url:'' : fallback?.source===itemResult.pages[page] && fallback.owner===screen && fallback.page===page ? fallback.url : ''),entry=$derived(screenPage(src)),alt=$derived('Page '+(page+1));
  const root={childNodes:[],markup:'',replaceChildren(...nodes){this.childNodes=nodes;this.markup=nodes.map(n=>n.markup??'').join('');}},host={shadowRoot:root,getBoundingClientRect:()=>({width:900,height:650})};
  let ready=$state(false),shownSrc=$state(''),shownLabel=$state(''),mountedMarkup='',mountedScreen,releaseMounted=()=>{};
  const frame=undefined,EMPTY_PRINT_THUMBNAIL='',preparePrintZoom=()=>()=>{},bindScreenImages=()=>()=>{};
  ${effect(page,'root.replaceChildren')}
  let layerMarkup=$state('');
  function mountLayer(){
    const page=$derived(measured??{svg:'<svg/>',items:[]}),editing=null;
    const host={set innerHTML(value){untrack(()=>layerMarkup=value);},querySelectorAll(){return [];}};
    ${layerBody}
  }
  mountLayer();
  return {set(result,owner=screen,index=page){requestedResult=result;screen=owner;page=index;raw=result.plan.params.print_items;},
   get measured(){return hasItemEditor?measured:null},get background(){return root.markup},get source(){return itemBackground},get ready(){return ready},get note(){return note},
   get painted(){return root.markup+(hasItemEditor&&layers?.separated&&measured?layerMarkup:'')},get frameReady(){return frameReady}};
 }
`;
const compiled=compileModule(ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText,{filename:'publication.svelte.ts',generate:'client'}).js.code;
globalThis.__publication={PrintGesture,isCancellation,untrack,tick,screenPageMarkup,createScreenPage,revokeScreenPage,screenPage,separatePage,itemPages,emptyItems,readItems};
const {model}=await import('data:text/javascript;base64,'+Buffer.from(compiled.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')))).toString('base64'));
delete globalThis.__publication;
export async function flushPublication(){for(let i=0;i<20;i++){flushSync();await Promise.resolve();}}
export function publication(result,screen,core,page=0){
 const previous={document:globalThis.document,window:globalThis.window,IntersectionObserver:globalThis.IntersectionObserver,devicePixelRatio:globalThis.devicePixelRatio,Image:globalThis.Image,fetch:globalThis.fetch};
 const io=new Set();
 const track=task=>{io.add(task);void task.then(()=>io.delete(task),()=>io.delete(task));return task;};
 // Browser I/O is supplied here. Resolve Node blob URLs directly: Node 26's
 // undici can throw inside abortFetch after an already completed blob read.
 // Keep signal checks and revoked-URL failures, without a native fetch lifetime.
 const read=async(input,options)=>{
  options?.signal?.throwIfAborted();
  if(typeof input!=='string' || !input.startsWith('blob:'))throw Error('Publication expects a local blob URL');
  const blob=resolveObjectURL(input);if(!blob)throw Error('Print blob URL was revoked before reading');
  await Promise.resolve();options?.signal?.throwIfAborted();return new Response(blob);
 };
 globalThis.fetch=(...args)=>track(read(...args));
 globalThis.Image=class {async decode(){await track(read(this.src).then(r=>r.text()).then(svg=>this.markup=svg));}};
 globalThis.document={createElement:()=>({setAttribute(){},set innerHTML(value){this.markup=value},get childNodes(){return [this]}})};
 globalThis.window=new EventTarget();globalThis.devicePixelRatio=1;globalThis.IntersectionObserver=class {observe(){}disconnect(){}};
 let value;const stop=effect_root(()=>value=model(result,screen,core,page));
 return {value,async settle(){for(let n=0;n<50;n++){await flushPublication();if(!io.size)return;await Promise.all([...io]);}throw Error('Page DOM I/O did not settle');},close(){stop();if(value.source)revokeScreenPage(value.source.url);Object.assign(globalThis,previous)}};
}
