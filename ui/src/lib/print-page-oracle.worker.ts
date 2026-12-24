import init,* as wasm from './core/pkg/grainatlas.js';
import {freshPrintPage,type PrintOracleInput} from './print-oracle-engine';
const ready=init();
self.onmessage=async(event:MessageEvent<{id:number;input:PrintOracleInput}>)=>{
 const {id,input}=event.data;
 try{await ready;self.postMessage({id,value:freshPrintPage(wasm,input)});}
 catch(error){self.postMessage({id,error:String(error)});}
};
