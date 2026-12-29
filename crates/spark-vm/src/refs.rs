//! References that keep a story's objects alive for code outside the VM.
//!
//! A table or a function crosses the VM's surface as a [`ValueRef`] when it has to stay the one it is: the table by its [`TableId`], the function by a [`FunctionId`]. [`Refs`] is what makes such an id good for as long as `docs/engine/vm-surface.md` promises, in each of three cases:
//!
//! - While the story reaches the table or function. A collection frees nothing a root reaches, and [`Refs`] forgets a table or a function only once the heap has freed it.
//! - From the operation that returned it until the script next runs. [`Refs::ref_of`] keeps every table and function it hands out, and [`Refs::begin_run`] lets them go. An operation that runs the script resolves its arguments first, so an id returned by one operation can be passed to the next.
//! - While a caller holds it. [`Refs::hold`] counts a hold and [`Refs::release`] ends one.
//!
//! [`Refs`] is a root of its heap, through [`Trace`]: what it keeps for either of the last two reasons, a collection keeps.
//!
//! An id is good only once the VM has given it. [`Refs::ref_of`] is where a table or a function leaves the VM, and [`Refs`] answers for an id that left there and for no other, so every operation that takes an id from outside takes it here: [`Refs::resolve`], [`Refs::table`], [`Refs::function`], [`Refs::hold`], [`Refs::entries`] and [`Refs::set_entry`]. Every id goes stale when the story's tables are replaced, whoever holds it: the operation that replaces them calls [`Refs::begin_story`], which ends every hold and forgets every id that was given. A table or a function of the story before may live on, where a snapshot keeps it, and its id is the one it had: [`Refs`] answers for it again once an operation gives it again, as the first to read it does after a restore has put it back in the story.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;
use core::fmt;

use crate::heap::{
    Arena, ClosureId, Heap, IteratorId, Key, Marker, SetError, TableId, Trace, WriteError,
};
use crate::literal::Literal;
use crate::native::BuiltinId;
use crate::value::{StoryPart, SurfaceValue, SymbolRef, Value};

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
    Table(TableId),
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
    Table(TableId),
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

/// A function value, as what a [`FunctionId`] names.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Function {
    Closure(ClosureId),
    Iterator(IteratorId),
    Symbol(SymbolRef),
    Builtin(BuiltinId),
}

impl Function {
    /// The function `value` is, or `None` when it is no function.
    const fn of(value: Value) -> Option<Self> {
        match value {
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
            | Value::Table(_)
            | Value::Tuple(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => None,
        }
    }

    const fn value(self) -> Value {
        match self {
            Self::Closure(closure) => Value::Closure(closure),
            Self::Iterator(iterator) => Value::Iterator(iterator),
            Self::Symbol(symbol) => Value::Symbol(symbol),
            Self::Builtin(builtin) => Value::Builtin(builtin),
        }
    }

    /// Whether `heap` still holds the function. A function of the program or of the library is no object of the heap, and is always held.
    fn is_held(self, heap: &Heap) -> bool {
        match self {
            Self::Closure(closure) => heap.closure(closure).is_some(),
            Self::Iterator(iterator) => heap.iterator(iterator).is_some(),
            Self::Symbol(_) | Self::Builtin(_) => true,
        }
    }
}

/// A table or a function that [`Refs`] keeps.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Kept {
    Table(TableId),
    Function(FunctionId),
}

/// The tables and functions of one heap that code outside the VM was given the ids of, and those among them that it holds or was just handed.
///
/// ```
/// use spark_vm::heap::{Heap, Table};
/// use spark_vm::refs::{Refs, ValueRef};
/// use spark_vm::value::Value;
///
/// let mut heap = Heap::new();
/// let mut refs = Refs::new();
/// let [first, second] = [(); 2].map(|()| heap.new_table(Table::new()));
/// let handed = refs.ref_of(&heap, Value::Table(first));
/// let held = refs.ref_of(&heap, Value::Table(second));
/// assert_eq!((handed, &held), (ValueRef::Table(first), &ValueRef::Table(second)));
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
    functions: Arena<Function>,
    ids: BTreeMap<Function, FunctionId>,
    given: BTreeSet<Kept>,
    holds: BTreeMap<Kept, u32>,
    handed: BTreeSet<Kept>,
}

