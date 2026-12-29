//! A story's globals.
//!
//! A [`Globals`] holds each global in a slot. Linking gives every name that an instruction reads or writes as a variable its slot, so an instruction reaches its global by the slot's number, and a name that only the script itself spells, as a key of the table of globals, is given a slot when it is first written. A slot holds no value until its global is first assigned, which is how a global that was never assigned differs from one that holds nil. A global that a closure captured holds a reference to its cell in place of a value, as a local does, and the cell of a global that was never assigned holds no value at all until the global or a closure assigns it.
//!
//! A global whose name is that of a library's namespace shadows the library once it is assigned, or once a closure captured it and may assign it: [`Globals::is_shadowing`] answers from one bit, so a call of a library function looks at no global unless a script has replaced its namespace.

use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use super::link::{GlobalName, GlobalSlot};
use crate::heap::{CellId, Heap, Marker, StringId, Table, TableId, Trace};
use crate::value::Value;

/// One global: its name, what it holds and whether it was ever assigned.
#[derive(Clone, Copy, Debug)]
struct Global {
    name: StringId,
    value: Value,
    assigned: bool,
    namespace: Option<u8>,
}

/// The globals of one story.
#[derive(Clone, Debug, Default)]
pub(crate) struct Globals {
    slots: Vec<Global>,
    by_name: BTreeMap<StringId, GlobalSlot>,
    shadowing: u64,
    table: Option<TableId>,
    metatable_set: bool,
}

impl Globals {
    /// The globals a story begins with: a slot for each name of `names`, none of them assigned.
    pub(crate) fn new(names: &[GlobalName], heap: &mut Heap) -> Self {
        let mut globals = Self::default();
        for global in names {
            let name = heap.intern(&global.name);
            if let Some(slot) = globals.slot_for(name)
                && let Some(held) = globals.slots.get_mut(slot.index())
            {
                held.namespace = global.namespace;
            }
        }
        globals
    }

    /// The slot of the global named `name`, or `None` when the story has none for it.
    pub(crate) fn slot_of(&self, name: StringId) -> Option<GlobalSlot> {
        self.by_name.get(&name).copied()
    }

    /// The slot of the global named `name`, which is given one when it has none. `None` when the story holds as many globals as it can.
    pub(crate) fn slot_for(&mut self, name: StringId) -> Option<GlobalSlot> {
        if let Some(slot) = self.slot_of(name) {
            return Some(slot);
        }
        let slot = GlobalSlot::at(self.slots.len())?;
        self.slots.push(Global {
            name,
            value: Value::Nil,
            assigned: false,
            namespace: None,
        });
        self.by_name.insert(name, slot);
        Some(slot)
    }

    /// What the global in `slot` holds, or `None` when it was never assigned, by the script or by a closure that captured it.
    pub(crate) fn get(&self, slot: GlobalSlot, heap: &Heap) -> Option<Value> {
        let global = self.slots.get(slot.index())?;
        if let Value::VarPtr(cell) = global.value {
            assigned(heap.cell(cell).unwrap_or(Value::Nil))
        } else {
            global.assigned.then_some(global.value)
        }
    }

    /// Assigns `value` to the global in `slot`, through its cell where a closure captured it. A value that is a reference to a variable binds the global to that variable instead, and no value at all is nil, so that a global that was assigned holds a value.
    pub(crate) fn set(&mut self, slot: GlobalSlot, value: Value, heap: &mut Heap) {
        let Some(global) = self.slots.get_mut(slot.index()) else {
            return;
        };
        let value = value.or_nil();
        if let Value::VarPtr(cell) = global.value
            && !matches!(value, Value::VarPtr(_))
        {
            heap.set_cell(cell, value);
        } else {
            global.value = value;
        }
        global.assigned = true;
        if let Some(bit) = global.namespace {
            self.shadowing |= 1 << bit;
        }
    }

    /// The cell of the global in `slot`, which every closure that captures the global shares. The global is given one when it has none, holding what the global held, or no value at all where the global was never assigned. A closure writes the cell without the global's being told, so a namespace's global counts as shadowing its library from then on.
    pub(crate) fn cell(&mut self, slot: GlobalSlot, heap: &mut Heap) -> Option<CellId> {
        let global = self.slots.get_mut(slot.index())?;
        if let Value::VarPtr(cell) = global.value {
            return Some(cell);
        }
        let held = if global.assigned {
            global.value
        } else {
            Value::Void
        };
        let cell = heap.new_cell(held);
        global.value = Value::VarPtr(cell);
        if let Some(bit) = global.namespace {
            self.shadowing |= 1 << bit;
        }
        Some(cell)
    }

