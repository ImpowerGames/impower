//! References that keep a story's objects alive for code outside the VM.
//!
//! A table or a function crosses the VM's surface as a [`ValueRef`] when it has to stay the one it is: the table by a [`TableRefId`], the function by a [`FunctionId`]. [`Refs`] gives both ids, and is what makes one good for as long as `docs/engine/vm-surface.md` promises, in each of three cases:
//!
//! - While the story reaches the table or function. A collection frees nothing a root reaches, and [`Refs`] forgets a table or a function only once the heap has freed it. A function of the program is no object of the heap, and [`Refs`] forgets it once a collection has come to no value that names it.
//! - From the operation that returned it until the script next runs. [`Refs::ref_of`] keeps every table and function it hands out, and [`Refs::begin_run`] lets them go. An operation that runs the script resolves its arguments first, so an id returned by one operation can be passed to the next.
//! - While a caller holds it. [`Refs::hold`] counts a hold and [`Refs::release`] ends one.
//!
//! [`Refs`] is a root of its heap, through [`Trace`]: what it keeps for either of the last two reasons, a collection keeps.
//!
//! An id is an entry of [`Refs`], and no id of the heap crosses the surface. [`Refs::ref_of`] is where a table or a function leaves the VM: it gives the one that leaves an id, the same one each time while the entry lasts, and every operation that takes an id from outside finds its entry here: [`Refs::resolve`], [`Refs::table`], [`Refs::function`], [`Refs::hold`], [`Refs::release`], [`Refs::entries`] and [`Refs::set_entry`]. Every id goes stale when the story's tables are replaced, whoever holds it: the operation that replaces them calls [`Refs::begin_story`], which forgets every entry. No id is given twice, so an id that went stale names nothing for good. A table or a function of the story before may live on, where a snapshot or the changed set keeps it, and whatever returns it again gives it a new id.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;
use core::fmt;

use crate::heap::{
    Arena, ClosureId, Heap, IteratorId, Key, Marker, SetError, TableId, Trace, WriteError,
};
use crate::literal::Literal;
use crate::native::BuiltinId;
use crate::story_part::StoryPart;
use crate::value::{SurfaceValue, SymbolRef, Value};

/// A table of a story, as code outside the VM names it.
///
/// [`Refs`] gives the id when the table first leaves the VM. It is no [`TableId`], which says which table of the heap a table is and never leaves the VM: a table keeps its `TableId` for as long as it lives, and is given another `TableRefId` each time it leaves after the story's tables were replaced.
///
/// An id crosses a boundary as one whole number from 1 to 2^52 - 1, which a 64-bit float holds exactly, so 0 is the id of no table.
///
/// ```
/// use spark_vm::heap::{Heap, Table};
/// use spark_vm::refs::{Refs, TableRefId, ValueRef};
/// use spark_vm::value::Value;
///
/// let mut heap = Heap::new();
/// let mut refs = Refs::new();
/// let table = heap.new_table(Table::new());
/// let ValueRef::Table(id) = refs.ref_of(&heap, Value::Table(table)) else { panic!("a table leaves by its id") };
///
/// assert_eq!(TableRefId::from_bits(id.to_bits()), Some(id));
/// assert_eq!(TableRefId::from_bits(0), None);
/// assert_eq!(TableRefId::from_bits(1 << 52), None);
/// assert_eq!(refs.table(&heap, id), Some(table));
/// ```
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TableRefId(Key);

impl TableRefId {
    /// The id as a whole number from 1 to 2^52 - 1.
    #[must_use]
    pub const fn to_bits(self) -> u64 {
        self.0.to_bits()
    }

    /// The id that [`TableRefId::to_bits`] wrote as `bits`, or `None` when no id is written so. An id read back names a table only in the [`Refs`] that gave it.
    #[must_use]
    pub const fn from_bits(bits: u64) -> Option<Self> {
        match Key::from_bits(bits) {
            Some(key) => Some(Self(key)),
            None => None,
        }
    }
}

/// A function of a story, as code outside the VM names it: a closure, a function of the program or of the library, a reference to a scene or label, or an iterator.
///
/// An id crosses a boundary as one whole number from 1 to 2^52 - 1, which a 64-bit float holds exactly, so 0 is the id of no function.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct FunctionId(Key);

impl FunctionId {
    /// The id as a whole number from 1 to 2^52 - 1.
    #[must_use]
    pub const fn to_bits(self) -> u64 {
        self.0.to_bits()
    }

    /// The id that [`FunctionId::to_bits`] wrote as `bits`, or `None` when no id is written so. An id read back names a function only in the [`Refs`] that gave it.
    #[must_use]
    pub const fn from_bits(bits: u64) -> Option<Self> {
        match Key::from_bits(bits) {
            Some(key) => Some(Self(key)),
            None => None,
        }
    }
}

/// A value that is whole in itself: nil, a boolean, a number or a string.
#[derive(Clone, Debug, PartialEq)]
pub enum Scalar {
    /// Nil.
    Nil,
    /// A boolean.
    Bool(bool),
    /// A number.
    Number(f64),
    /// A string's bytes.
    String(Box<[u8]>),
}

/// A value as it leaves the VM when a table or a function has to stay the one it is.
#[derive(Clone, Debug, PartialEq)]
pub enum ValueRef {
    /// Nil, a boolean, a number or a string, as itself.
    Scalar(Scalar),
    /// Story text, as its parts.
    Text(Vec<StoryPart>),
    /// A table, by its id.
    Table(TableRefId),
    /// A function, by its id.
    Function(FunctionId),
}

/// A value as it enters the VM: plain data to copy in, or the very table or function an id names.
///
/// Every [`ValueRef`] is an argument, so what one operation returned can be handed to the next unchanged.
#[derive(Clone, Debug, PartialEq)]
pub enum Argument {
    /// Plain data, which is copied in: a list or a map becomes a new table.
    Value(SurfaceValue),
    /// The parts of story text, which become a story-text value.
    Text(Vec<StoryPart>),
    /// The table the id names.
    Table(TableRefId),
    /// The function the id names.
    Function(FunctionId),
}

