/** One running value and one replaceable successor. Every caller observes the
 * final value; discarded slider ticks never enter the worker's FIFO. */
export class LatestPrintValue<T> {
  private pending: {value:T;resolve:(()=>void)[];reject:((e:unknown)=>void)[]} | null=null;
  private running=false;
  private apply:(value:T)=>Promise<void>;
  private onpending:(pending:boolean)=>void;
  constructor(apply:(value:T)=>Promise<void>, onpending:(pending:boolean)=>void=()=>{}) {this.apply=apply;this.onpending=onpending;}
  set(value:T):Promise<void> {
    return new Promise((resolve,reject)=>{
      if(this.pending){this.pending.value=value;this.pending.resolve.push(resolve);this.pending.reject.push(reject);}
      else this.pending={value,resolve:[resolve],reject:[reject]};
      if(!this.running){this.running=true;this.onpending(true);queueMicrotask(()=>void this.drain());}
    });
  }
  private async drain() {
    while(this.pending){
      const next=this.pending;this.pending=null;
      try {await this.apply(next.value);next.resolve.forEach(resolve=>resolve());}
      catch(error){next.reject.forEach(reject=>reject(error));}
    }
    this.running=false;
    this.onpending(false);
  }
}
