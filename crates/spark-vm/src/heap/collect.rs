//! Reclaiming what a story no longer reaches: the roots, the marking and the sweep.
//!
//! A collection marks every object a root reaches and then frees the rest. Whatever holds values outside the heap says which through [`Trace`], and a [`Marker`] follows each marked object to the objects it refers to, with a list of its own in place of recursion, so the depth of what a script builds is never the depth of a call stack. A heap counts what it allocates as a debt, and [`Heap::wants_collection`] says when the debt has reached what the last collection left alive and what a collection has to look through, so the work of collecting stays in proportion to the work of allocating.

use alloc::vec;
use alloc::vec::Vec;
use core::mem;

use super::arena::Key;
use super::{
    CellId, ClosureId, FIRST_THRESHOLD, Heap, IteratorId, SLOT_BYTES, StringId, TableId,
    TableVersionId, TextId, TupleId, UserdataId, closure_bytes, iterator_bytes, text_bytes,
    values_bytes,
};
use crate::value::{SymbolRef, Value};

/// What holds values outside a heap, and so keeps them from a collection.
///
/// ```
/// use spark_vm::heap::{Heap, Marker, Table, Trace};
/// use spark_vm::value::Value;
///
/// struct Stack(Vec<Value>);
///
/// impl Trace for Stack {
///     fn trace(&self, marker: &mut Marker<'_>) {
///         self.0.trace(marker);
///     }
/// }
///
/// let mut heap = Heap::new();
/// let kept = heap.new_table(Table::new());
/// let dropped = heap.new_table(Table::new());
///
/// heap.collect(&Stack(vec![Value::Table(kept)]));
///
/// assert!(heap.table(kept).is_some());
/// assert!(heap.table(dropped).is_none());
/// ```
pub trait Trace {
    /// Marks every value this holds.
    fn trace(&self, marker: &mut Marker<'_>);
}

impl Trace for () {
    fn trace(&self, _marker: &mut Marker<'_>) {}
}

impl Trace for Value {
    fn trace(&self, marker: &mut Marker<'_>) {
        marker.value(*self);
    }
}

impl<T: Trace> Trace for [T] {
    fn trace(&self, marker: &mut Marker<'_>) {
        for held in self {
            held.trace(marker);
        }
    }
}

impl<T: Trace> Trace for Vec<T> {
    fn trace(&self, marker: &mut Marker<'_>) {
        self.as_slice().trace(marker);
    }
}

/// An object that is marked and whose references are still to be followed.
#[derive(Clone, Copy, Debug)]
enum Pending {
    Version(Key),
    Closure(Key),
    Tuple(Key),
    Iterator(Key),
    Userdata(Key),
    Cell(Key),
}

/// Which slots of each arena hold an object that a root reaches.
#[derive(Debug)]
pub(super) struct Marks {
    pub(super) strings: Vec<bool>,
    pub(super) texts: Vec<bool>,
    tables: Vec<bool>,
    pub(super) versions: Vec<bool>,
    pub(super) closures: Vec<bool>,
    pub(super) tuples: Vec<bool>,
    pub(super) iterators: Vec<bool>,
    pub(super) userdata: Vec<bool>,
    pub(super) cells: Vec<bool>,
    /// The symbols that marked values name, in no order and as often as they name them.
    pub(super) symbols: Vec<SymbolRef>,
}

/// The marking of one collection, which a [`Trace`] is handed to mark what it holds.
#[derive(Debug)]
pub struct Marker<'heap> {
    heap: &'heap Heap,
    marks: Marks,
    pending: Vec<Pending>,
    /// What snapshots keep for a cell, by the cell, which counts once the cell itself is marked.
    kept: Vec<(CellId, Value)>,
    tables: Tables,
}

/// What a marking makes of a table it reaches.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Tables {
    /// It marks the table with what every version of it holds.
    Followed,
    /// It passes the table over.
    PassedOver,
}

