import {WorkerGrains,ImmutableGrainJson} from './transport';
import {WorkerPrintInputs,WorkerPrintResults,PrintRequestJson} from './print-transport';
const grains=new WorkerGrains(),plans=new WorkerPrintInputs(),json=new ImmutableGrainJson(),results=new WorkerPrintResults(),requests=new PrintRequestJson();
// Raw native replies and request JSON both stay off the UI thread.
self.onmessage = (event: MessageEvent) => {
  const data=event.data;
  try {
    const args=data.encode ? plans.receive('printPlanRender',grains.receive('printPlanRender',data.args,data.grainKeys,data.grainOutlines),data.printReuse) as Record<string,unknown> : null;
    const value=args ? Object.fromEntries(Object.entries(args).map(([key,value])=>[key,key==='grains'?json.map(value as Record<string,unknown>):key==='plan'?requests.plan(value):key==='edits'?requests.recipe(value):JSON.stringify(value)])) : JSON.parse(new TextDecoder().decode(data.body));
    postMessage({ id:data.id,value:args?value:results.prepare(value) });
  } catch (error) {
    results.clear();
    postMessage({ id:data.id,error:String(error) });
  }
};
export {};
