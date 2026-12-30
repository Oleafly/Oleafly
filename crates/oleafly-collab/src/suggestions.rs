use std::collections::{BTreeMap, BTreeSet, HashMap};

use loro::cursor::{Cursor, PosType, Side};
use loro::event::ContainerDiff;
use loro::{
    Container, ContainerID, ContainerTrait, Index, LoroMap, LoroText, LoroValue, ValueOrContainer,
};
use oleafly_collab_protocol::ids::{AccountId, CommentId, DeviceId, SuggestionId};
pub use oleafly_collab_protocol::schema::SUGGESTIONS;
use oleafly_collab_protocol::schema::{
    ANCHOR, AUTHOR, CREATED_AT, DELETE, DEVICE, END, FILE_ID, IDS, INSERT, KIND, START, TEXT,
    THREAD_ID,
};
use oleafly_ot::{utf16_len, Component, TextOperation};
use serde::{Deserialize, Serialize};

use crate::comments::{number_of, parsed, string_of, CommentThread};
use crate::doc::ProjectDoc;
use crate::CollabError;

pub const MAX_DELETED_CHARS: usize = 20_000;
const AUTHOR_KEYS: [&str; 10] = [
    FILE_ID, KIND, AUTHOR, DEVICE, CREATED_AT, START, END, ANCHOR, TEXT, IDS,
];

type CharId = (u64, i32);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SuggestionKind {
    Insert,
    Delete,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EditMode {
    #[default]
    Editing,
    Suggesting,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion<Id = SuggestionId, Who = AccountId, Thread = CommentId> {
    pub id: Id,
    pub file_id: String,
    pub kind: SuggestionKind,
    pub author: Who,
    pub created_at: i64,
    pub from: usize,
    pub to: usize,
    pub text: String,
    pub thread_id: Option<Thread>,
    pub verified: bool,
}

struct Record {
    id: SuggestionId,
    map: LoroMap,
    file: String,
    kind: SuggestionKind,
    author: AccountId,
    created_at: i64,
    start: Option<Vec<u8>>,
    end: Option<Vec<u8>>,
    anchor: Option<Vec<u8>>,
    text: String,
    thread: Option<CommentId>,
    ids: Option<Vec<CharId>>,
}

impl Record {
    fn chars(&self) -> Option<Vec<(CharId, char)>> {
        let ids = self.ids.as_ref()?;
        (ids.len() == self.text.chars().count())
            .then(|| ids.iter().copied().zip(self.text.chars()).collect())
    }
}

fn holds_at_an_end(struck: &str, inserted: &str) -> bool {
    struck == inserted
        || (inserted.chars().nth(1).is_some()
            && (struck.starts_with(inserted) || struck.ends_with(inserted)))
}

struct Struck {
    text: String,
    ids: Option<Vec<CharId>>,
}

impl Struck {
    fn new() -> Struck {
        Struck {
            text: String::new(),
            ids: Some(Vec::new()),
        }
    }

    fn push(&mut self, piece: &str, ids: Option<&[CharId]>) {
        if piece.is_empty() {
            return;
        }
        self.text.push_str(piece);
        match (self.ids.as_mut(), ids) {
            (Some(known), Some(ids)) if ids.len() == piece.chars().count() => {
                known.extend_from_slice(ids);
            }
            _ => self.ids = None,
        }
    }

    fn push_chars(&mut self, text: &LoroText, start: usize, end: usize) -> Result<(), CollabError> {
        if start >= end {
            return Ok(());
        }
        let piece = text.slice(start, end).map_err(loro_error)?;
        let ids: Option<Vec<CharId>> = (start..end).map(|at| char_id(text, at)).collect();
        self.push(&piece, ids.as_deref());
        Ok(())
    }

    fn push_record(&mut self, record: &Record) {
        self.push(&record.text, record.ids.as_deref());
    }
}

struct Shrunk {
    map: LoroMap,
    from: usize,
    to: usize,
}

fn loro_error<T: std::fmt::Debug>(error: T) -> CollabError {
    CollabError::Corrupt(format!("{error:?}"))
}

fn refused(status: u16, code: &str, message: &str) -> CollabError {
    CollabError::Api {
        status,
        code: code.to_owned(),
        message: message.to_owned(),
    }
}

pub(crate) fn suggestion_gone() -> CollabError {
    refused(404, "suggestion_not_found", "this suggestion is gone")
}

fn not_yours() -> CollabError {
    refused(
        403,
        "suggestion_not_yours",
        "only the person who made a suggestion can withdraw it",
    )
}

fn changed_under() -> CollabError {
    refused(
        409,
        "suggestion_changed",
        "the text around this suggestion changed, so an owner or editor decides on it",
    )
}

fn too_long() -> CollabError {
    refused(
        413,
        "suggestion_too_long",
        "a suggested deletion can hold at most 20,000 characters",
    )
}

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| {
            i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX)
        })
}

fn binary(value: Option<&LoroValue>) -> Option<Vec<u8>> {
    match value {
        Some(LoroValue::Binary(bytes)) => Some(bytes.to_vec()),
        _ => None,
    }
}

fn read_record(key: &str, map: LoroMap) -> Option<Record> {
    let LoroValue::Map(fields) = map.get_deep_value() else {
        return None;
    };
    let kind = match string_of(fields.get(KIND)).as_deref() {
        Some(INSERT) => SuggestionKind::Insert,
        Some(DELETE) => SuggestionKind::Delete,
        _ => return None,
    };
    Some(Record {
        id: key.parse().ok()?,
        file: string_of(fields.get(FILE_ID))?,
        kind,
        author: parsed(fields.get(AUTHOR))?,
        created_at: number_of(fields.get(CREATED_AT)).unwrap_or_default(),
        start: binary(fields.get(START)),
        end: binary(fields.get(END)),
        anchor: binary(fields.get(ANCHOR)),
        text: string_of(fields.get(TEXT)).unwrap_or_default(),
        thread: parsed(fields.get(THREAD_ID)),
        ids: string_of(fields.get(IDS)).and_then(|ids| decode_ids(&ids)),
        map,
    })
}

fn char_id(text: &LoroText, at: usize) -> Option<CharId> {
    let id = text.get_cursor(at, Side::Middle)?.id?;
    Some((id.peer, id.counter))
}

fn encode_ids(ids: &[CharId]) -> String {
    let mut runs: Vec<(u64, i32, usize)> = Vec::new();
    for &(peer, counter) in ids {
        match runs.last_mut() {
            Some((last_peer, start, length))
                if *last_peer == peer
                    && i32::try_from(*length).is_ok_and(|length| *start + length == counter) =>
            {
                *length += 1;
            }
            _ => runs.push((peer, counter, 1)),
        }
    }
    runs.iter()
        .map(|(peer, start, length)| format!("{peer}:{start}:{length}"))
        .collect::<Vec<_>>()
        .join(";")
}

fn decode_ids(text: &str) -> Option<Vec<CharId>> {
    let mut ids = Vec::new();
    for run in text.split(';').filter(|run| !run.is_empty()) {
        let mut parts = run.split(':');
        let peer: u64 = parts.next()?.parse().ok()?;
        let start: i32 = parts.next()?.parse().ok()?;
        let length: i32 = parts.next()?.parse().ok()?;
        if parts.next().is_some() || length <= 0 {
            return None;
        }
        ids.extend((start..start.checked_add(length)?).map(|counter| (peer, counter)));
    }
    Some(ids)
}

fn write_ids(map: &LoroMap, ids: Option<&[CharId]>) -> Result<(), CollabError> {
    match ids {
        Some(ids) => {
            map.insert(IDS, encode_ids(ids)).map_err(loro_error)?;
        }
        None if map.get(IDS).is_some() => map.delete(IDS).map_err(loro_error)?,
        None => {}
    }
    Ok(())
}

fn woven(into: &[(CharId, char)], more: &[(CharId, char)]) -> Vec<(CharId, char)> {
    let at: HashMap<CharId, usize> = into
        .iter()
        .enumerate()
        .map(|(index, (id, _))| (*id, index))
        .collect();
    let mut out = Vec::with_capacity(into.len() + more.len());
    let mut taken = 0;
    let mut waiting = Vec::new();
    for item in more {
        match at.get(&item.0) {
            Some(&index) if index >= taken => {
                out.extend_from_slice(&into[taken..index]);
                out.append(&mut waiting);
                out.push(into[index]);
                taken = index + 1;
            }
            Some(_) => {}
            None => waiting.push(*item),
        }
    }
    out.append(&mut waiting);
    out.extend_from_slice(&into[taken..]);
    out
}

fn outside_of(segments: &[(usize, usize, Option<usize>)]) -> usize {
    segments
        .iter()
        .filter(|(_, _, inside)| inside.is_none())
        .map(|(start, end, _)| end - start)
        .sum()
}

fn struck_text(
    text: &LoroText,
    segments: &[(usize, usize, Option<usize>)],
    joined: &[(usize, Record)],
) -> Result<Struck, CollabError> {
    let mut struck = Struck::new();
    let mut records = joined.iter().peekable();
    for &(start, end, inside) in segments {
        let mut at = start;
        while let Some((spot, record)) = records.next_if(|(spot, _)| *spot < end) {
            if inside.is_none() {
                struck.push_chars(text, at, (*spot).max(at))?;
                at = (*spot).max(at);
            }
            struck.push_record(record);
        }
        if inside.is_none() {
            struck.push_chars(text, at, end)?;
        }
    }
    for (_, record) in records {
        struck.push_record(record);
    }
    Ok(struck)
}

