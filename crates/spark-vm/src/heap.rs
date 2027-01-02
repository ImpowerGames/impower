//! Storage for the strings, tables and other objects of a story, and their reclamation.
//!
//! A [`Heap`] owns every object of one VM, each kind in an arena of its own, and a [`Value`] names an object by its id. A heap refers to nothing outside itself and shares nothing with another heap, so it moves between threads with the VM that owns it.
//!
//! # What a heap keeps
//!
//! - Only a heap makes an id, and an id names one object for good. Once that object is freed the id names nothing: every operation declines it, with `None`, `false` or an error, and none answers with an object that came later.
//! - A string is held once, so two strings are the same bytes exactly when their ids are equal.
//! - Story text, a closure, a tuple, an iterator and a userdata never change once made. A table and the cell of a captured variable do, and the story has one way to write each, [`Heap::table_mut`] and [`Heap::set_cell`], which note every write for whoever needs to hear of it.
//!
//! # What the version pool keeps
//!
//! Which table a table is and what it holds are two things. A [`TableId`] is the first, and a table keeps it for as long as it lives. What the table holds is a version in the pool, named by a [`TableVersionId`], and a version counts its holders: the table whose state it is now, and each [`Heap::retain_version`], which is how a snapshot keeps what a table held.
//!
//! - A write of the story's never changes a version that anyone retained. [`Heap::table_mut`] first gives the table a copy of its own, so whoever retained the version goes on reading what it held, and the table is still the same table. [`Heap::return_to`] gives it the version back.
//! - A field of the host's is the same in every version of its table. [`Heap::set_host_field`] writes them all, so giving a table an earlier version back undoes nothing the host wrote.
//! - A version is freed when its last holder lets go of it or with its table, and not before.
//! - [`Heap::take_dirty`] lists every table and cell that was made or written since it last listed them, so a snapshot that holds those holds everything that differs from the snapshot before it.
//!
//! # What the root set keeps
//!
//! [`Heap::collect`] frees the objects that no root reaches, and no other. The roots are what the caller's [`Trace`] marks, and one kind the heap holds itself. A VM marks its stacks, its globals, the values its library functions hold, what its snapshots stand on, and its [`Refs`](crate::refs::Refs), which are the tables and functions that code outside the VM holds or was just handed. The heap's own is every table that the write summary or the changed set is still to list. A table that is reached is traced through every version it has, the one it holds now and each that is retained, so whichever it is given back is whole, and no version outlives its table or anything it refers to. A retained version is no root by itself, and neither is what a snapshot keeps for a captured variable: a snapshot can then keep every table there is without keeping one alive that nothing could reach again. A heap collects only when it is told to, which a VM does between two instructions and before a run returns, so nothing is freed while an operation is using it; [`Heap::wants_collection`] says when it has allocated enough to be worth it.
//!
//! Nothing a script or a caller can tell depends on when a collection ran. A table keeps the string of a cleared key for as long as the key keeps its place, so the same bytes spelled again are the same key. A table that the write summary or the changed set is still to list is kept until the list is taken. And a table keeps the keys of the fields the host wrote in it.

mod arena;
mod buffer;
mod changes;
mod collect;
mod copy;
mod digest;
mod form;
mod index;
mod kept;
mod measure;
mod objects;
mod strings;
mod table;
mod versions;

use alloc::boxed::Box;
use alloc::vec::Vec;

#[cfg(test)]
pub(crate) use form::Notes;
pub(crate) use form::{
    Beside, BlockPlace, Compared, Defined, HoldsTables, KIND_FIELD, MOST_ABOVE, MOST_LEVELS,
    NAME_FIELD, Role, found_in, put_in,
};

use changes::{Changes, Noted};
use strings::Strings;
use versions::{TableSlot, Version};

use crate::story_part::{StoryPart, shown_parts, shown_text};
use crate::value::{SymbolRef, Value};

pub(crate) use arena::{Arena, Key};
pub(crate) use buffer::{joined, readable, room_for};

pub use buffer::{Buffer, LONGEST_STRING, NoMemory};
pub use changes::{Dirty, Tracking, Written};
pub use collect::{Marker, Trace};
pub(crate) use digest::{Asked, Digest, Digester, Digests, Roots, is_same};
pub(crate) use index::mix;
pub(crate) use kept::{Held, Kept};
pub use objects::{Closure, NativeIterator, Userdata};
pub use table::{GrowError, NextError, SetError, Table};
pub use versions::{HostFieldError, TableMut, WriteError};

