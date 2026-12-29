//! A story's globals.
//!
//! A [`Globals`] holds each global in a slot. Linking gives every name that an instruction reads or writes as a variable its slot, so an instruction reaches its global by the slot's number, and a name that only the script itself spells, as a key of the table of globals, is given a slot when it is first written. A slot holds no value until its global is first assigned, which is how a global that was never assigned differs from one that holds nil. A global that a closure captured holds a reference to its cell in place of a value, as a local does.
//!
//! A global whose name is that of a library's namespace shadows the library once it is assigned: [`Globals::is_shadowing`] answers from one bit, so a call of a library function looks at no global unless a script has replaced its namespace.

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

    /// What the global in `slot` holds, or `None` when it was never assigned.
    pub(crate) fn get(&self, slot: GlobalSlot, heap: &Heap) -> Option<Value> {
        let global = self
            .slots
            .get(slot.index())
            .filter(|global| global.assigned)?;
        if let Value::VarPtr(cell) = global.value {
            Some(heap.cell(cell).unwrap_or(Value::Nil))
        } else {
            Some(global.value)
        }
    }

    /// Assigns `value` to the global in `slot`, through its cell where a closure captured it. A value that is a reference to a variable binds the global to that variable instead.
    pub(crate) fn set(&mut self, slot: GlobalSlot, value: Value, heap: &mut Heap) {
        let Some(global) = self.slots.get_mut(slot.index()) else {
            return;
        };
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

    /// The cell of the global in `slot`, which every closure that captures the global shares. The global is given one, holding what it held, when it has none.
    pub(crate) fn cell(&mut self, slot: GlobalSlot, heap: &mut Heap) -> Option<CellId> {
        let global = self.slots.get_mut(slot.index())?;
        if let Value::VarPtr(cell) = global.value {
            return Some(cell);
        }
        let cell = heap.new_cell(global.value);
        global.value = Value::VarPtr(cell);
        Some(cell)
    }

    /// Whether a global of the namespace with the bit `bit` was assigned, so that it may hold a table that replaces the library's functions.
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
}
