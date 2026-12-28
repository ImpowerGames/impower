//! Storage for strings, tables and the other objects of a story.
//!
//! A [`Heap`] owns every string, story text and table of one VM, and a [`Value`] names one by its id. The heap keeps three promises. A string is held once, so two strings are equal exactly when their ids are. Story text and a table never change once made. And only a heap makes an id, as the place of an object it holds and never takes out, so an id finds its object for as long as its heap lives.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::value::{StoryPart, SurfaceValue, Value};

/// How many tables inside each other a copy reads. A table nested deeper has no plain form, and a copy leaves it out.
const COPY_DEPTH: usize = 64;

/// The key under which a story-text part's copy holds what kind of part it is.
const PART_KIND: &[u8] = b"kind";

/// The kind of a text part, and the key under which its copy holds the text.
const PART_TEXT: &[u8] = b"text";

/// A string of a story. Two strings with the same bytes have the same id.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) struct StringId(usize);

/// Story text of a story.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) struct TextId(usize);

/// A table of a story.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct TableId(usize);

/// The strings, story texts and tables of one VM.
#[derive(Clone, Debug, Default)]
pub(crate) struct Heap {
    strings: Vec<Box<[u8]>>,
    sorted: Vec<StringId>,
    texts: Vec<Box<[StoryPart]>>,
    tables: Vec<Vec<(Value, Value)>>,
}

impl Heap {
    /// The id of the string with the bytes `bytes`, which the heap holds from now on.
    pub(crate) fn intern(&mut self, bytes: &[u8]) -> StringId {
        self.search(bytes).unwrap_or_else(|place| {
            let id = StringId(self.strings.len());
            self.strings.push(bytes.into());
            self.sorted.insert(place, id);
            id
        })
    }

    /// The id of the string with the bytes `bytes`, or `None` when the heap holds no such string.
    pub(crate) fn find(&self, bytes: &[u8]) -> Option<StringId> {
        self.search(bytes).ok()
    }

    /// The bytes of a string.
    pub(crate) fn string(&self, id: StringId) -> &[u8] {
        self.strings.get(id.0).map_or(&[], AsRef::as_ref)
    }

    /// Makes story text of `parts`.
    pub(crate) fn text(&mut self, parts: Vec<StoryPart>) -> TextId {
        self.texts.push(parts.into_boxed_slice());
        TextId(self.texts.len() - 1)
    }

    /// The parts of story text.
    pub(crate) fn parts(&self, id: TextId) -> &[StoryPart] {
        self.texts.get(id.0).map_or(&[], AsRef::as_ref)
    }

    /// Makes a table of `pairs`, each a key and its value. A key given twice keeps its first place and its last value.
    pub(crate) fn table(&mut self, pairs: impl IntoIterator<Item = (Value, Value)>) -> TableId {
        let mut entries: Vec<(Value, Value)> = Vec::new();
        for (key, value) in pairs {
            match entries.iter_mut().find(|(held, _)| *held == key) {
                Some(entry) => entry.1 = value,
                None => entries.push((key, value)),
            }
        }
        self.tables.push(entries);
        TableId(self.tables.len() - 1)
    }

    /// The value a table holds under the string key `key`, or `None` when it holds none.
    pub(crate) fn field(&self, table: TableId, key: &[u8]) -> Option<Value> {
        let key = Value::String(self.find(key)?);
        self.entries(table)
            .iter()
            .find(|(held, _)| *held == key)
            .map(|(_, value)| *value)
    }

    /// A copy of `value` as plain data, or `None` when it has no plain form.
    pub(crate) fn copy_out(&self, value: Value) -> Option<SurfaceValue> {
        self.copy(value, COPY_DEPTH)
    }

    fn copy(&self, value: Value, depth: usize) -> Option<SurfaceValue> {
        match value {
            Value::String(id) => Some(SurfaceValue::String(self.string(id).into())),
            Value::Text(id) => Some(SurfaceValue::List(
                self.parts(id).iter().map(copy_part).collect(),
            )),
            Value::Table(id) => {
                let inside = depth.checked_sub(1)?;
                let entries = self
                    .entries(id)
                    .iter()
                    .filter_map(|(key, value)| match key {
                        Value::String(key) => {
                            Some((self.string(*key).into(), self.copy(*value, inside)?))
                        }
                        Value::Text(_) | Value::Table(_) => None,
                    });
                Some(SurfaceValue::Map(entries.collect()))
            }
        }
    }