fn start_cursor(text: &LoroText, from: usize) -> Result<Vec<u8>, CollabError> {
    text.get_cursor(from, Side::Left)
        .map(|cursor| cursor.encode())
        .ok_or_else(|| CollabError::Corrupt("a suggestion starts past its text".to_owned()))
}

fn end_cursor(text: &LoroText, to: usize) -> Result<Vec<u8>, CollabError> {
    to.checked_sub(1)
        .and_then(|last| text.get_cursor(last, Side::Right))
        .map(|cursor| cursor.encode())
        .ok_or_else(|| CollabError::Corrupt("a suggestion ends past its text".to_owned()))
}

fn anchor_cursor(text: &LoroText, at: usize) -> Result<Vec<u8>, CollabError> {
    let length = text.len_unicode();
    let cursor = if at < length {
        text.get_cursor(at, Side::Left)
    } else if length > 0 {
        text.get_cursor(length - 1, Side::Right)
    } else {
        text.get_cursor(0, Side::Left)
    };
    cursor
        .map(|cursor| cursor.encode())
        .ok_or_else(|| CollabError::Corrupt("a suggestion is anchored past its text".to_owned()))
}

fn write_range(map: &LoroMap, text: &LoroText, from: usize, to: usize) -> Result<(), CollabError> {
    map.insert(START, LoroValue::from(start_cursor(text, from)?))
        .map_err(loro_error)?;
    map.insert(END, LoroValue::from(end_cursor(text, to)?))
        .map_err(loro_error)?;
    Ok(())
}

fn delete_segments(own: &[Shrunk], from: usize, to: usize) -> Vec<(usize, usize, Option<usize>)> {
    let mut points: BTreeSet<usize> = BTreeSet::from([from, to]);
    for range in own {
        for point in [range.from, range.to] {
            if from < point && point < to {
                points.insert(point);
            }
        }
    }
    let points: Vec<usize> = points.into_iter().collect();
    points
        .windows(2)
        .map(|pair| {
            let (start, end) = (pair[0], pair[1]);
            let inside = own
                .iter()
                .enumerate()
                .filter(|(_, range)| range.from <= start && end <= range.to)
                .min_by_key(|(_, range)| range.to - range.from)
                .map(|(index, _)| index);
            (start, end, inside)
        })
        .collect()
}

fn unicode_of(text: &LoroText, utf16: usize) -> Result<usize, CollabError> {
    text.convert_pos(utf16, PosType::Utf16, PosType::Unicode)
        .ok_or_else(|| CollabError::Corrupt("a change splits a character".to_owned()))
}

fn utf16_of(text: &LoroText, unicode: usize) -> Option<usize> {
    text.convert_pos(unicode, PosType::Unicode, PosType::Utf16)
}

fn is_suggestions_root(id: &ContainerID) -> bool {
    matches!(id, ContainerID::Root { name, .. } if name.as_str() == SUGGESTIONS)
}

pub(crate) fn outside_suggestions(doc: &loro::LoroDoc, container: &ContainerID) -> bool {
    match container {
        ContainerID::Root { .. } => !is_suggestions_root(container),
        ContainerID::Normal { .. } => doc
            .get_path_to_container(container)
            .and_then(|path| path.into_iter().next())
            .is_some_and(|(root, _)| !is_suggestions_root(&root)),
    }
}

pub(crate) fn record(ids: &mut BTreeSet<String>, change: &ContainerDiff<'_>) -> bool {
    let rooted = match change.path.first() {
        Some((root, _)) => is_suggestions_root(root),
        None => is_suggestions_root(change.target),
    };
    if !rooted {
        return false;
    }
    match change.path.get(1) {
        None => {
            if let loro::event::Diff::Map(delta) = &change.diff {
                ids.extend(delta.updated.keys().map(ToString::to_string));
            }
        }
        Some((_, Index::Key(key))) => {
            ids.insert(key.to_string());
        }
        Some(_) => {}
    }
    true
}

impl ProjectDoc {
    fn suggestion_map(&self) -> LoroMap {
        self.loro().get_map(SUGGESTIONS)
    }

    fn records(&self) -> Vec<Record> {
        let mut found = Vec::new();
        self.suggestion_map().for_each(|key, value| {
            if let ValueOrContainer::Container(Container::Map(map)) = value {
                if let Some(record) = read_record(key, map) {
                    found.push(record);
                }
            }
        });
        found
    }

    fn records_in(&self, file_id: &str) -> Vec<Record> {
        self.records()
            .into_iter()
            .filter(|record| record.file == file_id)
            .collect()
    }

    fn record_of(&self, id: SuggestionId) -> Result<Record, CollabError> {
        match self.suggestion_map().get(&id.to_string()) {
            Some(ValueOrContainer::Container(Container::Map(map))) => {
                read_record(&id.to_string(), map).ok_or_else(suggestion_gone)
            }
            _ => Err(suggestion_gone()),
        }
    }

    pub(crate) fn index_suggestions(&self) -> HashMap<String, String> {
        self.records()
            .into_iter()
            .map(|record| (record.id.to_string(), record.file))
            .collect()
    }

    fn spot(&self, stored: Option<&[u8]>) -> Option<usize> {
        self.anchors().position(self.loro(), stored?)
    }

    fn live_spot(&self, text: &LoroText, stored: Option<&[u8]>) -> Option<usize> {
        let cursor = Cursor::decode(stored?).ok()?;
        if cursor.container != text.id() {
            return None;
        }
        let found = self.loro().get_cursor_pos(&cursor).ok()?;
        if found.update.is_some() {
            return None;
        }
        let at = found.current.pos;
        Some(if cursor.id.is_none() || found.current.side == Side::Left {
            at
        } else {
            at + 1
        })
    }

    fn range(&self, record: &Record) -> Option<(usize, usize)> {
        let from = self.spot(record.start.as_deref())?;
        let to = self.spot(record.end.as_deref())?;
        (from < to).then_some((from, to))
    }

    fn live_range(&self, text: &LoroText, record: &Record) -> Option<(usize, usize)> {
        let from = self.live_spot(text, record.start.as_deref())?;
        let to = self.live_spot(text, record.end.as_deref())?;
        (from < to).then_some((from, to))
    }

    fn new_record(
        &self,
        file_id: &str,
        kind: &str,
        author: AccountId,
        device: Option<DeviceId>,
        at: i64,
    ) -> Result<LoroMap, CollabError> {
        let id = SuggestionId::new_v7().to_string();
        let map = self
            .suggestion_map()
            .insert_container(&id, LoroMap::new())
            .map_err(loro_error)?;
        map.insert(FILE_ID, file_id).map_err(loro_error)?;
        map.insert(KIND, kind).map_err(loro_error)?;
        map.insert(AUTHOR, author.to_string()).map_err(loro_error)?;
        if let Some(device) = device {
            map.insert(DEVICE, device.to_string()).map_err(loro_error)?;
        }
        map.insert(CREATED_AT, at).map_err(loro_error)?;
        self.suggestion_index().insert(id, file_id.to_owned());
        Ok(map)
    }

    fn own_inserts(&self, text: &LoroText, file_id: &str, author: AccountId) -> Vec<Shrunk> {
        self.records_in(file_id)
            .into_iter()
            .filter(|record| record.kind == SuggestionKind::Insert && record.author == author)
            .filter_map(|record| {
                let (from, to) = self.live_range(text, &record)?;
                Some(Shrunk {
                    map: record.map,
                    from,
                    to,
                })
            })
            .collect()
    }

    fn own_deletes(&self, text: &LoroText, file_id: &str, author: AccountId) -> Vec<Record> {
        self.records_in(file_id)
            .into_iter()
            .filter(|record| {
                record.kind == SuggestionKind::Delete
                    && record.author == author
                    && self.live_spot(text, record.anchor.as_deref()).is_some()
            })
            .collect()
    }

    #[allow(clippy::too_many_arguments)]
    fn suggest_insert(
        &self,
        text: &LoroText,
        file_id: &str,
        at: usize,
        inserted: &str,
        author: AccountId,
        device: Option<DeviceId>,
        now: i64,
    ) -> Result<(), CollabError> {
        let count = inserted.chars().count();
        if count == 0 || self.restore_own_delete(text, file_id, at, inserted, author)? {
            return Ok(());
        }
        let own = self.own_inserts(text, file_id, author);
        let chosen = own
            .iter()
            .find(|range| range.to == at)
            .or_else(|| own.iter().find(|range| range.from < at && at < range.to))
            .or_else(|| own.iter().find(|range| range.from == at));
        text.insert(at, inserted).map_err(loro_error)?;
        match chosen {
            Some(range) => write_range(&range.map, text, range.from.min(at), range.to + count),
            None => {
                let map = self.new_record(file_id, INSERT, author, device, now)?;
                write_range(&map, text, at, at + count)
            }
        }
    }

    fn puts_back(
        &self,
        text: &LoroText,
        file_id: &str,
        (from, to): (usize, usize),
        inserted: &str,
        author: AccountId,
    ) -> Result<bool, CollabError> {
        let joined = self.joined_deletes(text, file_id, author, from, to);
        if joined.is_empty() {
            return Ok(false);
        }
        let own = self.own_inserts(text, file_id, author);
        let struck = struck_text(text, &delete_segments(&own, from, to), &joined)?;
        Ok(holds_at_an_end(&struck.text, inserted))
    }

