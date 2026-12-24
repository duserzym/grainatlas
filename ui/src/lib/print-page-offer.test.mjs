import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileModule} from 'svelte/compiler';
import ts from 'typescript';
import {effect_root} from 'svelte/internal/client';
const {flushSync,untrack}=await import(new URL('index-client.js',import.meta.resolve('svelte')).href);
const source=readFileSync(new URL('../components/StripPage.svelte',import.meta.url),'utf8');
const ast=ts.createSourceFile('StripPage.ts',source.slice(source.indexOf('>')+1,source.indexOf('</script>')),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const effect=ast.statements.find(n=>ts.isExpressionStatement(n)&&n.getText(ast).includes('onempty(empty)')).getText(ast);
const background=ast.statements.find(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(ast)==='backgroundCurrent')).getText(ast);
const arrangeSource=readFileSync(new URL('../components/ArrangePage.svelte',import.meta.url),'utf8');
const arrangeAst=ts.createSourceFile('ArrangePage.ts',arrangeSource.slice(arrangeSource.indexOf('>')+1,arrangeSource.indexOf('</script>')),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const arrangeEffect=arrangeAst.statements.find(n=>ts.isExpressionStatement(n)&&n.getText(arrangeAst).includes('onempty(empty)')).getText(arrangeAst);
const code=compileModule(`
 const untrack=globalThis.__offerUntrack;
 export function model(){let offer=$state(true),pageReady=$state(true),pageCurrent=$state(true),page=0,arrange=false;
 const hasItemEditor=true,urls=['new-url'];let displayedSource=$state('old-url'),itemBackground=$state.raw({source:'old frame',url:'old-url'}),itemResult=$state.raw({pages:['old frame']});
 ${background}
 let plan=$state.raw({strips:[],sheet_bodies:[{},{}]});const onempty=empty=>offer=empty;
 ${effect}
 return {get offer(){return offer},request(){plan={strips:[{sheet:0}],sheet_bodies:[{}]};itemResult={pages:['new frame']};itemBackground={source:'new frame',url:'new-url'};},commit(){displayedSource='new-url';},set ready(v){pageReady=v;}};
 }
 export function arrangeModel(){let offer=$state(true),pageReady=$state(true),viewportReady=$state(true);
 let prepared=$state.raw({page:0,plan:{strips:[],sheet_bodies:[{},{}]}});const onempty=empty=>offer=empty;
 ${arrangeEffect}
 return {get offer(){return offer},request(){pageReady=false;},commit(){prepared={page:0,plan:{strips:[{sheet:0}],sheet_bodies:[{}]}};pageReady=true;}};
 }`,{filename:'offer.svelte.ts',generate:'client'}).js.code;
globalThis.__offerUntrack=untrack;
const {model,arrangeModel}=await import('data:text/javascript;base64,'+Buffer.from(code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')))).toString('base64'));
delete globalThis.__offerUntrack;
test('Remove empty page keeps the offer throughout staging and swaps it with the completed next page',()=>{
 let view;const stop=effect_root(()=>view=model());
 try{
  flushSync();assert.equal(view.offer,true);view.request();flushSync();assert.equal(view.offer,true);
  view.ready=false;flushSync();view.commit();flushSync();assert.equal(view.offer,true,'decoded replacement has not committed');
  view.ready=true;flushSync();assert.equal(view.offer,false,'one completed-page handoff');
 }finally{stop();}
});
test('Arrange keeps the empty-page offer until its own prepared frame commits',()=>{
 let view;const stop=effect_root(()=>view=arrangeModel());
 try{
  flushSync();assert.equal(view.offer,true);view.request();flushSync();assert.equal(view.offer,true);
  view.commit();flushSync();assert.equal(view.offer,false);
 }finally{stop();}
});
