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
 const effect=js(section(editor,'  $effect(() => {\n    const token = ++measurementSequence;','  onMount(').replaceAll('$state.snapshot','snapshot'));
 const calls=[],source={paper_mm:[210,297],params:{template:'strip'},sheet_bodies:Array(7).fill({}),strips:[]};
 const rendered=Array.from({length:7},(_,i)=>({sheet:i+1,key:`page:${i+1}`,items:[],svg:'<svg/>',warnings:[]}));
 const load=new Function('app','source','rendered','itemPages','readItems','emptyItems','calls',`
 let page=3,frameReady=true,raw=undefined,plan=source,result={items:rendered,plan:{params:{}}},sequence=0,measurementSequence=0,liveBase,gesture=undefined,disposed=false,fontsReady=false,measured,livePage,draft={},previewPage=null,drag=null,note='';
 const snapshot=x=>structuredClone(x),untrack=fn=>fn(),loadFonts=async()=>{},measurePage=async(_core,_plan,_raw,sheet)=>{calls.push(sheet);return rendered[sheet-1];};
 const $effect=fn=>fn();${effect}
 return {get measured(){return measured;},get livePage(){return livePage;},get note(){return note;}};
 `);
 const result=load({core:Promise.resolve({})},source,rendered,itemPages,readItems,emptyItems,calls);await flush();
 assert.equal(result.measured,rendered[3]);assert.equal(result.livePage,rendered[3]);assert.equal(result.note,'');assert.deepEqual(calls,[4]);
});

test('all thumbnail slots fill at idle with visible pages first; cancellation prevents stale publication and never plans',async()=>{
 const {PrintThumbnails}=await import('./print-thumbnails.ts');
 const effect=js(section(layout,'  $effect(() => {\n    if (!editMode || !result) return;','  $effect(() => {\n    screenRetry;'));
 const idle=[],created=[],revoked=[];let observed;
 const thumbs=Array.from({length:7},(_,i)=>({dataset:{sheet:String(i)}}));
 class Observer {constructor(callback){observed=callback;}observe(){}disconnect(){}}
 const run=new Function('PrintThumbnails','printThumbnail','IntersectionObserver','window','tick','revokeScreenPage','EMPTY_PRINT_THUMBNAIL','thumbs',`
 let editMode=true,result={pages:thumbs.map((_,i)=>'<svg>'+i+'</svg>')},screen=null,pageIdx=3,urls=thumbs.map(()=>EMPTY_PRINT_THUMBNAIL),thumbnailUrls=new Map(),thumbnailError='',thumbnailRetry=0,destroyed=false,cleanup;
 const previewHost={querySelector:()=>null,querySelectorAll:()=>thumbs},$effect=fn=>cleanup=fn();
 ${effect}return {urls,thumbnailUrls,cancel:()=>cleanup()};`);
 const make=()=>run(PrintThumbnails,async svg=>{created.push(svg);return 'blob:tiny-'+created.length;},Observer,{requestIdleCallback:fn=>idle.push(fn)},async()=>{},url=>revoked.push(url),EMPTY_PRINT_THUMBNAIL,thumbs);
 const state=make();await flush();assert.equal(created.length,0);
 observed([3,2,4].map(i=>({target:thumbs[i],isIntersecting:true})));for(let i=0;i<3;i++){idle.shift()();await flush();}
 assert.deepEqual(created,['<svg>3</svg>','<svg>2</svg>','<svg>4</svg>']);
 while(idle.length){idle.shift()();await flush();}
 assert.equal(state.thumbnailUrls.size,7);assert.equal(created.length,7);state.cancel();
 const cancelled=make();await flush();cancelled.cancel();idle.shift()();await flush();assert.equal(created.length,7);
});

test('replaced page URLs remain live until the UI has detached them',async()=>{
 const fn=js(section(layout,'  function replacePages(', '  // Only materialise'));
 let rendered;const revoked=[];const tick=()=>new Promise(resolve=>rendered=resolve);
 const run=new Function('tick','URL','openingPages','EMPTY_PRINT_THUMBNAIL',`let urls=['blob:old'],pageIdx=0,thumbnailUrls=new Map(),thumbnailError='';const screen=null,createScreenPage=()=> 'page:new';const revokeScreenPage=url=>URL.revokeObjectURL(url);${fn}replacePages(['<svg/>']);return ()=>urls;`);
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

test('item-only replies and copied spot-page containers reuse live defaults; geometry, display changes and failed measurements invalidate them',async()=>{
 const effect=js(section(editor,'  $effect(() => {\n    const token = ++measurementSequence;','  onMount(').replaceAll('$state.snapshot','snapshot'));
 const create=new Function('itemPages','readItems','emptyItems',`
 let page=0,frameReady=true,raw=undefined,plan={paper_mm:[297,210],params:{template:'strip'},strips:[],sheet_bodies:[],item_context:{areas:[],grains:{},spot_pages:[{sheet:1}]}},result={items:[{sheet:1,key:'invented',items:[]}],plan:{params:{}}},measurementSequence=0,liveBase,fontsReady=true,disposed=false,measured,livePage,draft={},previewPage=null,drag=null,note='',effect;
 let calls=0,fail=false;const app={core:Promise.resolve({})},gesture=undefined,snapshot=x=>structuredClone(x),untrack=f=>f(),loadFonts=async()=>{},measurePage=async()=>{calls++;if(fail){fail=false;throw Error('Invented defaults failure');}return result.items[0];};
 const $effect=fn=>effect=fn;${effect}
 return {refresh(){effect();},item(){plan={...plan,params:{...plan.params,print_items:{all:{invented:{color:'red'}}}},item_context:{...plan.item_context,spot_pages:plan.item_context.spot_pages.slice()}};},copied(){plan=structuredClone(plan);},geometry(){plan={...plan,strips:[...plan.strips,{origin_mm:[plan.strips.length+1,0]}]};},display(){plan={...plan,params:{...plan.params,spot_names:'short'}};},fail(){fail=true;},get calls(){return calls;},get note(){return note;}};
 `)(itemPages,readItems,emptyItems);
 create.refresh();await flush();assert.equal(create.calls,1);
 create.item();create.refresh();await flush();assert.equal(create.calls,1,'no second engine job after changing only items');
 create.copied();create.refresh();await flush();assert.equal(create.calls,1,'equivalent plan snapshots do not measure again');
 create.geometry();create.refresh();await flush();assert.equal(create.calls,2);
 create.display();create.refresh();await flush();assert.equal(create.calls,3);
 create.fail();create.geometry();create.refresh();await flush();assert.match(create.note,/Invented defaults failure/);
 create.refresh();await flush();assert.equal(create.calls,5,'retry does not reuse a rejected measurement');
});