impl Refs {
    /// References that keep nothing.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// `value` as it leaves the VM, where a table or a function leaves by its id and is kept until the script next runs.
    ///
    /// This is where the VM gives an id: the id of a table or a function that left here is good from now on, and no other is. Whatever tells code outside the VM of a table, such as the list of the tables that were written, tells it through here.
    ///
    /// Nil, a boolean, a number and a string leave as themselves, and story text as its parts. Several values held at once leave as the first. What has no form outside the VM leaves as nil: a userdata, a reference to a variable and a value the heap no longer holds.
    pub fn ref_of(&mut self, heap: &Heap, value: Value) -> ValueRef {
        let value = heap.single(value);
        if let Some(function) = Function::of(value).filter(|function| function.is_held(heap)) {
            let id = self.id_of(function);
            self.give(Kept::Function(id));
            return ValueRef::Function(id);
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
            Value::Table(table) if heap.table(table).is_some() => {
                self.give(Kept::Table(table));
                return ValueRef::Table(table);
            }
            Value::Nil
            | Value::Void
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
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

    /// The table an id names, or `None` when the id is stale: the VM did not give it since the story's tables were last replaced, or the heap no longer holds the table.
    #[must_use]
    pub fn table(&self, heap: &Heap, table: TableId) -> Option<TableId> {
        let given = self.given.contains(&Kept::Table(table));
        (given && heap.table(table).is_some()).then_some(table)
    }

    /// The function value an id names, or `None` when the id is stale: the VM did not give it since the story's tables were last replaced, or the heap no longer holds the function.
    #[must_use]
    pub fn function(&self, heap: &Heap, function: FunctionId) -> Option<Value> {
        let given = self.given.contains(&Kept::Function(function));
        let held = self.functions.get(function.0).filter(|_| given);
        Some(held.filter(|held| held.is_held(heap))?.value())
    }

    /// Keeps the table or function `reference` names for the caller, so that its id stays good across runs even when nothing in the story reaches it. Holds are counted: each is ended by one [`Refs::release`]. `false` for a stale id, and `true`, with nothing to keep, for a reference that names neither a table nor a function.
    pub fn hold(&mut self, heap: &Heap, reference: &ValueRef) -> bool {
        let kept = match reference {
            ValueRef::Scalar(_) | ValueRef::Text(_) => return true,
            ValueRef::Table(table) if self.table(heap, *table).is_some() => Kept::Table(*table),
            ValueRef::Function(function) if self.function(heap, *function).is_some() => {
                Kept::Function(*function)
            }
            ValueRef::Table(_) | ValueRef::Function(_) => return false,
        };
        let holds = self.holds.entry(kept).or_insert(0);
        *holds = holds.saturating_add(1);
        true
    }

    /// Ends one hold on what `reference` names. Releasing what is not held, or a stale id, does nothing.
    pub fn release(&mut self, reference: &ValueRef) {
        let kept = match reference {
            ValueRef::Scalar(_) | ValueRef::Text(_) => return,
            ValueRef::Table(table) => Kept::Table(*table),
            ValueRef::Function(function) => Kept::Function(*function),
        };
        if let Some(holds) = self.holds.get_mut(&kept) {
            *holds = holds.saturating_sub(1);
            if *holds == 0 {
                self.holds.remove(&kept);
            }
        }
    }

    /// Lets go of every table and function that was handed out since this was last called, as the script is about to run. What a caller holds, and what the story reaches, stays good.
    pub fn begin_run(&mut self) {
        self.handed.clear();
    }

    /// A table's own entries, in the order [`Table::next`](crate::heap::Table::next) visits them, or `None` for a stale id.
    ///
    /// Each entry is its key, a number or a string, and its value as it leaves the VM, so a table or a function among the values is kept until the script next runs. An entry with a key of another kind is left out.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::refs::{EntryKey, Refs, TableEntry, ValueRef};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let mut refs = Refs::new();
    /// let inner = heap.new_table(Table::new());
    /// let mut outer = Table::new();
    /// outer.set(Value::Number(1.0), Value::Table(inner))?;
    /// outer.set(Value::Bool(true), Value::Number(2.0))?;
    /// let outer = heap.new_table(outer);
    /// refs.ref_of(&heap, Value::Table(outer));
    ///
    /// let listed = refs.entries(&heap, outer);
    ///
    /// let entry = TableEntry { key: EntryKey::Number(1.0), value: ValueRef::Table(inner) };
    /// assert_eq!(listed, Some(vec![entry]));
    /// assert_eq!(refs.entries(&heap, inner), Some(vec![]));
    ///
    /// refs.begin_run();
    /// heap.collect(&refs);
    /// assert_eq!(refs.entries(&heap, outer), None);
    /// # Ok::<(), spark_vm::heap::SetError>(())
    /// ```
    pub fn entries(&mut self, heap: &Heap, table: TableId) -> Option<Vec<TableEntry>> {
        let held = heap.table(self.table(heap, table)?)?;
        let mut entries = Vec::new();
        for (key, value) in held.entries() {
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
        Some(entries)
    }

    /// Writes one entry of a table as the story could have: `value` under `key`, where a nil value removes the entry. The next snapshot, the write summary and the changed set all hear of the write.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::refs::{EntryKey, Refs, SetEntryError};
    /// use spark_vm::value::Value;
    /// use spark_vm::Literal;
    ///
    /// let mut heap = Heap::new();
    /// let mut refs = Refs::new();
    /// let table = heap.new_table(Table::new());
    /// refs.ref_of(&heap, Value::Table(table));
    ///
    /// refs.set_entry(&mut heap, table, &EntryKey::Number(1.0), &Literal::Bool(true))?;
    /// assert_eq!(heap.table(table).map(|table| table.get(Value::Number(1.0))), Some(Value::Bool(true)));
    ///
    /// let no_key = refs.set_entry(&mut heap, table, &EntryKey::Number(f64::NAN), &Literal::Bool(true));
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
        table: TableId,
        key: &EntryKey,
        value: &Literal,
    ) -> Result<(), SetEntryError> {
        let held = self.table(heap, table).and_then(|table| heap.table(table));
        if held.ok_or(SetEntryError::StaleTable)?.is_frozen() {
            return Err(SetEntryError::Frozen);
        }
        let key = match key {
            EntryKey::Number(number) if number.is_nan() => return Err(SetEntryError::NanKey),
            EntryKey::Number(number) => Value::Number(*number),
            EntryKey::String(bytes) => Value::String(heap.intern(bytes)),
        };
        let value = heap.value_of_literal(value);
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

    /// Forgets every table and function that `heap` freed, after a collection. A freed function's id is stale from then on, as a freed table's is at once, and no later function is given it.
    pub fn forget_freed(&mut self, heap: &Heap) {
        for key in self.functions.keys() {
            let freed = |function: &Function| !function.is_held(heap);
            if let Some(function) = self.functions.get(key).copied().filter(freed) {
                self.functions.remove(key);
                self.ids.remove(&function);
            }
        }
        let functions = &self.functions;
        self.given.retain(|kept| match kept {
            Kept::Table(table) => heap.table(*table).is_some(),
            Kept::Function(function) => functions.contains(function.0),
        });
    }

    /// Begins another story, as the operation that replaces a story's tables does: every hold has ended, nothing is handed out, and every id that was given is stale from now on.
    ///
    /// A table or a function of the story before may live on, where a snapshot keeps it, and no operation here answers for it until one gives it again, as the first to read it does after a restore has put it back in the story. It then leaves under the id it had, which is its own for as long as it lives.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::refs::{Refs, ValueRef};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let mut refs = Refs::new();
    /// let before = heap.new_table(Table::new());
    /// let held = refs.ref_of(&heap, Value::Table(before));
    /// assert!(refs.hold(&heap, &held));
    ///
    /// refs.begin_story();
    ///
    /// assert!(!refs.hold(&heap, &held));
    /// assert_eq!(refs.entries(&heap, before), None);
    /// assert_eq!(refs.ref_of(&heap, Value::Table(before)), ValueRef::Table(before));
    /// assert_eq!(refs.entries(&heap, before), Some(vec![]));
    /// ```
    pub fn begin_story(&mut self) {
        self.given.clear();
        self.holds.clear();
        self.handed.clear();
    }

    /// Notes that an operation gives the id of `kept` to code outside the VM: the id is good from now on, and what it names is kept until the script next runs.
    fn give(&mut self, kept: Kept) {
        self.given.insert(kept);
        self.handed.insert(kept);
    }

    /// The id of `function`, which is the one it was given before while it has one.
    fn id_of(&mut self, function: Function) -> FunctionId {
        if let Some(id) = self.ids.get(&function) {
            return *id;
        }
        let id = FunctionId(self.functions.insert(function));
        self.ids.insert(function, id);
        id
    }
}

impl Trace for Refs {
    fn trace(&self, marker: &mut Marker<'_>) {
        for kept in self.holds.keys().chain(&self.handed) {
            match kept {
                Kept::Table(table) => marker.table(*table),
                Kept::Function(function) => {
                    if let Some(function) = self.functions.get(function.0) {
                        marker.value(function.value());
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{
        Argument, EntryKey, FunctionId, Kept, Refs, Scalar, SetEntryError, TableEntry, ValueRef,
    };
    use crate::heap::{Closure, Heap, Table, TableId, Tracking, Userdata};
    use crate::literal::{Literal, LiteralEntry, LiteralTable};
    use crate::value::{StoryPart, SurfaceValue, SymbolRef, Value};

    fn table(heap: &mut Heap) -> TableId {
        heap.new_table(Table::new())
    }

    fn closure(heap: &mut Heap) -> Value {
        Value::Closure(heap.new_closure(Closure::new(SymbolRef::new(1, 0), 0, vec![])))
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
    fn a_table_leaves_by_its_id_and_a_function_by_one_id_for_as_long_as_it_lives() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let held = table(&mut heap);
        let function = closure(&mut heap);
        let symbol = Value::Symbol(SymbolRef::new(4, 1));

        assert_eq!(
            refs.ref_of(&heap, Value::Table(held)),
            ValueRef::Table(held)
        );
        let first = refs.ref_of(&heap, function);
        let named = refs.ref_of(&heap, symbol);
        refs.begin_run();

        assert_eq!(refs.ref_of(&heap, function), first);
        assert_eq!(refs.ref_of(&heap, symbol), named);
        assert_ne!(first, named);
        let ValueRef::Function(id) = first else {
            panic!("a function leaves by its id")
        };
        assert_eq!(refs.function(&heap, id), Some(function));
        assert_eq!(FunctionId::from_bits(id.to_bits()), Some(id));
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

        assert_eq!(refs.ref_of(&heap, userdata), ValueRef::Scalar(Scalar::Nil));
        assert_eq!(refs.ref_of(&heap, pointer), ValueRef::Scalar(Scalar::Nil));
        assert_eq!(refs.ref_of(&heap, nested), ValueRef::Table(held));
        assert_eq!(refs.ref_of(&heap, none), ValueRef::Scalar(Scalar::Nil));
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
    fn a_held_function_keeps_its_closure_and_a_freed_one_is_forgotten() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let function = closure(&mut heap);
        let held = refs.ref_of(&heap, function);
        let ValueRef::Function(id) = held else {
            panic!("a function leaves by its id")
        };
        assert!(refs.hold(&heap, &held));
        refs.begin_run();

        heap.collect(&refs);
        refs.forget_freed(&heap);
        assert_eq!(refs.function(&heap, id), Some(function));

        refs.release(&held);
        heap.collect(&refs);
        assert_eq!(refs.function(&heap, id), None);
        refs.forget_freed(&heap);
        assert_eq!(refs.function(&heap, id), None);
        assert!(!refs.hold(&heap, &held));
        let another = closure(&mut heap);
        assert_ne!(refs.ref_of(&heap, another), held);
    }

    #[test]
    fn holding_or_releasing_what_names_no_table_or_function_does_nothing() {
        let heap = Heap::new();
        let mut refs = Refs::new();
        let scalar = ValueRef::Scalar(Scalar::Number(1.0));

        assert!(refs.hold(&heap, &scalar));
        assert!(refs.hold(&heap, &ValueRef::Text(Vec::new())));
        refs.release(&scalar);
        refs.release(&ValueRef::Table(TableId::from_bits(7).unwrap()));

        assert!(!refs.hold(&heap, &ValueRef::Table(TableId::from_bits(7).unwrap())));
        assert!(!refs.hold(
            &heap,
            &ValueRef::Function(FunctionId::from_bits(7).unwrap())
        ));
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
        refs.ref_of(&heap, Value::Table(outer));
        refs.begin_run();

        let listed = refs.entries(&heap, outer);

        let number = |number| ValueRef::Scalar(Scalar::Number(number));
        assert_eq!(
            listed,
            Some(vec![
                TableEntry {
                    key: EntryKey::Number(1.0),
                    value: number(10.0)
                },
                TableEntry {
                    key: EntryKey::String(b"name"[..].into()),
                    value: ValueRef::Table(inner)
                },
            ])
        );
        heap.collect(&refs);
        assert!(heap.table(inner).is_some());
        assert!(heap.table(outer).is_none());
        assert_eq!(refs.entries(&heap, outer), None);
    }

    #[test]
    fn beginning_a_story_ends_every_hold_and_makes_every_id_stale_at_once() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let function = closure(&mut heap);
        let held = [Value::Table(table(&mut heap)), function];
        let held = held.map(|value| refs.ref_of(&heap, value));
        assert!(held.iter().all(|reference| refs.hold(&heap, reference)));
        let ValueRef::Function(id) = held[1] else {
            panic!("a function leaves by its id")
        };

        refs.begin_story();

        assert_eq!(refs.function(&heap, id), None);
        assert!(held.iter().all(|reference| !refs.hold(&heap, reference)));
        assert_eq!(heap.collect(&refs), 2);
        let another = closure(&mut heap);
        assert!(!held.contains(&refs.ref_of(&heap, another)));
        let made = table(&mut heap);
        let made = refs.ref_of(&heap, Value::Table(made));
        assert!(refs.hold(&heap, &made));
    }

    #[test]
    fn a_table_of_the_story_before_is_stale_though_a_snapshot_still_keeps_it() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let before = table(&mut heap);
        let captured = heap.version_of(before).unwrap();
        heap.retain_version(captured);
        let handed = refs.ref_of(&heap, Value::Table(before));
        assert!(refs.hold(&heap, &handed));
        let one = EntryKey::Number(1.0);

        refs.begin_story();
        heap.collect(&refs);

        assert!(heap.table(before).is_some());
        assert_eq!(refs.table(&heap, before), None);
        assert_eq!(refs.entries(&heap, before), None);
        assert!(!refs.hold(&heap, &handed));
        assert_eq!(refs.resolve(&mut heap, &Argument::Table(before)), None);
        assert_eq!(
            refs.set_entry(&mut heap, before, &one, &Literal::Bool(true)),
            Err(SetEntryError::StaleTable)
        );
    }

    #[test]
    fn a_table_of_the_story_before_is_stale_though_the_changed_set_still_names_it() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        heap.track_changes(Tracking::On);
        let before = table(&mut heap);
        refs.ref_of(&heap, Value::Table(before));
        refs.set_entry(
            &mut heap,
            before,
            &EntryKey::Number(1.0),
            &Literal::Bool(true),
        )
        .unwrap();

        refs.begin_story();
        heap.collect(&refs);

        assert!(heap.table(before).is_some());
        assert_eq!(refs.entries(&heap, before), None);
        assert_eq!(heap.take_changed(), [before]);
        heap.collect(&refs);
        assert!(heap.table(before).is_none());
    }

    #[test]
    fn a_table_that_comes_back_after_the_story_s_tables_were_replaced_is_handed_out_with_what_it_holds()
     {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let inner = table(&mut heap);
        let name = Value::String(heap.intern(b"name"));
        let Value::Table(outer) = heap.table_of(vec![(name, Value::Table(inner))]) else {
            panic!("a table was made")
        };
        let captured = heap.version_of(outer).unwrap();
        heap.retain_version(captured);
        refs.ref_of(&heap, Value::Table(outer));

        refs.begin_story();
        heap.collect(&refs);
        assert_eq!(refs.entries(&heap, outer), None);

        assert_eq!(
            refs.ref_of(&heap, Value::Table(outer)),
            ValueRef::Table(outer)
        );
        let entry = TableEntry {
            key: EntryKey::String(b"name"[..].into()),
            value: ValueRef::Table(inner),
        };
        assert_eq!(refs.entries(&heap, outer), Some(vec![entry]));
        assert_eq!(refs.entries(&heap, inner), Some(Vec::new()));
    }

    #[test]
    fn a_function_that_comes_back_after_the_story_s_tables_were_replaced_leaves_under_the_id_it_had()
     {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let function = closure(&mut heap);
        let symbol = Value::Symbol(SymbolRef::new(4, 1));
        let before = [function, symbol].map(|value| refs.ref_of(&heap, value));

        refs.begin_story();

        let stale = before.clone().map(Argument::from);
        assert!(before.iter().all(|stale| !refs.hold(&heap, stale)));
        for stale in &stale {
            assert_eq!(refs.resolve(&mut heap, stale), None);
        }

        let after = [function, symbol].map(|value| refs.ref_of(&heap, value));
        assert_eq!(after, before);
        assert!(after.iter().all(|given| refs.hold(&heap, given)));
    }

    #[test]
    fn a_table_whose_id_was_never_handed_out_is_no_table_to_code_outside_the_vm() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let made = table(&mut heap);
        let named = ValueRef::Table(made);
        let one = EntryKey::Number(1.0);

        assert_eq!(refs.table(&heap, made), None);
        assert_eq!(refs.resolve(&mut heap, &Argument::Table(made)), None);
        assert!(!refs.hold(&heap, &named));
        assert_eq!(refs.entries(&heap, made), None);
        assert_eq!(
            refs.set_entry(&mut heap, made, &one, &Literal::Bool(true)),
            Err(SetEntryError::StaleTable)
        );

        assert_eq!(refs.ref_of(&heap, Value::Table(made)), named);
        assert_eq!(refs.table(&heap, made), Some(made));
        assert_eq!(
            refs.resolve(&mut heap, &Argument::Table(made)),
            Some(Value::Table(made))
        );
        assert!(refs.hold(&heap, &named));
    }

    #[test]
    fn a_collection_forgets_what_it_freed_and_keeps_the_ids_of_the_rest_good() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let [kept, freed] = [(); 2].map(|()| table(&mut heap));
        let function = closure(&mut heap);
        for given in [Value::Table(kept), Value::Table(freed), function] {
            refs.ref_of(&heap, given);
        }
        refs.begin_run();

        heap.collect(&Value::Table(kept));
        refs.forget_freed(&heap);

        let given: Vec<Kept> = refs.given.iter().copied().collect();
        assert_eq!(given, [Kept::Table(kept)]);
        assert_eq!(refs.table(&heap, kept), Some(kept));
        assert_eq!(refs.table(&heap, freed), None);
    }

    #[test]
    fn set_entry_writes_as_the_story_does_and_nil_removes_the_entry() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let written = table(&mut heap);
        refs.ref_of(&heap, Value::Table(written));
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

        refs.set_entry(&mut heap, written, &name, &list).unwrap();
        let two = EntryKey::Number(2.0);
        refs.set_entry(&mut heap, written, &two, &Literal::Bool(true))
            .unwrap();

        let key = Value::String(heap.intern(b"name"));
        assert!(matches!(
            heap.table(written).unwrap().get(key),
            Value::Table(_)
        ));
        assert!(heap.take_dirty().tables.contains(&written));
        assert_eq!(heap.take_written().tables, [written]);
        assert_eq!(heap.take_changed(), [written]);

        refs.set_entry(&mut heap, written, &name, &Literal::Nil)
            .unwrap();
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
        for given in [frozen, open, stale] {
            refs.ref_of(&heap, Value::Table(given));
        }
        heap.collect(&[Value::Table(frozen), Value::Table(open)][..]);
        heap.take_dirty();
        let one = EntryKey::Number(1.0);
        let nan = EntryKey::Number(f64::NAN);

        assert_eq!(
            refs.set_entry(&mut heap, stale, &one, &Literal::Nil),
            Err(SetEntryError::StaleTable)
        );
        assert_eq!(
            refs.set_entry(&mut heap, frozen, &one, &Literal::Nil),
            Err(SetEntryError::Frozen)
        );
        assert_eq!(
            refs.set_entry(&mut heap, open, &nan, &Literal::Bool(true)),
            Err(SetEntryError::NanKey)
        );

        assert!(heap.take_dirty().tables.is_empty());
        assert_eq!(heap.table(open).unwrap().entries().count(), 0);
    }
}