impl From<ValueRef> for Argument {
    fn from(reference: ValueRef) -> Self {
        match reference {
            ValueRef::Scalar(Scalar::Nil) => Self::Value(SurfaceValue::Nil),
            ValueRef::Scalar(Scalar::Bool(boolean)) => Self::Value(SurfaceValue::Bool(boolean)),
            ValueRef::Scalar(Scalar::Number(number)) => Self::Value(SurfaceValue::Number(number)),
            ValueRef::Scalar(Scalar::String(bytes)) => Self::Value(SurfaceValue::String(bytes)),
            ValueRef::Text(parts) => Self::Text(parts),
            ValueRef::Table(table) => Self::Table(table),
            ValueRef::Function(function) => Self::Function(function),
        }
    }
}

/// The key of a table's entry as code outside the VM reads and writes it: a number or a string.
#[derive(Clone, Debug, PartialEq)]
pub enum EntryKey {
    /// A number.
    Number(f64),
    /// A string's bytes.
    String(Box<[u8]>),
}

/// One entry of a table, as [`Refs::entries`] lists it.
#[derive(Clone, Debug, PartialEq)]
pub struct TableEntry {
    /// The entry's key.
    pub key: EntryKey,
    /// The entry's value.
    pub value: ValueRef,
}

/// Why [`Refs::set_entry`] writes no entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SetEntryError {
    /// The id is stale: it names no table that the VM gave and still holds.
    StaleTable,
    /// The table is frozen.
    Frozen,
    /// The key is NaN, which no table holds.
    NanKey,
    /// The table would need a part larger than a table can have.
    TooLarge,
    /// The machine has no memory for the part the table would need.
    OutOfMemory,
}

impl fmt::Display for SetEntryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::StaleTable => "The id names no table of this story.",
            Self::Frozen => "The table is frozen, and takes no entry.",
            Self::NanKey => "The key is NaN, which no table holds.",
            Self::TooLarge => "The table would be larger than a table can be.",
            Self::OutOfMemory => "There is no memory for the entry.",
        })
    }
}

impl core::error::Error for SetEntryError {}

/// What an id that [`Refs`] gave names: a table, or a function of one of its four kinds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Named {
    Table(TableId),
    Closure(ClosureId),
    Iterator(IteratorId),
    Symbol(SymbolRef),
    Builtin(BuiltinId),
}

impl Named {
    /// The table or function `value` is, or `None` when it is neither.
    const fn of(value: Value) -> Option<Self> {
        match value {
            Value::Table(table) => Some(Self::Table(table)),
            Value::Closure(closure) => Some(Self::Closure(closure)),
            Value::Iterator(iterator) => Some(Self::Iterator(iterator)),
            Value::Symbol(symbol) => Some(Self::Symbol(symbol)),
            Value::Builtin(builtin) => Some(Self::Builtin(builtin)),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Tuple(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => None,
        }
    }

    const fn value(self) -> Value {
        match self {
            Self::Table(table) => Value::Table(table),
            Self::Closure(closure) => Value::Closure(closure),
            Self::Iterator(iterator) => Value::Iterator(iterator),
            Self::Symbol(symbol) => Value::Symbol(symbol),
            Self::Builtin(builtin) => Value::Builtin(builtin),
        }
    }

    /// The table this is, or `None` when it is a function.
    const fn table(self) -> Option<TableId> {
        match self {
            Self::Table(table) => Some(table),
            Self::Closure(_) | Self::Iterator(_) | Self::Symbol(_) | Self::Builtin(_) => None,
        }
    }

    /// Whether the last collection of `heap` came to the table or function. The functions of the library are the same few for as long as the VM lives, and each counts as one it came to.
    fn is_reached(self, heap: &Heap) -> bool {
        match self {
            Self::Symbol(symbol) => heap.reached(symbol),
            Self::Table(_) | Self::Closure(_) | Self::Iterator(_) | Self::Builtin(_) => {
                self.is_held(heap)
            }
        }
    }

    /// Whether `heap` still holds the table or function. A function of the program or of the library is no object of the heap, and is always held.
    fn is_held(self, heap: &Heap) -> bool {
        match self {
            Self::Table(table) => heap.table(table).is_some(),
            Self::Closure(closure) => heap.closure(closure).is_some(),
            Self::Iterator(iterator) => heap.iterator(iterator).is_some(),
            Self::Symbol(_) | Self::Builtin(_) => true,
        }
    }
}

/// The tables and functions of one heap that code outside the VM was given an id of, and those among them that it holds or was just handed.
///
/// ```
/// use spark_vm::heap::{Heap, Table};
/// use spark_vm::refs::Refs;
/// use spark_vm::value::Value;
///
/// let mut heap = Heap::new();
/// let mut refs = Refs::new();
/// let [first, second] = [(); 2].map(|()| heap.new_table(Table::new()));
/// let handed = refs.ref_of(&heap, Value::Table(first));
/// let held = refs.ref_of(&heap, Value::Table(second));
/// assert_ne!(handed, held);
///
/// heap.collect(&refs);
/// assert!(heap.table(first).is_some() && heap.table(second).is_some());
///
/// assert!(refs.hold(&heap, &held));
/// refs.begin_run();
/// heap.collect(&refs);
/// assert!(heap.table(first).is_none() && heap.table(second).is_some());
///
/// refs.release(&held);
/// heap.collect(&refs);
/// assert!(heap.table(second).is_none());
/// assert!(!refs.hold(&heap, &held));
/// ```
#[derive(Debug, Default)]
pub struct Refs {
    named: Arena<Named>,
    ids: BTreeMap<Named, Key>,
    holds: BTreeMap<Key, u32>,
    handed: BTreeSet<Key>,
}

impl Refs {
    /// References that keep nothing.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// `value` as it leaves the VM, where a table or a function leaves by its id and is kept until the script next runs.
    ///
    /// This is where the VM gives an id. A table or a function that leaves here has one id for as long as its entry lasts, which is until the heap frees it or the story's tables are replaced, and whatever tells code outside the VM of a table, such as the list of the tables that were written, tells it through here.
    ///
    /// Nil, a boolean, a number and a string leave as themselves, and story text as its parts. Several values held at once leave as the first. What has no form outside the VM leaves as nil: a userdata, a reference to a variable and a value the heap no longer holds.
    pub fn ref_of(&mut self, heap: &Heap, value: Value) -> ValueRef {
        let value = heap.single(value);
        if let Some(named) = Named::of(value).filter(|named| named.is_held(heap)) {
            let id = self.id_of(named);
            self.handed.insert(id);
            return match named.table() {
                Some(_) => ValueRef::Table(TableRefId(id)),
                None => ValueRef::Function(FunctionId(id)),
            };
        }
        let scalar = match value {
            Value::Bool(boolean) => Scalar::Bool(boolean),
            Value::Number(number) => Scalar::Number(number),
            Value::String(string) => heap
                .string(string)
                .map_or(Scalar::Nil, |bytes| Scalar::String(bytes.into())),
            Value::Text(text) => {
                let parts = heap.text(text).map(|parts| ValueRef::Text(parts.to_vec()));
                return parts.unwrap_or(ValueRef::Scalar(Scalar::Nil));
            }
            Value::Nil
            | Value::Void
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => Scalar::Nil,
        };
        ValueRef::Scalar(scalar)
    }

