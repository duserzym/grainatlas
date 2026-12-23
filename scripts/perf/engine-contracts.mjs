// Complete original APIs on small invented pixels, main and current wasm.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {decodeGray} from './print-browser-fixture.mjs';
const [before,after,out]=process.argv.slice(2),a=await import(pathToFileURL(before+'/grainatlas.js')),b=await import(pathToFileURL(after+'/grainatlas.js'));
for(const [w,pkg] of [[a,before],[b,after]])w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const project=JSON.parse(readFileSync('target/print-edit-bundle/project.json')),pixels=decodeGray(readFileSync('target/print-edit-bundle/source.png'));
const sessions=[a,b].map(w=>{const s=new w.Session('Invented equality');s.load_project(JSON.stringify(project));s.load_bundle_area('a',1600,2400,pixels);s.load_project(JSON.stringify(project));return s;});
const grains=JSON.stringify(project.grainatlas_ui.grains),records=[];mkdirSync(out,{recursive:true});
for(const template of ['strip','header','side','corner','bottom','legacy']){
 const p=JSON.stringify(template==='legacy'?{planner_version:0,um_per_mm:3}:{planner_version:3,template,um_per_mm:3,spots:'placed',grain_labels:false,print_items:{version:1,template}});
 const values=sessions.map(s=>JSON.parse(s.print_sheets(p,grains,'{}')));
 assert.deepEqual(values[1],values[0],template+' complete original contract');
 const pdfs=[a,b].map((w,i)=>w.pdf_from_svgs(JSON.stringify(values[i].pages)));
 assert.deepEqual(pdfs[1],pdfs[0],template+' exact PDF bytes');
 const base=JSON.stringify(values[0].plan),key=values[0].plan.strips[0].key;
 const edits=JSON.stringify([{op:'label',strip:key,text:'Invented equality'},{op:'hide',strip:key},{op:'show',strip:key}]);
 const edited=sessions.map(s=>JSON.parse(s.print_plan_render(base,edits,grains,'{}')));
 assert.deepEqual(edited[1],edited[0],template+' complete edited contract');
 records.push({template,pages:values[0].pages.length,complete_equal:true,edited_equal:true,pdf_bytes_equal:true,pdf_sha256:createHash('sha256').update(pdfs[1]).digest('hex')});
}
for(const s of sessions)s.free();writeFileSync(out+'/contracts.json',JSON.stringify(records,null,2));console.log(JSON.stringify(records));
