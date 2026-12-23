import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const source=readFileSync(new URL('../../e2e/support/perf.ts',import.meta.url),'utf8');
const start=source.indexOf('  const cdp = await'),end=source.indexOf('  return { project, atlas, ui, requests, unexpected };',start);
const handler=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
const protocol='cdpSession.send: Protocol error (Fetch.fulfillRequest): Invalid InterceptionId.';
async function serve({aborted,tile=true,message=protocol}) {
 const listeners={},commands=[],unexpected=[],requests=[];
 const cdp={on:(name,fn)=>listeners[name]=fn,send:async(name,args)=>{
   commands.push(name);
   if(name==='Fetch.fulfillRequest') {
     if(aborted)listeners['Network.loadingFailed']?.({requestId:'network',canceled:true,errorText:'net::ERR_ABORTED'});
     throw Error(message);
   }
 }};
 const page={context:()=>({newCDPSession:async()=>cdp})};
 const relative=tile?'pyramid/a/0/0_0.webp':'project.json',server='https://invented.invalid',projectId='invented';
 const run=new Function('page','server','projectId','files','unexpected','requests','mockSessionRead',`return (async()=>{const latencyMs=0;${handler}})();`);
 await run(page,server,projectId,new Map([[relative,Buffer.from('invented')]]),unexpected,requests,()=>undefined);
 await listeners['Fetch.requestPaused']({networkId:'network',requestId:'intercept',request:{method:'GET',url:`${server}/atlas/projects/${projectId}/${relative}`}});
 return {unexpected,requests,commands};
}
test('the real mock image server ignores exactly a tile fulfill whose page request was aborted',async()=>{
 const result=await serve({aborted:true});assert.deepEqual(result.unexpected,[]);
 assert.equal(result.requests[0].served,false,'an aborted request was not served');
});
test('the real mock keeps non-abort, non-image and other protocol errors fatal',async()=>{
 for(const options of [{aborted:false},{aborted:true,tile:false},{aborted:true,message:'Unexpected protocol failure'}]) {
   const result=await serve(options);assert.equal(result.unexpected.length,1);assert.match(result.unexpected[0],/Error/);
 }
});
