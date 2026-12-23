/** Work counters and User Timing spans for the UI side of print opening.
 * No source records, paths or identifiers are recorded. */
export const printUiWork = {openings:0, projectEncodes:0, projectCharacters:0, plans:0, installedPages:0};
let serial=0;
export class PrintTiming {
  private key:string;
  private previous:string;
  constructor() {
    printUiWork.openings++;
    this.key=`print-ui:${++serial}`;this.previous=this.key;
    performance.mark(this.previous);
  }
  step(name:string) {
    const next=`${this.key}:${name}`;
    performance.mark(next);
    performance.measure(`print-ui:${name}`,this.previous,next);
    performance.clearMarks(this.previous);this.previous=next;
  }
  finish() {this.step('installed');performance.clearMarks(this.previous);}
}
