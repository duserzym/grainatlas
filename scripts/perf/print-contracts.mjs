// Re-render every captured invented saved plan, then compare full contracts
// and decompressed PDF operators with the existing 0.1.25 evidence.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {decodeGray} from './print-browser-fixture.mjs';
const [pkg,out,baseline]=process.argv.slice(2),w=await import(pathToFileURL(pkg+'/grainatlas.js'));
const old=await import(pathToFileURL(baseline+'/grainatlas.js'));old.initSync({module:readFileSync(baseline+'/grainatlas_bg.wasm')});
w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});mkdirSync(out,{recursive:true});
const record=JSON.parse(readFileSync('target/print-edit-bundle/project.json'));
const pixels=decodeGray(readFileSync('target/print-edit-bundle/source.png'));
const s=new w.Session('Invented contract');s.load_project(JSON.stringify(record));s.load_bundle_area('a',1600,2400,pixels);s.load_project(JSON.stringify(record));
const previous=new old.Session('Invented contract');previous.load_project(JSON.stringify(record));previous.load_bundle_area('a',1600,2400,pixels);previous.load_project(JSON.stringify(record));
const grains=JSON.stringify(record.grainatlas_ui.grains),results=[];
for(const [file,group] of [['legacy-contract-025.json','fixtures'],['templates-old.json','templates']]) {
 for(const [name,captured] of Object.entries(JSON.parse(readFileSync('target/print-perf/'+file))[group])) {
   const expected=JSON.parse(previous.print_plan_render(JSON.stringify(captured.plan),'',grains,'{}'));
   const actual=JSON.parse(s.print_plan_render(JSON.stringify(captured.plan),'',grains,'{}'));
   const fields=['plan','pages','registration','stats','ownership','audit','items','left_off','left_off_summary'];
   const checks=Object.fromEntries(fields.map(key=>[key,JSON.stringify(actual[key])===JSON.stringify(expected[key])]));
   const stem=`${group}-${name}`;writeFileSync(`${out}/${stem}.json`,JSON.stringify(actual));
   writeFileSync(`${out}/${stem}.pdf`,w.pdf_from_svgs(JSON.stringify(actual.pages)));
   writeFileSync(`${out}/${stem}-expected.pdf`,old.pdf_from_svgs(JSON.stringify(expected.pages)));
   results.push({name,group,checks,page_sha256:actual.pages.map(page=>createHash('sha256').update(page).digest('hex'))});
 }
}
writeFileSync(out+'/contracts.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));s.free();previous.free();
if(results.some(r=>Object.values(r.checks).includes(false)))process.exitCode=1;