impl<'heap> Marker<'heap> {
    pub(super) fn new(heap: &'heap Heap, tables: Tables) -> Self {
        Self {
            heap,
            marks: Marks {
                strings: vec![false; heap.strings.slots()],
                texts: vec![false; heap.texts.slots()],
                tables: vec![false; heap.tables.slots()],
                versions: vec![false; heap.versions.slots()],
                closures: vec![false; heap.closures.slots()],
                tuples: vec![false; heap.tuples.slots()],
                iterators: vec![false; heap.iterators.slots()],
                userdata: vec![false; heap.userdata.slots()],
                cells: vec![false; heap.cells.slots()],
                symbols: Vec::new(),
            },
            pending: Vec::new(),
            kept: Vec::new(),
            tables,
        }
    }

    /// Marks `value`, and so everything it refers to. A value that names nothing the heap holds marks nothing.
    pub fn value(&mut self, value: Value) {
        match value {
            Value::Nil | Value::Void | Value::Bool(_) | Value::Number(_) | Value::Builtin(_) => {}
            Value::Symbol(symbol) => self.marks.symbols.push(symbol),
            Value::String(string) | Value::Tag(string) => self.string(string),
            Value::Text(text) => self.text(text),
            Value::Table(table) => self.table(table),
            Value::Closure(closure) => self.closure(closure),
            Value::Tuple(tuple) => self.tuple(tuple),
            Value::Iterator(iterator) => self.iterator(iterator),
            Value::Userdata(userdata) => self.userdata(userdata),
            Value::VarPtr(cell) => self.cell(cell),
        }
    }

    /// Marks a string.
    pub fn string(&mut self, string: StringId) {
        mark(&mut self.marks.strings, self.heap.strings.slot_of(string.0));
    }

    /// Marks story text.
    pub fn text(&mut self, text: TextId) {
        mark(&mut self.marks.texts, self.heap.texts.slot_of(text.0));
    }

    /// Marks a table, with what it holds now, what each version of it that is retained holds and the keys of the fields the host wrote in it.
    pub fn table(&mut self, table: TableId) {
        let heap = self.heap;
        if self.tables == Tables::Followed
            && mark(&mut self.marks.tables, heap.tables.slot_of(table.0))
            && let Some(slot) = heap.tables.get(table.0)
        {
            for version in slot.versions() {
                self.contents(version);
            }
            for key in &slot.host {
                self.value(*key);
            }
        }
    }

    /// Marks a closure, and the cells of the variables it captured.
    pub fn closure(&mut self, closure: ClosureId) {
        let slot = self.heap.closures.slot_of(closure.0);
        if mark(&mut self.marks.closures, slot) {
            self.pending.push(Pending::Closure(closure.0));
        }
    }

    /// Marks a tuple, and its values.
    pub fn tuple(&mut self, tuple: TupleId) {
        if mark(&mut self.marks.tuples, self.heap.tuples.slot_of(tuple.0)) {
            self.pending.push(Pending::Tuple(tuple.0));
        }
    }

    /// Marks an iterator, and the values it steps over.
    pub fn iterator(&mut self, iterator: IteratorId) {
        let slot = self.heap.iterators.slot_of(iterator.0);
        if mark(&mut self.marks.iterators, slot) {
            self.pending.push(Pending::Iterator(iterator.0));
        }
    }

    /// Marks a userdata, and its metatable.
    pub fn userdata(&mut self, userdata: UserdataId) {
        let slot = self.heap.userdata.slot_of(userdata.0);
        if mark(&mut self.marks.userdata, slot) {
            self.pending.push(Pending::Userdata(userdata.0));
        }
    }

    /// Marks a cell, and the value it holds.
    pub fn cell(&mut self, cell: CellId) {
        if mark(&mut self.marks.cells, self.heap.cells.slot_of(cell.0)) {
            self.pending.push(Pending::Cell(cell.0));
        }
    }

    /// Marks `value`, which a snapshot keeps for the cell `cell`, in case something reaches the cell. A cell that nothing reaches is freed whatever is kept for it, as a table is with its retained versions.
    pub(super) fn keep_for(&mut self, cell: CellId, value: Value) {
        let is_plain = matches!(
            value,
            Value::Nil | Value::Void | Value::Bool(_) | Value::Number(_) | Value::Builtin(_)
        );
        if !is_plain {
            self.kept.push((cell, value));
        }
    }

    /// Marks a version, whose references are followed later.
    pub(super) fn contents(&mut self, version: TableVersionId) {
        let slot = self.heap.versions.slot_of(version.0);
        if mark(&mut self.marks.versions, slot) {
            self.pending.push(Pending::Version(version.0));
        }
    }