    /// The value `argument` passes in, or `None` when it names a table or a function by an id that is stale.
    ///
    /// Plain data is copied in, so a list or a map becomes a new table, and an id passes the very table or function it names. An operation that runs the script resolves each argument before [`Refs::begin_run`], while an id that the operation before it returned is still good.
    ///
    /// ```
    /// use spark_vm::SurfaceValue;
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::refs::{Argument, Refs};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let mut refs = Refs::new();
    /// let table = heap.new_table(Table::new());
    /// let returned = refs.ref_of(&heap, Value::Table(table));
    ///
    /// let passed = refs.resolve(&mut heap, &Argument::from(returned.clone()));
    /// assert_eq!(passed, Some(Value::Table(table)));
    /// assert!(matches!(refs.resolve(&mut heap, &Argument::Value(SurfaceValue::List(vec![]))), Some(Value::Table(_))));
    ///
    /// refs.begin_run();
    /// heap.collect(&refs);
    /// assert_eq!(refs.resolve(&mut heap, &Argument::from(returned)), None);
    /// ```
    pub fn resolve(&self, heap: &mut Heap, argument: &Argument) -> Option<Value> {
        match argument {
            Argument::Value(value) => Some(heap.copy_in(value)),
            Argument::Text(parts) => Some(Value::Text(heap.new_text(parts.clone()))),
            Argument::Table(table) => self.table(heap, *table).map(Value::Table),
            Argument::Function(function) => self.function(heap, *function),
        }
    }

    /// The table an id names, or `None` when the id is stale: no table was given it since the story's tables were last replaced, or the heap no longer holds the table.
    #[must_use]
    pub fn table(&self, heap: &Heap, table: TableRefId) -> Option<TableId> {
        let named = self.named.get(table.0)?.table()?;
        heap.table(named).map(|_| named)
    }

    /// The function value an id names, or `None` when the id is stale: no function was given it since the story's tables were last replaced, or the heap no longer holds the function.
    #[must_use]
    pub fn function(&self, heap: &Heap, function: FunctionId) -> Option<Value> {
        let named = self.named.get(function.0).copied()?;
        let held = named.table().is_none() && named.is_held(heap);
        held.then_some(named.value())
    }

    /// Keeps the table or function `reference` names for the caller, so that its id stays good across runs even when nothing in the story reaches it. Holds are counted: each is ended by one [`Refs::release`]. `false` for a stale id, and `true`, with nothing to keep, for a reference that names neither a table nor a function.
    pub fn hold(&mut self, heap: &Heap, reference: &ValueRef) -> bool {
        let id = match reference {
            ValueRef::Scalar(_) | ValueRef::Text(_) => return true,
            ValueRef::Table(table) if self.table(heap, *table).is_some() => table.0,
            ValueRef::Function(function) if self.function(heap, *function).is_some() => function.0,
            ValueRef::Table(_) | ValueRef::Function(_) => return false,
        };
        let holds = self.holds.entry(id).or_insert(0);
        *holds = holds.saturating_add(1);
        true
    }

    /// Ends one hold on what `reference` names. Releasing what is not held, or a stale id, does nothing, and neither does a reference that names a table by the id of a function or a function by the id of a table.
    pub fn release(&mut self, reference: &ValueRef) {
        let (id, table) = match reference {
            ValueRef::Scalar(_) | ValueRef::Text(_) => return,
            ValueRef::Table(table) => (table.0, true),
            ValueRef::Function(function) => (function.0, false),
        };
        let named = self.named.get(id).copied();
        if named.is_none_or(|named| named.table().is_some() != table) {
            return;
        }
        if let Some(holds) = self.holds.get_mut(&id) {
            *holds = holds.saturating_sub(1);
            if *holds == 0 {
                self.holds.remove(&id);
            }
        }
    }

    /// Lets go of every table and function that was handed out since this was last called, as the script is about to run. What a caller holds, and what the story reaches, stays good.
    pub fn begin_run(&mut self) {
        self.handed.clear();
    }

    /// A table's own entries, in the order [`Table::next`](crate::heap::Table::next) visits them, or `None` for a stale id.
    ///
    /// Each entry is its key, a number or a string, and its value as it leaves the VM, so a table or a function among the values is given an id and kept until the script next runs. An entry with a key of another kind is left out.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::refs::{EntryKey, Refs, ValueRef};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let mut refs = Refs::new();
    /// let inner = heap.new_table(Table::new());
    /// let mut outer = Table::new();
    /// outer.set(Value::Number(1.0), Value::Table(inner))?;
    /// outer.set(Value::Bool(true), Value::Number(2.0))?;
    /// let outer = heap.new_table(outer);
    /// let ValueRef::Table(outer) = refs.ref_of(&heap, Value::Table(outer)) else { panic!("a table leaves by its id") };
    ///
    /// let listed = refs.entries(&heap, outer).ok_or("a stale id")?;
    ///
    /// let [entry] = &listed[..] else { panic!("the one entry whose key is a number or a string") };
    /// let ValueRef::Table(listed) = entry.value else { panic!("a table leaves by its id") };
    /// assert_eq!(entry.key, EntryKey::Number(1.0));
    /// assert_eq!(refs.table(&heap, listed), Some(inner));
    ///
    /// refs.begin_run();
    /// heap.collect(&refs);
    /// assert_eq!(refs.entries(&heap, outer), None);
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn entries(&mut self, heap: &Heap, table: TableRefId) -> Option<Vec<TableEntry>> {
        let held = heap.table(self.table(heap, table)?)?;
        Some(self.listed(heap, held.entries()))
    }

