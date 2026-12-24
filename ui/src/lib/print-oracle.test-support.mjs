// Exercise the browser oracle in its own WASM instance, as the test build does.
// Its cold render can run alongside queued main-engine replies without warming
// that engine or sharing its allocator, jobs, caches or publication state.
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
if(!isMainThread){
 await import('../../../scripts/perf/store-loader.mjs');
 const {readFileSync}=await import('node:fs'),wasm=await import('./core/pkg/grainatlas.js');
 wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
 globalThis.self={postMessage:message=>parentPort.postMessage(message)};
 await import('./print-page-oracle.worker.ts');
 parentPort.on('message',({id,plan,page,edits,options={}})=>self.onmessage({data:{id,input:{...workerData,project:{...workerData.project,print_sheets:edits,print_items:options.design ?? plan.params.print_items,sample_metadata:options.details ?? workerData.project.sample_metadata},automaticPlan:plan,style:'sheets',page,...options}}}));
}
export function pageOracle(input,concurrency=1){
 const workers=Array.from({length:concurrency},()=>new Worker(new URL(import.meta.url),{workerData:input,execArgv:[]})),pending=new Map();let id=0;
 const fail=error=>{for(const task of pending.values())task.reject(error);pending.clear();};
 for(const worker of workers){
  worker.on('message',({id,value,error})=>{const task=pending.get(id);if(!task)return;pending.delete(id);if(error)task.reject(Error(error));else task.resolve(value);});
  worker.on('error',fail);worker.on('exit',code=>{if(pending.size)fail(Error(`Page oracle exited (${code})`));});
 }
 return {page(plan,page,edits,options){return new Promise((resolve,reject)=>{const request=++id;pending.set(request,{resolve,reject});workers[(request-1)%workers.length].postMessage({id:request,plan,page,edits,options});});},async close(){fail(Error('Page oracle closed'));await Promise.all(workers.map(worker=>worker.terminate()));}};
}
