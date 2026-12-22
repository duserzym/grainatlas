import assert from 'node:assert/strict';
import test from 'node:test';
import '../../../scripts/perf/store-loader.mjs';
import { syncFixture } from '../../../scripts/perf/sync-fixture.ts';
import { emptyItems, patchItems } from './page-items/model.ts';
import { projectChanges } from './stored-copy.ts';
import { applyPrintRecipe, keepProjectPrint, projectPrintRecipe } from './project-print.ts';
const {current}=await import('./store.svelte.ts');
const json=v=>JSON.parse(JSON.stringify(v));
test('page items share layout/registered-element undo, retain opaque versions, and mark no registered values',()=>{
 const app=current(),project=syncFixture();app.loadingProject=true;app.project=project;app.adopt(project);app.clearHistory();app.viewMode=false;app.persist=()=>{};
 const registered=json({grains:app.grains,spots:app.spots,labels:app.labels});
 const first=patchItems(emptyItems(),['title'],{runs:[{text:'Cover'}]},'area:0','sheet');
 app.checkpoint();app.project.print_items=first;app.dirty=true;
 app.checkpoint();app.project.print_sheets={version:3,edits:[{op:'rerun'}]};
 app.checkpoint();app.project.print_items={version:99,future:['keep',1]};
 app.undo();assert.deepEqual(json(app.project.print_items),first);assert.equal(app.project.print_sheets.version,3);
 app.undo();assert.equal(app.project.print_sheets,undefined);assert.deepEqual(json(app.project.print_items),first);
 app.undo();assert.equal(app.project.print_items,undefined);
 app.redo();app.redo();app.redo();assert.deepEqual(json(app.project.print_items),{version:99,future:['keep',1]});
 assert.deepEqual(json({grains:app.grains,spots:app.spots,labels:app.labels}),registered);
 assert.deepEqual(json(projectChanges(app.project).print_items),{version:99,future:['keep',1]});
});
test('save recipes, refreshes and explicit reset retain print_items without touching registered records',()=>{
 for(const value of [emptyItems(),{version:99,opaque:{positions:[1,2,3]}},null]){
  const project={uuid:'synthetic',print_items:value},recipe=projectPrintRecipe(project);
  assert.deepEqual(recipe.print_items,value);
  const incoming={uuid:'synthetic',grainatlas_ui:{grains:{a:[{id:'registered'}]}}};const rows=incoming.grainatlas_ui;
  applyPrintRecipe(incoming,recipe,true);assert.deepEqual(incoming.print_items,value);assert.equal(incoming.grainatlas_ui,rows);
  const refreshed={};keepProjectPrint(refreshed,incoming);assert.deepEqual(refreshed.print_items,value);
  assert.deepEqual(projectPrintRecipe({uuid:'synthetic'},recipe),{print_items_reset:true});
  applyPrintRecipe(incoming,{print_items_reset:true},true);assert.equal(Object.hasOwn(incoming,'print_items'),false);
 }
});

test('old recipe envelopes never erase unknown page-item versions',()=>{
 const future={version:99,opaque:['keep']};const project={uuid:'synthetic',print_items:future};
 applyPrintRecipe(project,{},true);assert.equal(project.print_items,future);
 applyPrintRecipe(project,{print_sheets:{version:1}},true);assert.equal(project.print_items,future);
});
