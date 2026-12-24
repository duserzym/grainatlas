import type {PrintOracleInput,PrintOraclePage} from './print-oracle-engine';
/** Separate metadata-only engine. It cannot change the active job, draft,
 * recipe or decoded pictures. This module is absent from production builds. */
export function installPrintPageOracle(read:()=>PrintOracleInput){
 const worker=new Worker(new URL('./print-page-oracle.worker.ts',import.meta.url),{type:'module'});
 let id=0;
 const pending=new Map<number,{resolve:(page:PrintOraclePage)=>void;reject:(error:Error)=>void}>();
 const fail=(error:Error)=>{for(const task of pending.values())task.reject(error);pending.clear();};
 worker.onmessage=event=>{const task=pending.get(event.data.id);if(!task)return;pending.delete(event.data.id);if(event.data.error)task.reject(Error(event.data.error));else task.resolve(event.data.value);};
 worker.onerror=event=>fail(Error(event.message||'Page verification worker failed'));
 const verify=()=>new Promise<PrintOraclePage>((resolve,reject)=>{const request=++id;pending.set(request,{resolve,reject});try{worker.postMessage({id:request,input:read()});}catch(error){pending.delete(request);reject(error);}});
 const host=window as unknown as {__freshPrintPage?:typeof verify};host.__freshPrintPage=verify;
 return ()=>{if(host.__freshPrintPage===verify)delete host.__freshPrintPage;worker.terminate();fail(Error('Page verification closed'));};
}
