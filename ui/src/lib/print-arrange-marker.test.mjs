import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makePrintEdits,pageLocalEdit,proposeLayoutEdits,readPrintEdits,storePrintEdits,StripHistory,historyPage} from './strip-edit.ts';
const key={area:'invented',grains_hash:'invented',split:0},piece={strip:key,sheet:1,origin_mm:[20,60],scale:.5,rotation_deg:17.5};
const plan={params:{planner_version:3},um_per_mm:8,sheet_bodies:[{body_rect_mm:[8,20,200,260]},{body_rect_mm:[8,20,200,260]}],strips:[{key,area:'invented',sample:'Invented',sheet:0,origin_mm:[20,60],size_mm:[30,30],bands:[]}]};
test('ARR1: only new actions opt in; old v2/v3 prefixes, coalesced history and destination hints retain markers',async()=>{
 const old=[{op:'arrange'},{op:'transform',pieces:[piece]},{op:'auto_arrange',strips:[key]}],before=JSON.stringify(old),action={op:'transform',pieces:[piece]};
 const candidate=await proposeLayoutEdits(plan,old,[action],async edits=>({dropped:[],edits}));
 assert.deepEqual(candidate.edits.slice(0,3),old);assert.equal(candidate.edits[3].op,'transform_page');assert.equal(JSON.stringify(old),before);assert.equal(action.op,'transform');
 for(const modern of [false,true]){
  const saved=JSON.parse(JSON.stringify(makePrintEdits(plan,candidate.edits,plan,[],modern)));assert.equal(saved.version,modern?3:2);assert.deepEqual(readPrintEdits(saved),saved);assert.equal(JSON.stringify(saved.edits.slice(0,3)),before);
  const app={project:{print_sheets:makePrintEdits(plan,old,plan,[],modern)},readOnly:false,dirty:false};
  storePrintEdits(app,plan,candidate.edits,plan,true);assert.equal(app.project.print_sheets.version,saved.version,'entering Edit layout does not upgrade the historical prefix');
 }
 const history=new StripHistory();history.load(old);history.push(candidate.edits.at(-1));history.push(pageLocalEdit(plan,{...action,pieces:[{...piece,origin_mm:[21,60]}]}));
 history.undo();assert.equal(history.edits.at(-1).op,'transform_page');history.undo();assert.deepEqual(history.edits,old);history.redo();history.redo();assert.equal(historyPage(plan,history.edits,0),1);
 assert.equal(pageLocalEdit({...plan,params:{planner_version:0}},action),action);
 assert.equal(pageLocalEdit(plan,{op:'auto_arrange',strips:[key]}).op,'auto_arrange_page');
});