    /// `entries` as they leave the VM, as [`Refs::entries`] lists those of a table.
    pub(crate) fn listed(
        &mut self,
        heap: &Heap,
        held: impl IntoIterator<Item = (Value, Value)>,
    ) -> Vec<TableEntry> {
        let mut entries = Vec::new();
        for (key, value) in held {
            let key = if let Value::Number(number) = key {
                EntryKey::Number(number)
            } else if let Value::String(string) = key
                && let Some(bytes) = heap.string(string)
            {
                EntryKey::String(bytes.into())
            } else {
                continue;
            };
            let value = self.ref_of(heap, value);
            entries.push(TableEntry { key, value });
        }
        entries
    }

    /// Writes one entry of a table as the story could have: `value` under `key`, where a nil value removes the entry. The next snapshot, the write summary and the changed set all hear of the write.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::refs::{EntryKey, Refs, SetEntryError, ValueRef};
    /// use spark_vm::value::Value;
    /// use spark_vm::Literal;
    ///
    /// let mut heap = Heap::new();
    /// let mut refs = Refs::new();
    /// let table = heap.new_table(Table::new());
    /// let ValueRef::Table(id) = refs.ref_of(&heap, Value::Table(table)) else { panic!("a table leaves by its id") };
    ///
    /// refs.set_entry(&mut heap, id, &EntryKey::Number(1.0), &Literal::Bool(true))?;
    /// assert_eq!(heap.table(table).map(|table| table.get(Value::Number(1.0))), Some(Value::Bool(true)));
    ///
    /// let no_key = refs.set_entry(&mut heap, id, &EntryKey::Number(f64::NAN), &Literal::Bool(true));
    /// assert_eq!(no_key, Err(SetEntryError::NanKey));
    /// # Ok::<(), SetEntryError>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`SetEntryError::StaleTable`] when the id is stale, [`SetEntryError::Frozen`] when the table is frozen, [`SetEntryError::NanKey`] when the key is NaN, and [`SetEntryError::TooLarge`] and [`SetEntryError::OutOfMemory`] when the table cannot be given the part the entry needs. The table is then as it was.
    pub fn set_entry(
        &self,
        heap: &mut Heap,
        table: TableRefId,
        key: &EntryKey,
        value: &Literal,
    ) -> Result<(), SetEntryError> {
        let value = heap.value_of_literal(value);
        self.set_entry_to(heap, table, key, value)
    }

    /// Writes `value`, a value of `heap`, as [`Refs::set_entry`] writes the value of a literal.
    pub(crate) fn set_entry_to(
        &self,
        heap: &mut Heap,
        table: TableRefId,
        key: &EntryKey,
        value: Value,
    ) -> Result<(), SetEntryError> {
        let table = self.table(heap, table).ok_or(SetEntryError::StaleTable)?;
        let held = heap.table(table).ok_or(SetEntryError::StaleTable)?;
        if held.is_frozen() {
            return Err(SetEntryError::Frozen);
        }
        let key = match key {
            EntryKey::Number(number) if number.is_nan() => return Err(SetEntryError::NanKey),
            EntryKey::Number(number) => Value::Number(*number),
            EntryKey::String(bytes) => {
                let key = heap.try_intern(bytes);
                Value::String(key.map_err(|_| SetEntryError::OutOfMemory)?)
            }
        };
        let written = heap.table_mut(table);
        let mut written = written.map_err(|error| match error {
            WriteError::Stale => SetEntryError::StaleTable,
            WriteError::Frozen => SetEntryError::Frozen,
        })?;
        written.set(key, value).map_err(|error| match error {
            SetError::NilKey | SetError::NanKey => SetEntryError::NanKey,
            SetError::TooLarge => SetEntryError::TooLarge,
            SetError::OutOfMemory => SetEntryError::OutOfMemory,
        })
    }

    /// Gives each function of the program that has an id the number that `renumber` gives for its symbol, so that the id goes on naming the function. Where two of them are one now, the ids of both name it, and it leaves the VM by one of them.
    pub(crate) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for named in self.named.items_mut() {
            if let Named::Symbol(symbol) = named {
                *symbol = renumber(*symbol);
            }
        }
        let named = self.named.keys().into_iter();
        let ids = named.filter_map(|id| Some((*self.named.get(id)?, id)));
        self.ids = ids.collect();
    }

    /// Forgets every table and function that a collection of `heap` did not come to, right after it, so that its id is stale from now on and names nothing that comes later. A function of the program that was forgotten is given a new id when it next leaves the VM.
    pub fn forget_freed(&mut self, heap: &Heap) {
        for id in self.named.keys() {
            let freed = |named: &Named| !named.is_reached(heap);
            if let Some(named) = self.named.get(id).copied().filter(freed) {
                self.named.remove(id);
                self.ids.remove(&named);
            }
        }
    }

    /// Begins another story, as the operation that replaces a story's tables does: every hold has ended, nothing is handed out, and every id that was given is stale for good.
    ///
    /// A table or a function of the story before may live on, where a snapshot keeps it or the changed set still lists it. Whatever returns it after this gives it a new id, as the first operation to read it does after a restore has put it back in the story, and the id it had names nothing.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::refs::{Argument, Refs};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let mut refs = Refs::new();
    /// let table = heap.new_table(Table::new());
    /// let before = refs.ref_of(&heap, Value::Table(table));
    /// assert!(refs.hold(&heap, &before));
    ///
    /// refs.begin_story();
    ///
    /// assert!(!refs.hold(&heap, &before));
    /// let after = refs.ref_of(&heap, Value::Table(table));
    /// assert_ne!(after, before);
    /// assert_eq!(refs.resolve(&mut heap, &Argument::from(before)), None);
    /// assert_eq!(refs.resolve(&mut heap, &Argument::from(after)), Some(Value::Table(table)));
    /// ```
    pub fn begin_story(&mut self) {
        self.named.clear();
        self.ids.clear();
        self.holds.clear();
        self.handed.clear();
    }

