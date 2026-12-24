import {isPrintEditSnapshot} from './print-edit-snapshot.ts';
/** Immutable plan branches stay in the worker between replays. Each path retains
 * only its previous value; post failure must not advance the sender. Key order
 * survives placeholders, including the complete saved base plan. */
const paths=['plan.strips','plan.targets','plan.sheet_bodies','plan.edit_base','plan.unplaced','plan.item_context','edits.base_plan'];
type RecordValue=Record<string,any>;
export class PrintInputTransport {
  private previous=new Map<string,Map<string,unknown>>();
  prepare(op:string,input:unknown) {
    if(op!=='printPlanRender')return {args:input,reuse:undefined,commit(){}};
    const args={...input as RecordValue},previous=this.previous.get(op),next=new Map<string,unknown>(),reuse:string[]=[];
    for(const path of paths) {
      const [parent,key]=path.split('.'),record=args[parent];
      if(!record || Array.isArray(record) || !Object.hasOwn(record,key))continue;
      const value=record[key];
      next.set(path,value);
      if(value && typeof value==='object' && previous?.get(path)===value) {
        if(args[parent]===record)args[parent]={...record};
        args[parent][key]=null;reuse.push(path);
      }
    }
    const list=args.edits?.edits;
    if(Array.isArray(list)) {
      const old=previous?.get('edits.edits') as unknown[]|undefined;
      let prefix=0;while(old && prefix<old.length && prefix<list.length && old[prefix]===list[prefix] && isPrintEditSnapshot(list[prefix]))prefix++;
      next.set('edits.edits',list.slice());
      if(prefix) {args.edits={...args.edits,edits:list.slice(prefix)};reuse.push(`edits.edits:${prefix}`);}
    }
    return {args,reuse,commit:()=>{this.previous.set(op,next);}};
  }
  clear(){this.previous.clear();}
}
export class WorkerPrintInputs {
  private previous=new Map<string,Map<string,unknown>>();
  receive<T>(op:string,input:T,reuse?:string[]):T {
    if(op!=='printPlanRender')return input;
    const args=input as RecordValue,previous=this.previous.get(op),next=new Map<string,unknown>();
    for(const path of paths) {
      const [parent,key]=path.split('.'),record=args[parent];
      if(!record || Array.isArray(record) || !Object.hasOwn(record,key))continue;
      if(reuse?.includes(path)) {
        if(!previous?.has(path))throw new Error(`Missing print transport predecessor: ${path}`);
        record[key]=previous.get(path);
      }
      next.set(path,record[key]);
    }
    if(Array.isArray(args.edits?.edits)) {
      const marker=reuse?.find(path=>path.startsWith('edits.edits:'));
      if(marker) {
        const count=Number(marker.slice('edits.edits:'.length)),old=previous?.get('edits.edits') as unknown[]|undefined;
        if(!Number.isSafeInteger(count) || count<1 || !old || count>old.length)throw new Error('Missing print edit prefix predecessor');
        args.edits.edits=[...old.slice(0,count),...args.edits.edits];
      }
      next.set('edits.edits',args.edits.edits);
    }
    this.previous.set(op,next);return input;
  }
}

/** Compare engine output off the UI thread. Repeated edit bases cross back only
 * once; the receiver restores the exact original object and JSON property order. */
export class WorkerPrintResults {
  private text:string|undefined;
  clear(){this.text=undefined;}
  prepare<T>(value:T):T {
    const result=value as RecordValue|null,plan=result?.plan;
    if(!plan || typeof plan!=='object' || !Array.isArray(result?.pages))return value;
    if(!plan.edit_base){this.text=undefined;return value;}
    const text=JSON.stringify(plan.edit_base),same=this.text===text;this.text=text;
    return same ? {...result,plan:{...plan,edit_base:null},print_base_reuse:true} as T : value;
  }
}
export class PrintResults {
  private base:unknown;
  receive<T>(value:T):T {
    const result=value as RecordValue|null,plan=result?.plan;
    if(!plan || typeof plan!=='object' || !Array.isArray(result?.pages))return value;
    if(result!.print_base_reuse) {
      if(!this.base)throw new Error('Missing print result predecessor; make sheets again');
      const {print_base_reuse:_,...rest}=result!;
      return {...rest,plan:{...plan,edit_base:this.base}} as T;
    }
    this.base=plan.edit_base;return value;
  }
  clear(){this.base=undefined;}
}

/** Request-only JSON fragments, keyed by exact retained worker object identity.
 * The transport creates new objects for changed content, including undo branches.
 * No hashes and no traversal/encoding of retained edit contents on append. */
export class PrintRequestJson {
  private edits=new WeakMap<object,string>();
  private plans=new WeakMap<object,string>();
  private branches=new WeakMap<object,string>();
  work={edits:0,plans:0};
  private cached(value:unknown,cache:WeakMap<object,string>):string {
    if(!value || typeof value!=='object')return JSON.stringify(value);
    let text=cache.get(value);if(text===undefined){text=JSON.stringify(value);cache.set(value,text);}return text;
  }
  plan(value:any):string {
    if(!value || typeof value!=='object')return JSON.stringify(value);
    const previous=this.plans.get(value);if(previous!==undefined)return previous;
    this.work.plans++;
    const text='{'+Object.entries(value).filter(([,v])=>v!==undefined).map(([k,v])=>JSON.stringify(k)+':'+this.cached(v,this.branches)).join(',')+'}';
    this.plans.set(value,text);return text;
  }
  recipe(value:any):string {
    const list=(entries:any[])=>'['+entries.map(edit=>{
      if(!this.edits.has(edit)){this.work.edits++;this.edits.set(edit,JSON.stringify(edit));}
      return this.edits.get(edit);
    }).join(',')+']';
    if(Array.isArray(value))return list(value);
    if(!value || typeof value!=='object')return JSON.stringify(value);
    return '{'+Object.entries(value).filter(([,v])=>v!==undefined).map(([k,v])=>JSON.stringify(k)+':'+(k==='edits'?list(v as any[]):k==='base_plan'?this.plan(v):JSON.stringify(v))).join(',')+'}';
  }
}
