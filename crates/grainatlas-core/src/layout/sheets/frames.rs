//! Exact, ephemeral frame dependencies. Never serialized into a saved plan.
use super::*;

#[derive(Default)]
pub struct FrameCache {
    pub(crate) requested: Option<usize>,
    pub(crate) warnings: Vec<Vec<String>>,
    pub(crate) grain_labels: Vec<usize>,
    materialized: Vec<bool>,
    pub(crate) published: usize,
    source: std::sync::Arc<str>,
    global: String,
    keys: Vec<String>,
    pub(crate) changed: Vec<usize>,
    pub(crate) pages: Vec<String>,
    pub(crate) items: Vec<items::ItemPage>,
}
impl FrameCache {
    pub fn clear(&mut self) {
        *self = Self::default();
    }
    pub(crate) fn prepare(&mut self, source: &std::sync::Arc<str>, plan: &SheetPlan) -> Vec<bool> {
        // Shared fields may be referenced by user-authored text fields and maps.
        // Compare exact JSON, rather than accepting a hash collision as equality.
        let stats = if items::enabled(plan) {
            serde_json::json!([plan.cut_stats.duplicates, plan.cut_stats.isolated])
        } else {
            serde_json::to_value(&plan.cut_stats).expect("stats serialize")
        };
        let global = serde_json::to_string(&(
            &plan.params,
            &plan.meta,
            plan.paper_mm,
            plan.um_per_mm,
            &plan.auto_scale,
            &plan.sample_scales,
            &plan.targets,
            &plan.strays,
            &stats,
            &plan.item_context,
            &plan.print_spots,
            &plan.print_labels,
            plan.sheet_bodies.len(),
            plan.unplaced.len(),
            plan.strips.iter().map(|s| s.bands.len()).sum::<usize>(),
        ))
        .expect("frame dependencies serialize");
        let shared = self.source == *source && self.global == global;
        let mut band_index = 0;
        let mut indices = Vec::new();
        for strip in plan.strips.iter().filter(|s| !s.hidden) {
            indices.push((&strip.key, band_index));
            band_index += strip.bands.len();
        }
        let keys: Vec<_> = (0..plan.sheet_bodies.len())
            .map(|pi| {
                let strips: Vec<_> = plan.strips.iter().filter(|s| s.sheet == pi).collect();
                let neighbours: Vec<_> = strips
                    .iter()
                    .flat_map(|s| &s.neighbours)
                    .map(|key| {
                        plan.strips
                            .iter()
                            .find(|s| &s.key == key)
                            .map(|s| (&s.key, s.sheet, s.hidden))
                    })
                    .collect();
                // Global ownership matters for grain-label deduplication and legacy
                // context. Ordinary modern frames depend only on their own strips.
                let band_indices: Vec<_> = indices
                    .iter()
                    .filter(|(key, _)| strips.iter().any(|s| &s.key == *key))
                    .collect();
                let preceding = plan
                    .strips
                    .iter()
                    .filter(|s| !s.hidden && s.sheet < pi)
                    .map(|s| s.bands.len())
                    .sum::<usize>();
                let ownership = (plan.params.grain_labels
                    || plan.params.planner_version < 3
                    || plan.params.repeat_context)
                    .then_some(&plan.strips);
                serde_json::to_string(&(
                    &plan.sheet_bodies[pi],
                    plan.sheet_keys.get(pi),
                    strips,
                    neighbours,
                    band_indices,
                    preceding,
                    ownership,
                    plan.lines
                        .as_ref()
                        .map(|ls| ls.iter().filter(|l| l.sheet == pi).collect::<Vec<_>>()),
                ))
                .expect("page dependencies serialize")
            })
            .collect();
        let reused: Vec<bool> = keys
            .iter()
            .enumerate()
            .map(|(pi, key)| {
                shared
                    && self.keys.get(pi) == Some(key)
                    && self.pages.get(pi).is_some_and(|s| !s.is_empty())
                    && (self.requested.is_some_and(|p| p != pi)
                        || self.materialized.get(pi) == Some(&true))
                    && (!items::enabled(plan) || self.items.iter().any(|p| p.sheet == pi + 1))
            })
            .collect();
        self.changed = reused
            .iter()
            .enumerate()
            .filter_map(|(i, same)| (!same).then_some(i))
            .collect();
        self.source = source.clone();
        self.global = global;
        self.keys = keys;
        reused
    }
    pub(crate) fn store(&mut self, result: &SheetResult) {
        self.materialized = (0..result.pages.len())
            .map(|i| {
                self.requested.is_none_or(|p| p == i)
                    || !self.changed.contains(&i) && self.materialized.get(i) == Some(&true)
            })
            .collect();
        self.changed.retain(|&i| {
            self.pages.get(i) != result.pages.get(i) || self.items.get(i) != result.items.get(i)
        });
        self.pages = result.pages.clone();
        self.items = result.items.clone();
    }
}
