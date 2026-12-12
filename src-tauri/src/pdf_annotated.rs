use std::collections::BTreeMap;

use lopdf::{dictionary, Document, Object, ObjectId, StringFormat};
use serde::Deserialize;

const MAX_ANNOTATIONS: usize = 2_000;
const MAX_BOXES: usize = 400;
const MAX_TEXT: usize = 4_000;
const NOTE_SIZE: f32 = 18.0;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedBox {
    pub page: u32,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportedKind {
    Comment,
    Delete,
    Replace,
    Insert,
    Region,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedAnnotation {
    pub number: u32,
    pub kind: ExportedKind,
    pub text: String,
    pub page: u32,
    #[serde(default)]
    pub boxes: Vec<ExportedBox>,
}

fn pdf_text(value: &str) -> Object {
    let value: String = value.chars().take(MAX_TEXT).collect();
    if value.is_ascii() {
        return Object::String(value.into_bytes(), StringFormat::Literal);
    }
    let mut bytes = vec![0xfe, 0xff];
    for unit in value.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    Object::String(bytes, StringFormat::Hexadecimal)
}

fn number(object: &Object) -> Option<f32> {
    match object {
        Object::Integer(value) => Some(*value as f32),
        Object::Real(value) => Some(*value),
        _ => None,
    }
}

fn resolve<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Object> {
    match object {
        Object::Reference(id) => doc.get_object(*id).ok(),
        other => Some(other),
    }
}

fn shown_box(doc: &Document, page: ObjectId) -> Option<[f32; 4]> {
    let media = inherited_box(doc, page, b"MediaBox");
    let Some(crop) = inherited_box(doc, page, b"CropBox") else {
        return media;
    };
    let Some(media) = media else {
        return Some(crop);
    };
    let shared = [
        crop[0].max(media[0]),
        crop[1].max(media[1]),
        crop[2].min(media[2]),
        crop[3].min(media[3]),
    ];
    let shown = shared[0] < shared[2] && shared[1] < shared[3];
    Some(if shown { shared } else { media })
}

fn inherited_box(doc: &Document, page: ObjectId, key: &[u8]) -> Option<[f32; 4]> {
    let mut current = Some(page);
    let mut depth = 0;
    while let Some(id) = current.filter(|_| depth < 32) {
        let dictionary = doc.get_dictionary(id).ok()?;
        if let Some(Object::Array(values)) = dictionary
            .get(key)
            .ok()
            .and_then(|value| resolve(doc, value))
        {
            let values: Vec<f32> = values
                .iter()
                .filter_map(|value| resolve(doc, value).and_then(number))
                .collect();
            if values.len() == 4 {
                return Some([
                    values[0].min(values[2]),
                    values[1].min(values[3]),
                    values[0].max(values[2]),
                    values[1].max(values[3]),
                ]);
            }
        }
        current = dictionary
            .get(b"Parent")
            .ok()
            .and_then(|parent| parent.as_reference().ok());
        depth += 1;
    }
    None
}

fn colour(kind: ExportedKind) -> Vec<Object> {
    let rgb: [f32; 3] = match kind {
        ExportedKind::Comment => [1.0, 0.82, 0.2],
        ExportedKind::Delete => [0.95, 0.38, 0.38],
        ExportedKind::Replace => [0.98, 0.6, 0.25],
        ExportedKind::Insert => [0.35, 0.62, 0.98],
        ExportedKind::Region => [0.39, 0.4, 0.95],
    };
    rgb.into_iter().map(Object::Real).collect()
}

fn subject(kind: ExportedKind) -> &'static str {
    match kind {
        ExportedKind::Comment => "Comment",
        ExportedKind::Delete => "Delete",
        ExportedKind::Replace => "Replace",
        ExportedKind::Insert => "Insert",
        ExportedKind::Region => "Region",
    }
}

fn markup(
    doc: &mut Document,
    page: ObjectId,
    view: [f32; 4],
    item: &ExportedAnnotation,
    boxes: &[ExportedBox],
) -> ObjectId {
    let [x0, _, _, y1] = view;
    let mut quads = Vec::new();
    let (mut left, mut bottom, mut right, mut top) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for rect in boxes {
        let l = x0 + rect.x;
        let r = l + rect.width.max(0.5);
        let t = y1 - rect.y;
        let b = t - rect.height.max(0.5);
        quads.extend([l, t, r, t, l, b, r, b].into_iter().map(Object::Real));
        left = left.min(l);
        right = right.max(r);
        top = top.max(t);
        bottom = bottom.min(b);
    }
    let region = item.kind == ExportedKind::Region;
    let mut dictionary = dictionary! {
        "Type" => "Annot",
        "Subtype" => if region { "Square" } else { "Highlight" },
        "Rect" => vec![Object::Real(left), Object::Real(bottom), Object::Real(right), Object::Real(top)],
        "C" => colour(item.kind),
        "Contents" => pdf_text(&item.text),
        "T" => pdf_text("Oleafly"),
        "Subj" => pdf_text(subject(item.kind)),
        "NM" => pdf_text(&format!("oleafly-annotation-{}", item.number)),
        "F" => 4,
        "P" => page,
    };
    if region {
        dictionary.set("BS", dictionary! { "W" => 1.5 });
    } else {
        dictionary.set("QuadPoints", quads);
    }
    doc.add_object(dictionary)
}

fn note(doc: &mut Document, page: ObjectId, view: [f32; 4], item: &ExportedAnnotation) -> ObjectId {
    let [_, _, x1, y1] = view;
    let right = x1 - 8.0;
    let top = y1 - 8.0 - (item.number % 24) as f32 * (NOTE_SIZE + 4.0);
    doc.add_object(dictionary! {
        "Type" => "Annot",
        "Subtype" => "Text",
        "Rect" => vec![Object::Real(right - NOTE_SIZE), Object::Real(top - NOTE_SIZE), Object::Real(right), Object::Real(top)],
        "C" => colour(item.kind),
        "Contents" => pdf_text(&item.text),
        "T" => pdf_text("Oleafly"),
        "Subj" => pdf_text(subject(item.kind)),
        "NM" => pdf_text(&format!("oleafly-annotation-{}", item.number)),
        "Name" => "Comment",
        "F" => 4,
        "P" => page,
    })
}

fn existing_annotations(doc: &Document, page: ObjectId) -> Vec<Object> {
    let Ok(dictionary) = doc.get_dictionary(page) else {
        return Vec::new();
    };
    match dictionary
        .get(b"Annots")
        .ok()
        .and_then(|value| resolve(doc, value))
    {
        Some(Object::Array(values)) => values.clone(),
        _ => Vec::new(),
    }
}

pub(crate) fn annotate(bytes: &[u8], items: &[ExportedAnnotation]) -> Result<Vec<u8>, String> {
    if items.len() > MAX_ANNOTATIONS {
        return Err("Too many annotations to export at once.".into());
    }
    let mut doc =
        Document::load_mem(bytes).map_err(|error| format!("the PDF couldn't be read: {error}"))?;
    let pages = doc.get_pages();
    let mut added: BTreeMap<ObjectId, Vec<Object>> = BTreeMap::new();
    for item in items {
        let mut by_page: BTreeMap<u32, Vec<ExportedBox>> = BTreeMap::new();
        for rect in item.boxes.iter().take(MAX_BOXES) {
            if rect.width.is_finite()
                && rect.height.is_finite()
                && rect.x.is_finite()
                && rect.y.is_finite()
            {
                by_page.entry(rect.page).or_default().push(*rect);
            }
        }
        if by_page.is_empty() {
            let Some(&page) = pages.get(&item.page.max(1)) else {
                continue;
            };
            let Some(view) = shown_box(&doc, page) else {
                continue;
            };
            let id = note(&mut doc, page, view, item);
            added.entry(page).or_default().push(Object::Reference(id));
            continue;
        }
        for (number, boxes) in by_page {
            let Some(&page) = pages.get(&number) else {
                continue;
            };
            let Some(view) = shown_box(&doc, page) else {
                continue;
            };
            let id = markup(&mut doc, page, view, item, &boxes);
            added.entry(page).or_default().push(Object::Reference(id));
        }
    }
    for (page, references) in added {
        let mut annotations = existing_annotations(&doc, page);
        annotations.extend(references);
        doc.get_dictionary_mut(page)
            .map_err(|error| format!("a PDF page couldn't be changed: {error}"))?
            .set("Annots", Object::Array(annotations));
    }
    let mut out = Vec::with_capacity(bytes.len() + 4096);
    doc.save_to(&mut out)
        .map_err(|error| format!("the annotated PDF couldn't be written: {error}"))?;
    Ok(out)
}

#[tauri::command]
pub async fn pdf_annotations_export(
    project_id: String,
    main_document: String,
    dest: String,
    annotations: Vec<ExportedAnnotation>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<(), String> {
    crate::path_grants::require_save(&dest)?;
    let project = project_id.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let original = {
            let _worktree = crate::worktree_lock::ProjectWorktreeLock::shared(&project)?;
            let meta = crate::project::read_meta(&project)?;
            let pdf = crate::document_engine::existing_compiled_pdf_path(
                &project,
                &meta.engine,
                &main_document,
            )?
            .filter(|pdf| crate::document_engine::complete_pdf_file(pdf))
            .ok_or("no compiled PDF: compile the project first")?;
            std::fs::read(pdf).map_err(|error| format!("no compiled PDF: {error}"))?
        };
        annotate(&original, &annotations)
    })
    .await
    .map_err(|error| format!("failed to export PDF: {error}"))??;
    crate::project::export_pdf_bytes(project_id, dest, Some(bytes), &state).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_pdf() -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page_id.into()],
                "Count" => 1,
                "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    fn annotation(kind: ExportedKind, boxes: Vec<ExportedBox>) -> ExportedAnnotation {
        ExportedAnnotation {
            number: 1,
            kind,
            text: "Tighten this — trop long".into(),
            page: 1,
            boxes,
        }
    }

    #[test]
    fn highlights_land_on_the_page_in_pdf_coordinates() {
        let rect = ExportedBox {
            page: 1,
            x: 100.0,
            y: 50.0,
            width: 80.0,
            height: 10.0,
        };
        let out = annotate(
            &sample_pdf(),
            &[annotation(ExportedKind::Comment, vec![rect])],
        )
        .unwrap();
        let doc = Document::load_mem(&out).unwrap();
        let page = *doc.get_pages().get(&1).unwrap();
        let annots = existing_annotations(&doc, page);
        assert_eq!(annots.len(), 1);
        let annot = doc
            .get_dictionary(annots[0].as_reference().unwrap())
            .unwrap();
        assert_eq!(
            annot.get(b"Subtype").unwrap().as_name().unwrap(),
            b"Highlight"
        );
        let quads: Vec<f32> = annot
            .get(b"QuadPoints")
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .filter_map(number)
            .collect();
        assert_eq!(
            quads,
            vec![100.0, 750.0, 180.0, 750.0, 100.0, 740.0, 180.0, 740.0]
        );
        match annot.get(b"Contents").unwrap() {
            Object::String(bytes, _) => assert_eq!(&bytes[..2], &[0xfe, 0xff]),
            other => panic!("unexpected contents {other:?}"),
        }
    }

    #[test]
    fn highlights_start_from_the_part_of_the_page_that_is_shown() {
        let mut doc = Document::load_mem(&sample_pdf()).unwrap();
        let page = *doc.get_pages().get(&1).unwrap();
        doc.get_dictionary_mut(page)
            .unwrap()
            .set("MediaBox", vec![0.into(), 0.into(), 600.into(), 800.into()]);
        let parent = doc
            .get_dictionary(page)
            .unwrap()
            .get(b"Parent")
            .unwrap()
            .as_reference()
            .unwrap();
        doc.get_dictionary_mut(parent).unwrap().set(
            "CropBox",
            vec![50.into(), 100.into(), 550.into(), 900.into()],
        );

        assert_eq!(shown_box(&doc, page), Some([50.0, 100.0, 550.0, 800.0]));
    }

    #[test]
    fn unplaced_notes_become_sticky_notes_and_regions_become_squares() {
        let region = ExportedBox {
            page: 1,
            x: 10.0,
            y: 10.0,
            width: 50.0,
            height: 50.0,
        };
        let out = annotate(
            &sample_pdf(),
            &[
                annotation(ExportedKind::Region, vec![region]),
                annotation(ExportedKind::Insert, Vec::new()),
            ],
        )
        .unwrap();
        let doc = Document::load_mem(&out).unwrap();
        let page = *doc.get_pages().get(&1).unwrap();
        let kinds: Vec<Vec<u8>> = existing_annotations(&doc, page)
            .iter()
            .map(|reference| {
                doc.get_dictionary(reference.as_reference().unwrap())
                    .unwrap()
                    .get(b"Subtype")
                    .unwrap()
                    .as_name()
                    .unwrap()
                    .to_vec()
            })
            .collect();
        assert_eq!(kinds, vec![b"Square".to_vec(), b"Text".to_vec()]);
    }

    #[test]
    fn a_page_that_does_not_exist_is_skipped() {
        let rect = ExportedBox {
            page: 9,
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
        };
        let out = annotate(
            &sample_pdf(),
            &[annotation(ExportedKind::Delete, vec![rect])],
        )
        .unwrap();
        let doc = Document::load_mem(&out).unwrap();
        let page = *doc.get_pages().get(&1).unwrap();
        assert!(existing_annotations(&doc, page).is_empty());
    }
}
