//! A compact ICC v2 gray display profile: D50 PCS, sRGB transfer curve.
//! The PDF fast path reuses grayscale IDAT bytes, so it must describe those
//! sRGB-encoded values instead of leaving their interpretation to DeviceGray.

pub(super) fn profile() -> Vec<u8> {
    let mut out=vec![0u8;128+4+4*12];
    out[8..12].copy_from_slice(&0x02100000u32.to_be_bytes());
    out[12..16].copy_from_slice(b"mntr");
    out[16..20].copy_from_slice(b"GRAY");
    out[20..24].copy_from_slice(b"XYZ ");
    for (at,value) in [(24,2000u16),(26,1),(28,1)] {out[at..at+2].copy_from_slice(&value.to_be_bytes());}
    out[36..40].copy_from_slice(b"acsp");
    out[64..68].copy_from_slice(&1u32.to_be_bytes());
    let white=[0.9642,1.0,0.8249];
    for (i,v) in white.iter().enumerate() {out[68+4*i..72+4*i].copy_from_slice(&((*v*65536.0_f64).round() as u32).to_be_bytes());}
    out[128..132].copy_from_slice(&4u32.to_be_bytes());
    let mut desc=b"desc\0\0\0\0".to_vec();
    let text=b"GrainAtlas sRGB gray\0";
    desc.extend_from_slice(&(text.len() as u32).to_be_bytes());desc.extend_from_slice(text);
    desc.extend_from_slice(&[0u8;78]); // Unicode language/count and ScriptCode fields.
    let mut copyright=b"text\0\0\0\0".to_vec();copyright.extend_from_slice(b"Public domain\0");
    let mut wp=b"XYZ \0\0\0\0".to_vec();wp.extend_from_slice(&out[68..80]);
    let mut trc=b"curv\0\0\0\0".to_vec();trc.extend_from_slice(&256u32.to_be_bytes());
    for i in 0..256 {
        let v=i as f64/255.0;
        let linear=if v<=0.04045 {v/12.92} else {((v+0.055)/1.055).powf(2.4)};
        trc.extend_from_slice(&((linear*65535.0).round() as u16).to_be_bytes());
    }
    for (i,(tag,data)) in [(b"desc",desc),(b"cprt",copyright),(b"wtpt",wp),(b"kTRC",trc)].into_iter().enumerate() {
        let at=132+i*12;let offset=out.len() as u32;
        out[at..at+4].copy_from_slice(tag);out[at+4..at+8].copy_from_slice(&offset.to_be_bytes());
        out[at+8..at+12].copy_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend(data);while !out.len().is_multiple_of(4) {out.push(0);}
    }
    let len=out.len() as u32;out[..4].copy_from_slice(&len.to_be_bytes());out
}
