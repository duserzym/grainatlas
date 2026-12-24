import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compile,compileModule} from 'svelte/compiler';
import {registerHooks} from 'node:module';
import ts from 'typescript';
import {effect_root} from 'svelte/internal/client';

// Compile the entire production component, including both effects and onDestroy.
// Only its external services/pixels are substituted. No DOM or browser is used.
const component=new URL('../components/PrintAhead.svelte',import.meta.url).href;
const modelUrl=new URL('./print-ahead-lifecycle-harness.svelte.ts',import.meta.url).href;
const clientEntry=new URL('index-client.js',import.meta.resolve('svelte')).href;
const service={
  clear(){},key:'invented-key',starts:0,
  project:s=>s,tones:()=>({}),params:()=>({}),source:()=>({}),
};
globalThis.__printLifecycle=service;
const hooks=registerHooks({
  resolve(specifier,context,next){
    if(specifier==='svelte')return {url:clientEntry,shortCircuit:true};
    if(specifier===component || specifier===modelUrl)return {url:specifier,shortCircuit:true};
    if(context.parentURL===component && specifier.startsWith('../lib/') && !['../lib/print-ahead','../lib/print-cache'].includes(specifier)) {
      return {url:`print-lifecycle:${specifier}`,shortCircuit:true};
    }
    try{return next(specifier,context);}catch(error){if(specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier))return next(specifier+'.ts',context);throw error;}
  },
  load(url,context,next){
    if(url.startsWith('print-lifecycle:'))return {format:'module',shortCircuit:true,source:`
      const service=globalThis.__printLifecycle;
      export const current=()=>service.current();
      export const defaultPrintSheet=()=>({}), printFileParams=()=>({});
      export const printProject=s=>s,printProjectJson=()=> '{}';
      export const publishedPrintTones=()=>({}), preparePublishedPrintTones=async()=>{},printScreenIdentities=()=>({}),printScreenSource=()=>({});
      export const printPresentationParams=p=>p,presentedPrintEdits=(_p,e)=>e,presentedPrintPlan=s=>s,spotDisplay=s=>s,readPrintEdits=()=>null,loadRemainingPublished=async()=>{};
      export class PrintScreen {complete=async()=>'';fail=()=>{};release(){service.releases++;}}
    `};
    if(url===component)return {format:'module',shortCircuit:true,source:compile(readFileSync(new URL(url),'utf8'),{filename:new URL(url).pathname,generate:'client'}).js.code};
    if(url===modelUrl)return {format:'module',shortCircuit:true,source:compileModule(`
      export function model(core){
        let active=$state({id:1,screen:'canvas',remote:null,project:{uuid:'invented',package:{name:'Invented'},areas:[{id:'a',mosaic:{}}]},grains:{a:[{id:'invented'}]},spots:[],printLabels:{pins:{}},readOnly:false,loadingProject:false,busy:null,core});
        return {get app(){return active;},set app(value){active=value;}};
      }`,{filename:'lifecycle.svelte.ts',generate:'client'}).js.code};
    const result=next(url,context);
    if(url.endsWith('.ts'))return {format:'module',shortCircuit:true,source:ts.transpileModule(String(result.source),{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText};
    return result;
  }
});
const {flushSync}=await import('svelte');
const {model}=await import(modelUrl);
const {default:PrintAhead}=await import(component);
const {warmOpeningMatches,preparationKey,takeWarmOpening}=await import('./print-ahead.ts');
const previousWindow=globalThis.window,previousDocument=globalThis.document;
let idle=new Map(),sequence=0;
globalThis.window=Object.assign(new EventTarget(),{requestIdleCallback:fn=>{idle.set(++sequence,fn);return sequence;},cancelIdleCallback:id=>idle.delete(id)});
globalThis.document=new EventTarget();
const settle=async()=>{for(let i=0;i<35;i++){flushSync();await Promise.resolve();}};
test.after(()=>{hooks.deregister();globalThis.window=previousWindow;globalThis.document=previousDocument;delete globalThis.__printLifecycle;});
for(const transition of ['tab','leave edit','destroy'])test(`real Svelte canvas → layout keeps one warm ticket; ${transition} releases it`,async()=>{
  let coreResolve;
  const corePromise=new Promise(resolve=>coreResolve=resolve),calls=[];
  const core={loadProject:async()=>{},printSheets:async()=>{service.starts++;return {job_id:19,pages:[],plan:{params:{},strips:[]}};},printTask:async(...args)=>{calls.push(args);return new Uint8Array();}};
  const state=model(corePromise);service.current=()=>state.app;service.starts=0;service.releases=0;idle.clear();
  const stop=effect_root(()=>PrintAhead(null,{}));
  let stopped=false;
  try{
    flushSync();assert.equal(idle.size,1);
    const start=idle.values().next().value;idle.clear();start();await settle();
    const key=preparationKey(state.app.project,{},state.app.grains,{});
    assert.equal(warmOpeningMatches(state.app,key),true);
    state.app.screen='layout';flushSync();
    assert.equal(warmOpeningMatches(state.app,key),true,'the navigation cleanup must preserve the pending ticket');
    coreResolve(core);await settle();
    assert.equal(service.starts,1);assert.equal(warmOpeningMatches(state.app,key),true);
    // Cover both retained and already-claimed jobs: switching context cancels either.
    let claim;
    if(transition==='tab')claim=takeWarmOpening(state.app,key);
    if(transition==='tab')state.app={...state.app,id:2,screen:'open'};
    if(transition==='leave edit')state.app.readOnly=true;
    if(transition==='destroy'){stop();stopped=true;}
    flushSync();await settle();if(claim)await claim;
    assert.equal(service.releases,1);assert.deepEqual(calls,[[19,'cancel']]);
  }finally{if(!stopped)stop();await settle();}
});