/// What an object costs beside what it holds, counted towards a heap's debt: its slot in the arena.
const SLOT_BYTES: usize = 16;

/// How many bytes a heap allocates before it first asks for a collection.
const FIRST_THRESHOLD: usize = 1 << 16;

/// A string of a story. Two strings with the same bytes have the same id.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct StringId(Key);

/// Story text of a story.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TextId(Key);

/// A table of a story: which table it is, whatever it holds.
///
/// The id is the table's for as long as the table lives, and it stays inside the VM: code outside the VM names a table by the [`TableRefId`](crate::refs::TableRefId) that [`Refs`](crate::refs::Refs) gives it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TableId(Key);

/// What a table held at one time: one state of one table, in the version pool.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TableVersionId(Key);

/// A closure of a story.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ClosureId(Key);

/// Several values held at once.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TupleId(Key);

/// An iterator that a library function made.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct IteratorId(Key);

/// A userdata of a story.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct UserdataId(Key);

/// The cell of a variable that a closure captured or a call passed by reference.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct CellId(Key);

/// The cell of a captured variable: its value, and which listeners have its last write noted.
#[derive(Clone, Copy, Debug)]
struct Cell {
    value: Value,
    noted: Noted,
}

/// Story text: its parts, and the string it is as the key of a table, once it was one and for as long as the heap holds the string.
#[derive(Clone, Debug)]
struct Text {
    parts: Box<[StoryPart]>,
    key: Option<StringId>,
}

/// How many objects of each kind a heap holds.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Counts {
    /// Strings.
    pub strings: usize,
    /// Story texts.
    pub texts: usize,
    /// Tables.
    pub tables: usize,
    /// Versions of tables: one for each table, and one more for each earlier state that is still retained.
    pub versions: usize,
    /// Closures.
    pub closures: usize,
    /// Tuples.
    pub tuples: usize,
    /// Iterators.
    pub iterators: usize,
    /// Userdata.
    pub userdata: usize,
    /// Cells of captured variables.
    pub cells: usize,
}

/// The strings, tables and other objects of one VM.
///
/// ```
/// use spark_vm::heap::{Heap, Table};
/// use spark_vm::value::Value;
///
/// let mut heap = Heap::new();
/// let name = Value::String(heap.intern(b"name"));
/// let table = heap.new_table(Table::new());
/// heap.table_mut(table)?.set(name, Value::Number(1.0))?;
///
/// let held = heap.table(table).map(|table| table.get(name));
/// assert_eq!(held, Some(Value::Number(1.0)));
/// assert_eq!(heap.counts().tables, 1);
///
/// heap.collect(&());
/// assert_eq!(heap.table(table).map(|table| table.get(name)), None);
/// assert_eq!(heap.counts().tables, 0);
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
#[derive(Debug)]
pub struct Heap {
    strings: Strings,
    texts: Arena<Text>,
    tables: Arena<TableSlot>,
    versions: Arena<Version>,
    closures: Arena<Closure>,
    tuples: Arena<Box<[Value]>>,
    iterators: Arena<NativeIterator>,
    userdata: Arena<Userdata>,
    cells: Arena<Cell>,
    changes: Changes,
    /// The symbols that the values which the last collection came to name, in order, each once.
    reached: Vec<SymbolRef>,
    /// How often the host wrote a field.
    host_writes: u64,
    debt: usize,
    threshold: usize,
}

impl Default for Heap {
    fn default() -> Self {
        Self {
            strings: Strings::default(),
            texts: Arena::default(),
            tables: Arena::default(),
            versions: Arena::default(),
            closures: Arena::default(),
            tuples: Arena::default(),
            iterators: Arena::default(),
            userdata: Arena::default(),
            cells: Arena::default(),
            changes: Changes::default(),
            reached: Vec::new(),
            host_writes: 0,
            debt: 0,
            threshold: FIRST_THRESHOLD,
        }
    }
}

impl Heap {
    /// A heap that holds nothing.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The id of the string with the bytes `bytes`, which the heap holds from now on. It is for the names and the texts of a program and of a library, whose length no script decides: a machine with no memory for one ends the process. [`Heap::try_intern`] takes a string a script made.
    pub fn intern(&mut self, bytes: &[u8]) -> StringId {
        let interned = self.strings.intern(bytes);
        self.owe(interned.grown);
        StringId(interned.key)
    }

