#!/usr/bin/env python3
"""Instrument build-only copies, never the supplied checkout. Offline only."""
import pathlib, shutil, re, sys
root=pathlib.Path(__file__).resolve().parents[2]
source=pathlib.Path(sys.argv[1]).resolve(); dest=root/'target/print-perf'/sys.argv[2]/'source'
dest.mkdir(parents=True,exist_ok=True)
for name in ['grainatlas-core','grainatlas-wasm']:
    shutil.copytree(source/'crates'/name,dest/'crates'/name,dirs_exist_ok=True)
manifest=(source/'Cargo.toml').read_text()
manifest=re.sub(r'members = .*', 'members = ["crates/grainatlas-core", "crates/grainatlas-wasm"]',manifest,count=1)
manifest=re.sub(r'default-members = .*','default-members = ["crates/grainatlas-core"]',manifest,count=1)
(dest/'Cargo.toml').write_text(manifest);shutil.copyfile(source/'Cargo.lock',dest/'Cargo.lock')
core=dest/'crates/grainatlas-core'
with (core/'Cargo.toml').open('a') as f:f.write('\n[target.\'cfg(target_arch = "wasm32")\'.dependencies.js-sys]\nversion="0.3"\n')
(core/'src/print_profile.rs').write_text('''
use std::cell::RefCell;
thread_local! {static DATA: RefCell<std::collections::BTreeMap<&'static str,(f64,u64)>>=RefCell::new(Default::default());static STACK:RefCell<Vec<f64>>=const {RefCell::new(Vec::new())};}
#[cfg(not(target_arch="wasm32"))] fn now()->f64 {static START:std::sync::OnceLock<std::time::Instant>=std::sync::OnceLock::new();START.get_or_init(std::time::Instant::now).elapsed().as_secs_f64()*1000.0}
#[cfg(target_arch="wasm32")] fn now()->f64 {js_sys::Date::now()}
pub struct Span(&'static str,f64);
impl Span {pub fn new(label:&'static str)->Self {STACK.with(|s|s.borrow_mut().push(0.0));Self(label,now())}}
impl Drop for Span {fn drop(&mut self) {let elapsed=now()-self.1;let child=STACK.with(|s|{let mut s=s.borrow_mut();let child=s.pop().unwrap();if let Some(parent)=s.last_mut(){*parent+=elapsed;}child});DATA.with(|d|{let mut d=d.borrow_mut();let v=d.entry(self.0).or_default();v.0+=elapsed-child;v.1+=1;});}}
pub fn report()->String {DATA.with(|d|serde_json::to_string(&*d.borrow()).unwrap())}
''')
with (core/'src/lib.rs').open('a') as f:f.write('\npub mod print_profile;\n')
# Exclusive times (child spans excluded). Native child rayon threads are noted separately.
entries={
 'project/session.rs': [('load_project','load_project'),('load_bundle_area','image_load'),('retone','image_style_clahe')],
 'ownership.rs':[('assign','ownership')],
 'layout/sheets.rs':[('plan_sheets_controlled','planner'),('render_plan_mode','svg_assembly'),('band_pixels','band_crops'),('band_png','encoding')],
 'layout/sheets/automatic.rs':[('fit','packing_fit'),('scale_partition','scale_search'),('balanced_partition','balance_search'),('partitions','band_context_search'),('crop','planner_crop')],
 'layout/sheets/items.rs':[('page','page_items'),('prepare_spots','spot_labels')],
 'layout/labels.rs':[('place_background','label_placement')],
 'image.rs':[('encode_png_display_gray','png_encode')],
 'project/session/sheets.rs':[('render_sheets','session_json_validation'),('image_style','style_fingerprint')],
}
for path, funcs in entries.items():
 p=core/'src'/path
 if not p.exists():continue
 text=p.read_text()
 for fn,label in funcs:
  match=re.search(r'\bfn '+fn+r'(?:\s*<[^\n]*?>)?\s*\(',text)
  if not match and fn in ['plan_sheets_controlled','render_plan_mode']:
   fn={'plan_sheets_controlled':'plan_sheets','render_plan_mode':'render_plan_with_images'}[fn];match=re.search(r'\bfn '+fn+r'\s*\(',text)
  if not match:continue
  at=text.index('{',match.end())+1
  text=text[:at]+f'\nlet _profile=crate::print_profile::Span::new("{label}");\n'+text[at:]
 p.write_text(text)
