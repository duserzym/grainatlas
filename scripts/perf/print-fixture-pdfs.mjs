// Offline comparison inputs: captured page-design SVGs, rendered by each revision.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [pkg,capture,out]=process.argv.slice(2),wasm=await import(pathToFileURL(pkg+'/grainatlas.js'));
wasm.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});mkdirSync(out,{recursive:true});
for(const [name,value] of Object.entries(JSON.parse(readFileSync(capture)).templates))writeFileSync(`${out}/${name}.pdf`,wasm.pdf_from_svgs(JSON.stringify(value.pages)));
