use std::ops::Range;

use serde::{Deserialize, Serialize};

use super::{locate, split, LineIndex, Located, Unit, UnitKind, UnitState};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewUnit {
    pub id: String,
    pub kind: UnitKind,
    pub from_a: u32,
    pub to_a: u32,
    pub from_b: u32,
    pub to_b: u32,
    pub line: u32,
    pub before_lines: [u32; 2],
    pub after_lines: [u32; 2],
    pub current_lines: Option<[u32; 2]>,
    pub state: UnitState,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ReviewUnits {
    pub units: Vec<ReviewUnit>,
    pub mixed: bool,
}

pub fn utf16_offsets(text: &str, offsets: &[usize]) -> Vec<u32> {
    let mut out = Vec::with_capacity(offsets.len());
    let (mut at, mut count) = (0, 0_usize);
    for &offset in offsets {
        count += text[at..offset].encode_utf16().count();
        at = offset;
        out.push(u32::try_from(count).unwrap_or(u32::MAX));
    }
    out
}

fn bounds(units: &[Unit], side: fn(&Unit) -> &Range<usize>) -> Vec<usize> {
    units
        .iter()
        .flat_map(|unit| [side(unit).start, side(unit).end])
        .collect()
}

pub fn review_units(path: &str, before: &str, after: &str, current: Option<&str>) -> ReviewUnits {
    let split = split(path, before, after);
    let located = current.map(|current| locate(before, after, &split.units, current));
    let mixed = located.as_ref().is_some_and(Located::mixed);
    let after_index = LineIndex::new(after);
    let before_index = LineIndex::new(before);
    let current_index = current.map(LineIndex::new);
    let before_offsets = utf16_offsets(before, &bounds(&split.units, |unit| &unit.before));
    let after_offsets = utf16_offsets(after, &bounds(&split.units, |unit| &unit.after));
    let units = split
        .units
        .iter()
        .enumerate()
        .map(|(position, unit)| {
            let placement = located
                .as_ref()
                .and_then(|located| located.placements.get(position));
            ReviewUnit {
                id: unit.id.clone(),
                kind: unit.kind,
                from_a: before_offsets[2 * position],
                to_a: before_offsets[2 * position + 1],
                from_b: after_offsets[2 * position],
                to_b: after_offsets[2 * position + 1],
                line: after_index.line(unit.after.start),
                before_lines: before_index.span(&unit.before),
                after_lines: after_index.span(&unit.after),
                current_lines: placement
                    .and_then(|placement| placement.span.as_ref())
                    .zip(current_index.as_ref())
                    .map(|(span, index)| index.span(span)),
                state: placement.map_or(UnitState::Edited, |placement| placement.state),
            }
        })
        .collect();
    ReviewUnits { units, mixed }
}
