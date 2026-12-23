/** Match the renderer's screen-only mini-map precision and omit empty label
 * containers. Output SVGs and item coordinates stay untouched. */
export function screenPageMarkup(svg:string):string {
  return svg.replace(/<g data-page-item="(?:grainlabels|spotnames)" aria-label=""><\/g>/g,'')
    .replace(/(<g\b[^>]*\bdata-page-item="map\.area\.[^"]*"[^>]*>)([\s\S]*?)(<\/g>)/g,(_all,start,body,end)=>
    start+body.replace(/<ellipse\b[^>]*\/>/g,(ellipse:string)=>ellipse.replace(/\b(cx|cy|rx|ry)="([-+\d.eE]+)"/g,(_attribute,key,value)=>{
      const number=Number(value);return `${key}="${Number.isFinite(number)?number.toFixed(3):value}"`;
    }))+end);
}