    /// Whether `cell` is the cell of the global in `slot`, which is what a closure that captured the global holds in its own local of the global's name.
    pub(crate) fn holds_cell(&self, slot: GlobalSlot, cell: CellId) -> bool {
        let global = self.slots.get(slot.index());
        global.is_some_and(|global| global.value == Value::VarPtr(cell))
    }

    /// The name of the global whose cell is `cell`, or `None` where the cell is no global's: that of a local a closure captured. A local that refers to a variable holds the variable's cell, so this tells a reference to a global from any other.
    pub(crate) fn name_of_cell(&self, cell: CellId) -> Option<StringId> {
        let held = Value::VarPtr(cell);
        let global = self.slots.iter().find(|global| global.value == held);
        global.map(|global| global.name)
    }

    /// Whether a global of the namespace with the bit `bit` was assigned or captured, so that it may hold a table that replaces the library's functions.
    pub(crate) const fn is_shadowing(&self, bit: u8) -> bool {
        self.shadowing & (1 << bit) != 0
    }

    /// The table a script reads its globals through, which is made when it is first asked for and is the same one from then on.
    pub(crate) fn table(&mut self, heap: &mut Heap) -> TableId {
        match self.table {
            Some(table) => table,
            None => {
                let table = heap.new_table(Table::new());
                self.table = Some(table);
                table
            }
        }
    }

    /// Whether `table` is the table a script reads its globals through.
    pub(crate) fn is_table(&self, table: TableId) -> bool {
        self.table == Some(table)
    }

    /// Whether a script froze the table of globals, which then takes no write of a global.
    pub(crate) fn is_frozen(&self, heap: &Heap) -> bool {
        let table = self.table.and_then(|table| heap.table(table));
        table.is_some_and(Table::is_frozen)
    }

    /// Whether a script froze the table of globals or gave it a metatable. A write of a global by its name then goes the way a write through the table goes, and a read that finds nothing asks the table, as Luau reads and writes a global. `false` for a story whose script never read the table, which is how a story that leaves the table alone pays nothing for it.
    pub(crate) fn is_guarded(&self, heap: &Heap) -> bool {
        let table = self.table.and_then(|table| heap.table(table));
        table.is_some_and(|table| table.is_frozen() || table.metatable().is_some())
    }

    /// Notes that a script gave the table of globals a metatable, or took its metatable away.
    pub(crate) const fn note_metatable(&mut self) {
        self.metatable_set = true;
    }

    /// Whether the library stands behind the table of globals, so that the table gives the library function of a name it holds nothing under. Luau's table of globals reaches its library through the metatable it begins with, so the library stands there until a script gives the table a metatable or takes its metatable away, and from then on the table gives only what the script's metatable gives.
    pub(crate) const fn gives_library(&self) -> bool {
        !self.metatable_set
    }
}

/// What a global's cell holds, or `None` for the cell of a global that was never assigned, which holds no value at all.
const fn assigned(held: Value) -> Option<Value> {
    if matches!(held, Value::Void) {
        None
    } else {
        Some(held)
    }
}

