/** Admit one engine call at a time. Idle calls yield a task before admission,
 * so foreground input overtakes queued work rather than a worker mailbox. */
export class CoreWorkQueue {
  private active=false;
  private reservations=0;
  /** Keep idle calls out of gaps spent fetching/decoding the foreground page. */
  reserveForeground() {
    this.reservations++;clearTimeout(this.timer);this.timer=undefined;
    let released=false;
    return ()=>{if(released)return;released=true;this.reservations--;this.pump();};
  }
  private admitted=new Map<string,number>();
  /** A full area explicitly required by the visible page must still progress. */
  allowDependency(key:string) {
    this.admitted.set(key,(this.admitted.get(key) ?? 0)+1);
    const required=this.background.filter(entry=>entry.key===key);
    this.background=this.background.filter(entry=>entry.key!==key);this.foreground.push(...required);this.pump();
    let closed=false;return ()=>{if(closed)return;closed=true;const n=this.admitted.get(key)!-1;if(n)this.admitted.set(key,n);else this.admitted.delete(key);};
  }
  private foreground:{start:()=>void;key?:string}[]=[];
  private background:{start:()=>void;key?:string}[]=[];
  private timer:ReturnType<typeof setTimeout>|undefined;
  run<T>(work:()=>Promise<T>,idle=false,key?:string,signal?:AbortSignal):Promise<T> {
    return new Promise<T>((resolve,reject)=>{
      const abort=()=>{
        this.foreground=this.foreground.filter(v=>v!==entry);
        this.background=this.background.filter(v=>v!==entry);
        reject(new DOMException('Print work cancelled','AbortError'));this.pump();
      };
      const start=()=>{
        signal?.removeEventListener('abort',abort);
        if(signal?.aborted){abort();return;}
        this.active=true;
        void Promise.resolve().then(work).then(value=>{
          if(signal?.aborted)reject(new DOMException('Print work cancelled','AbortError'));else resolve(value);
        },error=>reject(signal?.aborted?new DOMException('Print work cancelled','AbortError'):error)).finally(()=>{this.active=false;this.pump();});
      };
      const entry={start,key};
      if(signal?.aborted){abort();return;}
      signal?.addEventListener('abort',abort,{once:true});
      (idle && !(key && this.admitted.has(key))?this.background:this.foreground).push(entry);this.pump();
    });
  }
  private pump() {
    if(this.active)return;
    if(this.foreground.length){clearTimeout(this.timer);this.timer=undefined;this.foreground.shift()!.start();return;}
    if(!this.reservations && this.background.length && this.timer===undefined)this.timer=setTimeout(()=>{
      this.timer=undefined;
      if(!this.active)(this.foreground.shift() ?? this.background.shift())?.start();
    },0);
  }
}
