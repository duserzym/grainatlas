import type {CDPSession, Page, Request} from '@playwright/test';

type Paused = {networkId?:string;frameId:string;request:{url:string;method:string}};
type Document = {frame:string;loader:string};
type Flight = {event:Paused;document?:Document;request?:Request;aborted:boolean;notify?:()=>void};

/** Cancellation evidence for one intercepted request, including CDP/Playwright
 * event reordering. A protocol rejection alone is never cancellation evidence. */
export class TileCancellation {
  private documents=new Map<string,string>();
  private requests=new Map<string,Document>();
  private browserRequests=new Set<Request>();
  private flights=new Set<Flight>();
  constructor(cdp:CDPSession,page:Page) {
    cdp.on('Network.requestWillBeSent',event=>{
      if(event.frameId && event.loaderId) {
        this.requests.set(event.requestId,{frame:event.frameId,loader:event.loaderId});
        if(event.type==='Document')this.documents.set(event.frameId,event.loaderId);
      }
      this.changed();
    });
    cdp.on('Network.loadingFailed',event=>{
      for(const flight of this.flights)if(flight.event.networkId===event.requestId && event.canceled)flight.aborted=true;
      this.changed();this.requests.delete(event.requestId);
    });
    cdp.on('Network.loadingFinished',event=>this.requests.delete(event.requestId));
    page.on('request',request=>{
      if(request.method()!=='GET')return;
      const flight=[...this.flights].find(f=>!f.request && f.event.request.url===request.url() && f.event.request.method===request.method());
      if(flight)flight.request=request;else this.browserRequests.add(request);
    });
    page.on('requestfinished',request=>this.browserRequests.delete(request));
    page.on('requestfailed',request=>{
      const flight=[...this.flights].find(f=>f.request===request);
      if(flight && request.failure()?.errorText==='net::ERR_ABORTED')flight.aborted=true;
      this.browserRequests.delete(request);this.changed();
    });
  }
  private changed() {
    for(const flight of this.flights) {
      flight.document ??= flight.event.networkId ? this.requests.get(flight.event.networkId) : undefined;
      const doc=flight.document,current=doc && this.documents.get(doc.frame);
      if(doc && current && current!==doc.loader)flight.aborted=true;
      if(flight.aborted)flight.notify?.();
    }
  }
  watch(event:Paused) {
    const request=[...this.browserRequests].find(r=>r.url()===event.request.url && r.method()===event.request.method);
    if(request)this.browserRequests.delete(request);
    const document=(event.networkId && this.requests.get(event.networkId)) || (this.documents.has(event.frameId) ? {frame:event.frameId,loader:this.documents.get(event.frameId)!} : undefined);
    const flight:Flight={event,request,document,aborted:false};this.flights.add(flight);this.changed();
    return {
      wait:()=>new Promise<boolean>(resolve=>{
        if(flight.aborted){resolve(true);return;}
        const timer=setTimeout(()=>{flight.notify=undefined;resolve(false);},1000);
        flight.notify=()=>{clearTimeout(timer);flight.notify=undefined;resolve(true);};
      }),
      release:()=>{this.flights.delete(flight);},
    };
  }
}