    fn entries(&self, table: TableId) -> &[(Value, Value)] {
        self.tables.get(table.0).map_or(&[], AsRef::as_ref)
    }

    /// The id of the string with the bytes `bytes`, or the place among the sorted ids where it belongs.
    fn search(&self, bytes: &[u8]) -> Result<StringId, usize> {
        let found = self
            .sorted
            .binary_search_by(|id| self.string(*id).cmp(bytes))?;
        self.sorted.get(found).copied().ok_or(found)
    }
}

/// A copy of a story-text part: a map of its kind and what the kind holds.
fn copy_part(part: &StoryPart) -> SurfaceValue {
    let StoryPart::Text { text } = part;
    SurfaceValue::Map(Vec::from([
        (PART_KIND.into(), SurfaceValue::String(PART_TEXT.into())),
        (PART_TEXT.into(), SurfaceValue::String(text.clone())),
    ]))
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{COPY_DEPTH, Heap};
    use crate::value::{StoryPart, SurfaceValue, Value};

    fn string(bytes: &[u8]) -> SurfaceValue {
        SurfaceValue::String(bytes.into())
    }

    #[test]
    fn a_string_is_held_once() {
        let mut heap = Heap::default();

        let first = heap.intern(b"text");
        let other = heap.intern(b"target");

        assert_eq!(heap.intern(b"text"), first);
        assert_ne!(other, first);
        assert_eq!(heap.find(b"target"), Some(other));
        assert_eq!(heap.find(b"cue"), None);
        assert_eq!(heap.string(other), b"target");
    }

    #[test]
    fn a_table_keeps_a_key_s_first_place_and_last_value() {
        let mut heap = Heap::default();
        let [target, text, first, last] = [&b"target"[..], b"text", b"first", b"last"]
            .map(|bytes| Value::String(heap.intern(bytes)));

        let table = heap.table([(target, first), (text, first), (target, last)]);

        assert_eq!(heap.field(table, b"target"), Some(last));
        assert_eq!(
            heap.copy_out(Value::Table(table)),
            Some(SurfaceValue::Map(vec![
                (b"target"[..].into(), string(b"last")),
                (b"text"[..].into(), string(b"first")),
            ]))
        );
    }

    #[test]
    fn story_text_copies_out_as_the_list_of_its_parts() {
        let mut heap = Heap::default();
        let text = heap.text(vec![StoryPart::Text {
            text: b"Hello world."[..].into(),
        }]);

        let part = SurfaceValue::Map(vec![
            (b"kind"[..].into(), string(b"text")),
            (b"text"[..].into(), string(b"Hello world.")),
        ]);
        assert_eq!(
            heap.copy_out(Value::Text(text)),
            Some(SurfaceValue::List(vec![part]))
        );
    }

    #[test]
    fn an_entry_whose_key_is_no_string_is_left_out_of_a_copy() {
        let mut heap = Heap::default();
        let name = Value::String(heap.intern(b"name"));
        let inner = Value::Table(heap.table([]));

        let table = heap.table([(inner, name), (name, name)]);

        assert_eq!(
            heap.copy_out(Value::Table(table)),
            Some(SurfaceValue::Map(vec![(
                b"name"[..].into(),
                string(b"name")
            )]))
        );
    }

    #[test]
    fn a_copy_reads_no_deeper_than_its_limit() {
        let mut heap = Heap::default();
        let key = Value::String(heap.intern(b"in"));
        let mut table = heap.table([]);
        for _ in 0..COPY_DEPTH {
            table = heap.table([(key, Value::Table(table))]);
        }

        let mut copy = heap.copy_out(Value::Table(table)).unwrap();
        let mut depth = 1;
        while let SurfaceValue::Map(entries) = &copy
            && let Some((_, inner)) = entries.first()
        {
            copy = inner.clone();
            depth += 1;
        }

        assert_eq!(depth, COPY_DEPTH);
        assert_eq!(copy, SurfaceValue::Map(Vec::new()));
    }
}