    /// What was marked, once every reference was followed.
    pub(super) fn into_marks(mut self) -> Marks {
        self.follow();
        self.marks
    }

    /// Follows the references of every marked object, until none is left to follow.
    pub(super) fn follow(&mut self) {
        let heap = self.heap;
        let mut kept = mem::take(&mut self.kept);
        kept.sort_by_key(|(cell, _)| *cell);
        while let Some(pending) = self.pending.pop() {
            match pending {
                Pending::Version(key) => {
                    let state = heap.versions.get(key).map(|version| &version.state);
                    for value in state.into_iter().flat_map(|state| state.references()) {
                        self.value(value);
                    }
                }
                Pending::Closure(key) => {
                    let Some(closure) = heap.closures.get(key) else {
                        continue;
                    };
                    self.value(Value::Symbol(closure.function()));
                    for cell in closure.captures() {
                        self.cell(*cell);
                    }
                }
                Pending::Tuple(key) => {
                    for value in heap
                        .tuples
                        .get(key)
                        .into_iter()
                        .flat_map(|values| &**values)
                    {
                        self.value(*value);
                    }
                }
                Pending::Iterator(key) => {
                    let state = heap.iterators.get(key).map(|iterator| iterator.state());
                    for value in state.into_iter().flatten() {
                        self.value(*value);
                    }
                }
                Pending::Userdata(key) => {
                    let metatable = heap.userdata.get(key).and_then(|held| held.metatable());
                    if let Some(metatable) = metatable {
                        self.table(metatable);
                    }
                }
                Pending::Cell(key) => {
                    if let Some(cell) = heap.cells.get(key) {
                        self.value(cell.value);
                    }
                    let from = kept.partition_point(|(cell, _)| cell.0 < key);
                    let of_cell = kept.iter().skip(from);
                    for (_, value) in of_cell.take_while(|(cell, _)| cell.0 == key) {
                        self.value(*value);
                    }
                }
            }
        }
    }
}

/// Marks `slot`, and says whether it was unmarked until now. No slot marks nothing.
fn mark(marks: &mut [bool], slot: Option<usize>) -> bool {
    let Some(mark) = slot.and_then(|slot| marks.get_mut(slot)) else {
        return false;
    };
    !mem::replace(mark, true)
}

impl Heap {
    /// Whether the heap has allocated enough since its last collection to be worth collecting: as much as that collection left alive, as much as its slots hold at 16 bytes each, since a collection looks through every slot the heap ever filled, and at least 64 KiB.
    ///
    /// A VM asks at each point where everything it uses is in a root, which is between two instructions and after a call from outside has returned, and collects when the answer is yes.
    #[must_use]
    pub const fn wants_collection(&self) -> bool {
        self.debt >= self.threshold
    }

    /// Frees every object that `roots` does not reach, and gives how many it freed.
    ///
    /// The ids of the freed objects are stale from now on. A table that is reached is kept with each version of it that [`Heap::retain_version`] holds and everything those refer to, so that it can be given one of them back. One kind of root is the heap's own, whatever `roots` marks: a table that [`Heap::take_written`] or [`Heap::take_changed`] is still to list is kept until the list is taken.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let [first, second] = [(); 2].map(|()| heap.new_table(Table::new()));
    /// heap.table_mut(first)?.set(Value::Number(1.0), Value::Table(second))?;
    /// heap.table_mut(second)?.set(Value::Number(1.0), Value::Table(first))?;
    ///
    /// assert_eq!(heap.collect(&Value::Table(first)), 0);
    /// assert_eq!(heap.collect(&()), 2);
    /// assert!(heap.table(first).is_none() && heap.table(second).is_none());
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn collect<R: Trace + ?Sized>(&mut self, roots: &R) -> usize {
        let before = self.objects();
        let mut marker = Marker::new(self, Tables::Followed);
        roots.trace(&mut marker);
        for table in self.changes.awaited() {
            marker.table(table);
        }
        let mut marks = marker.into_marks();
        self.sweep(&marks);
        self.reached = mem::take(&mut marks.symbols);
        self.reached.sort_unstable();
        self.reached.dedup();
        before.saturating_sub(self.objects())
    }

