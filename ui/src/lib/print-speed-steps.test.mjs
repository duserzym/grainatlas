import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const {savedPrintSpots,arrangeSpeedValues,runPrintSpeedStep,firstSpotPage,printSpeedRecord}=await import('../../e2e/print-speed-steps.ts');
const {printSpeedMount}=await import('./print-speed-mount.ts');
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
const {makePrintEdits}=await import('./strip-edit.ts');
const {placement,groupScale,groupMove,placed,snapGroup,clampGroup}=await import('./arrange.ts');
import {readFileSync} from 'node:fs';
import * as wasm from './core/pkg/grainatlas.js';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
test('saved-project spot applicability handles zero, unnamed, unplaced and normal invented spots without reading the screen',()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui;
 assert.equal(savedPrintSpots(project).length,341);
 const spot=ui.spots[0];ui.spots=[];assert.deepEqual(savedPrintSpots(JSON.parse(JSON.stringify(project))),[]);
 ui.spots=[{...spot,grain_id:'missing'},{...spot,area_id:'missing'},{...spot,diameter_um:0}];assert.deepEqual(savedPrintSpots(project),[]);
 ui.spots=[{...spot,name:''}];assert.equal(savedPrintSpots(project).length,1);assert.ok(!savedPrintSpots(project).some(s=>s.name.trim()));
});
test('a middle action, preparation, verification or explained refusal cannot hide the last speed step',async()=>{
 for(const failure of ['arm','action','finish','refused']){
  const visited=[],lines=[];
  for(const name of ['first','middle','last'])lines.push(await runPrintSpeedStep(async()=>{visited.push(`${name}:arm`);if(name==='middle'&&failure==='arm')throw Error('setup');},async()=>{visited.push(`${name}:action`);if(name==='middle'&&failure==='action')throw Error('action');},async error=>{visited.push(`${name}:finish`);if(name==='middle'&&failure==='finish')throw Error('verification');return {name,error:error?.message,refused:name==='middle'&&failure==='refused'?'Invented refusal':undefined};},error=>({name,error:error.message})));
  assert.ok(visited.includes('last:action'));assert.equal(lines.length,3);assert.equal(lines[2].error,undefined);
  assert.ok(lines[1].error || lines[1].refused);
 }
});
test('calibrated real wasm: speed values apply every Arrange operation independently; one deliberate corner refusal remains',()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui,s=new wasm.Session('Invented fitting speed steps');s.load_project(JSON.stringify(project));
 const grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone),params={...printFileParams(defaultPrintSheet(project),'Invented'),printed:'fixed'};
 try{
  const base=JSON.parse(s.print_sheets_lazy(JSON.stringify(params),grains,tones,'',0)).plan;
  const render=edits=>JSON.parse(s.print_plan_lazy(JSON.stringify(base),JSON.stringify(makePrintEdits(base,edits,base,[],true)),grains,tones,0));
  const pageAreas=base.sheet_bodies.map((_,page)=>[...new Set(base.strips.filter(s=>!s.hidden && s.sheet===page).map(s=>s.area))]);
  const laterSpots=savedPrintSpots(project).filter(s=>s.area_id!==base.strips[0].area);
  const firstLater=firstSpotPage(pageAreas,laterSpots);assert.ok(firstLater>0,'saved spots only on later areas require an unmeasured page change');
  assert.ok(pageAreas[firstLater].some(id=>laterSpots.some(s=>s.area_id===id)));
  const arranged=render([{op:'arrange'}]),strip=arranged.plan.strips[0],p=placement(strip);
  const values=arrangeSpeedValues({x:p.origin_mm[0],y:p.origin_mm[1],width:strip.size_mm[0]*p.scale,height:strip.size_mm[1]*p.scale,scale:base.um_per_mm/p.scale});
  const small=groupScale([strip],values.setupWidth/(strip.size_mm[0]*p.scale))[0];
  const smallResult=render([{op:'arrange'},{op:'transform',pieces:[small]}]);assert.equal(smallResult.dropped?.length??0,0);
  const smallStrip=smallResult.plan.strips[0];
  // Reproduce ArrangePage's snap and clamp pipeline on the new fitted baseline.
  const move=delta=>{
   let preview=groupMove([smallStrip],delta);
   const snap=snapGroup(smallResult.plan,[placed(smallStrip,preview[0])]);
   preview=preview.map(p=>({...p,origin_mm:p.origin_mm.map((v,i)=>v+snap.delta[i])}));
   const clamp=clampGroup([placed(smallStrip,preview[0])],base.sheet_bodies[0].body_rect_mm);
   return preview.map(p=>({...p,origin_mm:p.origin_mm.map((v,i)=>v+clamp[i])}));
  };
  assert.deepEqual(move([.4,.3])[0].origin_mm,small.origin_mm,'a sub-grid drag snaps back after OPS7 size setup');
  const drag=move([8,6]);assert.notDeepEqual(drag[0].origin_mm,small.origin_mm,'paper-mm drag leaves the current grid position');
  const checks=values.fields.map(([label,value])=>{
   const piece={...small,origin_mm:[...small.origin_mm]};
   if(label.startsWith('Position'))piece.origin_mm[label.includes(' x ')?0:1]=value;
   if(label.startsWith('Width'))piece.scale*=value/(smallStrip.size_mm[0]*piece.scale);
   if(label.startsWith('Height'))piece.scale*=value/(smallStrip.size_mm[1]*piece.scale);
   if(label==='Piece rotation')piece.rotation_deg=value;
   if(label==='Piece scale')piece.scale=base.um_per_mm/value;
   return [label,{op:'transform',pieces:[piece]}];
  });
  checks.push(['arrange drag',{op:'transform',pieces:drag}],['Reset size',{op:'transform',pieces:[{...small,scale:1}]}],...[-90,90].map(rotation_deg=>[`Rotate ${rotation_deg}`,{op:'transform',pieces:[{...small,rotation_deg}]}]),['Auto-arrange',{op:'auto_arrange',strips:[strip.key]}]);
  for(const [name,action] of checks){const r=render([{op:'arrange'},{op:'transform',pieces:[small]},action]);assert.equal(r.dropped?.length??0,0,`${name}: ${JSON.stringify(r.dropped)}`);assert.notDeepEqual(r.plan.strips[0],smallStrip,`${name} really changes the piece`);}
  const fit=groupScale([strip],(base.sheet_bodies[0].body_rect_mm[2]-base.sheet_bodies[0].body_rect_mm[0])/(strip.size_mm[0]*p.scale))[0];
  const r=render([{op:'arrange'},{op:'transform',pieces:[fit]},{op:'transform',pieces:[{...fit,scale:fit.scale*1.05}]}]);assert.ok(r.dropped?.some(d=>d.reason.trim()),'full-width corner enlargement remains an explained refusal');
 }finally{s.free();}
});

