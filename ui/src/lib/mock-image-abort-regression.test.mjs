import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {EventEmitter} from 'node:events';
import '../../../scripts/perf/store-loader.mjs';
const {TileCancellation}=await import('../../e2e/support/tile-cancellation.ts');
const source=readFileSync(new URL('../../e2e/support/perf.ts',import.meta.url),'utf8');
const start=source.indexOf('  const cdp = await'),end=source.indexOf('  return { project, atlas, ui, requests, unexpected };',start);
const handler=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
const protocol='cdpSession.send: Protocol error (Fetch.fulfillRequest): Invalid InterceptionId.';
async function serve({aborted,tile=true,message=protocol,proof="network",delay=0,networkId="network",wrongRequest=false}) {
 const listeners={},commands=[],unexpected=[],requests=[];
 const cdp={on:(name,fn)=>listeners[name]=fn,send:async(name,args)=>{
   commands.push(name);
   if(name==='Fetch.fulfillRequest') {
     if(aborted)setTimeout(()=>{
       if(proof==='network')listeners['Network.loadingFailed']?.({requestId:wrongRequest?'another':'network',canceled:true,errorText:'net::ERR_ABORTED'});
       if(proof==='page')page.emit('requestfailed',wrongRequest?other:request);
       if(proof==='document')listeners['Network.requestWillBeSent']?.({requestId:'next-document',frameId:'frame',loaderId:'new-document',type:'Document'});
     },delay);
     throw Error(message);
   }
 }};
 const page=new EventEmitter();page.context=()=>({newCDPSession:async()=>cdp});
 const relative=tile?'pyramid/a/0/0_0.webp':'project.json',server='https://invented.invalid',projectId='invented';
 const url=`${server}/atlas/projects/${projectId}/${relative}`;
 const request={url:()=>url,method:()=>"GET",failure:()=>({errorText:'net::ERR_ABORTED'})},other={url:()=>url,method:()=>"GET",failure:()=>({errorText:'net::ERR_ABORTED'})};
 const run=new Function('TileCancellation','page','server','projectId','files','unexpected','requests','mockSessionRead',`return (async()=>{const latencyMs=0;${handler}})();`);
 await run(TileCancellation,page,server,projectId,new Map([[relative,Buffer.from('invented')]]),unexpected,requests,()=>undefined);
 listeners['Network.requestWillBeSent']?.({requestId:'document',frameId:'frame',loaderId:'old-document',type:'Document'});
 if(networkId)listeners['Network.requestWillBeSent']?.({requestId:networkId,frameId:'frame',loaderId:'old-document',type:'Image'});
 page.emit('request',request);
 await listeners['Fetch.requestPaused']({networkId,frameId:'frame',requestId:'intercept',request:{method:'GET',url}});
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

test('tile cancellation can arrive many turns after fulfillment rejects',async()=>{
 for(const proof of ['network','page','document']) {
   const result=await serve({aborted:true,proof,delay:75});assert.deepEqual(result.unexpected,[],proof);
 }
});
test('a tile aborted before a network id exists needs its matching browser request or document',async()=>{
 for(const proof of ['page','document']) {
   const result=await serve({aborted:true,proof,delay:25,networkId:null});assert.deepEqual(result.unexpected,[],proof);
 }
});
test('wrong-request aborts remain errors after the full evidence window',async()=>{
 for(const proof of ['network','page']) {
   const start=performance.now(),result=await serve({aborted:true,proof,wrongRequest:true,delay:20});
   assert.equal(result.unexpected.length,1,proof);assert.ok(performance.now()-start>=990);
 }
});