    /// Whether the last collection came to a value that names the symbol `symbol`. A symbol is no object of the heap, and this is how whoever keeps something for one learns that the story no longer holds it.
    #[must_use]
    pub fn reached(&self, symbol: SymbolRef) -> bool {
        self.reached.binary_search(&symbol).is_ok()
    }

    /// How many objects the heap holds, of every kind but versions, which are freed with their tables and their holds.
    const fn objects(&self) -> usize {
        let counts = self.counts();
        counts.strings
            + counts.texts
            + counts.tables
            + counts.closures
            + counts.tuples
            + counts.iterators
            + counts.userdata
            + counts.cells
    }

    /// Frees what `marks` does not mark, and sets the debt at which the heap next asks for a collection.
    fn sweep(&mut self, marks: &Marks) {
        let mut released = Vec::new();
        self.tables
            .sweep(&marks.tables, |_, slot| released.extend(slot.versions()));
        for version in released {
            self.versions.remove(version.0);
        }
        self.texts.sweep(&marks.texts, |_, _| {});
        self.closures.sweep(&marks.closures, |_, _| {});
        self.tuples.sweep(&marks.tuples, |_, _| {});
        self.iterators.sweep(&marks.iterators, |_, _| {});
        self.userdata.sweep(&marks.userdata, |_, _| {});
        self.cells.sweep(&marks.cells, |_, _| {});
        let (tables, cells) = (&self.tables, &self.cells);
        self.changes.forget_freed(
            |table| tables.contains(table.0),
            |cell| cells.contains(cell.0),
        );
        let strings = self.strings.sweep(&marks.strings);
        self.debt = 0;
        self.threshold = strings
            .saturating_add(self.live_bytes())
            .max(self.slots().saturating_mul(SLOT_BYTES))
            .max(FIRST_THRESHOLD);
    }

    /// How many slots the heap's arenas have, taken or not. A collection looks through each of them, whatever it holds.
    const fn slots(&self) -> usize {
        self.strings.slots()
            + self.texts.slots()
            + self.tables.slots()
            + self.versions.slots()
            + self.closures.slots()
            + self.tuples.slots()
            + self.iterators.slots()
            + self.userdata.slots()
            + self.cells.slots()
    }