impl Trace for Globals {
    fn trace(&self, marker: &mut Marker<'_>) {
        for global in &self.slots {
            marker.string(global.name);
            marker.value(global.value);
        }
        if let Some(table) = self.table {
            marker.table(table);
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::boxed::Box;

    use super::Globals;
    use crate::heap::Heap;
    use crate::value::Value;
    use crate::vm::link::GlobalName;

    fn named(name: &[u8], namespace: Option<u8>) -> GlobalName {
        GlobalName {
            name: Box::from(name),
            namespace,
        }
    }

    #[test]
    fn a_global_holds_nothing_until_it_is_assigned_and_nil_is_a_value() {
        let mut heap = Heap::new();
        let mut globals = Globals::new(&[named(b"score", None)], &mut heap);
        let slot = globals.slot_of(heap.intern(b"score")).unwrap();

        assert_eq!(globals.get(slot, &heap), None);
        globals.set(slot, Value::Nil, &mut heap);

        assert_eq!(globals.get(slot, &heap), Some(Value::Nil));
    }

    #[test]
    fn a_name_the_program_did_not_spell_is_given_a_slot_when_it_is_asked_for() {
        let mut heap = Heap::new();
        let mut globals = Globals::new(&[], &mut heap);
        let name = heap.intern(b"made_up");

        assert_eq!(globals.slot_of(name), None);
        let slot = globals.slot_for(name).unwrap();

        assert_eq!(globals.slot_for(name), Some(slot));
        assert_eq!(globals.slot_of(name), Some(slot));
    }

    #[test]
    fn a_captured_global_is_read_and_written_through_its_cell() {
        let mut heap = Heap::new();
        let mut globals = Globals::new(&[named(b"score", None)], &mut heap);
        let slot = globals.slot_of(heap.intern(b"score")).unwrap();
        globals.set(slot, Value::Number(1.0), &mut heap);

        let cell = globals.cell(slot, &mut heap).unwrap();
        globals.set(slot, Value::Number(2.0), &mut heap);

        assert_eq!(globals.cell(slot, &mut heap), Some(cell));
        assert_eq!(heap.cell(cell), Some(Value::Number(2.0)));
        heap.set_cell(cell, Value::Number(3.0));
        assert_eq!(globals.get(slot, &heap), Some(Value::Number(3.0)));
    }

    #[test]
    fn the_cell_of_a_global_that_was_never_assigned_holds_nothing_until_it_is_written() {
        let mut heap = Heap::new();
        let mut globals = Globals::new(&[named(b"score", None)], &mut heap);
        let slot = globals.slot_of(heap.intern(b"score")).unwrap();

        let cell = globals.cell(slot, &mut heap).unwrap();
        assert_eq!(globals.get(slot, &heap), None);
        assert_eq!(heap.cell(cell), Some(Value::Void));

        heap.set_cell(cell, Value::Nil);
        assert_eq!(globals.get(slot, &heap), Some(Value::Nil));
        heap.set_cell(cell, Value::Number(4.0));
        assert_eq!(globals.get(slot, &heap), Some(Value::Number(4.0)));
        globals.set(slot, Value::Void, &mut heap);
        assert_eq!(globals.get(slot, &heap), Some(Value::Nil));
    }

    #[test]
    fn a_namespace_whose_global_a_closure_captured_counts_as_shadowed() {
        let mut heap = Heap::new();
        let mut globals = Globals::new(&[named(b"math", Some(3))], &mut heap);
        let math = globals.slot_of(heap.intern(b"math")).unwrap();
        assert!(!globals.is_shadowing(3));

        globals.cell(math, &mut heap).unwrap();

        assert!(globals.is_shadowing(3));
        assert_eq!(globals.get(math, &heap), None);
    }

    #[test]
    fn a_global_knows_its_own_cell_from_any_other() {
        let mut heap = Heap::new();
        let names = [named(b"score", None), named(b"lives", None)];
        let mut globals = Globals::new(&names, &mut heap);
        let score = globals.slot_of(heap.intern(b"score")).unwrap();
        let lives = globals.slot_of(heap.intern(b"lives")).unwrap();
        let other = heap.new_cell(Value::Nil);
        assert!(!globals.holds_cell(score, other));

        let cell = globals.cell(score, &mut heap).unwrap();

        assert!(globals.holds_cell(score, cell));
        assert!(!globals.holds_cell(score, other));
        assert!(!globals.holds_cell(lives, cell));
    }

    #[test]
    fn a_namespace_is_shadowed_once_its_global_is_assigned() {
        let mut heap = Heap::new();
        let names = [named(b"math", Some(0)), named(b"string", Some(1))];
        let mut globals = Globals::new(&names, &mut heap);
        let math = globals.slot_of(heap.intern(b"math")).unwrap();
        assert!(!globals.is_shadowing(0));

        globals.set(math, Value::Bool(true), &mut heap);

        assert!(globals.is_shadowing(0));
        assert!(!globals.is_shadowing(1));
    }

    #[test]
    fn the_table_of_globals_is_one_table() {
        let mut heap = Heap::new();
        let mut globals = Globals::new(&[], &mut heap);

        let table = globals.table(&mut heap);

        assert_eq!(globals.table(&mut heap), table);
        assert!(globals.is_table(table));
    }

    #[test]
    fn the_library_stands_behind_the_table_of_globals_until_its_metatable_is_set() {
        let mut heap = Heap::new();
        let mut globals = Globals::new(&[], &mut heap);
        globals.table(&mut heap);
        assert!(globals.gives_library());

        globals.note_metatable();

        assert!(!globals.gives_library());
    }
}
