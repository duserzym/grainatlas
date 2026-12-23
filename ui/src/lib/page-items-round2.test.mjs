import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
const js=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
import {readFileSync} from 'node:fs';
import '../../../scripts/perf/store-loader.mjs';
const {emptyItems, readItems} = await import('./page-items/model.ts');
const {itemPages, separatePage} = await import('./page-items/adapter.ts');
import {mapDraft} from './page-items/selection.ts';
import {openingPages,EMPTY_PRINT_THUMBNAIL} from './print-opening-pages.ts';
const layout=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
const editor=readFileSync(new URL('../components/page-items/PageItemsEditor.svelte',import.meta.url),'utf8');
const section=(source,start,end)=>{const at=source.indexOf(start),to=source.indexOf(end,at);assert.ok(at>=0&&to>at);return source.slice(at,to);};
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};

test('a missing SVG during an empty-page transition is safe and never separates stale content',()=>{
 const page={sheet:2,key:'empty:2',items:[],svg:'<svg><g data-page-items="2"/></svg>',warnings:[]};
 assert.deepEqual(separatePage(undefined,page),{background:'',overlay:'',separated:false});
 assert.deepEqual(separatePage('<svg/>',page),{background:'<svg/>',overlay:'',separated:false});
});

test('map drag geometry includes boxes, labels and leaders, while only the container is saved',()=>{
 const map={id:'map',x:10,y:10,w:60,h:40};
 const children=['map.area.a','map.label.a','map.leader.a'].map(id=>({id,group:'map',x:20,y:20,w:10,h:5,style:{size_mm:2}}));
 const patch={map:{x:17,y:19,w:90,h:60}},draft=mapDraft([map,...children],patch);
 assert.deepEqual(patch,{map:{x:17,y:19,w:90,h:60}});
 for(const child of children)assert.deepEqual(draft[child.id],{x:32,y:34,w:15,h:7.5,style:{size_mm:3}});
});

test('entering Edit layout reuses measured pages and measures defaults only on the current sheet',async()=>{
 const effect=js(section(editor,'  $effect(() => {\n    const p = page,','  onMount(').replaceAll('$state.snapshot','snapshot'));
 const calls=[],source={paper_mm:[210,297],params:{template:'strip'},sheet_bodies:Array(7).fill({}),strips:[]};
 const rendered=Array.from({length:7},(_,i)=>({sheet:i+1,key:`page:${i+1}`,items:[],svg:'<svg/>',warnings:[]}));
 const load=new Function('app','source','rendered','itemPages','readItems','emptyItems','calls',`
 let page=3,raw=undefined,plan=source,result={items:rendered,plan:{params:{}}},sequence=0,disposed=false,measured,livePage,draft={},previewPage=null,drag=null,note='';
 const snapshot=x=>structuredClone(x),untrack=fn=>fn(),loadFonts=async()=>{},measurePage=async(_core,_plan,_raw,sheet)=>{calls.push(sheet);return rendered[sheet-1];};
 const $effect=fn=>fn();${effect}
 return {get measured(){return measured;},get livePage(){return livePage;},get note(){return note;}};
 `);
 const result=load({core:Promise.resolve({})},source,rendered,itemPages,readItems,emptyItems,calls);await flush();
 assert.equal(result.measured,rendered[3]);assert.equal(result.livePage,rendered[3]);assert.equal(result.note,'');assert.deepEqual(calls,[4]);
});

test('only current and two neighbouring thumbnails fill cooperatively, current first; cancellation stops old work without any core call',async()=>{
 const effect=section(layout,'  $effect(() => {\n    if (!editMode || !result) return;','  $effect(() => {\n    screenRetry;');
 const run=new Function('result','URL','setTimeout','openingPages','EMPTY_PRINT_THUMBNAIL',`let editMode=true,pageIdx=3,urls=result.pages.map(()=>''),destroyed=false,cleanup,screen=null;const createScreenPage=svg=>URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));const $effect=fn=>cleanup=fn();${effect}return {urls,cancel:()=>cleanup()};`);
 const scheduled=[],created=[];const url={createObjectURL:blob=>{created.push(blob);return 'blob:invented-'+created.length;}};
 const pages=Array.from({length:7},(_,i)=>`<svg>${i}</svg>`);
 const result=run({pages},url,fn=>scheduled.push(fn),openingPages,EMPTY_PRINT_THUMBNAIL);assert.equal(created.length,0);
 scheduled.shift()();await flush();assert.equal(await created[0].text(),pages[3]);assert.equal(result.urls[3],'blob:invented-1');assert.equal(created.length,1);
 for(let i=0;i<2;i++){assert.equal(scheduled.length,1);scheduled.shift()();await flush();}
 assert.equal(result.urls.filter(Boolean).length,3);assert.equal(created.length,3);
 const cancelled=run({pages},url,fn=>scheduled.push(fn),openingPages,EMPTY_PRINT_THUMBNAIL);cancelled.cancel();scheduled.shift()();await flush();assert.equal(created.length,3);
});

test('replaced page URLs remain live until the UI has detached them',async()=>{
 const fn=js(section(layout,'  function replacePages(', '  // Only materialise'));
 let rendered;const revoked=[];const tick=()=>new Promise(resolve=>rendered=resolve);
 const run=new Function('tick','URL','openingPages','EMPTY_PRINT_THUMBNAIL',`let urls=['blob:old'],pageIdx=0;const screen=null,createScreenPage=()=> 'page:new';const revokeScreenPage=url=>URL.revokeObjectURL(url);${fn}replacePages(['<svg/>']);return ()=>urls;`);
 const urls=run(tick,{revokeObjectURL:url=>revoked.push(url)},openingPages,EMPTY_PRINT_THUMBNAIL);assert.deepEqual(urls(),['page:new']);assert.deepEqual(revoked,[]);
 rendered();await flush();assert.deepEqual(revoked,['blob:old']);
});

test('layout switches and named off-band notice precede the sample-list insertion point in both modes',()=>{
 const sidebar=section(layout,'    <div class="side-content"','    {#if isSheetsStyle(style)}');
 assert.ok(sidebar.indexOf('<QuickLayouts')<sidebar.indexOf('bind:this={editorControls}'));
 for(const id of ['page-spots','page-spot-names','grain-numbers','off-band-spots'])assert.ok(sidebar.indexOf(`data-testid="${id}"`)<sidebar.indexOf('bind:this={editorControls}'));
 assert.equal((layout.match(/data-testid="off-band-spots"/g)??[]).length,1);
 assert.match(sidebar,/<QuickLayouts compact=\{editMode && \(editor.arrange \|\| compactEditing\)\}/);
});
