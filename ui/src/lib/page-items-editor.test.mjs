import { bandItemId, bandOwnsItem, mapDraft } from './page-items/selection.ts';
import { splitPairs } from './strip-edit.ts';
import { humanizeItem } from './page-items/presentation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
const editor=readFileSync(new URL('../components/page-items/PageItemsEditor.svelte',import.meta.url),'utf8');
const section=(start,end)=>{const a=editor.indexOf(start),b=editor.indexOf(end,a);assert.ok(a>=0&&b>a,start);return editor.slice(a,b);};
const stripPage=readFileSync(new URL('../components/StripPage.svelte',import.meta.url),'utf8');
const stripSection=(start,end)=>{const a=stripPage.indexOf(start),b=stripPage.indexOf(end,a);assert.ok(a>=0&&b>a,start);return stripPage.slice(a,b);};
const source=`
import {PrintGesture} from '${new URL('./print-gesture.ts',import.meta.url).href}';
import { emptyItems, patchItems, addItem, duplicateItems, clone } from '${new URL('./page-items/model.ts',import.meta.url).href}';
import { bounds, axisDelta, resizeItem, resizeSelection, snap, hitBox } from '${new URL('./page-items/geometry.ts',import.meta.url).href}';
import { keyId, sameKey, stripBlock, moveBandSelection, snapBands, stripRefusal, sectionScale, snapGap, targetGrains, sheetRows, targetRefusal, bandRect } from '${new URL('./strip-edit.ts',import.meta.url).href}';
import { bandOwnsItem, containerId, containerSelection, mapDraft } from '${new URL('./page-items/selection.ts',import.meta.url).href}';
export function createEditor(initial,initialItems,initialBands=[], initialPlan=null, onSelect=()=>{}) {
 let clipboard=[],inside=null;
 let data=$state(initial), selected=$state(initialItems.map(i=>i.id)), scope='all', note='', editing=null, unreadable=false, busy=false;
 let draft=$state({}), guides=$state([]), box=$state(null), previewPage=$state.raw(null), previewTimer, sequence=0, disposed=false;
 let bandSelection=$state(initialBands), key='area:1', page=0, snapping=false, grainMode=false;
 const stripKey={area:'a',grains_hash:'band',split:0};
 const plan=$state(initialPlan ?? {params:{margin_mm:8},paper_mm:[210,297],um_per_mm:8,sheet_bodies:[{body_rect_mm:[8,40,202,285]}],strips:[{key:stripKey,area:'a',sheet:0,row:0,origin_mm:[8,40],size_mm:[50,20],bands:[]}]});
 const bands=$derived(plan.strips), bandItems=$derived(bands.map(s=>{const r=stripBlock(s);return {id:'band:'+keyId(s.key),x:r[0],y:r[1],w:r[2]-r[0],h:r[3]-r[1]};}));
 const items=$derived(initialItems.map(i=>({...i,...draft[i.id]}))),chosen=$derived(items.filter(i=>selected.includes(i.id)));
 const selectBands=keys=>{bandSelection=keys;onSelect(keys);};
 const movable=i=>i.kind!=='marks'&&!i.id.startsWith('spotmarker.');
 const app={readOnly:false,core:Promise.resolve({})},commits=[];
 const save=(next,actions=[])=>{commits.push({data:next,actions});data=next;};
 const selectedBands=$derived(bandItems.filter((_,n)=>bandSelection.some(k=>sameKey(k,bands[n].key))));
 ${section('  function canCopy(', '  function duplicate()')}
 const actions=[];
 const editText=item=>editing=item,styleChange=()=>{},patch=()=>{},action=value=>actions.push(value),duplicate=()=>{};
 const measurements=[];const measurePage=async(core,plan,data,sheet)=>{measurements.push(structuredClone({plan,data,sheet}));return {};},onbandpreview=()=>{},measured={items:initialItems};
 ${section('  function choose(', '  function editText(')}
 ${section('  type Drag =', '</script>').replaceAll('export function','function')}
 return {clearSelection:()=>{selected=[];},active,measurements,press,update,release,cancel,key:keydown,stripKey,commits,actions,get data(){return data;},get selected(){return selected;},get bandSelection(){return bandSelection;},get draft(){return draft;},get guides(){return guides;},set snapping(value){snapping=value;},doubleClick,get inside(){return inside;}};
}
export function createStripPage(initial, initialItems) {
 const PX=6, CLICK_SLOP=4, selectionMode='bands', page=0, axis='x', snap=false, placement=true, edits=[], grains={a:[{id:'left',bbox_um:[0,0,40,80]},{id:'right',bbox_um:[60,0,100,80]}]}, bounds={};
 const gesture=new PrintGesture(),viewportReady=true;let pageCurrent=true;let plan=$state(initial), split=$state(false), selected=$state(null), selections=$state([]), drag=null, box=null;
 const strips=$derived(plan.strips), activeKeys=()=>selections.length?selections:selected?[selected]:[];
 const select=key=>selected=key, selectMany=keys=>{selections=keys;selected=keys[0]??null;};
 const itemEditor=createEditor({version:1,template:'strip',all:{},sheets:{},added:[]},initialItems,[],initial,selectMany);
 const scale=s=>sectionScale(plan,s,[]), commands=[],edit=op=>commands.push(op),cancelSplit=()=>split=false,announce=()=>{};
 ${stripSection('  function setBands(', '  function update(')}
 ${stripSection('  function update(', '  function previewScale(')}
 return {set current(value){pageCurrent=value;},itemEditor,press:pressPage,release:releasePage,set split(value){split=value;},get commands(){return commands;},get selection(){return selected;},get plan(){return plan;},set plan(value){plan=value;}};
}`;
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const compiled=compileModule(js,{filename:'page-items-events.svelte.ts',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {createEditor,createStripPage}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const added={id:'added.1',kind:'text',sheet:1,x:10,y:20,w:30,h:10,z:10,edited:false,true_scale:false,sheet_dependent:false};
const key={area:'a',grains_hash:'band',split:0};
const point=(x,y,{id='added.1',handle=null,band=false,...extra}={})=>({x:x*6,y:y*6,ev:{type:'pointerup',target:{closest:selector=>selector==='[data-page-item]'&&id?{getAttribute:()=>id,querySelector:()=>({focus(){}})}:selector==='[data-strip]'&&band?{getAttribute:()=>JSON.stringify([key.area,key.grains_hash,key.split])}:null,getAttribute:()=>handle},...extra}});
const base=()=>({version:1,template:'strip',all:{},sheets:{},added:[{id:'added.1',kind:'text',scope:'all'}]});
test('Shift+ArrowRight on a mount-map label moves its container and every child optimistically by exactly 5 mm',()=>{
 const map={id:'map',kind:'map',x:10,y:10,w:60,h:40},children=['map.area.a','map.label.a','map.leader.a'].map(id=>({id,kind:'text',group:'map',x:20,y:20,w:10,h:5}));
 const c=createEditor({...base(),added:[]},[map,...children]);
 c.key({key:'Escape',preventDefault(){},stopPropagation(){}});
 const childPoint=point(20,20,{id:children[1].id});c.press(childPoint);c.release(childPoint);assert.deepEqual(c.selected,['map']);
 c.key({key:'ArrowRight',shiftKey:true,preventDefault(){},stopPropagation(){}});
 assert.equal(c.draft.map.x,15);assert.equal(c.draft.map.y,10);assert.equal(c.commits.length,1);
 const drafts=mapDraft([map,...children],c.draft);
 for(const child of children){assert.equal(drafts[child.id].x-child.x,5);assert.equal(drafts[child.id].y-child.y,0);}
 assert.equal(c.data.all.map.positions.strip.x,15);
 for(const child of children)assert.equal(c.data.all[child.id],undefined,'only the container is saved');
});
test('pointer frames update only the overlay; a whole drag commits once, and Escape cancels',()=>{
 const c=createEditor(base(),[added]);c.press(point(10,20));for(let i=1;i<=30;i++)c.update(point(10+i/10,20+i/10));assert.equal(c.commits.length,0);assert.equal(c.draft['added.1'].x,13);c.release(point(13,23));assert.equal(c.commits.length,1);assert.equal(c.data.all['added.1'].positions.strip.x,13);
 c.press(point(13,23));c.update(point(30,40));c.cancel();assert.deepEqual(c.draft,{});assert.equal(c.commits.length,1);
});
test('mixed item/band drag commits both changes in the same transaction',()=>{
 const c=createEditor(base(),[added],[key]);c.press(point(10,20,{shiftKey:true}));c.update(point(13,24));c.release(point(13,24,{shiftKey:true}));assert.equal(c.commits.length,1);assert.equal(c.commits[0].actions[0].op,'move');assert.equal(c.commits[0].data.all['added.1'].positions.strip.x,10); // Shift locks to the dominant y axis.
 assert.equal(c.commits[0].data.all['added.1'].positions.strip.y,24);assert.deepEqual(c.commits[0].actions[0].origin_mm,[8,44]);
});
test('Alt drag duplicates an added item but moves a template item with snapping disabled',()=>{
 const c=createEditor(base(),[added]);c.press(point(10,20,{altKey:true}));c.release(point(12,23,{altKey:true}));assert.equal(c.commits.length,1);assert.equal(c.data.added.length,2);assert.equal(c.data.all['added.1'],undefined);
 const template={...added,id:'title'};const b=createEditor({...base(),added:[]},[template]);b.press(point(10,20,{id:'title',altKey:true}));b.release(point(12,23,{id:'title',altKey:true}));assert.equal(b.data.added.length,0);assert.equal(b.data.all.title.positions.strip.x,12);
});
test('side resize changes the box width while leaving text size untouched',()=>{
 const c=createEditor(base(),[added]);c.press(point(40,25,{handle:'e'}));c.release(point(45,25,{handle:'e'}));assert.equal(c.commits.length,1);assert.equal(c.data.all['added.1'].positions.strip.w,35);assert.equal(c.data.all['added.1'].style,undefined);
});

test('mixed selection resize preserves band proportions and commits with item geometry once',()=>{
 const c=createEditor(base(),[added],[key]);c.press(point(58,60,{id:null,handle:'se'}));c.update(point(68,70,{id:null,handle:'se'}));assert.equal(c.commits.length,0);c.release(point(68,70,{id:null,handle:'se'}));
 assert.equal(c.commits.length,1);const commit=c.commits[0];assert.equal(commit.actions[0].op,'transform');assert.equal(commit.actions[0].pieces[0].scale,1.25);
 assert.equal(commit.data.all['added.1'].positions.strip.w,37.5);assert.equal(commit.data.all['added.1'].positions.strip.h,12.5);
});
test('Shift click toggles selection, while a Shift drag retains it',()=>{
 const c=createEditor(base(),[added]);c.press(point(10,20,{shiftKey:true}));c.release(point(10,20,{shiftKey:true}));assert.deepEqual(c.selected,[]);assert.equal(c.commits.length,0);
});

test('an unmodified drag keeps the existing mixed selection and Shift click toggles its band',()=>{
 const c=createEditor(base(),[added],[key]);c.press(point(10,20));c.release(point(14,22));assert.equal(c.commits[0].actions.length,1);assert.deepEqual(c.commits[0].actions[0].origin_mm,[12,42]);
 const b=createEditor(base(),[added],[key]);b.press(point(8,40,{id:null,band:true,shiftKey:true}));b.release(point(8,40,{id:null,band:true,shiftKey:true}));assert.deepEqual(b.bandSelection,[]);assert.deepEqual(b.selected,['added.1']);
});

test('a background marquee selects items and bands together without changing the project',()=>{
 const c=createEditor(base(),[added]);c.press(point(0,0,{id:null}));c.release(point(80,80,{id:null}));assert.deepEqual(c.selected,['added.1']);assert.deepEqual(c.bandSelection,[key]);assert.equal(c.commits.length,0);
});

test('copied text can be pasted after deselecting everything, and unsupported cut is harmless',()=>{
 const c=createEditor(base(),[added]);c.key({key:'c',ctrlKey:true,preventDefault(){},stopPropagation(){}});c.key({key:'Escape',preventDefault(){},stopPropagation(){}});assert.deepEqual(c.selected,[]);
 c.key({key:'v',ctrlKey:true,preventDefault(){},stopPropagation(){}});assert.equal(c.commits.length,1);assert.equal(c.data.added.length,2);
 const map=createEditor({...base(),added:[]},[{...added,id:'map',kind:'map'}]);map.key({key:'x',ctrlKey:true,preventDefault(){},stopPropagation(){}});assert.deepEqual(map.actions,[]);assert.deepEqual(map.selected,['map']);assert.equal(map.commits.length,0);
});

test('placed spot names select independently and circles ignore keyboard and pointer movement',()=>{
 const names=[{...added,id:'spotname.1',group:'spotnames'},{...added,id:'spotname.2',group:'spotnames',x:70}];
 const c=createEditor({...base(),added:[]},names);c.key({key:'Escape',preventDefault(){},stopPropagation(){}});c.press(point(10,20,{id:'spotname.1'}));c.release(point(10,20,{id:'spotname.1'}));assert.deepEqual(c.selected,['spotname.1']);
 const marker={...added,id:'spotmarker.1',kind:'spotdot',true_scale:true};const fixed=createEditor({...base(),added:[]},[marker]);
 fixed.key({key:'ArrowRight',shiftKey:true,preventDefault(){},stopPropagation(){}});
 assert.equal(fixed.data.all['spotmarker.1'],undefined);
 fixed.press(point(10,20,{id:'spotmarker.1'}));fixed.release(point(30,40,{id:'spotmarker.1'}));assert.equal(fixed.data.all['spotmarker.1'],undefined);
});

test('transient drag preview snapshots its reactive plan before measurement',async()=>{
  const c=createEditor(base(),[added]);c.press(point(10,20));c.update(point(18,25));
  await new Promise(resolve=>setTimeout(resolve,130));
  assert.equal(c.measurements.length,1);assert.equal(c.measurements[0].data.all['added.1'].positions.strip.x,18);
  assert.equal(c.measurements[0].plan.paper_mm[0],210);c.cancel();
});

test('mixed marquee drags use band-body guides, with Alt disabling them',()=>{
 for(const items of [[added]]) {
  const c=createEditor(base(),items,[key]);c.snapping=true;
  // Drag the existing selection handle-free, even when no page item is selected.
  c.press(point(8,40,{id:null,band:true}));
  if(!c.bandSelection.length)throw new Error('Missing band selection');
  c.update(point(8.6,42));assert.ok(c.guides.length);assert.equal(c.guides[0].axis,'x');
  c.update(point(8.6,42,{altKey:true}));assert.deepEqual(c.guides,[]);c.cancel();
 }
});

test('map clicks select one container; a double click drills, Escape returns, and drag saves one transform',()=>{
 const map={...added,id:'map',kind:'map',x:10,y:10,w:60,h:40};
 const child={...added,id:'map.label.a',group:'map',x:20,y:20};
 const c=createEditor({...base(),added:[]},[map,child]);c.key({key:'Escape',preventDefault(){},stopPropagation(){}});
 c.press(point(20,20,{id:child.id}));c.release(point(20,20,{id:child.id}));assert.deepEqual(c.selected,['map']);
 const before=globalThis.document;globalThis.document={elementFromPoint:()=>point(20,20,{id:child.id}).ev.target};
 try {c.doubleClick(point(20,20,{id:child.id}));assert.deepEqual(c.selected,[child.id]);assert.equal(c.inside,'map');}
 finally{globalThis.document=before;}
 c.key({key:'Escape',preventDefault(){},stopPropagation(){}});assert.deepEqual(c.selected,['map']);assert.equal(c.inside,null);
 c.press(point(20,20,{id:child.id}));c.release(point(25,23,{id:child.id}));assert.equal(c.commits.length,1);assert.equal(c.data.all.map.positions.strip.x,15);assert.equal(c.data.all[child.id],undefined);
});

test('fact label and value select and resize together; direct text keeps ordinary editing',()=>{
 const label={...added,id:'fact.print.label'},value={...added,id:'fact.print.value',x:50};
 const c=createEditor({...base(),added:[]},[label,value,added]);c.key({key:'Escape',preventDefault(){},stopPropagation(){}});
 c.press(point(10,20,{id:label.id}));c.release(point(10,20,{id:label.id}));assert.deepEqual(c.selected,[label.id,value.id]);
 c.press(point(80,30,{id:null,handle:'se'}));c.release(point(94,32,{id:null,handle:'se'}));
 assert.equal(c.commits.length,1);assert.ok(c.data.all[label.id].positions.strip.w>30);assert.ok(c.data.all[value.id].positions.strip.w>30);
 const before=globalThis.document;globalThis.document={elementFromPoint:()=>point(10,20).ev.target};
 try{c.doubleClick(point(10,20));assert.equal(c.inside,null);}finally{globalThis.document=before;}
});

test('marquee and Select all keep built-in maps as one transform rather than selecting their children twice',()=>{
 const map={...added,id:'map',kind:'map',x:10,y:10,w:60,h:40},label={...added,id:'map.label.a',group:'map',x:20,y:20};
 const c=createEditor({...base(),added:[]},[map,label]);
 c.key({key:'a',ctrlKey:true,preventDefault(){},stopPropagation(){}});assert.deepEqual(c.selected,['map']);
 c.key({key:'Escape',preventDefault(){},stopPropagation(){}});c.press(point(0,0,{id:null}));c.release(point(80,80,{id:null}));assert.deepEqual(c.selected,['map']);
});


test('browser split sequence routes past mixed items, selects the whole strip on either half, and enables Join',t=>{
 const previous=globalThis.document;globalThis.document={elementFromPoint:()=>null};t.after(()=>globalThis.document=previous);
 const k=split=>({...key,split}),band=split=>({key:k(split),grains:[split===2?'right':'left'],offset_mm:split===2?7.5:0,mosaic_rect_um:[0,0,100,80],core_um:[0,0,100,80]});
 const strip={key,area:'a',sample:'A',sheet:0,row:0,origin_mm:[8,40],size_mm:[50,20],bands:[band(0)]};
 const initial={targets:{a:['left','right']},params:{margin_mm:8},paper_mm:[210,297],um_per_mm:8,sheet_bodies:[{body_rect_mm:[8,40,202,285]}],strips:[strip]};
 const c=createStripPage(initial,[added]);
 const at=(split)=>({x:14.25*6,y:49.6*6,ev:{type:'pointerup',clientX:120,clientY:300,target:{getAttribute:()=>null,closest:q=>q==='[data-strip]'?{getAttribute:()=>JSON.stringify(['a','band',0])}:q==='[data-band]'?{getAttribute:()=>JSON.stringify(['a','band',split])}:null}}});
 // A held old picture is never a target for the new page's coordinates.
 c.current=false;assert.equal(c.press(at(0)),true);assert.equal(c.selection,null);assert.deepEqual(c.commands,[]);c.current=true;
 // selectFirst clicks the strip label; Split then clicks the first band centre.
 c.press(at(0));c.release(at(0));assert.deepEqual(c.selection,key);
 c.split=true;c.press(at(0));assert.equal(c.itemEditor.active(),false);c.release(at(0));
 assert.equal(c.commands.length,1);assert.equal(c.commands[0].op,'split');assert.deepEqual(c.commands[0].band,key);assert.equal(c.commands[0].at_um,50);
 assert.deepEqual(c.itemEditor.selected,[],'split clears the stale mixed item selection');
 c.plan={...initial,strips:[{...strip,bands:[band(1),band(2)]}]};
 for(const half of [1,2]){
  c.press(at(half));c.release(at(half));assert.deepEqual(c.selection,key);
  assert.equal(c.plan.strips.find(s=>sameKeyForTest(s.key,c.selection)).bands.length,2);
  const pairs=splitPairs(initial,c.commands);
  // Evaluate StripControls' actual Join condition with the selected whole strip.
  const controls=readFileSync(new URL('../components/StripControls.svelte',import.meta.url),'utf8');
  const expression=controls.match(/const join = \$derived\((.*)\);/)[1];
  const join=new Function('pairs','selected','plan','sameKey',`return ${expression}`)(pairs,c.plan.strips[0],c.plan,sameKeyForTest);
  assert.deepEqual(join,pairs[0]);
 }
});
const sameKeyForTest=(a,b)=>JSON.stringify(a)===JSON.stringify(b);


test('annotation ownership matches full ids through nested parts and grain-label occurrences',()=>{
 const legacy={key:{...key,split:1},area:'a',bands:[{key,grains:['g']},{key:{...key,split:1},grains:['g']}]};
 assert.equal(bandItemId(legacy,legacy.bands[0]),'band.a.band.1');
 assert.equal(bandItemId(legacy,legacy.bands[1]),'band.a.band.1.part.1');
 const left={...legacy,key,bands:[{key:{...key,split:3},item_id:'band.a.band.0',grains:['g']}]};
 const right={...legacy,bands:[{key:{...key,split:4},item_id:'band.a.band.0.part.2.part.4',grains:['g']}]};
 for(const [suffix,kind,label] of [['scalebar','scalebar','Scale bar'],['spotdot','spotdot','Spot circle'],['orientation','text','Text'],['orientation.arrow','line','Line']]){
  const id=right.bands[0].item_id+'.'+suffix;
  assert.equal(bandOwnsItem(left,left.bands[0],id),false);
  assert.equal(bandOwnsItem(right,right.bands[0],id),true);
  assert.equal(humanizeItem({id,kind}),label);
 }
 const primary='grainlabel.a.g', repeated=primary+'.in.'+right.bands[0].item_id;
 for(const [id,owner,other] of [[primary,left,right],[repeated,right,left]]){
  assert.equal(bandOwnsItem(owner,owner.bands[0],id,[left,right]),true);
  assert.equal(bandOwnsItem(other,other.bands[0],id,[left,right]),false);
  assert.equal(humanizeItem({id,kind:'grainlabel'}),'Grain label');
 }
});
