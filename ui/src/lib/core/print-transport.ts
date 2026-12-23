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