    fn restore_own_delete(
        &self,
        text: &LoroText,
        file_id: &str,
        at: usize,
        inserted: &str,
        author: AccountId,
    ) -> Result<bool, CollabError> {
        let Some(record) = self
            .own_deletes(text, file_id, author)
            .into_iter()
            .filter(|record| self.live_spot(text, record.anchor.as_deref()) == Some(at))
            .find(|record| holds_at_an_end(&record.text, inserted))
        else {
            return Ok(false);
        };
        text.insert(at, inserted).map_err(loro_error)?;
        if record.text == inserted {
            self.drop_record_map(&record.map)?;
            return Ok(true);
        }
        let count = inserted.chars().count();
        let ids = record.ids.as_deref();
        let (rest, anchored, kept) = match record.text.strip_prefix(inserted) {
            Some(rest) => (rest, at + count, ids.and_then(|ids| ids.get(count..))),
            None => (
                record.text.strip_suffix(inserted).unwrap_or_default(),
                at,
                ids.and_then(|ids| ids.get(..ids.len().checked_sub(count)?)),
            ),
        };
        record.map.insert(TEXT, rest).map_err(loro_error)?;
        record
            .map
            .insert(ANCHOR, LoroValue::from(anchor_cursor(text, anchored)?))
            .map_err(loro_error)?;
        write_ids(&record.map, kept)?;
        Ok(true)
    }

    fn joined_deletes(
        &self,
        text: &LoroText,
        file_id: &str,
        author: AccountId,
        from: usize,
        to: usize,
    ) -> Vec<(usize, Record)> {
        let mut joined: Vec<(usize, Record)> = self
            .own_deletes(text, file_id, author)
            .into_iter()
            .filter_map(|record| {
                let at = self.live_spot(text, record.anchor.as_deref())?;
                (from <= at && at <= to).then_some((at, record))
            })
            .collect();
        joined.sort_by_key(|(at, record)| (*at, record.created_at, record.id));
        joined
    }

    fn deleted_size(
        &self,
        text: &LoroText,
        file_id: &str,
        author: AccountId,
        from: usize,
        to: usize,
    ) -> usize {
        let own = self.own_inserts(text, file_id, author);
        let nearby: usize = self
            .joined_deletes(text, file_id, author, from, to)
            .iter()
            .map(|(_, record)| record.text.chars().count())
            .sum();
        outside_of(&delete_segments(&own, from, to)) + nearby
    }