    /// The id of the string with the bytes `bytes`, which the heap holds from now on, however long a script made it.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] when the string is longer than [`LONGEST_STRING`], or the machine has no memory for it. The heap is then as it was.
    pub fn try_intern(&mut self, bytes: &[u8]) -> Result<StringId, NoMemory> {
        let interned = self.strings.try_intern(bytes)?;
        self.owe(interned.grown);
        Ok(StringId(interned.key))
    }

    /// The id of the string with the bytes `bytes`, or `None` when the heap holds no such string.
    #[must_use]
    pub fn find(&self, bytes: &[u8]) -> Option<StringId> {
        self.strings.find(bytes).map(StringId)
    }

    /// The bytes of a string, or `None` when the id names none the heap holds.
    #[must_use]
    pub fn string(&self, string: StringId) -> Option<&[u8]> {
        self.strings.get(string.0)
    }

    /// Makes story text of `parts`, which a script put together.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] when the parts hold more than [`LONGEST_STRING`] bytes together.
    pub(crate) fn try_new_text(&mut self, parts: Vec<StoryPart>) -> Result<TextId, NoMemory> {
        if text_bytes(&parts) > LONGEST_STRING {
            return Err(NoMemory);
        }
        Ok(self.new_text(parts))
    }

    /// Makes story text of `parts`.
    pub fn new_text(&mut self, parts: Vec<StoryPart>) -> TextId {
        self.owe(text_bytes(&parts));
        TextId(self.texts.insert(Text {
            parts: parts.into_boxed_slice(),
            key: None,
        }))
    }

    /// The parts of story text, or `None` when the id names none the heap holds.
    #[must_use]
    pub fn text(&self, text: TextId) -> Option<&[StoryPart]> {
        self.texts.get(text.0).map(|text| &*text.parts)
    }

    /// `value` as the key of a table: the string that story text shows, and any other value itself. Two story texts that show the same are one key, whatever their tags and directives are, and so is the string. The text is read once for as long as the heap holds the string.
    ///
    /// ```
    /// use spark_vm::StoryPart;
    /// use spark_vm::heap::Heap;
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let part = StoryPart::Text { text: b"Ace"[..].into() };
    /// let text = Value::Text(heap.new_text(vec![part]));
    ///
    /// assert_eq!(heap.key_of(text)?, Value::String(heap.intern(b"Ace")));
    /// assert_eq!(heap.key_of(Value::Number(1.0))?, Value::Number(1.0));
    /// # Ok::<(), spark_vm::heap::NoMemory>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the string.
    pub fn key_of(&mut self, value: Value) -> Result<Value, NoMemory> {
        let Value::Text(id) = value else {
            return Ok(value);
        };
        let held = self.texts.get(id.0);
        let known = held.and_then(|text| text.key);
        if let Some(key) = known.filter(|key| self.string(*key).is_some()) {
            return Ok(Value::String(key));
        }
        let shown = shown_text(held.map_or(&[], |text| &text.parts))?;
        let key = self.try_intern(shown.bytes())?;
        if let Some(text) = self.texts.get_mut(id.0) {
            text.key = Some(key);
        }
        Ok(Value::String(key))
    }

    /// Whether `left` and `right` are one value, as `rawequal` holds them: two story texts where `==` holds them equal, and any other two where they name one thing.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none to compare two story texts.
    pub(crate) fn raw_equal(&self, left: Value, right: Value) -> Result<bool, NoMemory> {
        match (left, right) {
            (Value::Text(a), Value::Text(b)) if a != b => {
                let shown = |text: TextId| self.text(text).map(shown_parts).transpose();
                Ok(shown(a)? == shown(b)?)
            }
            _ => Ok(left == right),
        }
    }

    /// Keeps `closure` as a closure of the story.
    pub fn new_closure(&mut self, closure: Closure) -> ClosureId {
        self.owe(closure_bytes(&closure));
        ClosureId(self.closures.insert(closure))
    }

    /// A closure, or `None` when the id names none the heap holds.
    #[must_use]
    pub fn closure(&self, closure: ClosureId) -> Option<&Closure> {
        self.closures.get(closure.0)
    }