wasm=dest/'crates/grainatlas-wasm/src/lib.rs'
with wasm.open('a') as f:f.write('\n#[wasm_bindgen]\npub fn print_profile_report()->String {grainatlas_core::print_profile::report()}\n')
(core/'examples/print_measure.rs').write_text('''
use grainatlas_core::project::session::Session;
use serde_json::{Value,json};
use std::time::Instant;
fn main(){let args:Vec<_>=std::env::args().collect();let input=&args[1];let out=&args[2];std::fs::create_dir_all(out).unwrap();let v:Value=serde_json::from_str(&std::fs::read_to_string(format!("{input}/input.json")).unwrap()).unwrap();let mut s=Session::new("Invented");let project=v["project"].to_string();s.load_project(&project).unwrap();for (a,size) in v["sizes"].as_array().unwrap().iter().enumerate(){let px=std::fs::read(format!("{input}/a{a}.raw")).unwrap();s.load_bundle_area(&format!("a{a}"),size[0].as_u64().unwrap() as usize,size[1].as_u64().unwrap() as usize,px).unwrap();}s.load_project(&project).unwrap();for a in 0..6{let id=format!("a{a}");s.set_grains(&id,&v["project"]["grainatlas_ui"]["grains"][&id].to_string()).unwrap();s.retone(&id,&v["project"]["grainatlas_ui"]["tone"][&id].to_string()).unwrap();}let start=Instant::now();let r=s.print_sheets_preview(&v["params"].to_string(),&v["project"]["grainatlas_ui"]["grains"].to_string(),&v["project"]["grainatlas_ui"]["tone"].to_string(),"").unwrap();let preview_ms=start.elapsed().as_secs_f64()*1000.0;let r:Value=serde_json::from_str(&r).unwrap();let id=r["job_id"].as_u64().unwrap() as usize;let pages=r["pages"].as_array().unwrap().len();let screen=Instant::now();let mut low_ms=0.0;let mut sharp_ms=0.0;let mut labels_ms=0.0;if r["pages"][0].as_str().unwrap().contains("grainatlas-band:"){let page=r["pages"][0].as_str().unwrap();let mut bands=std::collections::BTreeSet::new();for part in page.split("grainatlas-band:").skip(1){bands.insert(part.chars().take_while(char::is_ascii_digit).collect::<String>().parse::<usize>().unwrap());}for action in ["preview","sharp"] {let start=Instant::now();for band in &bands {s.print_task(id,action,*band).unwrap();}let ms=start.elapsed().as_secs_f64()*1000.0;if action=="preview" {low_ms=ms;}else {sharp_ms=ms;}}let start=Instant::now();s.print_task(id,"screen",0).unwrap();labels_ms=start.elapsed().as_secs_f64()*1000.0;}let screen_ms=screen.elapsed().as_secs_f64()*1000.0;let start=Instant::now();for page in 0..pages{s.print_task(id,"quality",page).unwrap();}let quality_ms=start.elapsed().as_secs_f64()*1000.0;std::fs::write(format!("{out}/full.json"),s.print_task(id,"full",0).unwrap()).unwrap();s.print_task(id,"pdf_begin",0).unwrap();for action in ["pdf_prepare","pdf_page"]{for page in 0..pages{s.print_task(id,action,page).unwrap();}}std::fs::write(format!("{out}/full.pdf"),s.print_task(id,"pdf_finish",0).unwrap()).unwrap();let report=json!({"preview_ms":preview_ms,"preview_first_page_ms":low_ms,"sharp_first_page_ms":sharp_ms,"screen_labels_ms":labels_ms,"screen_ms":screen_ms,"quality_ms":quality_ms,"pages":pages,"stages":serde_json::from_str::<Value>(&grainatlas_core::print_profile::report()).unwrap()});std::fs::write(format!("{out}/timing.json"),report.to_string()).unwrap();println!("{report}");}
''')
print(dest)

if '--open' in sys.argv:
    p=core/'examples/print_measure.rs'
    p.write_text(p.read_text().replace('s.print_sheets_preview(', 's.print_sheets_open('))