    /// How many tables and functions have an id.
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.named.keys().len()
    }

    /// The id of `named`, which is the one it was given before while it has one.
    fn id_of(&mut self, named: Named) -> Key {
        if let Some(id) = self.ids.get(&named) {
            return *id;
        }
        let id = self.named.insert(named);
        self.ids.insert(named, id);
        id
    }
}

impl Trace for Refs {
    fn trace(&self, marker: &mut Marker<'_>) {
        for id in self.holds.keys().chain(&self.handed) {
            if let Some(named) = self.named.get(*id) {
                marker.value(named.value());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{
        Argument, EntryKey, FunctionId, Refs, Scalar, SetEntryError, TableRefId, ValueRef,
    };
    use crate::heap::{
        Closure, Heap, Marker, NativeIterator, Table, TableId, Trace, Tracking, Userdata,
    };
    use crate::literal::{Literal, LiteralEntry, LiteralTable};
    use crate::native::BuiltinId;
    use crate::story_part::StoryPart;
    use crate::value::{SurfaceValue, SymbolRef, Value};

    fn table(heap: &mut Heap) -> TableId {
        heap.new_table(Table::new())
    }

    fn closure(heap: &mut Heap) -> Value {
        Value::Closure(heap.new_closure(Closure::new(SymbolRef::new(1, 0), 0, vec![])))
    }

    fn iterator(heap: &mut Heap) -> Value {
        Value::Iterator(heap.new_iterator(NativeIterator::new(BuiltinId::at(0), vec![])))
    }

    fn given(refs: &mut Refs, heap: &Heap, table: TableId) -> TableRefId {
        let ValueRef::Table(id) = refs.ref_of(heap, Value::Table(table)) else {
            panic!("a table leaves by its id")
        };
        id
    }

    fn function_id(reference: &ValueRef) -> FunctionId {
        let ValueRef::Function(id) = reference else {
            panic!("a function leaves by its id")
        };
        *id
    }

    #[test]
    fn a_scalar_leaves_as_itself_and_story_text_as_its_parts() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let parts = vec![StoryPart::Text {
            text: b"Hi."[..].into(),
        }];
        let text = Value::Text(heap.new_text(parts.clone()));
        let string = Value::String(heap.intern(b"name"));

        assert_eq!(
            refs.ref_of(&heap, Value::Nil),
            ValueRef::Scalar(Scalar::Nil)
        );
        assert_eq!(
            refs.ref_of(&heap, Value::Void),
            ValueRef::Scalar(Scalar::Nil)
        );
        assert_eq!(
            refs.ref_of(&heap, Value::Bool(true)),
            ValueRef::Scalar(Scalar::Bool(true))
        );
        assert_eq!(
            refs.ref_of(&heap, Value::Number(1.5)),
            ValueRef::Scalar(Scalar::Number(1.5))
        );
        assert_eq!(
            refs.ref_of(&heap, string),
            ValueRef::Scalar(Scalar::String(b"name"[..].into()))
        );
        assert_eq!(refs.ref_of(&heap, text), ValueRef::Text(parts));
    }

    #[test]
    fn a_table_and_a_function_of_each_kind_leave_by_one_id_for_as_long_as_they_live() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let held = table(&mut heap);
        let values = [
            Value::Table(held),
            closure(&mut heap),
            iterator(&mut heap),
            Value::Symbol(SymbolRef::new(4, 1)),
            Value::Builtin(BuiltinId::at(0)),
        ];

        let first = values.map(|value| refs.ref_of(&heap, value));
        refs.begin_run();
        let again = values.map(|value| refs.ref_of(&heap, value));

        assert_eq!(again, first);
        let [ValueRef::Table(id), functions @ ..] = &first else {
            panic!("a table leaves by its id")
        };
        assert_eq!(refs.table(&heap, *id), Some(held));
        let ids: Vec<FunctionId> = functions.iter().map(function_id).collect();
        let named: Vec<Option<Value>> = ids.iter().map(|id| refs.function(&heap, *id)).collect();
        assert_eq!(
            named,
            values[1..].iter().copied().map(Some).collect::<Vec<_>>()
        );
        let numbers: Vec<u64> = ids.iter().map(|id| id.to_bits()).collect();
        assert_eq!(numbers, [2, 3, 4, 5]);
        assert_eq!(id.to_bits(), 1);
        assert_eq!(FunctionId::from_bits(numbers[0]), Some(ids[0]));
    }

    #[test]
    fn an_id_crosses_as_a_whole_number_a_float_holds() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let made = table(&mut heap);
        let first = given(&mut refs, &heap, made);
        refs.begin_story();
        let second = given(&mut refs, &heap, made);

        assert_eq!(first.to_bits(), 1);
        assert_eq!(second.to_bits(), (1 << 32) + 1);
        assert_eq!(TableRefId::from_bits(second.to_bits()), Some(second));
        assert_eq!(second.to_bits() as f64 as u64, second.to_bits());
        assert_eq!(TableRefId::from_bits(0), None);
        assert_eq!(TableRefId::from_bits(u64::MAX), None);
        assert_eq!(FunctionId::from_bits(0), None);
        assert_eq!(FunctionId::from_bits(1 << 52), None);
    }

    #[test]
    fn what_has_no_form_outside_the_vm_leaves_as_nil_and_a_tuple_as_its_first_value() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let userdata = Value::Userdata(heap.new_userdata(Userdata::new(None)));
        let pointer = Value::VarPtr(heap.new_cell(Value::Bool(true)));
        let held = table(&mut heap);
        let pair = heap.new_tuple(vec![Value::Table(held), Value::Bool(true)]);
        let nested = Value::Tuple(heap.new_tuple(vec![Value::Tuple(pair)]));
        let none = Value::Tuple(heap.new_tuple(vec![]));
        let freed = table(&mut heap);
        let gone = closure(&mut heap);
        heap.collect(&[userdata, pointer, nested, none][..]);

