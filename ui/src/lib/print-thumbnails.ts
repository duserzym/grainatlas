import {isCancellation} from './cancellation';
/** One small raster at a time. Newly visible pages jump ahead of idle pages;
 * an old generation may finish, but can never publish into the new one. */
export class PrintThumbnails {
  private queue: number[] = [];
  private done = new Set<number>();
  private visible = new Set<number>();
  private running = false;
  private closed = false;
  private total:number;
  private render:(index:number)=>Promise<string>;
  private publish:(index:number,url:string)=>void;
  private discard:(url:string)=>void;
  private failed:(index:number,error:unknown)=>void;
  private idle:()=>Promise<void>;
  constructor(total:number,render:(index:number)=>Promise<string>,publish:(index:number,url:string)=>void,
    discard:(url:string)=>void,failed:(index:number,error:unknown)=>void,idle:()=>Promise<void>) {
    this.total=total;this.render=render;this.publish=publish;this.discard=discard;this.failed=failed;this.idle=idle;
  }
  inView(indices: number[]) {
    if(this.closed)return;
    this.visible=new Set(indices.filter(i=>i>=0 && i<this.total));
    this.queue=[...this.visible,...this.queue.filter(i=>!this.visible.has(i))].filter(i=>!this.done.has(i));
    void this.pump();
  }
  start() {this.queue=[...this.queue,...Array.from({length:this.total},(_,i)=>i)].filter((i,n,a)=>!this.done.has(i)&&a.indexOf(i)===n);void this.pump();}
  close() {this.closed=true;this.queue=[];}
  private async pump() {
    if(this.running || this.closed)return;
    this.running=true;
    try {
      while(this.queue.length && !this.closed) {
        await this.idle();
        if(this.closed)return;
        const index=this.queue.shift()!;
        if(this.done.has(index))continue;
        try {
          const url=await this.render(index);
          if(this.closed){this.discard(url);return;}
          this.done.add(index);this.publish(index,url);
        } catch(error) {if(!this.closed && !isCancellation(error))this.failed(index,error);}
      }
    } finally {this.running=false;}
  }
}
