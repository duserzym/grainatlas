// Offline geometry-only calibration against the starting wasm. Invented input.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [pkg,input,out]=process.argv.slice(2),w=await import(pathToFileURL(pkg+'/grainatlas.js'));
w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const source=JSON.parse(readFileSync(input+'/input.json'));
const results=[];
for(const vertices of [32,48,64,96]) {
 const v=structuredClone(source);
 for(const gs of Object.values(v.project.grainatlas_ui.grains))for(const g of gs) {
   const old=g.polygon_um;g.polygon_um=Array.from({length:vertices},(_,i)=>old[Math.floor(i*old.length/vertices)]);
 }
 const s=new w.Session('Invented');s.load_project(JSON.stringify(v.project));
 for(let a=0;a<6;a++)s.load_bundle_area(`a${a}`,...v.sizes[a],readFileSync(`${input}/a${a}.raw`));
 s.load_project(JSON.stringify(v.project));
 for(let a=0;a<6;a++){s.set_grains(`a${a}`,JSON.stringify(v.project.grainatlas_ui.grains[`a${a}`]));s.retone(`a${a}`,JSON.stringify(v.project.grainatlas_ui.tone[`a${a}`]));}
 const gs=JSON.stringify(v.project.grainatlas_ui.grains),tone=JSON.stringify(v.project.grainatlas_ui.tone);
 const start=performance.now(),r=JSON.parse(s.print_sheets_open(JSON.stringify(v.params),gs,tone,'')),open=performance.now()-start;
 const labels=performance.now();s.print_task(r.job_id,'screen',0);
 results.push({vertices,pages:r.pages.length,opening_ms:open,labels_ms:performance.now()-labels});s.free();
 if(vertices===48){mkdirSync(out,{recursive:true});writeFileSync(out+'/input.json',JSON.stringify(v));}
}
console.log(JSON.stringify(results));mkdirSync(out,{recursive:true});writeFileSync(out+'/calibration.json',JSON.stringify(results,null,2));