    /// How many bytes the objects of the heap hold, strings aside.
    fn live_bytes(&self) -> usize {
        let texts = self.texts.iter().map(|(_, text)| text_bytes(&text.parts));
        let versions = self.versions.iter();
        let versions = versions.map(|(_, version)| version.state.bytes() + SLOT_BYTES);
        let closures = self.closures.iter();
        let closures = closures.map(|(_, closure)| closure_bytes(closure));
        let tuples = self.tuples.iter().map(|(_, values)| values_bytes(values));
        let iterators = self.iterators.iter();
        let iterators = iterators.map(|(_, iterator)| iterator_bytes(iterator));
        let fixed = self.tables.len() * SLOT_BYTES
            + self.userdata.len() * (SLOT_BYTES + size_of::<super::Userdata>())
            + self.cells.len() * (SLOT_BYTES + size_of::<super::Cell>());
        let held = texts
            .chain(versions)
            .chain(closures)
            .chain(tuples)
            .chain(iterators);
        held.fold(fixed, usize::saturating_add)
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use crate::heap::{Closure, Counts, Heap, NativeIterator, Table, TableId, Userdata};
    use crate::native::BuiltinId;
    use crate::story_part::StoryPart;
    use crate::value::{SurfaceValue, SymbolRef, Value};

    fn link(heap: &mut Heap, from: TableId, key: f64, to: Value) {
        let mut table = heap.table_mut(from).unwrap();
        table.set(Value::Number(key), to).unwrap();
    }

    #[test]
    fn a_cycle_of_tables_that_nothing_reaches_is_freed_and_the_counts_return_to_where_they_began() {
        let mut heap = Heap::new();
        let root = heap.new_table(Table::new());
        let began = heap.counts();
        let cycle: Vec<TableId> = (0..3).map(|_| heap.new_table(Table::new())).collect();
        for (from, to) in cycle.iter().zip(cycle.iter().cycle().skip(1)) {
            link(&mut heap, *from, 1.0, Value::Table(*to));
        }
        link(&mut heap, root, 1.0, Value::Table(cycle[0]));

        assert_eq!(heap.collect(&Value::Table(root)), 0);
        assert_eq!(heap.counts().tables, began.tables + 3);
        assert_eq!(heap.counts().versions, began.versions + 3);

        link(&mut heap, root, 1.0, Value::Nil);
        assert_eq!(heap.collect(&Value::Table(root)), 3);

        assert_eq!(heap.counts(), began);
        assert!(cycle.iter().all(|table| heap.table(*table).is_none()));
    }

    #[test]
    fn a_table_keeps_its_keys_its_values_and_its_metatable() {
        let mut heap = Heap::new();
        let [key, value, metatable] = [(); 3].map(|()| heap.new_table(Table::new()));
        let name = heap.intern(b"name");
        let mut held = Table::new();
        held.set(Value::Table(key), Value::String(name)).unwrap();
        held.set(Value::Bool(true), Value::Table(value)).unwrap();
        held.set_metatable(Some(metatable));
        let root = heap.new_table(held);

        assert_eq!(heap.collect(&Value::Table(root)), 0);

        held_by(&heap, &[key, value, metatable, root]);
        assert_eq!(heap.string(name), Some(&b"name"[..]));
    }

    fn held_by(heap: &Heap, tables: &[TableId]) {
        assert!(tables.iter().all(|table| heap.table(*table).is_some()));
    }

    #[test]
    fn a_key_whose_value_was_cleared_keeps_nothing() {
        let mut heap = Heap::new();
        let key = heap.new_table(Table::new());
        let root = heap.new_table(Table::new());
        link(&mut heap, root, 1.0, Value::Table(key));
        let mut table = heap.table_mut(root).unwrap();
        table.set(Value::Table(key), Value::Bool(true)).unwrap();
        table.set(Value::Table(key), Value::Nil).unwrap();
        table.set(Value::Number(1.0), Value::Nil).unwrap();
        drop(table);

        assert_eq!(heap.collect(&Value::Table(root)), 1);

        assert!(heap.table(key).is_none());
    }

    #[test]
    fn a_cleared_string_key_keeps_its_place_whenever_the_heap_collects() {
        let played = |collects: bool| {
            let mut heap = Heap::new();
            let mut list = Table::with_capacity(4, 2).unwrap();
            list.set(Value::Number(1.0), Value::Bool(true)).unwrap();
            list.set(Value::Number(4.0), Value::Bool(true)).unwrap();
            let table = heap.new_table(list);
            let first = Value::String(heap.intern(b"first"));
            let mut held = heap.table_mut(table).unwrap();
            held.set(first, Value::Number(10.0)).unwrap();
            held.set(first, Value::Nil).unwrap();
            drop(held);
            if collects {
                heap.collect(&Value::Table(table));
            }
            let first = Value::String(heap.intern(b"first"));
            let after = heap.table(table).unwrap().next(first);
            let second = Value::String(heap.intern(b"second"));
            let mut held = heap.table_mut(table).unwrap();
            held.set(first, Value::Number(20.0)).unwrap();
            held.set(second, Value::Number(30.0)).unwrap();
            drop(held);
            let keys = heap.table(table).unwrap().entries();
            let keys: Vec<SurfaceValue> = keys.map(|(key, _)| heap.copy_out(key)).collect();
            (after, heap.length(table), keys)
        };

        let keys = vec![
            SurfaceValue::Number(1.0),
            SurfaceValue::Number(4.0),
            SurfaceValue::String(b"first"[..].into()),
            SurfaceValue::String(b"second"[..].into()),
        ];
        assert_eq!(played(false), (Ok(None), Some(4), keys.clone()));
        assert_eq!(played(true), (Ok(None), Some(4), keys));
    }

    #[test]
    fn every_kind_of_object_keeps_what_it_refers_to() {
        let mut heap = Heap::new();
        let [captured, yielded, proxied, stepped] = [(); 4].map(|()| heap.new_table(Table::new()));
        let text = heap.new_text(vec![StoryPart::Text {
            text: b"Hi."[..].into(),
        }]);
        let cell = heap.new_cell(Value::Table(captured));
        let closure = heap.new_closure(Closure::new(SymbolRef::new(1, 0), 0, vec![cell]));
        let tuple = heap.new_tuple(vec![Value::Table(yielded), Value::Text(text)]);
        let over = vec![Value::Number(1.0), Value::Table(stepped)];
        let iterator = heap.new_iterator(NativeIterator::new(BuiltinId::at(0), over));
        let userdata = heap.new_userdata(Userdata::new(Some(proxied)));
        let roots = [
            Value::Closure(closure),
            Value::Tuple(tuple),
            Value::Iterator(iterator),
            Value::Userdata(userdata),
        ];

        assert_eq!(heap.collect(&roots[..]), 0);
        held_by(&heap, &[captured, yielded, proxied, stepped]);
        assert!(heap.text(text).is_some());
        assert!(heap.iterator(iterator).is_some());

        assert_eq!(heap.collect(&Value::VarPtr(cell)), 8);
        held_by(&heap, &[captured]);
        assert!(heap.table(stepped).is_none());
        assert!(heap.iterator(iterator).is_none());
        assert_eq!(heap.cell(cell), Some(Value::Table(captured)));
        assert_eq!(
            heap.counts(),
            Counts {
                tables: 1,
                versions: 1,
                cells: 1,
                ..Counts::default()
            }
        );
    }

    #[test]
    fn a_retained_version_of_a_table_that_is_reached_keeps_what_it_held_until_it_is_released() {
        let mut heap = Heap::new();
        let inner = heap.new_table(Table::new());
        let outer = heap.new_table(Table::new());
        link(&mut heap, outer, 1.0, Value::Table(inner));
        let captured = heap.version_of(outer).unwrap();
        heap.retain_version(captured);
        link(&mut heap, outer, 1.0, Value::Nil);

        assert_eq!(heap.collect(&Value::Table(outer)), 0);
        held_by(&heap, &[inner, outer]);

        heap.release_version(captured);
        assert_eq!(heap.collect(&Value::Table(outer)), 1);
        assert!(heap.table(inner).is_none());
        assert!(heap.version(captured).is_none());
    }

    #[test]
    fn a_chain_of_tables_far_deeper_than_a_call_stack_is_marked_and_freed() {
        let mut heap = Heap::new();
        let root = heap.new_table(Table::new());
        let mut last = root;
        for _ in 0..200_000 {
            let next = heap.new_table(Table::new());
            link(&mut heap, last, 1.0, Value::Table(next));
            last = next;
        }

        assert_eq!(heap.collect(&Value::Table(root)), 0);
        assert!(heap.table(last).is_some());

        assert_eq!(heap.collect(&()), 200_001);
    }

    #[test]
    fn a_heap_asks_for_a_collection_once_it_has_allocated_as_much_as_the_last_one_left_alive() {
        let mut heap = Heap::new();
        assert!(!heap.wants_collection());
        let mut kept = Vec::new();
        while !heap.wants_collection() {
            kept.push(Value::Table(
                heap.new_table(Table::with_capacity(64, 0).unwrap()),
            ));
        }
        let first = kept.len();

        heap.collect(&kept);

        assert!(!heap.wants_collection());
        assert_eq!(heap.counts().tables, first);
        let mut made = 0;
        while !heap.wants_collection() {
            heap.new_table(Table::with_capacity(64, 0).unwrap());
            made += 1;
        }
        assert_eq!(made, first);
        heap.collect(&());
        assert_eq!(heap.counts(), Counts::default());
    }

    #[test]
    fn a_heap_that_once_held_many_objects_waits_for_as_much_as_a_collection_looks_through() {
        let mut heap = Heap::new();
        for _ in 0..20_000 {
            heap.new_table(Table::new());
        }
        heap.collect(&());
        assert_eq!(heap.counts(), Counts::default());

        let mut made = 0;
        while !heap.wants_collection() {
            heap.new_table(Table::new());
            made += 1;
        }

        assert!(made > 2_000, "{made}");
    }

    #[test]
    fn a_value_that_names_nothing_marks_nothing() {
        let mut heap = Heap::new();
        let stale = heap.new_table(Table::new());
        heap.collect(&());
        let fresh = heap.new_table(Table::new());

        assert_eq!(heap.collect(&Value::Table(stale)), 1);

        assert!(heap.table(fresh).is_none());
    }
}