    /// Holds `values` at once, as a tuple.
    pub fn new_tuple(&mut self, values: Vec<Value>) -> TupleId {
        self.owe(values_bytes(&values));
        TupleId(self.tuples.insert(values.into_boxed_slice()))
    }

    /// The values of a tuple, or `None` when the id names none the heap holds.
    #[must_use]
    pub fn tuple(&self, tuple: TupleId) -> Option<&[Value]> {
        self.tuples.get(tuple.0).map(|values| &**values)
    }

    /// `value` as the one value it is where one value is taken: the first of several values held at once, however deep they are held inside each other, and nil for none at all.
    ///
    /// ```
    /// use spark_vm::heap::Heap;
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let returned = Value::Tuple(heap.new_tuple(vec![Value::Number(1.0), Value::Number(2.0)]));
    /// let nothing = Value::Tuple(heap.new_tuple(vec![]));
    ///
    /// assert_eq!(heap.single(returned), Value::Number(1.0));
    /// assert_eq!(heap.single(nothing), Value::Nil);
    /// assert_eq!(heap.single(Value::Void), Value::Nil);
    /// assert_eq!(heap.single(Value::Bool(false)), Value::Bool(false));
    /// ```
    #[must_use]
    pub fn single(&self, value: Value) -> Value {
        let mut value = value;
        while let Value::Tuple(tuple) = value {
            let first = self.tuple(tuple).and_then(|values| values.first());
            value = first.copied().unwrap_or(Value::Nil);
        }
        value.or_nil()
    }

    /// Keeps `iterator` as an iterator of the story.
    pub fn new_iterator(&mut self, iterator: NativeIterator) -> IteratorId {
        self.owe(iterator_bytes(&iterator));
        IteratorId(self.iterators.insert(iterator))
    }

    /// An iterator, or `None` when the id names none the heap holds.
    #[must_use]
    pub fn iterator(&self, iterator: IteratorId) -> Option<&NativeIterator> {
        self.iterators.get(iterator.0)
    }

    /// Keeps `userdata` as a userdata of the story.
    pub fn new_userdata(&mut self, userdata: Userdata) -> UserdataId {
        self.owe(SLOT_BYTES + size_of::<Userdata>());
        UserdataId(self.userdata.insert(userdata))
    }

    /// A userdata, or `None` when the id names none the heap holds.
    #[must_use]
    pub fn userdata(&self, userdata: UserdataId) -> Option<&Userdata> {
        self.userdata.get(userdata.0)
    }

    /// Makes the cell of a captured variable, holding `value`.
    pub fn new_cell(&mut self, value: Value) -> CellId {
        self.owe(SLOT_BYTES + size_of::<Cell>());
        let cell = CellId(self.cells.insert(Cell {
            value,
            noted: Noted::default(),
        }));
        if let Some(held) = self.cells.get_mut(cell.0) {
            self.changes.made_cell(cell, &mut held.noted);
        }
        cell
    }

    /// Gives each symbol that a value of the heap or a closure names the number that `renumber` gives for it, as the story takes up a program whose tables were made anew. It is no write: every object is the one it was, a table keeps its entries at their places, and so does each version of it that is retained.
    pub(crate) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for version in self.versions.items_mut() {
            version.state.renumber(renumber);
        }
        for closure in self.closures.items_mut() {
            closure.renumber(renumber);
        }
        let tuples = self.tuples.items_mut().flatten();
        let states = self.iterators.items_mut();
        let states = states.flat_map(NativeIterator::state_mut);
        let cells = self.cells.items_mut().map(|cell| &mut cell.value);
        for value in tuples.chain(states).chain(cells) {
            *value = value.renumbered(renumber);
        }
    }

    /// The value a cell holds, or `None` when the id names no cell the heap holds.
    #[must_use]
    pub fn cell(&self, cell: CellId) -> Option<Value> {
        self.cells.get(cell.0).map(|cell| cell.value)
    }

    /// Writes `value` to a cell, which every closure that captured its variable then reads, and notes the write for the next snapshot and for the write summary. `false` when the id names no cell the heap holds.
    pub fn set_cell(&mut self, cell: CellId, value: Value) -> bool {
        let Some(held) = self.cells.get_mut(cell.0) else {
            return false;
        };
        held.value = value;
        self.changes.wrote_cell(cell, &mut held.noted);
        true
    }

    /// Writes `value` to a cell as [`Heap::set_cell`] does where the VM moves a captured variable and the story writes none: when a thread forks or ends, when a choice is taken and when the story is about to go back to a snapshot. The next snapshot hears of it, and the write summary does not.
    pub(crate) fn move_cell(&mut self, cell: CellId, value: Value) {
        if let Some(held) = self.cells.get_mut(cell.0) {
            held.value = value;
            self.changes.made_cell(cell, &mut held.noted);
        }
    }

    /// How many objects of each kind the heap holds.
    #[must_use]
    pub const fn counts(&self) -> Counts {
        Counts {
            strings: self.strings.len(),
            texts: self.texts.len(),
            tables: self.tables.len(),
            versions: self.versions.len(),
            closures: self.closures.len(),
            tuples: self.tuples.len(),
            iterators: self.iterators.len(),
            userdata: self.userdata.len(),
            cells: self.cells.len(),
        }
    }

    /// Counts `bytes` towards the heap's debt.
    const fn owe(&mut self, bytes: usize) {
        self.debt = self.debt.saturating_add(bytes);
    }
}