    fn fit_own_inserts(
        &self,
        text: &LoroText,
        own: &[Shrunk],
        deleted_before: &[(usize, usize)],
    ) -> Result<(), CollabError> {
        let shift = |point: usize| -> usize {
            point
                - deleted_before
                    .iter()
                    .filter(|(_, end)| *end <= point)
                    .map(|(start, end)| end - start)
                    .sum::<usize>()
        };
        for range in own {
            let touched = deleted_before
                .iter()
                .any(|(start, end)| range.from <= *start && *end <= range.to);
            if !touched {
                continue;
            }
            let (left, right) = (shift(range.from), shift(range.to));
            if left >= right {
                self.drop_record_map(&range.map)?;
            } else {
                write_range(&range.map, text, left, right)?;
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn suggest_delete(
        &self,
        text: &LoroText,
        file_id: &str,
        from: usize,
        to: usize,
        author: AccountId,
        device: Option<DeviceId>,
        now: i64,
    ) -> Result<(), CollabError> {
        if from >= to {
            return Ok(());
        }
        let own = self.own_inserts(text, file_id, author);
        let segments = delete_segments(&own, from, to);
        let mut joined = self.joined_deletes(text, file_id, author, from, to);
        let nearby: usize = joined
            .iter()
            .map(|(_, record)| record.text.chars().count())
            .sum();
        if outside_of(&segments) + nearby > MAX_DELETED_CHARS {
            return Err(too_long());
        }
        let struck = struck_text(text, &segments, &joined)?;
        text.delete(from, to - from).map_err(loro_error)?;
        let deleted: Vec<(usize, usize)> = segments
            .iter()
            .map(|(start, end, _)| (*start, *end))
            .collect();
        self.fit_own_inserts(text, &own, &deleted)?;
        joined.sort_by_key(|(_, record)| (record.created_at, record.id));
        let mut joined = joined.into_iter().map(|(_, record)| record.map);
        let kept = joined.next();
        for other in joined {
            self.drop_record_map(&other)?;
        }
        if struck.text.is_empty() {
            if let Some(map) = kept {
                self.drop_record_map(&map)?;
            }
            return Ok(());
        }
        let map = match kept {
            Some(map) => map,
            None => self.new_record(file_id, DELETE, author, device, now)?,
        };
        map.insert(TEXT, struck.text).map_err(loro_error)?;
        map.insert(ANCHOR, LoroValue::from(anchor_cursor(text, from)?))
            .map_err(loro_error)?;
        write_ids(&map, struck.ids.as_deref())
    }

    fn drop_record_map(&self, map: &LoroMap) -> Result<(), CollabError> {
        let id = map.id();
        let mut key = None;
        self.suggestion_map().for_each(|found, value| {
            if let ValueOrContainer::Container(Container::Map(other)) = value {
                if other.id() == id {
                    key = Some(found.to_owned());
                }
            }
        });
        if let Some(key) = key {
            self.suggestion_map().delete(&key).map_err(loro_error)?;
        }
        Ok(())
    }

    fn check_suggestion(
        &self,
        text: &LoroText,
        file_id: &str,
        operation: &TextOperation,
        author: AccountId,
    ) -> Result<(), CollabError> {
        let mut position = 0;
        for component in operation.components() {
            match component {
                Component::Retain(count) => position += count,
                Component::Insert(_) => {
                    unicode_of(text, position)?;
                }
                Component::Delete(count) => {
                    let from = unicode_of(text, position)?;
                    let to = unicode_of(text, position + count)?;
                    if self.deleted_size(text, file_id, author, from, to) > MAX_DELETED_CHARS {
                        return Err(too_long());
                    }
                    position += count;
                }
            }
        }
        Ok(())
    }

    pub fn suggest_operation(
        &mut self,
        file_id: &str,
        operation: &TextOperation,
        author: AccountId,
        device: Option<DeviceId>,
        now: i64,
    ) -> Result<(), CollabError> {
        self.writable()?;
        let text = self.text_of(file_id)?;
        if text.len_utf16() != operation.base_len() {
            return Err(CollabError::Corrupt(format!(
                "a change for {file_id} does not fit its text"
            )));
        }
        self.check_suggestion(&text, file_id, operation, author)?;
        let mut position = 0;
        let mut components = operation.components().iter().peekable();
        let outcome = (|| {
            while let Some(component) = components.next() {
                match component {
                    Component::Retain(count) => position += count,
                    Component::Insert(inserted) => {
                        let at = unicode_of(&text, position)?;
                        if let Some(Component::Delete(count)) = components.peek() {
                            let to = unicode_of(&text, position + count)?;
                            if self.puts_back(&text, file_id, (at, to), inserted, author)? {
                                components.next();
                                self.suggest_delete(&text, file_id, at, to, author, device, now)?;
                                self.loro().commit();
                            }
                        }
                        self.suggest_insert(&text, file_id, at, inserted, author, device, now)?;
                        position += utf16_len(inserted);
                    }
                    Component::Delete(count) => {
                        let from = unicode_of(&text, position)?;
                        let to = unicode_of(&text, position + count)?;
                        self.suggest_delete(&text, file_id, from, to, author, device, now)?;
                    }
                }
                self.loro().commit();
            }
            Ok(())
        })();
        self.loro().commit();
        outcome
    }

    fn gives_back(
        &self,
        text: &LoroText,
        file_id: &str,
        (from, to): (usize, usize),
        inserted: &str,
        author: AccountId,
    ) -> bool {
        let several = inserted.chars().nth(1).is_some();
        self.joined_deletes(text, file_id, author, from, to)
            .iter()
            .any(|(_, record)| {
                record.text == inserted || (several && record.text.contains(inserted))
            })
    }

    fn take_back(
        &mut self,
        file_id: &str,
        operation: &TextOperation,
        author: AccountId,
        device: Option<DeviceId>,
        now: i64,
    ) -> Result<(), CollabError> {
        let text = self.text_of(file_id)?;
        let mut position = 0;
        let mut components = operation.components().iter().peekable();
        while let Some(component) = components.next() {
            let count = match component {
                Component::Retain(count) => {
                    position += count;
                    continue;
                }
                Component::Insert(_) => match components.peek() {
                    Some(Component::Delete(count)) => *count,
                    _ => 0,
                },
                Component::Delete(count) => *count,
            };
            let from = unicode_of(&text, position)?;
            let to = unicode_of(&text, position + count)?;
            match component {
                Component::Insert(inserted)
                    if self.gives_back(&text, file_id, (from, to), inserted, author) =>
                {
                    if from < to {
                        components.next();
                        text.delete(from, to - from).map_err(loro_error)?;
                        self.loro().commit();
                    }
                    self.suggest_insert(&text, file_id, from, inserted, author, device, now)?;
                    position += utf16_len(inserted);
                }
                Component::Insert(inserted) => {
                    if from < to {
                        components.next();
                    }
                    let gone = text.slice(from, to).map_err(loro_error)?;
                    let mut edit = TextOperation::new();
                    edit.retain(position);
                    for part in oleafly_ot::diff(&gone, inserted).components() {
                        match part {
                            Component::Retain(count) => edit.retain(*count),
                            Component::Insert(part) => edit.insert(part),
                            Component::Delete(count) => edit.delete(*count),
                        };
                    }
                    edit.retain(text.len_utf16() - position - count);
                    self.apply_operation(file_id, &edit)?;
                    position += utf16_len(inserted);
                }
                _ => text.delete(from, to - from).map_err(loro_error)?,
            }
            self.loro().commit();
        }
        Ok(())
    }

    pub fn edit_operation(
        &mut self,
        file_id: &str,
        operation: &TextOperation,
        taking_back: Option<AccountId>,
        device: Option<DeviceId>,
        now: i64,
    ) -> Result<(), CollabError> {
        let text = self.text_of(file_id)?;
        let author = taking_back
            .filter(|_| text.len_utf16() == operation.base_len())
            .filter(|author| !self.own_deletes(&text, file_id, *author).is_empty());
        match author {
            Some(author) => self.take_back(file_id, operation, author, device, now)?,
            None => self.apply_operation(file_id, operation)?,
        }
        self.drop_empty_suggestions(file_id).map(|_| ())
    }

    pub fn suggestion_fits(
        &self,
        file_id: &str,
        operation: &TextOperation,
        author: AccountId,
    ) -> Result<bool, CollabError> {
        match self.check_suggestion(&self.text_of(file_id)?, file_id, operation, author) {
            Err(CollabError::Api { status: 413, .. }) => Ok(false),
            checked => checked.map(|()| true),
        }
    }

    pub fn suggest_text(
        &mut self,
        file_id: &str,
        content: &str,
        author: AccountId,
        device: Option<DeviceId>,
        now: i64,
    ) -> Result<TextOperation, CollabError> {
        let current = self.text(file_id)?;
        let operation = oleafly_ot::diff(&current, content);
        if !operation.is_noop() {
            self.suggest_operation(file_id, &operation, author, device, now)?;
        }
        Ok(operation)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn reply_to_suggestion(
        &mut self,
        id: SuggestionId,
        author: AccountId,
        at: i64,
        body: &str,
        mentions: &[AccountId],
        link: bool,
    ) -> Result<CommentThread, CollabError> {
        self.writable()?;
        let record = self.record_of(id)?;
        let key = id.to_string();
        let existing = record
            .thread
            .filter(|thread| {
                self.comment_thread(&record.file, *thread)
                    .ok()
                    .flatten()
                    .is_some()
            })
            .or_else(|| self.suggestion_threads(&record.file).get(&key).copied());
        let thread = match existing {
            Some(thread) => {
                self.reply_to_comment(&record.file, thread, author, at, body, mentions)?;
                thread
            }
            None => {
                let (start, end, quote) = match record.kind {
                    SuggestionKind::Insert => {
                        let text = self.text_of(&record.file)?;
                        let quote = self
                            .range(&record)
                            .and_then(|(from, to)| text.slice(from, to).ok())
                            .unwrap_or_default();
                        let (Some(start), Some(end)) = (record.start.clone(), record.end.clone())
                        else {
                            return Err(suggestion_gone());
                        };
                        (start, end, quote)
                    }
                    SuggestionKind::Delete => {
                        let Some(anchor) = record.anchor.clone() else {
                            return Err(suggestion_gone());
                        };
                        (anchor.clone(), anchor, record.text.clone())
                    }
                };
                let thread = self.open_suggestion_thread(
                    &record.file,
                    &start,
                    &end,
                    &quote,
                    &key,
                    author,
                    at,
                    body,
                    mentions,
                )?;
                if link && record.author == author {
                    record
                        .map
                        .insert(THREAD_ID, thread.to_string())
                        .map_err(loro_error)?;
                }
                self.loro().commit();
                thread
            }
        };
        self.comment_thread(&record.file, thread)?
            .ok_or_else(suggestion_gone)
    }

    pub fn suggestions(&self, file_id: &str) -> Result<Vec<Suggestion>, CollabError> {
        let text = self.text_of(file_id)?;
        let judge = self.judge();
        let threads = self.suggestion_threads(file_id);
        let mut found: Vec<Suggestion> = self
            .records_in(file_id)
            .into_iter()
            .filter_map(|record| {
                let (from, to, shown) = match record.kind {
                    SuggestionKind::Insert => {
                        let (from, to) = self.range(&record)?;
                        let shown = text.slice(from, to).ok()?;
                        (from, to, shown)
                    }
                    SuggestionKind::Delete => {
                        let at = self.spot(record.anchor.as_deref())?;
                        (at, at, record.text.clone())
                    }
                };
                Some(Suggestion {
                    id: record.id,
                    file_id: record.file.clone(),
                    kind: record.kind,
                    author: record.author,
                    created_at: record.created_at,
                    from: utf16_of(&text, from)?,
                    to: utf16_of(&text, to)?,
                    text: shown,
                    thread_id: record
                        .thread
                        .or_else(|| threads.get(&record.id.to_string()).copied()),
                    verified: judge.wrote(&record.map, &AUTHOR_KEYS, record.author),
                })
            })
            .collect();
        found.sort_by(|left, right| {
            (left.from, left.to, left.created_at, left.id).cmp(&(
                right.from,
                right.to,
                right.created_at,
                right.id,
            ))
        });
        Ok(found)
    }

    pub fn suggestion_counts(&self) -> BTreeMap<String, usize> {
        let mut files: BTreeSet<String> = BTreeSet::new();
        for record in self.records() {
            files.insert(record.file);
        }
        files
            .into_iter()
            .filter_map(|file| {
                let pending = self.suggestions(&file).ok()?.len();
                (pending > 0).then_some((file, pending))
            })
            .collect()
    }

    pub fn suggestion_file(&self, id: SuggestionId) -> Result<String, CollabError> {
        Ok(self.record_of(id)?.file)
    }

    pub fn suggestion_author(&self, id: SuggestionId) -> Result<AccountId, CollabError> {
        Ok(self.record_of(id)?.author)
    }

    fn settle(&self, record: &Record, keep_text: bool, live: bool) -> Result<(), CollabError> {
        if self.suggestion_map().get(&record.id.to_string()).is_none() {
            return Ok(());
        }
        if !live && record.kind == SuggestionKind::Delete {
            let overlapping = self.overlapping(record);
            if overlapping.len() > 1 {
                return self.settle_together(&overlapping, keep_text);
            }
        }
        let text = self.text_of(&record.file)?;
        if !keep_text {
            match record.kind {
                SuggestionKind::Insert => {
                    let range = if live {
                        let from = self.live_spot(&text, record.start.as_deref());
                        let to = self.live_spot(&text, record.end.as_deref());
                        match (from, to) {
                            (Some(from), Some(to)) => (from < to).then_some((from, to)),
                            _ => return Err(changed_under()),
                        }
                    } else {
                        self.range(record)
                    };
                    if let Some((from, to)) = range {
                        text.delete(from, to - from).map_err(loro_error)?;
                    }
                }
                SuggestionKind::Delete => {
                    let at = if live {
                        self.live_spot(&text, record.anchor.as_deref())
                            .ok_or_else(changed_under)?
                    } else {
                        self.spot(record.anchor.as_deref())
                            .ok_or_else(suggestion_gone)?
                    };
                    if !record.text.is_empty() {
                        text.insert(at.min(text.len_unicode()), &record.text)
                            .map_err(loro_error)?;
                    }
                }
            }
        }
        self.suggestion_map()
            .delete(&record.id.to_string())
            .map_err(loro_error)?;
        Ok(())
    }

    fn overlapping(&self, record: &Record) -> Vec<Record> {
        let Some(chars) = record.chars() else {
            return Vec::new();
        };
        let mut claimed: BTreeSet<CharId> = chars.iter().map(|(id, _)| *id).collect();
        let mut others: Vec<(Record, Vec<(CharId, char)>)> = self
            .records_in(&record.file)
            .into_iter()
            .filter(|other| other.kind == SuggestionKind::Delete && other.id != record.id)
            .filter_map(|other| {
                let chars = other.chars()?;
                Some((other, chars))
            })
            .collect();
        let mut found = vec![(record.id, chars)];
        while let Some(index) = others
            .iter()
            .position(|(_, chars)| chars.iter().any(|(id, _)| claimed.contains(id)))
        {
            let (other, chars) = others.swap_remove(index);
            claimed.extend(chars.iter().map(|(id, _)| *id));
            found.push((other.id, chars));
        }
        found
            .into_iter()
            .filter_map(|(id, _)| self.record_of(id).ok())
            .collect()
    }

    fn settle_together(&self, records: &[Record], keep_text: bool) -> Result<(), CollabError> {
        if !keep_text {
            let mut merged: Vec<(CharId, char)> = Vec::new();
            for record in records {
                merged = woven(&merged, &record.chars().unwrap_or_default());
            }
            let last = merged.last().map(|(id, _)| *id);
            let closing = records
                .iter()
                .find(|record| record.ids.as_ref().and_then(|ids| ids.last()).copied() == last)
                .unwrap_or(&records[0]);
            let text = self.text_of(&closing.file)?;
            let at = self
                .spot(closing.anchor.as_deref())
                .ok_or_else(suggestion_gone)?;
            let restored: String = merged.iter().map(|(_, character)| *character).collect();
            if !restored.is_empty() {
                text.insert(at.min(text.len_unicode()), &restored)
                    .map_err(loro_error)?;
            }
        }
        for record in records {
            self.suggestion_map()
                .delete(&record.id.to_string())
                .map_err(loro_error)?;
        }
        Ok(())
    }

    fn settle_all(
        &mut self,
        ids: &[SuggestionId],
        keep_text: bool,
        by: Option<AccountId>,
    ) -> Result<BTreeSet<String>, CollabError> {
        self.writable()?;
        let records = ids
            .iter()
            .map(|id| self.record_of(*id))
            .collect::<Result<Vec<_>, _>>()?;
        if let Some(by) = by {
            if records.iter().any(|record| record.author != by) {
                return Err(not_yours());
            }
        }
        let mut files = BTreeSet::new();
        for record in &records {
            self.settle(record, keep_text, by.is_some())?;
            self.loro().commit();
            files.insert(record.file.clone());
        }
        Ok(files)
    }

    pub fn accept_suggestions(
        &mut self,
        ids: &[SuggestionId],
    ) -> Result<BTreeSet<String>, CollabError> {
        self.settle_all(ids, true, None)
    }

    pub fn reject_suggestions(
        &mut self,
        ids: &[SuggestionId],
    ) -> Result<BTreeSet<String>, CollabError> {
        self.settle_all(ids, false, None)
    }

    pub fn withdraw_suggestions(
        &mut self,
        ids: &[SuggestionId],
        by: AccountId,
    ) -> Result<BTreeSet<String>, CollabError> {
        self.settle_all(ids, false, Some(by))
    }

    fn ids_in(&self, file_id: &str) -> Vec<SuggestionId> {
        self.records_in(file_id)
            .into_iter()
            .map(|record| record.id)
            .collect()
    }

    pub fn accept_file_suggestions(&mut self, file_id: &str) -> Result<usize, CollabError> {
        self.text_of(file_id)?;
        let ids = self.ids_in(file_id);
        self.settle_all(&ids, true, None)?;
        Ok(ids.len())
    }

    pub fn reject_file_suggestions(&mut self, file_id: &str) -> Result<usize, CollabError> {
        self.text_of(file_id)?;
        let mut records = self.records_in(file_id);
        records.sort_by_key(|record| (record.created_at, record.id));
        let ids: Vec<SuggestionId> = records.into_iter().map(|record| record.id).collect();
        self.settle_all(&ids, false, None)?;
        Ok(ids.len())
    }

    pub fn holds_suggestions(&self, file_id: &str) -> bool {
        let mut found = false;
        self.suggestion_map().for_each(|_, value| {
            if let ValueOrContainer::Container(Container::Map(map)) = value {
                found |= matches!(
                    map.get(FILE_ID),
                    Some(ValueOrContainer::Value(LoroValue::String(file))) if file.as_str() == file_id
                );
            }
        });
        found
    }

    pub fn drop_suggestions_changed_since(
        &mut self,
        file_id: &str,
        older: &ProjectDoc,
    ) -> Result<bool, CollabError> {
        let kept = older.suggestion_map();
        let newer: Vec<String> = self
            .records_in(file_id)
            .into_iter()
            .filter(|record| match kept.get(&record.id.to_string()) {
                Some(ValueOrContainer::Container(Container::Map(then))) => {
                    then.get_deep_value() != record.map.get_deep_value()
                }
                _ => true,
            })
            .map(|record| record.id.to_string())
            .collect();
        for id in &newer {
            self.suggestion_map().delete(id).map_err(loro_error)?;
        }
        if !newer.is_empty() {
            self.loro().commit();
        }
        Ok(self.drop_empty_suggestions(file_id)? || !newer.is_empty())
    }

    pub fn drop_empty_suggestions(&mut self, file_id: &str) -> Result<bool, CollabError> {
        let empty: Vec<String> = self
            .records_in(file_id)
            .into_iter()
            .filter(|record| record.kind == SuggestionKind::Insert && self.range(record).is_none())
            .map(|record| record.id.to_string())
            .collect();
        if empty.is_empty() {
            return Ok(false);
        }
        for id in &empty {
            self.suggestion_map().delete(id).map_err(loro_error)?;
        }
        self.loro().commit();
        Ok(true)
    }

    pub fn files_of_suggestions(&self, ids: &BTreeSet<String>) -> BTreeSet<String> {
        let current = self.index_suggestions();
        let mut known = self.suggestion_index();
        let files = ids
            .iter()
            .filter_map(|id| current.get(id).or_else(|| known.get(id)).cloned())
            .collect();
        *known = current;
        files
    }

    pub fn pending_suggestions(&self) -> usize {
        self.suggestion_counts().values().sum()
    }
}

#[cfg(test)]
mod tests {
    use loro::{ExportMode, LoroDoc, VersionVector};
    use oleafly_collab_protocol::projects::ProjectRole;
    use oleafly_server::role_guard::{judge, RoleRule, RoleVerdict};

    use super::*;
    use crate::doc::NodeKind;

    const TEXT_START: &str = "Hello world\n";

    fn account(seed: u8) -> AccountId {
        format!("01920000-0000-7000-8000-0000000000{seed:02x}")
            .parse()
            .unwrap()
    }

    fn rae() -> AccountId {
        account(0xa1)
    }

    fn sam() -> AccountId {
        account(0xa2)
    }

    struct Room {
        owner: ProjectDoc,
        file: String,
    }

    fn room(text: &str) -> Room {
        let mut owner = ProjectDoc::create().unwrap();
        owner.set_author(&account(0x01).to_string(), "Owen");
        let file = owner
            .add_node(None, "main.tex", NodeKind::Text, None, text)
            .unwrap();
        Room { owner, file }
    }

    fn joined(room: &Room, who: AccountId) -> ProjectDoc {
        let mut doc = ProjectDoc::load(&room.owner.snapshot().unwrap()).unwrap();
        doc.set_author(&who.to_string(), "Someone");
        doc
    }

    fn sync(from: &ProjectDoc, to: &mut ProjectDoc) {
        to.import(&from.export_since(&to.version()).unwrap())
            .unwrap();
    }

    fn units(text: &str) -> usize {
        text.encode_utf16().count()
    }

    fn replacing(before: &str, after: &str) -> TextOperation {
        let words =
            |text: &str| -> Vec<String> { text.split_inclusive(' ').map(str::to_owned).collect() };
        let (old, new) = (words(before), words(after));
        let head = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
        let room = old.len().min(new.len()) - head;
        let ends = old.iter().rev().zip(new.iter().rev());
        let tail = ends.take(room).take_while(|(a, b)| a == b).count();
        let kept = |words: &[String]| units(&words.concat());
        let mut operation = TextOperation::new();
        operation
            .retain(kept(&old[..head]))
            .insert(&new[head..new.len() - tail].concat())
            .delete(kept(&old[head..old.len() - tail]))
            .retain(kept(&old[old.len() - tail..]));
        operation
    }

    fn insert_op(doc: &ProjectDoc, file: &str, at: usize, inserted: &str) -> TextOperation {
        let length = units(&doc.text(file).unwrap());
        let mut operation = TextOperation::new();
        operation.retain(at).insert(inserted).retain(length - at);
        operation
    }

    fn delete_op(doc: &ProjectDoc, file: &str, from: usize, to: usize) -> TextOperation {
        let length = units(&doc.text(file).unwrap());
        let mut operation = TextOperation::new();
        operation.retain(from).delete(to - from).retain(length - to);
        operation
    }

    struct Checked {
        held: Vec<u8>,
    }

    impl Checked {
        fn of(doc: &ProjectDoc) -> Checked {
            Checked {
                held: doc.snapshot().unwrap(),
            }
        }

        fn allows(&mut self, doc: &ProjectDoc, since: &VersionVector, who: AccountId) -> bool {
            self.allows_as(doc, since, who, ProjectRole::Reviewer)
        }

        fn allows_as(
            &mut self,
            doc: &ProjectDoc,
            since: &VersionVector,
            who: AccountId,
            role: ProjectRole,
        ) -> bool {
            let update = doc.export_since(since).unwrap();
            let server = LoroDoc::new();
            server.import(&self.held).unwrap();
            let rule = RoleRule {
                role,
                account: who,
                comments_off: false,
            };
            let (verdict, _) = judge(&server, &update, &rule);
            self.held = server.export(ExportMode::Snapshot).unwrap();
            verdict == RoleVerdict::Allowed
        }
    }

    fn suggest(doc: &mut ProjectDoc, file: &str, operation: TextOperation, who: AccountId) {
        doc.suggest_operation(file, &operation, who, None, 10)
            .unwrap();
    }

    fn type_suggestion(
        doc: &mut ProjectDoc,
        checked: &mut Checked,
        file: &str,
        at: usize,
        typed: &str,
        who: AccountId,
    ) {
        let mut at = at;
        for character in typed.chars() {
            let since = doc.version();
            let operation = insert_op(doc, file, at, &character.to_string());
            suggest(doc, file, operation, who);
            assert!(checked.allows(doc, &since, who), "typing {character:?}");
            at += character.len_utf16();
        }
    }

    fn shown(doc: &ProjectDoc, file: &str) -> Vec<(SuggestionKind, usize, usize, String)> {
        doc.suggestions(file)
            .unwrap()
            .into_iter()
            .map(|found| (found.kind, found.from, found.to, found.text))
            .collect()
    }

    #[test]
    fn typing_in_suggesting_mode_keeps_the_text_and_records_one_insertion() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        type_suggestion(&mut rae_doc, &mut checked, &room.file, 5, ", dear", rae());
        assert_eq!(rae_doc.text(&room.file).unwrap(), "Hello, dear world\n");
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Insert, 5, 11, ", dear".to_owned())]
        );
        let found = &rae_doc.suggestions(&room.file).unwrap()[0];
        assert_eq!(found.author, rae());
        assert!(found.verified);
        type_suggestion(&mut rae_doc, &mut checked, &room.file, 5, "!", rae());
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Insert, 5, 12, "!, dear".to_owned())]
        );
    }

    #[test]
    fn deleting_in_suggesting_mode_strikes_the_text_and_coalesces_backspaces() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        for at in [11, 10, 9] {
            let since = rae_doc.version();
            let operation = delete_op(&rae_doc, &room.file, at - 1, at);
            suggest(&mut rae_doc, &room.file, operation, rae());
            assert!(checked.allows(&rae_doc, &since, rae()));
        }
        assert_eq!(rae_doc.text(&room.file).unwrap(), "Hello wo\n");
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Delete, 8, 8, "rld".to_owned())]
        );
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 8, 9);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Delete, 8, 8, "rld\n".to_owned())]
        );
    }

    #[test]
    fn deleting_inside_an_own_insertion_shrinks_it_and_an_empty_one_is_dropped() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        type_suggestion(&mut rae_doc, &mut checked, &room.file, 5, "abc", rae());
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 6, 7);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Insert, 5, 7, "ac".to_owned())]
        );
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 5, 7);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert!(shown(&rae_doc, &room.file).is_empty());
        assert_eq!(rae_doc.text(&room.file).unwrap(), TEXT_START);
        assert!(rae_doc.records_in(&room.file).is_empty());
    }

    #[test]
    fn a_deletion_across_an_own_insertion_strikes_only_what_was_there_before() {
        let room = room("ABCD\n");
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        type_suggestion(&mut rae_doc, &mut checked, &room.file, 2, "xyz", rae());
        assert_eq!(rae_doc.text(&room.file).unwrap(), "ABxyzCD\n");
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 1, 6);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(rae_doc.text(&room.file).unwrap(), "AD\n");
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Delete, 1, 1, "BC".to_owned())]
        );
        rae_doc.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(rae_doc.text(&room.file).unwrap(), "ABCD\n");
    }

    #[test]
    fn replacing_a_word_is_a_deletion_and_an_insertion() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        let since = rae_doc.version();
        let length = units(TEXT_START);
        let mut operation = TextOperation::new();
        operation
            .retain(6)
            .delete(5)
            .insert("there")
            .retain(length - 11);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(rae_doc.text(&room.file).unwrap(), "Hello there\n");
        let found = shown(&rae_doc, &room.file);
        assert_eq!(found.len(), 2, "{found:?}");
        assert!(found.contains(&(SuggestionKind::Insert, 6, 11, "there".to_owned())));
        assert!(found
            .iter()
            .any(|(kind, _, _, text)| *kind == SuggestionKind::Delete && text == "world"));
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        owner.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(owner.text(&room.file).unwrap(), TEXT_START);
        assert!(shown(&owner, &room.file).is_empty());
    }

    #[test]
    fn accepting_keeps_the_text_and_rejecting_puts_the_original_back() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let operation = insert_op(&rae_doc, &room.file, 5, ", dear");
        suggest(&mut rae_doc, &room.file, operation, rae());
        let operation = delete_op(&rae_doc, &room.file, 0, 5);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert_eq!(rae_doc.text(&room.file).unwrap(), ", dear world\n");
        let ids: Vec<(SuggestionKind, SuggestionId)> = rae_doc
            .suggestions(&room.file)
            .unwrap()
            .into_iter()
            .map(|found| (found.kind, found.id))
            .collect();
        let insertion = ids
            .iter()
            .find(|(kind, _)| *kind == SuggestionKind::Insert)
            .unwrap()
            .1;
        let deletion = ids
            .iter()
            .find(|(kind, _)| *kind == SuggestionKind::Delete)
            .unwrap()
            .1;
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        let mut accepted = ProjectDoc::load(&owner.snapshot().unwrap()).unwrap();
        accepted.accept_suggestions(&[insertion]).unwrap();
        assert_eq!(accepted.text(&room.file).unwrap(), ", dear world\n");
        accepted.reject_suggestions(&[deletion]).unwrap();
        assert_eq!(accepted.text(&room.file).unwrap(), "Hello, dear world\n");
        assert!(shown(&accepted, &room.file).is_empty());
        owner.accept_file_suggestions(&room.file).unwrap();
        assert_eq!(owner.text(&room.file).unwrap(), ", dear world\n");
        assert!(shown(&owner, &room.file).is_empty());
        assert!(matches!(
            owner.accept_suggestions(&[insertion]),
            Err(CollabError::Api { code, .. }) if code == "suggestion_not_found"
        ));
    }

    #[test]
    fn only_the_author_withdraws_and_a_withdrawal_puts_the_text_back() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        type_suggestion(&mut rae_doc, &mut checked, &room.file, 11, "!", rae());
        let operation = delete_op(&rae_doc, &room.file, 0, 6);
        let since = rae_doc.version();
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        let ids: Vec<SuggestionId> = rae_doc
            .suggestions(&room.file)
            .unwrap()
            .into_iter()
            .map(|found| found.id)
            .collect();
        assert!(matches!(
            rae_doc.withdraw_suggestions(&ids, sam()),
            Err(CollabError::Api { code, .. }) if code == "suggestion_not_yours"
        ));
        let since = rae_doc.version();
        rae_doc.withdraw_suggestions(&ids, rae()).unwrap();
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(rae_doc.text(&room.file).unwrap(), TEXT_START);
        assert!(shown(&rae_doc, &room.file).is_empty());
    }

    #[test]
    fn an_editor_typing_inside_a_suggestion_keeps_it_whole_and_deleting_it_all_drops_it() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let operation = insert_op(&rae_doc, &room.file, 5, " big");
        suggest(&mut rae_doc, &room.file, operation, rae());
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        let operation = insert_op(&owner, &room.file, 7, "!");
        owner.apply_operation(&room.file, &operation).unwrap();
        owner.drop_empty_suggestions(&room.file).unwrap();
        assert_eq!(
            shown(&owner, &room.file),
            vec![(SuggestionKind::Insert, 5, 10, " b!ig".to_owned())]
        );
        let operation = insert_op(&owner, &room.file, 0, ">> ");
        owner.apply_operation(&room.file, &operation).unwrap();
        assert_eq!(
            shown(&owner, &room.file),
            vec![(SuggestionKind::Insert, 8, 13, " b!ig".to_owned())]
        );
        let operation = delete_op(&owner, &room.file, 8, 13);
        owner.apply_operation(&room.file, &operation).unwrap();
        assert!(owner.drop_empty_suggestions(&room.file).unwrap());
        assert!(owner.records_in(&room.file).is_empty());
        sync(&owner, &mut rae_doc);
        assert!(shown(&rae_doc, &room.file).is_empty());
    }

    #[test]
    fn positions_are_counted_in_utf16_units() {
        let room = room("A 🦊 fox\n");
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        type_suggestion(&mut rae_doc, &mut checked, &room.file, 4, "🪸x", rae());
        assert_eq!(rae_doc.text(&room.file).unwrap(), "A 🦊🪸x fox\n");
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Insert, 4, 7, "🪸x".to_owned())]
        );
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 2, 4);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert!(shown(&rae_doc, &room.file).contains(&(
            SuggestionKind::Delete,
            2,
            2,
            "🦊".to_owned()
        )));
    }

    #[test]
    fn two_reviewers_suggesting_at_once_converge() {
        let room = room("One two three four\n");
        let mut rae_doc = joined(&room, rae());
        let mut sam_doc = joined(&room, sam());
        let mut rae_checked = Checked::of(&rae_doc);
        let mut sam_checked = Checked::of(&sam_doc);
        type_suggestion(&mut rae_doc, &mut rae_checked, &room.file, 3, " and", rae());
        let since = sam_doc.version();
        let operation = delete_op(&sam_doc, &room.file, 3, 7);
        suggest(&mut sam_doc, &room.file, operation, sam());
        assert!(sam_checked.allows(&sam_doc, &since, sam()));
        type_suggestion(&mut sam_doc, &mut sam_checked, &room.file, 9, "!", sam());
        let to_sam = rae_doc.export_since(&sam_doc.version()).unwrap();
        let to_rae = sam_doc.export_since(&rae_doc.version()).unwrap();
        sam_doc.import(&to_sam).unwrap();
        rae_doc.import(&to_rae).unwrap();
        assert_eq!(
            rae_doc.text(&room.file).unwrap(),
            sam_doc.text(&room.file).unwrap()
        );
        let listed = |doc: &ProjectDoc| -> Vec<(SuggestionId, usize, usize, String)> {
            doc.suggestions(&room.file)
                .unwrap()
                .into_iter()
                .map(|found| (found.id, found.from, found.to, found.text))
                .collect()
        };
        assert_eq!(listed(&rae_doc), listed(&sam_doc));
        assert_eq!(listed(&rae_doc).len(), 3);
        let mut merged = Checked::of(&rae_doc);
        type_suggestion(&mut rae_doc, &mut merged, &room.file, 0, "> ", rae());
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        sync(&sam_doc, &mut owner);
        owner.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(owner.text(&room.file).unwrap(), "One two three four\n");
        sync(&owner, &mut rae_doc);
        sync(&owner, &mut sam_doc);
        assert_eq!(rae_doc.text(&room.file).unwrap(), "One two three four\n");
        assert_eq!(sam_doc.text(&room.file).unwrap(), "One two three four\n");
        assert!(listed(&sam_doc).is_empty());
    }

    #[test]
    fn a_written_text_from_a_tool_becomes_suggestions() {
        let room = room("alpha beta gamma\n");
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        let since = rae_doc.version();
        rae_doc
            .suggest_text(&room.file, "alpha BETA gamma delta\n", rae(), None, 10)
            .unwrap();
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(
            rae_doc.text(&room.file).unwrap(),
            "alpha BETA gamma delta\n"
        );
        assert!(!shown(&rae_doc, &room.file).is_empty());
        rae_doc.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(rae_doc.text(&room.file).unwrap(), "alpha beta gamma\n");
    }

    #[test]
    fn a_deletion_larger_than_a_suggestion_holds_is_refused_and_changes_nothing() {
        let long = "x".repeat(MAX_DELETED_CHARS + 10);
        let room = room(&long);
        let mut rae_doc = joined(&room, rae());
        let operation = delete_op(&rae_doc, &room.file, 0, MAX_DELETED_CHARS + 1);
        assert!(matches!(
            rae_doc.suggest_operation(&room.file, &operation, rae(), None, 10),
            Err(CollabError::Api { code, .. }) if code == "suggestion_too_long"
        ));
        assert_eq!(rae_doc.text(&room.file).unwrap(), long);
        let operation = delete_op(&rae_doc, &room.file, 5, 6);
        suggest(&mut rae_doc, &room.file, operation, rae());
        let operation = delete_op(&rae_doc, &room.file, 0, 5);
        suggest(&mut rae_doc, &room.file, operation, rae());
        let operation = delete_op(&rae_doc, &room.file, 0, MAX_DELETED_CHARS - 2);
        assert!(rae_doc
            .suggest_operation(&room.file, &operation, rae(), None, 10)
            .is_err());
        assert_eq!(
            rae_doc.text(&room.file).unwrap().chars().count(),
            MAX_DELETED_CHARS + 4
        );
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Delete, 0, 0, "x".repeat(6))]
        );
    }

    #[test]
    fn a_reply_opens_one_thread_on_a_suggestion_and_later_replies_join_it() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        type_suggestion(&mut rae_doc, &mut checked, &room.file, 5, ", dear", rae());
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 12, 17);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        let listed = rae_doc.suggestions(&room.file).unwrap();
        let (insertion, deletion) = (listed[0].id, listed[1].id);
        let since = rae_doc.version();
        let opened = rae_doc
            .reply_to_suggestion(insertion, rae(), 20, "Why this word?", &[], true)
            .unwrap();
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(opened.anchor.quote, ", dear");
        assert_eq!(
            opened.anchor.range.map(|range| (range.from, range.to)),
            Some((5, 11))
        );
        let mut sam_doc = joined(&room, sam());
        sync(&rae_doc, &mut sam_doc);
        let since = sam_doc.version();
        let joined_thread = sam_doc
            .reply_to_suggestion(insertion, sam(), 21, "Agreed", &[], false)
            .unwrap();
        assert!(checked.allows_as(&sam_doc, &since, sam(), ProjectRole::Commenter));
        assert_eq!(joined_thread.id, opened.id);
        assert_eq!(joined_thread.messages.len(), 2);
        let since = sam_doc.version();
        let struck = sam_doc
            .reply_to_suggestion(deletion, sam(), 22, "Keep this", &[], false)
            .unwrap();
        assert!(checked.allows_as(&sam_doc, &since, sam(), ProjectRole::Commenter));
        assert_eq!(struck.anchor.quote, "world");
        assert_ne!(struck.id, opened.id);
        let threads: Vec<Option<CommentId>> = sam_doc
            .suggestions(&room.file)
            .unwrap()
            .into_iter()
            .map(|found| found.thread_id)
            .collect();
        assert_eq!(threads, vec![Some(opened.id), Some(struck.id)]);
        let again = sam_doc
            .reply_to_suggestion(deletion, sam(), 23, "Still", &[], false)
            .unwrap();
        assert_eq!(again.id, struck.id);
    }

    #[test]
    fn a_suggestion_made_here_and_settled_elsewhere_still_names_its_file() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let operation = insert_op(&rae_doc, &room.file, 5, ", dear");
        suggest(&mut rae_doc, &room.file, operation, rae());
        let made = rae_doc.suggestions(&room.file).unwrap()[0].id;
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        owner.accept_suggestions(&[made]).unwrap();
        let imported = rae_doc
            .import(&owner.export_since(&rae_doc.version()).unwrap())
            .unwrap();
        assert_eq!(
            imported.changes.suggestions,
            BTreeSet::from([made.to_string()])
        );
        assert_eq!(
            rae_doc.files_of_suggestions(&imported.changes.suggestions),
            BTreeSet::from([room.file.clone()])
        );
        assert!(shown(&rae_doc, &room.file).is_empty());
    }

    #[test]
    fn counts_list_files_with_pending_suggestions() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        assert!(rae_doc.suggestion_counts().is_empty());
        let operation = insert_op(&rae_doc, &room.file, 0, "Oh. ");
        suggest(&mut rae_doc, &room.file, operation, rae());
        let operation = delete_op(&rae_doc, &room.file, 10, 15);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert_eq!(
            rae_doc.suggestion_counts(),
            BTreeMap::from([(room.file.clone(), 2)])
        );
        assert_eq!(rae_doc.pending_suggestions(), 2);
    }

    #[test]
    fn a_replace_whose_deletion_is_refused_writes_nothing_however_often_it_is_sent() {
        let long = "x".repeat(MAX_DELETED_CHARS + 10);
        let room = room(&long);
        let mut rae_doc = joined(&room, rae());
        let since = rae_doc.version();
        let mut operation = TextOperation::new();
        operation
            .insert("pasted")
            .delete(MAX_DELETED_CHARS + 1)
            .retain(9);
        for _ in 0..2 {
            assert!(matches!(
                rae_doc.suggest_operation(&room.file, &operation, rae(), None, 10),
                Err(CollabError::Api { code, .. }) if code == "suggestion_too_long"
            ));
        }
        assert_eq!(rae_doc.text(&room.file).unwrap(), long);
        assert!(shown(&rae_doc, &room.file).is_empty());
        assert!(!rae_doc.has_changes_since(&since));
    }

    #[test]
    fn a_tool_write_with_edits_far_apart_suggests_each_edit_on_its_own() {
        let body = "a line of text\n".repeat(3_000);
        let room = room(&format!("Teh start\n{body}teh end\n"));
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        let since = rae_doc.version();
        rae_doc
            .suggest_text(
                &room.file,
                &format!("The start\n{body}the end\n"),
                rae(),
                None,
                10,
            )
            .unwrap();
        assert!(checked.allows(&rae_doc, &since, rae()));
        let found = shown(&rae_doc, &room.file);
        assert!(!found.is_empty());
        assert!(
            found
                .iter()
                .all(|(_, _, _, text)| text.chars().count() < 10),
            "{found:?}"
        );
        rae_doc.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(
            rae_doc.text(&room.file).unwrap(),
            format!("Teh start\n{body}teh end\n")
        );
    }

    #[test]
    fn a_deletion_over_an_earlier_deletion_keeps_the_text_in_order() {
        let room = room("The quick brown fox.\n");
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 4, 10);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(rae_doc.text(&room.file).unwrap(), "The brown fox.\n");
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 0, 14);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(
                SuggestionKind::Delete,
                0,
                0,
                "The quick brown fox.".to_owned()
            )]
        );
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        owner.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(owner.text(&room.file).unwrap(), "The quick brown fox.\n");
    }

    #[test]
    fn a_deletion_across_an_own_insertion_and_an_earlier_deletion_keeps_the_order() {
        let room = room("ABCDEF\n");
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 3, 4);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        type_suggestion(&mut rae_doc, &mut checked, &room.file, 1, "xy", rae());
        assert_eq!(rae_doc.text(&room.file).unwrap(), "AxyBCEF\n");
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 0, 6);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Delete, 0, 0, "ABCDE".to_owned())]
        );
        rae_doc.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(rae_doc.text(&room.file).unwrap(), "ABCDEF\n");
    }

    #[test]
    fn undoing_a_suggested_deletion_takes_it_back() {
        let room = room("A very big dog\n");
        let mut rae_doc = joined(&room, rae());
        let mut checked = Checked::of(&rae_doc);
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 2, 7);
        suggest(&mut rae_doc, &room.file, operation, rae());
        let operation = insert_op(&rae_doc, &room.file, 2, "very ");
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(rae_doc.text(&room.file).unwrap(), "A very big dog\n");
        assert!(shown(&rae_doc, &room.file).is_empty());
        let since = rae_doc.version();
        for at in [6, 5, 4, 3, 2] {
            let operation = delete_op(&rae_doc, &room.file, at, at + 1);
            suggest(&mut rae_doc, &room.file, operation, rae());
        }
        assert!(checked.allows(&rae_doc, &since, rae()));
        let since = rae_doc.version();
        let operation = insert_op(&rae_doc, &room.file, 2, "ve");
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(checked.allows(&rae_doc, &since, rae()));
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![(SuggestionKind::Delete, 4, 4, "ry ".to_owned())]
        );
        let operation = insert_op(&rae_doc, &room.file, 4, "x");
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert_eq!(shown(&rae_doc, &room.file).len(), 2);
        rae_doc.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(rae_doc.text(&room.file).unwrap(), "A very big dog\n");
    }

    #[test]
    fn undoing_a_suggested_replacement_takes_it_back() {
        for (before, after) in [
            ("The results are good.\n", "The findings are good.\n"),
            ("The results are good.\n", "The results are good and new.\n"),
            ("one two three\n", "one three\n"),
            ("é😀 one\n", "é🎉🎉 one\n"),
        ] {
            let room = room(before);
            let mut rae_doc = joined(&room, rae());
            let mut checked = Checked::of(&rae_doc);
            let since = rae_doc.version();
            let forward = replacing(before, after);
            suggest(&mut rae_doc, &room.file, forward, rae());
            assert_eq!(rae_doc.text(&room.file).unwrap(), after);
            assert!(!shown(&rae_doc, &room.file).is_empty());
            let back = replacing(after, before);
            suggest(&mut rae_doc, &room.file, back, rae());
            assert!(checked.allows(&rae_doc, &since, rae()));
            assert_eq!(rae_doc.text(&room.file).unwrap(), before);
            assert_eq!(shown(&rae_doc, &room.file), vec![], "{before:?}");
            let again = replacing(before, after);
            suggest(&mut rae_doc, &room.file, again, rae());
            rae_doc.reject_file_suggestions(&room.file).unwrap();
            assert_eq!(rae_doc.text(&room.file).unwrap(), before);
        }
    }

    #[test]
    fn a_plain_edit_takes_back_only_the_suggestions_whose_words_it_restores() {
        let room = room("one two three four five\n");
        let mut rae_doc = joined(&room, rae());
        let since = |doc: &ProjectDoc| shown(doc, &room.file);
        let steps = [
            ("one two three four five\n", "one three four five\n"),
            ("one three four five\n", "one three 4 five\n"),
        ];
        for (before, after) in steps {
            suggest(&mut rae_doc, &room.file, replacing(before, after), rae());
        }
        assert_eq!(since(&rae_doc).len(), 3);
        let plain = |doc: &mut ProjectDoc, before: &str, after: &str| {
            let operation = replacing(before, after);
            doc.edit_operation(&room.file, &operation, Some(rae()), None, 1)
                .unwrap();
            assert_eq!(doc.text(&room.file).unwrap(), after);
        };
        plain(&mut rae_doc, "one three 4 five\n", "one three 4 five six\n");
        assert_eq!(since(&rae_doc).len(), 3);
        plain(
            &mut rae_doc,
            "one three 4 five six\n",
            "one three four five six\n",
        );
        assert_eq!(
            since(&rae_doc),
            vec![(SuggestionKind::Delete, 4, 4, "two ".to_owned())]
        );
        plain(
            &mut rae_doc,
            "one three four five six\n",
            "one two three four five six\n",
        );
        assert_eq!(since(&rae_doc), vec![]);
    }

    #[test]
    fn restoring_words_from_the_middle_of_a_deletion_rejects_to_the_original() {
        let original = "one two three four five\n";
        let room = room(original);
        let mut rae_doc = joined(&room, rae());
        let gone = replacing(original, "one five\n");
        suggest(&mut rae_doc, &room.file, gone, rae());
        let back = replacing("one five\n", "one three five\n");
        rae_doc
            .edit_operation(&room.file, &back, Some(rae()), None, 1)
            .unwrap();
        assert_eq!(rae_doc.text(&room.file).unwrap(), "one three five\n");
        rae_doc.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(rae_doc.text(&room.file).unwrap(), original);
    }

    #[test]
    fn undoing_a_replacement_a_coauthor_accepted_suggests_the_old_words_again() {
        let room = room("The results are good.\n");
        let mut rae_doc = joined(&room, rae());
        let forward = replacing("The results are good.\n", "The findings are good.\n");
        suggest(&mut rae_doc, &room.file, forward, rae());
        rae_doc.accept_file_suggestions(&room.file).unwrap();
        let back = replacing("The findings are good.\n", "The results are good.\n");
        suggest(&mut rae_doc, &room.file, back, rae());
        assert_eq!(
            shown(&rae_doc, &room.file),
            vec![
                (SuggestionKind::Insert, 4, 12, "results ".to_owned()),
                (SuggestionKind::Delete, 12, 12, "findings ".to_owned()),
            ]
        );
        rae_doc.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(
            rae_doc.text(&room.file).unwrap(),
            "The findings are good.\n"
        );
    }

    #[test]
    fn an_owner_replying_to_a_reviewers_suggestion_keeps_it_verified() {
        let room = room(TEXT_START);
        let mut rae_doc = joined(&room, rae());
        let operation = insert_op(&rae_doc, &room.file, 5, ", dear");
        suggest(&mut rae_doc, &room.file, operation, rae());
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        let owen = account(0x01);
        let (owner_peer, rae_peer) = (owner.peer_id(), rae_doc.peer_id());
        owner.authors_mut().witness([owner_peer], owen);
        owner.authors_mut().witness([rae_peer], rae());
        rae_doc.authors_mut().witness([rae_peer], rae());
        rae_doc.authors_mut().witness([owner_peer], owen);
        let id = owner.suggestions(&room.file).unwrap()[0].id;
        let thread = owner
            .reply_to_suggestion(id, owen, 20, "Why?", &[], true)
            .unwrap();
        sync(&owner, &mut rae_doc);
        for doc in [&owner, &rae_doc] {
            let found = &doc.suggestions(&room.file).unwrap()[0];
            assert!(found.verified);
            assert_eq!(found.author, rae());
            assert_eq!(found.thread_id, Some(thread.id));
        }
    }

    #[test]
    fn two_reviewers_deleting_the_same_text_at_once_are_settled_together() {
        let room = room("Keep this. Drop this. Keep that.\n");
        let mut rae_doc = joined(&room, rae());
        let mut sam_doc = joined(&room, sam());
        let operation = delete_op(&rae_doc, &room.file, 11, 22);
        suggest(&mut rae_doc, &room.file, operation.clone(), rae());
        suggest(&mut sam_doc, &room.file, operation, sam());
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        sync(&sam_doc, &mut owner);
        assert_eq!(owner.suggestions(&room.file).unwrap().len(), 2);
        let mut rejected = ProjectDoc::load(&owner.snapshot().unwrap()).unwrap();
        rejected.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(
            rejected.text(&room.file).unwrap(),
            "Keep this. Drop this. Keep that.\n"
        );
        let first = owner.suggestions(&room.file).unwrap()[0].id;
        owner.accept_suggestions(&[first]).unwrap();
        assert_eq!(owner.text(&room.file).unwrap(), "Keep this. Keep that.\n");
        assert!(owner.suggestions(&room.file).unwrap().is_empty());
    }

    #[test]
    fn overlapping_deletions_made_at_once_come_back_once_and_in_order() {
        let original = "The quick brown fox jumps.\n";
        let room = room(original);
        let mut rae_doc = joined(&room, rae());
        let mut sam_doc = joined(&room, sam());
        let mut rae_checked = Checked::of(&rae_doc);
        let mut sam_checked = Checked::of(&sam_doc);
        let since = rae_doc.version();
        let operation = delete_op(&rae_doc, &room.file, 4, 16);
        suggest(&mut rae_doc, &room.file, operation, rae());
        assert!(rae_checked.allows(&rae_doc, &since, rae()));
        let since = sam_doc.version();
        let operation = delete_op(&sam_doc, &room.file, 10, 20);
        suggest(&mut sam_doc, &room.file, operation, sam());
        assert!(sam_checked.allows(&sam_doc, &since, sam()));
        let mut owner = room.owner;
        sync(&rae_doc, &mut owner);
        sync(&sam_doc, &mut owner);
        assert_eq!(owner.text(&room.file).unwrap(), "The jumps.\n");
        assert_eq!(owner.suggestions(&room.file).unwrap().len(), 2);
        let snapshot = owner.snapshot().unwrap();
        let mut all = ProjectDoc::load(&snapshot).unwrap();
        all.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(all.text(&room.file).unwrap(), original);
        assert!(all.suggestions(&room.file).unwrap().is_empty());
        for pick in 0..2 {
            let mut one = ProjectDoc::load(&snapshot).unwrap();
            let id = one.suggestions(&room.file).unwrap()[pick].id;
            one.reject_suggestions(&[id]).unwrap();
            assert_eq!(one.text(&room.file).unwrap(), original, "rejecting {pick}");
            assert!(one.suggestions(&room.file).unwrap().is_empty());
        }
        let id = owner.suggestions(&room.file).unwrap()[1].id;
        owner.accept_suggestions(&[id]).unwrap();
        assert_eq!(owner.text(&room.file).unwrap(), "The jumps.\n");
        assert!(owner.suggestions(&room.file).unwrap().is_empty());
    }

    #[test]
    fn deletion_ids_round_trip_in_runs() {
        let ids = vec![(7, 0), (7, 1), (7, 2), (9, 5), (7, 3)];
        let encoded = encode_ids(&ids);
        assert_eq!(encoded, "7:0:3;9:5:1;7:3:1");
        assert_eq!(decode_ids(&encoded), Some(ids));
        assert_eq!(decode_ids(""), Some(Vec::new()));
        assert_eq!(decode_ids("7:0"), None);
        assert_eq!(decode_ids("7:0:0"), None);
    }

    #[test]
    fn the_same_word_deleted_twice_in_a_row_stays_two_deletions() {
        let room = room("aa.\n");
        let mut rae_doc = joined(&room, rae());
        let mut sam_doc = joined(&room, sam());
        let operation = delete_op(&rae_doc, &room.file, 1, 2);
        suggest(&mut rae_doc, &room.file, operation, rae());
        sync(&rae_doc, &mut sam_doc);
        let operation = delete_op(&sam_doc, &room.file, 0, 1);
        suggest(&mut sam_doc, &room.file, operation, sam());
        let mut owner = room.owner;
        sync(&sam_doc, &mut owner);
        assert_eq!(owner.text(&room.file).unwrap(), ".\n");
        owner.reject_file_suggestions(&room.file).unwrap();
        assert_eq!(owner.text(&room.file).unwrap(), "aa.\n");
    }
}
