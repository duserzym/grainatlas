/** Admit one engine call at a time. Idle calls yield a task before admission,
 * so foreground input overtakes queued work rather than a worker mailbox. */
export class CoreWorkQueue {
  private active=false;
  private foreground:(()=>void)[]=[];
  private background:(()=>void)[]=[];
  private timer:ReturnType<typeof setTimeout>|undefined;
  run<T>(work:()=>Promise<T>,idle=false):Promise<T> {
    return new Promise<T>((resolve,reject)=>{
      const start=()=>{
        this.active=true;
        void Promise.resolve().then(work).then(resolve,reject).finally(()=>{this.active=false;this.pump();});
      };
      (idle?this.background:this.foreground).push(start);this.pump();
    });
  }
  private pump() {
    if(this.active)return;
    if(this.foreground.length){clearTimeout(this.timer);this.timer=undefined;this.foreground.shift()!();return;}
    if(this.background.length && this.timer===undefined)this.timer=setTimeout(()=>{
      this.timer=undefined;
      if(!this.active)(this.foreground.shift() ?? this.background.shift())?.();
    },0);
  }
}
