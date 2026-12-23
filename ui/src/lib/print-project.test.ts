import {it,expect} from 'vitest';
import {printProject} from './print-project';
import type {Project} from './core/types';
it('omits saved polygons before snapshot but retains every engine UI input and unrelated setting',()=>{
  const project={grainatlas_ui:{grains:{invented:[{polygon_um:Array(10000).fill([1,2])}]},spots:[],labels:['kept'],tone:{invented:{gamma:1}}}} as unknown as Project;
  const before=JSON.stringify(project),labels={size_mm:2,pins:{}};
  const output=printProject(project,[],labels);
  expect('grains' in output.grainatlas_ui).toBe(false);
  expect(output.grainatlas_ui).toEqual({spots:[],labels:['kept'],tone:{invented:{gamma:1}},print_label_pins:{},print_label_size_mm:2});
  expect(JSON.stringify(project)).toBe(before);expect(JSON.stringify(output).length).toBeLessThan(before.length/100);
});