        assert_eq!(refs.ref_of(&heap, userdata), ValueRef::Scalar(Scalar::Nil));
        assert_eq!(refs.ref_of(&heap, pointer), ValueRef::Scalar(Scalar::Nil));
        assert_eq!(refs.ref_of(&heap, none), ValueRef::Scalar(Scalar::Nil));
        let ValueRef::Table(id) = refs.ref_of(&heap, nested) else {
            panic!("several values leave as the first of them")
        };
        assert_eq!(refs.table(&heap, id), Some(held));
        let nil = ValueRef::Scalar(Scalar::Nil);
        assert_eq!(refs.ref_of(&heap, Value::Table(freed)), nil);
        assert_eq!(refs.ref_of(&heap, gone), nil);
    }

    #[test]
    fn a_handed_out_table_stays_alive_until_the_script_next_runs() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let handed = table(&mut heap);
        refs.ref_of(&heap, Value::Table(handed));

        heap.collect(&refs);
        assert!(heap.table(handed).is_some());

        refs.begin_run();
        heap.collect(&refs);
        assert!(heap.table(handed).is_none());
    }

    #[test]
    fn a_held_table_stays_alive_until_its_last_hold_is_released() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let made = table(&mut heap);
        let held = refs.ref_of(&heap, Value::Table(made));
        assert!(refs.hold(&heap, &held));
        assert!(refs.hold(&heap, &held));
        refs.begin_run();

        refs.release(&held);
        heap.collect(&refs);
        assert!(refs.hold(&heap, &held));

        refs.release(&held);
        refs.release(&held);
        refs.release(&held);
        heap.collect(&refs);
        assert!(!refs.hold(&heap, &held));
    }

    #[test]
    fn a_held_function_keeps_its_object_and_a_freed_one_s_id_is_stale_at_once() {
        let makers: [fn(&mut Heap) -> Value; 2] = [closure, iterator];
        for make in makers {
            let mut heap = Heap::new();
            let mut refs = Refs::new();
            let function = make(&mut heap);
            let held = refs.ref_of(&heap, function);
            let id = function_id(&held);
            assert!(refs.hold(&heap, &held));
            refs.begin_run();

            heap.collect(&refs);
            refs.forget_freed(&heap);
            assert_eq!(refs.function(&heap, id), Some(function));

            refs.release(&held);
            heap.collect(&refs);
            assert_eq!(refs.function(&heap, id), None);
            assert!(!refs.hold(&heap, &held));
            assert_eq!(refs.ref_of(&heap, function), ValueRef::Scalar(Scalar::Nil));
            refs.forget_freed(&heap);
            assert_eq!(refs.function(&heap, id), None);
            let another = make(&mut heap);
            assert_ne!(refs.ref_of(&heap, another), held);
        }
    }

    #[test]
    fn a_function_of_the_library_is_named_for_good() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let function = Value::Builtin(BuiltinId::at(0));
        let given = refs.ref_of(&heap, function);
        refs.begin_run();

        heap.collect(&refs);
        refs.forget_freed(&heap);

        assert_eq!(refs.function(&heap, function_id(&given)), Some(function));
        assert!(refs.hold(&heap, &given));
    }

    #[test]
    fn a_function_of_the_program_is_named_while_a_value_or_a_holder_names_it() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let function = Value::Symbol(SymbolRef::new(4, 1));
        let given = refs.ref_of(&heap, function);
        let named = |refs: &Refs, heap: &Heap| refs.function(heap, function_id(&given));
        assert!(refs.hold(&heap, &given));
        refs.begin_run();
        heap.collect(&refs);
        refs.forget_freed(&heap);
        assert_eq!(named(&refs, &heap), Some(function));

        let mut table = Table::new();
        table.set(Value::Number(1.0), function).unwrap();
        let table = heap.new_table(table);
        let holder = refs.ref_of(&heap, Value::Table(table));
        assert!(refs.hold(&heap, &holder));
        refs.release(&given);
        refs.begin_run();
        heap.collect(&refs);
        refs.forget_freed(&heap);
        assert_eq!(named(&refs, &heap), Some(function));

        refs.release(&holder);
        heap.collect(&refs);
        refs.forget_freed(&heap);
        assert_eq!(named(&refs, &heap), None);
        assert_ne!(refs.ref_of(&heap, function), given);
    }

    #[test]
    fn holding_or_releasing_what_names_no_table_or_function_does_nothing() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let scalar = ValueRef::Scalar(Scalar::Number(1.0));
        let no_table = TableRefId::from_bits(7).unwrap();
        let no_function = FunctionId::from_bits(7).unwrap();
        let one = EntryKey::Number(1.0);

        assert!(refs.hold(&heap, &scalar));
        assert!(refs.hold(&heap, &ValueRef::Text(Vec::new())));
        refs.release(&scalar);
        refs.release(&ValueRef::Table(no_table));

        assert!(!refs.hold(&heap, &ValueRef::Table(no_table)));
        assert!(!refs.hold(&heap, &ValueRef::Function(no_function)));
        assert_eq!(refs.table(&heap, no_table), None);
        assert_eq!(refs.function(&heap, no_function), None);
        assert_eq!(refs.entries(&heap, no_table), None);
        assert_eq!(
            refs.set_entry(&mut heap, no_table, &one, &Literal::Bool(true)),
            Err(SetEntryError::StaleTable)
        );
    }

    #[test]
    fn the_id_of_a_table_names_no_function_and_the_id_of_a_function_no_table() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let made = table(&mut heap);
        let function = closure(&mut heap);
        let table_id = given(&mut refs, &heap, made);
        let held_function = refs.ref_of(&heap, function);
        let as_function = FunctionId::from_bits(table_id.to_bits()).unwrap();
        let as_table = TableRefId::from_bits(function_id(&held_function).to_bits()).unwrap();
        let one = EntryKey::Number(1.0);

        assert_eq!(refs.function(&heap, as_function), None);
        assert_eq!(refs.table(&heap, as_table), None);
        assert!(!refs.hold(&heap, &ValueRef::Function(as_function)));
        assert!(!refs.hold(&heap, &ValueRef::Table(as_table)));
        assert_eq!(refs.entries(&heap, as_table), None);
        assert_eq!(
            refs.set_entry(&mut heap, as_table, &one, &Literal::Bool(true)),
            Err(SetEntryError::StaleTable)
        );
        assert_eq!(refs.resolve(&mut heap, &Argument::Table(as_table)), None);
        assert_eq!(
            refs.resolve(&mut heap, &Argument::Function(as_function)),
            None
        );

        assert!(refs.hold(&heap, &ValueRef::Table(table_id)));
        assert!(refs.hold(&heap, &held_function));
        refs.release(&ValueRef::Function(as_function));
        refs.release(&ValueRef::Table(as_table));
        refs.begin_run();
        heap.collect(&refs);
        assert_eq!(refs.table(&heap, table_id), Some(made));
        assert_eq!(
            refs.function(&heap, function_id(&held_function)),
            Some(function)
        );
    }

    #[test]
    fn an_argument_passes_the_very_table_or_function_and_copies_plain_data_in() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let held = table(&mut heap);
        let function = closure(&mut heap);
        let returned = [Value::Table(held), function].map(|value| refs.ref_of(&heap, value));
        let parts = vec![StoryPart::Text {
            text: b"Hi."[..].into(),
        }];

        let passed = returned.map(|reference| refs.resolve(&mut heap, &Argument::from(reference)));
        let text = refs.resolve(&mut heap, &Argument::Text(parts.clone()));
        let list = Argument::Value(SurfaceValue::List(vec![SurfaceValue::Bool(true)]));
        let copied = refs.resolve(&mut heap, &list);

        assert_eq!(passed, [Some(Value::Table(held)), Some(function)]);
        let Some(Value::Text(text)) = text else {
            panic!("the parts of story text pass as story text")
        };
        assert_eq!(heap.text(text), Some(&parts[..]));
        let Some(Value::Table(copied)) = copied else {
            panic!("a list is copied in as a table")
        };
        assert_ne!(copied, held);
        assert_eq!(
            heap.table(copied).unwrap().get(Value::Number(1.0)),
            Value::Bool(true)
        );
    }

    #[test]
    fn a_stale_id_is_declined_as_an_argument() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let returned = [Value::Table(table(&mut heap)), closure(&mut heap)];
        let returned = returned.map(|value| Argument::from(refs.ref_of(&heap, value)));
        refs.begin_run();
        heap.collect(&refs);

        let [stale_table, stale_function] = &returned;
        assert_eq!(refs.resolve(&mut heap, stale_table), None);
        assert_eq!(refs.resolve(&mut heap, stale_function), None);
        let never = Argument::Function(FunctionId::from_bits(9).unwrap());
        assert_eq!(refs.resolve(&mut heap, &never), None);
    }

    #[test]
    fn entries_lists_number_and_string_keys_in_order_and_keeps_what_the_values_name() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let inner = table(&mut heap);
        let name = Value::String(heap.intern(b"name"));
        let entries = vec![
            (name, Value::Table(inner)),
            (Value::Bool(true), Value::Number(1.0)),
            (Value::Number(1.0), Value::Number(10.0)),
            (Value::Table(inner), Value::Number(2.0)),
        ];
        let Value::Table(outer) = heap.table_of(entries) else {
            panic!("a table was made")
        };
        let outer_id = given(&mut refs, &heap, outer);
        refs.begin_run();

        let listed = refs.entries(&heap, outer_id).unwrap();

        let [first, second] = &listed[..] else {
            panic!("two entries have a key that is a number or a string")
        };
        assert_eq!(first.key, EntryKey::Number(1.0));
        assert_eq!(first.value, ValueRef::Scalar(Scalar::Number(10.0)));
        assert_eq!(second.key, EntryKey::String(b"name"[..].into()));
        let ValueRef::Table(inner_id) = second.value else {
            panic!("a table leaves by its id")
        };
        assert_eq!(refs.table(&heap, inner_id), Some(inner));
        heap.collect(&refs);
        assert!(heap.table(inner).is_some());
        assert!(heap.table(outer).is_none());
        assert_eq!(refs.entries(&heap, outer_id), None);
    }

    #[test]
    fn beginning_a_story_ends_every_hold_and_makes_every_id_stale_for_good() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let values = [
            Value::Table(table(&mut heap)),
            closure(&mut heap),
            iterator(&mut heap),
            Value::Symbol(SymbolRef::new(4, 1)),
            Value::Builtin(BuiltinId::at(0)),
        ];
        let before = values.map(|value| refs.ref_of(&heap, value));
        assert!(before.iter().all(|reference| refs.hold(&heap, reference)));

        refs.begin_story();

        assert!(refs.holds.is_empty() && refs.handed.is_empty());
        assert!(before.iter().all(|stale| !refs.hold(&heap, stale)));
        let after = values.map(|value| refs.ref_of(&heap, value));
        assert!(after.iter().all(|given| !before.contains(given)));
        assert!(before.iter().all(|stale| !refs.hold(&heap, stale)));
        for stale in before.map(Argument::from) {
            assert_eq!(refs.resolve(&mut heap, &stale), None);
        }
        let passed = after.map(|given| refs.resolve(&mut heap, &Argument::from(given)));
        assert_eq!(passed, values.map(Some));

        refs.begin_story();
        assert_eq!(heap.collect(&refs), 3);
    }

    /// The references a caller holds, and a table that a snapshot of the story before holds.
    struct Snapshot<'refs>(&'refs Refs, TableId);

    impl Trace for Snapshot<'_> {
        fn trace(&self, marker: &mut Marker<'_>) {
            self.0.trace(marker);
            marker.table(self.1);
        }
    }

    #[test]
    fn a_table_of_the_story_before_is_stale_though_a_snapshot_still_keeps_it() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let before = table(&mut heap);
        let id = given(&mut refs, &heap, before);
        let handed = ValueRef::Table(id);
        assert!(refs.hold(&heap, &handed));
        let one = EntryKey::Number(1.0);

        refs.begin_story();
        heap.collect(&Snapshot(&refs, before));

        assert!(heap.table(before).is_some());
        assert_eq!(refs.table(&heap, id), None);
        assert_eq!(refs.entries(&heap, id), None);
        assert!(!refs.hold(&heap, &handed));
        assert_eq!(refs.resolve(&mut heap, &Argument::Table(id)), None);
        assert_eq!(
            refs.set_entry(&mut heap, id, &one, &Literal::Bool(true)),
            Err(SetEntryError::StaleTable)
        );
    }

    #[test]
    fn a_table_the_changed_set_lists_after_the_story_s_tables_were_replaced_is_given_a_new_id() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        heap.track_changes(Tracking::On);
        let before = table(&mut heap);
        let id = given(&mut refs, &heap, before);
        let one = EntryKey::Number(1.0);
        refs.set_entry(&mut heap, id, &one, &Literal::Bool(true))
            .unwrap();

        refs.begin_story();
        heap.collect(&refs);
        assert!(heap.table(before).is_some());
        assert_eq!(heap.take_changed(), [before]);
        let listed = given(&mut refs, &heap, before);

        assert_ne!(listed, id);
        assert_eq!(refs.table(&heap, listed), Some(before));
        assert_eq!(refs.table(&heap, id), None);
        assert_eq!(refs.entries(&heap, id), None);
        assert!(!refs.hold(&heap, &ValueRef::Table(id)));
        assert_eq!(refs.resolve(&mut heap, &Argument::Table(id)), None);
        assert_eq!(
            refs.set_entry(&mut heap, id, &one, &Literal::Nil),
            Err(SetEntryError::StaleTable)
        );

        refs.begin_run();
        heap.collect(&refs);
        assert!(heap.table(before).is_none());
        assert_eq!(refs.table(&heap, listed), None);
    }

    #[test]
    fn what_comes_back_after_the_story_s_tables_were_replaced_is_given_a_new_id() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let inner = table(&mut heap);
        let function = closure(&mut heap);
        let [name, call] = [&b"name"[..], b"call"].map(|key| Value::String(heap.intern(key)));
        let held = vec![(name, Value::Table(inner)), (call, function)];
        let Value::Table(outer) = heap.table_of(held) else {
            panic!("a table was made")
        };
        let before = given(&mut refs, &heap, outer);
        let listed_before = refs.entries(&heap, before).unwrap();

        refs.begin_story();
        heap.collect(&Snapshot(&refs, outer));
        assert_eq!(refs.entries(&heap, before), None);
        let after = given(&mut refs, &heap, outer);
        let listed = refs.entries(&heap, after).unwrap();

        assert_ne!(after, before);
        assert_eq!(refs.entries(&heap, before), None);
        let keys: Vec<&EntryKey> = listed.iter().map(|entry| &entry.key).collect();
        let [call, name] = [&b"call"[..], b"name"].map(|key| EntryKey::String(key.into()));
        assert_eq!(keys, [&name, &call]);
        let (ValueRef::Table(inner_given), ValueRef::Function(function_given)) =
            (&listed[0].value, &listed[1].value)
        else {
            panic!("a table and a function leave by their ids")
        };
        assert_eq!(refs.table(&heap, *inner_given), Some(inner));
        assert_eq!(refs.function(&heap, *function_given), Some(function));
        for (then, now) in listed_before.iter().zip(&listed) {
            assert_ne!(then.value, now.value);
            assert!(!refs.hold(&heap, &then.value));
        }
    }

    #[test]
    fn a_collection_forgets_what_it_freed_and_keeps_the_ids_of_the_rest_good() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let [kept, freed] = [(); 2].map(|()| table(&mut heap));
        let function = closure(&mut heap);
        let kept_id = given(&mut refs, &heap, kept);
        let freed_id = given(&mut refs, &heap, freed);
        let closure_id = function_id(&refs.ref_of(&heap, function));
        refs.begin_run();

        heap.collect(&Value::Table(kept));
        refs.forget_freed(&heap);

        assert_eq!((refs.named.len(), refs.ids.len()), (1, 1));
        assert_eq!(refs.table(&heap, kept_id), Some(kept));
        assert_eq!(refs.table(&heap, freed_id), None);
        assert_eq!(refs.function(&heap, closure_id), None);
        let later = table(&mut heap);
        assert_ne!(given(&mut refs, &heap, later), freed_id);
    }

    #[test]
    fn set_entry_writes_as_the_story_does_and_nil_removes_the_entry() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let written = table(&mut heap);
        let id = given(&mut refs, &heap, written);
        heap.take_dirty();
        heap.track_writes(Tracking::On);
        heap.track_changes(Tracking::On);
        let name = EntryKey::String(b"name"[..].into());
        let list = Literal::Table(LiteralTable {
            entries: vec![LiteralEntry {
                key: None,
                value: Literal::Number(1.0),
            }],
            partial: false,
        });

        refs.set_entry(&mut heap, id, &name, &list).unwrap();
        let two = EntryKey::Number(2.0);
        refs.set_entry(&mut heap, id, &two, &Literal::Bool(true))
            .unwrap();

        let key = Value::String(heap.intern(b"name"));
        assert!(matches!(
            heap.table(written).unwrap().get(key),
            Value::Table(_)
        ));
        assert!(heap.take_dirty().tables.contains(&written));
        assert_eq!(heap.take_written().tables, [written]);
        assert_eq!(heap.take_changed(), [written]);

        refs.set_entry(&mut heap, id, &name, &Literal::Nil).unwrap();
        assert_eq!(heap.table(written).unwrap().get(key), Value::Nil);
    }

    #[test]
    fn set_entry_declines_a_stale_table_a_frozen_table_and_a_nan_key() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let mut frozen = Table::new();
        frozen.freeze();
        let frozen = heap.new_table(frozen);
        let open = table(&mut heap);
        let stale = table(&mut heap);
        let [frozen_id, open_id, stale_id] =
            [frozen, open, stale].map(|made| given(&mut refs, &heap, made));
        heap.collect(&[Value::Table(frozen), Value::Table(open)][..]);
        heap.take_dirty();
        let one = EntryKey::Number(1.0);
        let nan = EntryKey::Number(f64::NAN);

        assert_eq!(
            refs.set_entry(&mut heap, stale_id, &one, &Literal::Nil),
            Err(SetEntryError::StaleTable)
        );
        assert_eq!(
            refs.set_entry(&mut heap, frozen_id, &one, &Literal::Nil),
            Err(SetEntryError::Frozen)
        );
        assert_eq!(
            refs.set_entry(&mut heap, open_id, &nan, &Literal::Bool(true)),
            Err(SetEntryError::NanKey)
        );

        assert!(heap.take_dirty().tables.is_empty());
        assert_eq!(heap.table(open).unwrap().entries().count(), 0);
    }
}