test('spot-page setup finds page six, excludes hidden/spotless pages and distinguishes unnamed labels',()=>{
 const pages=[['a'],['a'],[],['a'],['a'],['b'],['c']];
 const spots=[{area_id:'b',name:''},{area_id:'c',name:'Invented name'}];
 assert.equal(firstSpotPage(pages,spots),5);assert.equal(firstSpotPage(pages,spots,true),6);
 assert.equal(firstSpotPage(pages,[]),-1);assert.equal(firstSpotPage([['a']],spots),-1);
 assert.equal(firstSpotPage(pages,[{area_id:'b',name:'Invented spot'}],true),5);
});
test('every speed record serializes every key with null for unknown values, including failed setup and not applicable',()=>{
 const keys=Object.keys(printSpeedRecord({}));
 for(const value of [{name:'applied',settled:0,content_changed:false,marks:[]},{name:'refusal',refused:'Invented refusal'},{name:'failed setup',error:'Invented failure',status:'step failed'},{name:'no spots',status:'not applicable on this mount'}]){
  const line=JSON.parse(JSON.stringify(printSpeedRecord(value)));
  assert.deepEqual(Object.keys(line),keys);assert.ok(Object.hasOwn(line,'settled'));
  for(const key of keys)assert.deepEqual(line[key],value[key]??null,key);
 }
});

test('failed recorder preparation emits null metrics instead of finishing the previous step',async()=>{
 let acted=false,finished=false;
 const line=await runPrintSpeedStep(async()=>{throw Error('Invented preparation failure');},async()=>{acted=true;},async()=>{finished=true;return {settled:123};},error=>printSpeedRecord({name:'failed preparation',error:String(error),status:'step failed'}));
 assert.equal(acted,false);assert.equal(finished,false);assert.equal(line.settled,null);assert.equal(line.visible,null);assert.match(line.error,/preparation failure/);
});
