import type {SheetResult,PrintEdits,StripEdit} from './types';
type JobCall<T>=(id:number,action:string,page:number)=>Promise<T>;
type Replay=(id:number)=>Promise<unknown>;
type Recipe={restore:(items?:unknown)=>Promise<SheetResult>;items?:unknown;screens:Map<number,Replay>;quality:Map<number,Replay>;pdf:Replay[]};

/** Recovery must carry local item updates through the saved replay envelope. */
export function restoredPrintItems<T extends PrintEdits|StripEdit[]|undefined>(edits:T,items:unknown):T {
  if(items===undefined || !edits || Array.isArray(edits))return edits;
  return {...edits,params:{...edits.params,print_items:items},...(edits.base_plan?{base_plan:{...edits.base_plan,params:{...edits.base_plan.params,print_items:items}}}:{})};
}

/** The displayed recipe survives disposable engine jobs and source reloads. */
export class PrintJobs {
  private recipes=new Map<number,Recipe>();
  private aliases=new Map<number,number>();
  private restoring=new Map<number,Promise<number>>();
  private accepted?:number;
  private accepting=new Set<number>();
  remember(result:SheetResult,restore:(items?:unknown)=>Promise<SheetResult>) {
    if(result.job_id){
      for(const id of this.recipes.keys())if(id!==this.accepted && !this.accepting.has(id) && !this.restoring.has(id)){this.recipes.delete(id);this.aliases.delete(id);}
      if(!this.restoring.has(result.job_id))this.recipes.set(result.job_id,{restore,screens:new Map(),quality:new Map(),pdf:[]});
    }
    return result;
  }
  async items<T>(data:unknown,run:()=>Promise<T>,accept:(job:number)=>Promise<Uint8Array>):Promise<T> {
    let value:T;
    try {value=await run();}
    catch(error) {
      if(this.accepted===undefined || !/no cached print plan/.test(String(error)))throw error;
      await accept(this.accepted);value=await run();
    }
    this.updateItems(data);return value;
  }
  updateItems(items:unknown) {if(this.accepted!==undefined){const recipe=this.recipes.get(this.accepted);if(recipe)recipe.items=items;}}
  id(job:number) {return this.aliases.get(job) ?? job;}
  async task<T>(job:number,action:string,call:JobCall<T>,page=0):Promise<T> {
    const accepting=action==='accept';
    if(accepting)this.accepting.add(job);
    try {
      const value=await this.run(job,action,call,page);
      if(accepting && this.recipes.has(job))this.accepted=job;
      return value;
    } finally {if(accepting)this.accepting.delete(job);}
  }
  private async run<T>(job:number,action:string,call:JobCall<T>,page:number):Promise<T> {
    if(action==='cancel') {
      const id=this.id(job);this.recipes.delete(job);this.aliases.delete(job);
      if(this.accepted===job)this.accepted=undefined;
      return call(id,action,page);
    }
    let value:T;
    try {value=await call(this.id(job),action,page);}
    catch(error) {
      const recipe=this.recipes.get(job);
      if(!recipe || !/print (?:job replaced|source changed)/.test(String(error)))throw error;
      let pending=this.restoring.get(job);
      if(!pending) {
        pending=Promise.resolve().then(async()=>{
          const restored=await recipe.restore(recipe.items);
          if(!restored.job_id || restored.dropped?.length){if(restored.job_id)await call(restored.job_id,'cancel',0);throw new Error('The displayed print layout could not be restored.');}
          const id=restored.job_id;
          if(this.recipes.get(job)!==recipe){await call(id,'cancel',0);throw new DOMException('Print layout closed','AbortError');}
          // Acceptance is explicit, and recovery does not publish a new UI plan.
          await call(id,'accept',0);
          for(const replay of [...recipe.screens.values(),...recipe.quality.values(),...recipe.pdf])await replay(id);
          if(this.recipes.get(job)!==recipe){await call(id,'cancel',0);throw new DOMException('Print layout closed','AbortError');}
          if(id!==job)this.recipes.delete(id);this.aliases.set(job,id);return id;
        }).finally(()=>this.restoring.delete(job));
        this.restoring.set(job,pending);
      }
      value=await call(await pending,action,page);
    }
    const recipe=this.recipes.get(job);
    if(recipe) {
      if(action==='screen') {recipe.screens.delete(page);recipe.screens.set(page,id=>call(id,action,page));if(recipe.screens.size>2)recipe.screens.delete(recipe.screens.keys().next().value!);}
      if(action==='quality')recipe.quality.set(page,id=>call(id,action,page));
      if(action==='pdf_begin')recipe.pdf=[];
      if(action==='pdf_begin' || action==='pdf_prepare' || action==='pdf_page')recipe.pdf.push(id=>call(id,action,page));
      if(action==='pdf_finish' || action==='pdf_abort')recipe.pdf=[];
    }
    return value;
  }
  lost(){for(const job of this.recipes.keys())this.aliases.set(job,0);}
  clear(){this.recipes.clear();this.aliases.clear();this.accepting.clear();this.accepted=undefined;}
}
