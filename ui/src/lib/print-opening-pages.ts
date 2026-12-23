/** Offscreen thumbnail slots have paper, never an empty URL or broken image. */
export const EMPTY_PRINT_THUMBNAIL='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 10"><rect width="16" height="10" fill="white"/></svg>');
/** Only materialise the visible sheet and its immediate thumbnail neighbours.
 * The page count is independent of work on the opening critical path. */
export function openingPages(total:number,current:number,radius=1):number[] {
  if(!Number.isInteger(total)||total<0||!Number.isInteger(current)||!Number.isInteger(radius)||radius<0)throw new Error('Invalid print page window');
  const result:number[]=[];
  if(current>=0 && current<total)result.push(current);
  for(let distance=1;distance<=radius;distance++)for(const i of [current-distance,current+distance])if(i>=0 && i<total)result.push(i);
  return result;
}
