import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {compileModule} from 'svelte/compiler';
import ts from 'typescript';
import {effect_root,render_effect,flush} from 'svelte/internal/client';
import {screenPerformanceMount} from './screen-performance-fixture.ts';
const canvas=readFileSync(new URL('../screens/Canvas.svelte',import.meta.url),'utf8');
const declaration=name=>canvas.slice(canvas.indexOf(`  const ${name} =`)).split(';')[0]+';';
const source=`
import {areaImageEdits,imagePointVisible} from '${new URL('./image-edits.ts',import.meta.url).href}';
export function create(grains){
 const areaId='area-0';let project=$state({image_edits:{version:1,areas:{}}}),imageDraft=$state(null);
 const app={get project(){return project;}};
 ${declaration('imageEdits')}
 ${declaration('committedImageEdits')}
 ${declaration('cropExcluded')}
 return {preview(e){imageDraft=e;},commit(e){project.image_edits={version:1,areas:{[areaId]:e}};imageDraft=null;},get excluded(){return cropExcluded;}};
}`;
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const compiled=compileModule(js,{filename:'screen-image-preview.svelte.ts',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {create}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
test('500 mask previews never rescan grain centroids; commit and undo produce exact exclusion sets',()=>{
 const {grains}=screenPerformanceMount(),all=Object.values(grains).flat();let visits=0;
 for(const grain of all){const p=grain.centroid_um;Object.defineProperty(grain,'centroid_um',{get(){visits++;return p;}});}
 const model=create(all),observed=[];
 const stop=effect_root(()=>render_effect(()=>observed.push([...model.excluded])));
 try{
  assert.equal(visits,2200);visits=0;
  const edits={rotate_deg:0,flip_h:false,flip_v:false,masks:[{points_um:[[25,25],[150,25]],radius_um:20}]};
  for(let i=0;i<500;i++){model.preview({...edits,rotate_deg:i/10});flush();}
  assert.equal(visits,0);assert.equal(observed.length,1);
  model.commit(edits);flush();assert.equal(visits,2200);assert.equal(observed.length,2);
  const expected=all.filter(g=>{const [x,y]=g.centroid_um;return y===25&&x<=170;}).map(g=>g.id);
  assert.deepEqual(observed.at(-1),expected);
  model.commit({...edits,masks:[]});flush();assert.deepEqual(observed.at(-1),[]);
 }finally{stop();}
});