/// How many bytes story text of `parts` holds.
fn text_bytes(parts: &[StoryPart]) -> usize {
    parts_bytes(parts).saturating_add(SLOT_BYTES)
}

/// How many bytes `parts` hold.
pub(crate) fn parts_bytes(parts: &[StoryPart]) -> usize {
    let held = parts.iter().map(|part| {
        let text = match part {
            StoryPart::Text { text } | StoryPart::Raw { text } => text.len(),
            StoryPart::Tag { .. } | StoryPart::Directive { .. } => 0,
        };
        size_of::<StoryPart>().saturating_add(text)
    });
    held.fold(0, usize::saturating_add)
}

/// How many bytes a closure holds.
fn closure_bytes(closure: &Closure) -> usize {
    SLOT_BYTES + size_of::<Closure>() + size_of_val(closure.captures())
}

/// How many bytes a tuple of `values` holds.
fn values_bytes(values: &[Value]) -> usize {
    SLOT_BYTES + size_of_val(values)
}

/// How many bytes an iterator holds.
fn iterator_bytes(iterator: &NativeIterator) -> usize {
    SLOT_BYTES + size_of::<NativeIterator>() + size_of_val(iterator.state())
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use alloc::vec;

    use super::{Closure, Counts, Heap, NativeIterator, SetError, Table, Userdata};
    use crate::literal::Literal;
    use crate::native::BuiltinId;
    use crate::refs::{Refs, Scalar, ValueRef};
    use crate::story_part::{CompiledTag, StoryPart};
    use crate::value::{SurfaceValue, SymbolRef, Value};

    #[test]
    fn a_string_is_held_once_and_found_by_its_bytes() {
        let mut heap = Heap::new();

        let first = heap.intern(b"text");
        let other = heap.intern(b"target");

        assert_eq!(heap.intern(b"text"), first);
        assert_ne!(other, first);
        assert_eq!(heap.find(b"target"), Some(other));
        assert_eq!(heap.find(b"cue"), None);
        assert_eq!(heap.string(other), Some(&b"target"[..]));
        assert_eq!(heap.counts().strings, 2);
    }

    #[test]
    fn each_kind_of_object_is_read_back_by_its_id() {
        let mut heap = Heap::new();
        let part = StoryPart::Text {
            text: b"Hi."[..].into(),
        };
        let cell = heap.new_cell(Value::Nil);

        let text = heap.new_text(vec![part.clone()]);
        let tuple = heap.new_tuple(vec![Value::Bool(true), Value::Nil]);
        let closure = heap.new_closure(Closure::new(SymbolRef::new(1, 0), 2, vec![cell]));
        let stepped = NativeIterator::new(BuiltinId::at(0), vec![Value::Number(3.0)]);
        let iterator = heap.new_iterator(stepped.clone());
        let userdata = heap.new_userdata(Userdata::new(None));

        assert_eq!(heap.text(text), Some(&[part][..]));
        assert_eq!(
            heap.tuple(tuple),
            Some(&[Value::Bool(true), Value::Nil][..])
        );
        assert_eq!(heap.closure(closure).map(Closure::arity), Some(2));
        assert_eq!(heap.iterator(iterator), Some(&stepped));
        let read = heap.iterator(iterator).unwrap();
        assert_eq!(
            (read.step(), read.state()),
            (BuiltinId::at(0), &[Value::Number(3.0)][..])
        );
        assert_eq!(heap.userdata(userdata), Some(&Userdata::new(None)));
        assert_eq!(heap.cell(cell), Some(Value::Nil));
        let held = Counts {
            texts: 1,
            tuples: 1,
            closures: 1,
            iterators: 1,
            userdata: 1,
            cells: 1,
            ..Counts::default()
        };
        assert_eq!(heap.counts(), held);
    }

    #[test]
    fn a_cell_holds_the_value_it_was_last_given() {
        let mut heap = Heap::new();
        let cell = heap.new_cell(Value::Number(1.0));

        assert!(heap.set_cell(cell, Value::Number(2.0)));

        assert_eq!(heap.cell(cell), Some(Value::Number(2.0)));
    }

    #[test]
    fn several_values_nested_deeper_than_a_call_stack_are_read_as_the_first_of_them() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let mut nested = Value::Number(1.0);
        for _ in 0..200_000 {
            nested = Value::Tuple(heap.new_tuple(vec![nested, Value::Bool(true)]));
        }
        let none = Value::Tuple(heap.new_tuple(vec![]));

        assert_eq!(heap.single(nested), Value::Number(1.0));
        assert_eq!(heap.single(none), Value::Nil);
        assert_eq!(heap.single(Value::Void), Value::Nil);
        assert_eq!(heap.copy_out(nested), SurfaceValue::Number(1.0));
        assert_eq!(heap.literal_of(nested), Some(Literal::Number(1.0)));
        assert_eq!(
            refs.ref_of(&heap, nested),
            ValueRef::Scalar(Scalar::Number(1.0))
        );
    }

    /// Two story texts that are equal, and one that shows the same string with a tag in it.
    fn alike(heap: &mut Heap) -> [Value; 3] {
        let written = |text: &[u8]| StoryPart::Text { text: text.into() };
        let tag = StoryPart::Tag {
            tag: Arc::new(CompiledTag::Closing {
                name: b"b"[..].into(),
            }),
        };
        let texts = [
            vec![written(b"Ace")],
            vec![written(br"\Ace")],
            vec![tag, written(b"Ace")],
        ];
        texts.map(|parts| Value::Text(heap.new_text(parts)))
    }

    #[test]
    fn story_texts_that_show_the_same_are_one_key_which_is_the_string() {
        let mut heap = Heap::new();
        let texts = alike(&mut heap);

        let keys = texts.map(|text| heap.key_of(text).unwrap());

        assert_eq!(keys, [Value::String(heap.intern(b"Ace")); 3]);
        let empty = Value::Text(heap.new_text(vec![]));
        let nothing = Value::String(heap.intern(b""));
        assert_eq!(heap.key_of(empty), Ok(nothing));
        let raw = StoryPart::Raw {
            text: br"\*"[..].into(),
        };
        let raw = Value::Text(heap.new_text(vec![raw]));
        let written = Value::String(heap.intern(br"\*"));
        assert_eq!(heap.key_of(raw), Ok(written));
        assert_eq!(heap.key_of(Value::Nil), Ok(Value::Nil));
    }

    #[test]
    fn story_text_is_read_as_a_key_once_while_the_heap_holds_the_string() {
        let mut heap = Heap::new();
        let text = heap.new_text(vec![StoryPart::Text {
            text: b"Ace"[..].into(),
        }]);
        let known = |heap: &Heap| heap.texts.get(text.0).and_then(|text| text.key);
        assert_eq!(known(&heap), None);
        let key = heap.key_of(Value::Text(text)).unwrap();
        assert_eq!(known(&heap).map(Value::String), Some(key));

        heap.collect(&Value::Text(text));

        let Value::String(freed) = key else {
            panic!("{key:?}");
        };
        assert_eq!(heap.string(freed), None);
        let again = heap.key_of(Value::Text(text)).unwrap();
        assert_ne!(again, key);
        assert_eq!(again, Value::String(heap.intern(b"Ace")));
    }

    #[test]
    fn story_texts_are_one_value_where_their_parts_show_the_same() {
        let mut heap = Heap::new();
        let [first, equal, tagged] = alike(&mut heap);
        let string = Value::String(heap.intern(b"Ace"));

        assert_eq!(heap.raw_equal(first, equal), Ok(true));
        assert_eq!(heap.raw_equal(tagged, tagged), Ok(true));
        assert_eq!(heap.raw_equal(first, tagged), Ok(false));
        assert_eq!(heap.raw_equal(first, string), Ok(false));
        assert_eq!(heap.raw_equal(string, string), Ok(true));
    }

    #[test]
    fn a_table_takes_no_story_text_as_a_key() {
        let mut heap = Heap::new();
        let [text, ..] = alike(&mut heap);
        let mut table = Table::new();

        assert_eq!(table.set(text, Value::Bool(true)), Err(SetError::NilKey));
        assert_eq!(table.get(text), Value::Nil);
        assert_eq!(table.entries().count(), 0);
    }

    #[test]
    fn a_stale_id_of_any_kind_is_declined() {
        let mut heap = Heap::new();
        let string = heap.intern(b"gone");
        let text = heap.new_text(vec![]);
        let table = heap.new_table(Table::new());
        let tuple = heap.new_tuple(vec![]);
        let cell = heap.new_cell(Value::Nil);
        let closure = heap.new_closure(Closure::new(SymbolRef::new(1, 0), 0, vec![]));
        let iterator = heap.new_iterator(NativeIterator::new(BuiltinId::at(0), vec![]));
        let userdata = heap.new_userdata(Userdata::new(None));

        heap.collect(&());

        assert_eq!(heap.string(string), None);
        assert_eq!(heap.text(text), None);
        assert!(heap.table(table).is_none());
        assert_eq!(heap.tuple(tuple), None);
        assert_eq!(heap.cell(cell), None);
        assert!(!heap.set_cell(cell, Value::Nil));
        assert_eq!(heap.closure(closure), None);
        assert_eq!(heap.iterator(iterator), None);
        assert_eq!(heap.userdata(userdata), None);
        assert_eq!(heap.counts(), Counts::default());
    }

    #[test]
    fn an_object_that_takes_a_freed_place_is_not_named_by_the_stale_id() {
        let mut heap = Heap::new();
        let stale = heap.new_table(Table::new());
        heap.collect(&());

        let fresh = heap.new_table(Table::new());

        assert_ne!(fresh, stale);
        assert!(heap.table(stale).is_none());
        assert!(heap.table(fresh).is_some());
        assert_eq!(heap.length(stale), None);
    }

    #[test]
    fn a_symbol_is_renumbered_wherever_a_value_names_it_and_what_holds_it_is_no_newer() {
        let (was, now) = (SymbolRef::new(4, 0), SymbolRef::new(9, 1));
        let [was_value, now_value] = [was, now].map(Value::Symbol);
        let mut heap = Heap::new();
        let mut table = Table::new();
        table.set(was_value, Value::Number(1.0)).unwrap();
        table.set(Value::Number(1.0), was_value).unwrap();
        let table = heap.new_table(table);
        let cell = heap.new_cell(was_value);
        let closure = heap.new_closure(Closure::new(was, 0, vec![]));
        let mut kept = heap.keep_all();
        heap.table_mut(table)
            .unwrap()
            .set(Value::Bool(true), was_value)
            .unwrap();
        let _ = heap.keep_written();

        let mut renumber = |symbol| if symbol == was { now } else { symbol };
        heap.renumber(&mut renumber);
        kept.renumber(&mut renumber);

        assert!(heap.keep_written().versions().next().is_none());
        for held_in_place in [Some(now_value), None] {
            let held = heap.table(table).unwrap();
            assert_eq!(held.get(now_value), Value::Number(1.0));
            assert_eq!(held.get(was_value), Value::Nil);
            assert_eq!(held.get(Value::Number(1.0)), now_value);
            assert_eq!(
                held.get(Value::Bool(true)),
                held_in_place.unwrap_or(Value::Nil)
            );
            heap.go_back(&[&kept], None);
        }
        assert_eq!(heap.cell(cell), Some(now_value));
        assert_eq!(heap.closure(closure).map(Closure::function), Some(now));
    }

    #[test]
    fn a_symbol_that_is_the_key_of_a_cleared_entry_is_come_to_by_a_collection() {
        let symbol = SymbolRef::new(4, 0);
        let mut heap = Heap::new();
        let mut table = Table::new();
        table.set(Value::Symbol(symbol), Value::Bool(true)).unwrap();
        table.set(Value::Symbol(symbol), Value::Nil).unwrap();
        let table = heap.new_table(table);

        heap.collect(&Value::Table(table));

        assert!(heap.reached(symbol));
    }
}
