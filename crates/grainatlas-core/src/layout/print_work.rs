//! Thread-local planner work, independent of CPU speed and rayon scheduling.
use std::cell::Cell;
#[derive(Clone, Copy, Debug, Default, serde::Serialize)]
pub struct PlannerWork {
    pub outline_parses: usize,
    pub frame_pages: usize,
    pub frames_reused: usize,
    pub item_pages: usize,
    pub validation_pages: usize,
    pub label_pages: usize,
    pub crops: usize,
    pub grain_visits: usize,
    pub geometry_hits: usize,
    pub edits_reused: usize,
    pub edits_applied: usize,
    pub images_encoded: usize,
    pub bytes_encoded: usize,
}
thread_local! { static WORK: Cell<PlannerWork> = Cell::new(PlannerWork::default()); }
pub fn take() -> PlannerWork {
    WORK.with(|w| w.replace(PlannerWork::default()))
}
pub(super) fn add(value: PlannerWork) {
    WORK.with(|w| {
        let old = w.get();
        w.set(PlannerWork {
            outline_parses: old.outline_parses + value.outline_parses,
            frame_pages: old.frame_pages + value.frame_pages,
            frames_reused: old.frames_reused + value.frames_reused,
            item_pages: old.item_pages + value.item_pages,
            validation_pages: old.validation_pages + value.validation_pages,
            label_pages: old.label_pages + value.label_pages,
            edits_reused: old.edits_reused + value.edits_reused,
            edits_applied: old.edits_applied + value.edits_applied,
            crops: old.crops + value.crops,
            grain_visits: old.grain_visits + value.grain_visits,
            geometry_hits: old.geometry_hits + value.geometry_hits,
            images_encoded: old.images_encoded + value.images_encoded,
            bytes_encoded: old.bytes_encoded + value.bytes_encoded,
        });
    });
}
pub(super) fn crop(grains: usize) {
    WORK.with(|w| {
        let mut v = w.get();
        v.crops += 1;
        v.grain_visits += grains;
        w.set(v);
    });
}
pub(super) fn hit() {
    WORK.with(|w| {
        let mut v = w.get();
        v.geometry_hits += 1;
        w.set(v);
    });
}

pub(crate) fn image(bytes: usize) {
    WORK.with(|w| {
        let mut v = w.get();
        v.images_encoded += 1;
        v.bytes_encoded += bytes;
        w.set(v);
    });
}

pub(crate) fn replay(reused: usize, applied: usize) {
    WORK.with(|w| {
        let mut v = w.get();
        v.edits_reused += reused;
        v.edits_applied += applied;
        w.set(v);
    });
}

pub(crate) fn item_page(render: bool) {
    WORK.with(|w| {
        let mut v = w.get();
        if render {
            v.item_pages += 1;
        } else {
            v.validation_pages += 1;
        }
        w.set(v);
    });
}
pub(crate) fn label_page() {
    WORK.with(|w| {
        let mut v = w.get();
        v.label_pages += 1;
        w.set(v);
    });
}

pub(crate) fn frame_page() {
    WORK.with(|w| {
        let mut v = w.get();
        v.frame_pages += 1;
        w.set(v);
    });
}
pub(crate) fn frame_reused() {
    WORK.with(|w| {
        let mut v = w.get();
        v.frames_reused += 1;
        w.set(v);
    });
}

pub(crate) fn outline_parse() {
    WORK.with(|w| {
        let mut v = w.get();
        v.outline_parses += 1;
        w.set(v);
    });
}
