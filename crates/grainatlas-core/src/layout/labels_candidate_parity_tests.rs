// Independent 0.1.25 candidate generation, retained as an exact parity oracle.
use super::*;
pub(super) fn reference_candidates(search: &Search<'_>, i: usize, size: Point) -> Vec<Candidate> {
    let a = &search.page.anchors[i];
    let p = a.centre();
    // A sensible reach includes an exit from a large owning grain, plus 6 mm
    // for the name; it never sends a name more than 40 mm from its circle.
    let exit = search
        .grains
        .query(bounds(&[p]))
        .into_iter()
        .filter(|&j| in_polygon(p, &search.page.grains[j]))
        .map(|j| {
            search.page.grains[j]
                .iter()
                .zip(search.page.grains[j].iter().cycle().skip(1))
                .take(search.page.grains[j].len())
                .map(|(&u, &v)| distance(p, nearest_on_segment(p, u, v)))
                .fold(f64::INFINITY, f64::min)
        })
        .fold(0.0, f64::max);
    let reach = (exit + 6.0).clamp(12.0, 40.0);
    let mut rects = Vec::new();
    let b = a.marker.bounds();
    for ring in 0..=(reach * 2.0).ceil() as usize {
        let gap = 0.45 + ring as f64 * 0.5;
        for d in DIRECTIONS {
            let x = if d[0] > 0.0 {
                b[2] + gap
            } else if d[0] < 0.0 {
                b[0] - gap - size[0]
            } else {
                p[0] - size[0] / 2.0
            };
            let y = if d[1] > 0.0 {
                b[3] + gap
            } else if d[1] < 0.0 {
                b[1] - gap - size[1]
            } else {
                p[1] - size[1] / 2.0
            };
            rects.push([x, y, x + size[0], y + size[1]]);
        }
    }
    // Exact outline/decorative edges expose narrow corridors and sloping
    // boundaries that the half-mm radial sweep could step over.
    let region = expand(bounds(&[p]), reach + size[0]);
    let mut edges: Vec<Rect> = search
        .grains
        .query(region)
        .into_iter()
        .map(|j| bounds(&search.page.grains[j]))
        .collect();
    for j in search.grains.query(region) {
        let poly = &search.page.grains[j];
        for (&u, &v) in poly
            .iter()
            .zip(poly.iter().cycle().skip(1))
            .take(poly.len())
        {
            for q in [u, nearest_on_segment(p, u, v)] {
                for x in [q[0] - 0.4 - size[0], q[0] + 0.4, p[0] - size[0] / 2.0] {
                    for y in [q[1] - 0.4 - size[1], q[1] + 0.4, p[1] - size[1] / 2.0] {
                        rects.push([x, y, x + size[0], y + size[1]]);
                    }
                }
            }
        }
    }
    edges.extend(
        search
            .fixed
            .query(region)
            .into_iter()
            .map(|j| search.page.hard[j]),
    );
    edges.extend(
        search
            .placed
            .query(region)
            .into_iter()
            .filter_map(|j| search.current[j].as_ref().map(|c| c.rect)),
    );
    for r in edges {
        for shift in -4..=4 {
            let x = p[0] - size[0] / 2.0 + shift as f64 * size[0] / 4.0;
            let y = p[1] - size[1] / 2.0 + shift as f64 * size[1] / 2.0;
            for edge in [r[0] - 0.4 - size[0], r[2] + 0.4] {
                rects.push([edge, y, edge + size[0], y + size[1]]);
            }
            for edge in [r[1] - 0.4 - size[1], r[3] + 0.4] {
                rects.push([x, edge, x + size[0], edge + size[1]]);
            }
        }
    }
    let mut out: Vec<_> = rects
        .into_iter()
        .filter(|&r| a.marker.box_distance(r) <= reach && search.plate_possible(r))
        .map(|rect| {
            let path = a.marker.box_connection(rect).to_vec();
            let on_grain = search
                .grains
                .query(expand(rect, 0.25))
                .into_iter()
                .any(|j| polygon_rect(&search.page.grains[j], expand(rect, 0.25)));
            // Lexicographic preference: any nearby free epoxy beats an on-grain
            // fallback. Within each tier choose the shortest circle-to-name gap.
            let cost = if on_grain { 10000.0 } else { 0.0 }
                + distance(path[0], path[1])
                + distance(p, centre_of(rect)) * 0.001;
            Candidate {
                rect,
                path,
                dir: BACKGROUND_DIR,
                cost,
            }
        })
        .collect();
    out.sort_by(|a, b| {
        a.cost
            .total_cmp(&b.cost)
            .then(a.rect[0].total_cmp(&b.rect[0]))
            .then(a.rect[1].total_cmp(&b.rect[1]))
    });
    out.dedup_by(|a, b| a.rect == b.rect);
    out
}

#[test]
fn dense_outlines_keep_the_original_candidate_order() {
    for n in [32,192,384] {
        let mut page=Page::new([0.0,0.0,140.0,160.0]);
        page.images.push(corners(page.body));
        for j in 0..18 {
            let x=18.0+(j%3) as f64*18.7;let y=22.0+(j/3) as f64*17.3;
            let poly=(0..n).map(|i|{let a=i as f64*std::f64::consts::TAU/n as f64;let r=7.3+1.8*(a*7.0).sin();[x+r*a.cos(),y+r*a.sin()]}).collect();
            page.grains.push(poly);
            page.anchors.push(Anchor {spot_id:j.to_string(),occurrence:"invented".into(),name:format!("Invented {j}"),marker:Marker::Circle([x,y],1.047883064516),image:0,repeated:false});
        }
        let mut search=new_search(&page);
        for i in 0..page.anchors.len() {
            let size=[18.26,3.38];
            let expected=reference_candidates(&search,i,size);
            let actual:Vec<_>=background_candidates(&search,i,size).collect();
            let expected_first=expected.iter().find(|c|search.conflicts(i,c)==0);
            let bounded=first_background(&search,i,size);
            assert_eq!(bounded.as_ref().map(|c|(c.rect,c.cost,&c.path)),expected_first.map(|c|(c.rect,c.cost,&c.path)),"bounded vertices {n}, anchor {i}");
            assert_eq!(actual.len(),expected.len(),"vertices {n}, anchor {i}");
            for (index,(a,b)) in actual.iter().zip(&expected).enumerate() {assert_eq!((a.rect,a.cost,&a.path),(b.rect,b.cost,&b.path),"vertices {n}, anchor {i}, candidate {index}");}
            if let Some(c)=actual.into_iter().find(|c|search.conflicts(i,c)==0){search.set(i,c);}
        }
    }
}
