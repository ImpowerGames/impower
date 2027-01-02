//! A story's globals.
//!
//! A [`Globals`] holds each global in a slot. Every name that an instruction reads or writes as a variable has one, which linking finds by a number of its own, so an instruction reaches its global by two numbers, and a name that only the script itself spells, as a key of the table of globals, is given a slot when it is first written. A story keeps its slots when it is given the next version of its program, whose instructions name other globals: the slots of the names that are new follow those there are, and [`Globals::link`] says which slot each number of linking's leads to. A slot holds no value until its global is first assigned, which is how a global that was never assigned differs from one that holds nil. A global that a closure captured holds a reference to its cell in place of a value, as a local does, and the cell of a global that was never assigned holds no value at all until the global or a closure assigns it. A declaration that gives a global a reference to a variable binds the global to that variable: the global's cell then refers to the variable's, and every read and write of the global, and of a closure that captured it, reaches the variable.
//!
//! The globals note which of their slots changed, so a snapshot keeps those alone and going back to one looks at those alone. What a captured global holds is its cell's, which the heap notes.
//!
//! A global whose name is that of a library's namespace shadows the library once it is assigned, or once a closure captured it and may assign it: [`Globals::is_shadowing`] answers from one bit, so a call of a library function looks at no global unless a script has replaced its namespace.

use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;
use core::{iter, mem};

use super::frame::MOST_FRAMES;
use super::link::{GlobalName, GlobalSlot, LinkedGlobal};
use crate::entries::{Entries, Layered};
use crate::heap::{
    CellId, Digest, Digester, Heap, Marker, Roots, StringId, Table, TableId, Trace, Tracking,
    is_same,
};
use crate::value::{SymbolRef, Value};

/// How many references a read or a write follows from one cell to the next. A variable that threads forked inside one another copied is reached through one reference for each of them, and there are at most as many as the call stacks hold frames. A binding never closes a chain of references on itself, so past that the number only keeps a chain that broke that rule from holding the VM.
const MOST_REFERENCES: usize = MOST_FRAMES + 64;

/// The cell that a read or a write through `cell` reaches: `cell` itself, or the cell at the end of the references it leads through where a declaration bound its variable to another.
pub(crate) fn referred(heap: &Heap, cell: CellId) -> CellId {
    referred_until(heap, cell, |_| false)
}

/// The cell at the end of the references that `cell` leads through, or the first on the way there for which `ends` is true.
pub(crate) fn referred_until(heap: &Heap, cell: CellId, ends: impl Fn(CellId) -> bool) -> CellId {
    let mut reached = cell;
    for _ in 0..MOST_REFERENCES {
        let Some(Value::VarPtr(next)) = heap.cell(reached) else {
            break;
        };
        if ends(reached) {
            break;
        }
        reached = next;
    }
    reached
}

/// `cell`, and then each cell that the references it holds lead through, to the one at their end.
pub(super) fn references(heap: &Heap, cell: CellId) -> impl Iterator<Item = CellId> {
    let next = |cell: &CellId| match heap.cell(*cell) {
        Some(Value::VarPtr(next)) => Some(next),
        _ => None,
    };
    iter::successors(Some(cell), next).take(MOST_REFERENCES.saturating_add(1))
}

/// The order of a global that was not assigned by its own name.
const NEVER: u32 = u32::MAX;

/// The cell that a global which holds `value` lives in, where a function captured it.
const fn captured_in(value: Value) -> Option<CellId> {
    if let Value::VarPtr(cell) = value {
        Some(cell)
    } else {
        None
    }
}

/// One global: its name, what it holds and whether it was ever assigned.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Global {
    /// Its name.
    pub(crate) name: StringId,
    /// What it holds, or the reference to its cell where it was captured.
    pub(crate) value: Value,
    /// Whether it was ever assigned, except by a closure that captured it.
    pub(crate) assigned: bool,
    /// How many globals were assigned before it was first, or `NEVER` for one that was not, or by a closure alone.
    pub(crate) order: u32,
    /// Whether the slot is on the list of those that changed.
    noted: bool,
}

impl Global {
    /// The global's name.
    pub(super) const fn name(&self) -> StringId {
        self.name
    }

    /// Gives the symbol it names, if it names one, the number that `renumber` gives for it.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        self.value = self.value.renumbered(renumber);
    }

    /// What the global itself holds: its value, or a reference to its cell.
    pub(super) const fn value(&self) -> Value {
        self.value
    }
}

/// What a script did to the globals as a whole.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Access {
    /// The bit of each namespace whose global was assigned or captured.
    shadowing: u64,
    /// The table a script reads the globals through.
    pub(crate) table: Option<TableId>,
    /// Whether a script gave that table a metatable, or took its metatable away.
    pub(crate) metatable_set: bool,
    /// Whether a script was given that table as the environment of its functions.
    pub(crate) environment_given: bool,
    /// How many globals were assigned.
    ordered: u32,
}

/// The globals of one story.
#[derive(Debug, Default)]
pub(crate) struct Globals {
    slots: Vec<Global>,
    /// The slot of each global that linking found the name of, by its place there.
    linked: Vec<GlobalSlot>,
    /// For each slot, the bit of the library's namespace of the global's name, where linking found it in the program. A slot past the last of them has none.
    namespaces: Vec<Option<u8>>,
    by_name: BTreeMap<StringId, GlobalSlot>,
    access: Access,
    /// The slots that were made or changed since the globals were last kept or went back, each once.
    changed: Vec<GlobalSlot>,
    /// The slots that were assigned by themselves, and not through a closure's cell, while writes are tracked.
    written: Option<BTreeSet<GlobalSlot>>,
}

/// What the globals held at one time: every slot, or those that changed since the globals were last kept.
#[derive(Debug)]
pub(super) struct KeptGlobals {
    slots: Entries<GlobalSlot, Global>,
    /// How many slots there were.
    count: usize,
    access: Access,
}

impl Access {
    /// The globals are read through `table`, where a script asked for one, which a script gave another metatable where `metatable_set` says so and was given as an environment where `environment_given` does.
    pub(crate) const fn through(
        table: Option<TableId>,
        metatable_set: bool,
        environment_given: bool,
    ) -> Self {
        Self {
            shadowing: 0,
            table,
            metatable_set,
            environment_given,
            ordered: 0,
        }
    }
}

impl KeptGlobals {
    /// Each global it holds, in the order the story gave them slots.
    pub(super) fn each(&self) -> impl Iterator<Item = Global> + '_ {
        self.slots.iter().map(|(_, global)| global)
    }

    /// What a script did to the globals as a whole.
    pub(super) const fn access(&self) -> Access {
        self.access
    }

    /// Gives each symbol that a global names the number that `renumber` gives for it.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for global in self.slots.values_mut() {
            global.renumber(renumber);
        }
    }

    /// How many bytes it holds.
    pub(super) const fn bytes(&self) -> usize {
        self.slots.bytes()
    }
}

/// What the globals held at one time, read through the layers of the snapshots that keep it.
#[derive(Debug)]
pub(super) struct GlobalsThen<'kept> {
    slots: Layered<'kept, GlobalSlot, Global>,
    count: usize,
    access: Access,
}

impl KeptGlobals {
    /// What the globals held at the time of the newest of `layers`, the first of them, where the last keeps every slot. `None` where there is none.
    pub(super) fn then<'kept>(layers: &[&'kept Self]) -> Option<GlobalsThen<'kept>> {
        let to = layers.first()?;
        Some(GlobalsThen {
            slots: Layered::of(layers.iter().map(|kept| &kept.slots)),
            count: to.count,
            access: to.access,
        })
    }
}

impl GlobalsThen<'_> {
    /// The table that a script read the globals through.
    pub(super) const fn table(&self) -> Option<TableId> {
        self.access.table
    }

    /// Whether a script gave that table a metatable or took its metatable away.
    pub(super) const fn has_given_metatable(&self) -> bool {
        self.access.metatable_set
    }

    /// The number of each slot that holds something else than the lowest layer says it did.
    pub(super) fn changed(&self) -> impl Iterator<Item = u32> {
        let changed = self.slots.changed(Global::is_same);
        changed.filter_map(|slot| u32::try_from(slot.index()).ok())
    }

    /// The global numbered `root`.
    fn global(&self, root: u32) -> Option<Global> {
        self.slots.get(GlobalSlot::at(root as usize)?)
    }
}

impl Global {
    /// Whether two states of a global are one, but for what a cell holds that both refer to.
    fn is_same(self, other: Self) -> bool {
        self.name == other.name
            && self.assigned == other.assigned
            && is_same(self.value, other.value)
    }
}

impl Roots for GlobalsThen<'_> {
    fn count(&self) -> u32 {
        u32::try_from(self.count).unwrap_or(u32::MAX)
    }

    fn value(&self, root: u32) -> Value {
        self.global(root).map_or(Value::Nil, |global| global.value)
    }

    fn write(&self, root: u32, to: &mut Digester<'_, '_>) {
        to.option(self.global(root), |to, global| {
            let Global {
                name,
                value,
                assigned,
                order: _,
                noted: _,
            } = global;
            to.string(name);
            let held = if let Value::VarPtr(cell) = value {
                to.held_in(cell)
            } else {
                assigned.then_some(value)
            };
            to.option(held, Digester::value);
        });
    }
}

impl Digest for GlobalsThen<'_> {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        let Access {
            shadowing: _,
            table,
            metatable_set,
            environment_given,
            ordered: _,
        } = self.access;
        to.flag(metatable_set);
        to.flag(environment_given);
        to.globals_table(table, metatable_set);
    }
}

impl Trace for KeptGlobals {
    fn trace(&self, marker: &mut Marker<'_>) {
        for (_, global) in self.slots.iter() {
            marker.string(global.name);
            marker.value(global.value);
        }
        if let Some(table) = self.access.table {
            marker.table(table);
        }
    }
}

impl Globals {
    /// Gives each symbol that a global names the number that `renumber` gives for it. It is no write.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for global in &mut self.slots {
            global.renumber(renumber);
        }
    }

    /// The globals a story begins with: a slot for each name of `names`, none of them assigned.
    pub(crate) fn new(names: &[GlobalName], heap: &mut Heap) -> Self {
        let mut globals = Self::default();
        globals.link(names, heap);
        globals
    }

    /// Makes the globals those that the instructions of a program reach where linking found `names`: each of them has a slot, and each that is the name of a library's namespace shadows the library where it was assigned or captured.
    pub(crate) fn link(&mut self, names: &[GlobalName], heap: &mut Heap) {
        self.namespaces.clear();
        self.linked = Vec::with_capacity(names.len());
        for named in names {
            let Some(slot) = self.slot_for(heap.intern(&named.name)) else {
                break;
            };
            self.linked.push(slot);
            let Some(bit) = named.namespace else {
                continue;
            };
            let end = slot.index().saturating_add(1);
            if self.namespaces.len() < end {
                self.namespaces.resize(end, None);
            }
            if let Some(held) = self.namespaces.get_mut(slot.index()) {
                *held = Some(bit);
            }
        }
        self.access.shadowing = self.shadowing();
    }

    /// The bit of each namespace whose global was assigned or captured.
    fn shadowing(&self) -> u64 {
        let bits = self.namespaces.iter().zip(&self.slots);
        let bits = bits.filter_map(|(bit, global)| {
            bit.filter(|_| global.assigned || captured_in(global.value).is_some())
        });
        bits.fold(0, |bits, bit| bits | 1 << bit)
    }

    /// How many slots there are up to the last that an instruction reaches or that one of `names` has.
    pub(super) fn reached(&self, names: impl Iterator<Item = StringId>) -> usize {
        let named = names.filter_map(|name| self.slot_of(name));
        let reached = self.linked.iter().copied().chain(named);
        let last = reached.map(|slot| slot.index().saturating_add(1)).max();
        last.unwrap_or(0)
    }

    /// The slot of a global that linking found the name of.
    pub(crate) fn linked(&self, global: LinkedGlobal) -> Option<GlobalSlot> {
        self.linked.get(global.index()).copied()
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
            order: NEVER,
            noted: true,
        });
        self.by_name.insert(name, slot);
        self.changed.push(slot);
        Some(slot)
    }

    /// Every global that was assigned, in the order they first were.
    pub(super) fn assigned(&self, heap: &Heap) -> Vec<Global> {
        let slots = self.all().zip(&self.slots);
        let assigned = slots.filter(|(slot, _)| self.get(*slot, heap).is_some());
        let mut assigned: Vec<Global> = assigned.map(|(_, global)| *global).collect();
        assigned.sort_by_key(|global| global.order);
        assigned
    }

    /// Gives each global of `declared` what it holds there, where this story has never assigned it, and where `is_constant` says that it is a constant. A function that captured the global goes on reading and writing it, and a variable that the global was bound to keeps what it holds.
    pub(super) fn take_declared(
        &mut self,
        declared: &[Global],
        is_constant: impl Fn(StringId) -> bool,
        heap: &mut Heap,
    ) {
        for global in declared {
            let Some(slot) = self.slot_for(global.name) else {
                break;
            };
            if !is_constant(global.name) && self.get(slot, heap).is_some() {
                continue;
            }
            let next = self.access.ordered;
            let Some(held) = self.changing(slot) else {
                continue;
            };
            let own = captured_in(held.value);
            let is_new = held.order == NEVER && global.order != NEVER;
            *held = Global {
                value: match own.filter(|_| captured_in(global.value).is_none()) {
                    Some(own) => Value::VarPtr(own),
                    None => global.value,
                },
                order: if is_new { next } else { held.order },
                noted: true,
                ..*global
            };
            self.access.ordered = next.saturating_add(u32::from(is_new));
            let leads_to = |own: CellId| {
                let declared = captured_in(global.value)?;
                Some(referred_until(heap, declared, |cell| cell == own))
            };
            if let Some(own) = own.filter(|own| leads_to(*own) != Some(*own)) {
                heap.move_cell(own, global.value);
            }
        }
    }

    /// The global in `slot`, to change, which is noted as changed.
    fn changing(&mut self, slot: GlobalSlot) -> Option<&mut Global> {
        let global = self.slots.get_mut(slot.index())?;
        if !mem::replace(&mut global.noted, true) {
            self.changed.push(slot);
        }
        Some(global)
    }

    /// Lists each slot of `kept` as one that changed since the globals were last kept, as it was before `kept` was taken.
    pub(super) fn list_again(&mut self, kept: &KeptGlobals) {
        for slot in kept.slots.keys() {
            self.changing(slot);
        }
    }

    /// Whether no slot was made or changed since the globals were last kept or went back.
    pub(super) const fn is_unchanged(&self) -> bool {
        self.changed.is_empty()
    }

    /// Begins or stops listing the globals that are assigned.
    pub(super) fn track_writes(&mut self, tracking: Tracking) {
        self.written = match tracking {
            Tracking::On => Some(BTreeSet::new()),
            Tracking::Off => None,
        };
    }

    /// The slots that were assigned since writes began to be tracked or this was last called.
    pub(super) fn take_written(&mut self) -> BTreeSet<GlobalSlot> {
        self.written.as_mut().map(mem::take).unwrap_or_default()
    }

    /// Notes that the global in `slot` is assigned: as the next of them where it was not before, and as one that was written where writes are tracked.
    fn note_written(&mut self, slot: GlobalSlot) {
        if let Some(global) = self.slots.get_mut(slot.index())
            && global.order == NEVER
        {
            global.order = self.access.ordered;
            self.access.ordered = self.access.ordered.saturating_add(1);
        }
        if let Some(written) = &mut self.written {
            written.insert(slot);
        }
    }

    /// Takes the globals' own cells out of `cells`, and gives the slot of each global whose cell was among them.
    pub(super) fn take_own(&self, cells: &mut BTreeSet<CellId>) -> Vec<GlobalSlot> {
        if cells.is_empty() {
            return Vec::new();
        }
        let slots = self.all().filter(|slot| {
            let global = self.slots.get(slot.index());
            matches!(global, Some(Global { value: Value::VarPtr(cell), .. }) if cells.remove(cell))
        });
        slots.collect()
    }

    /// Empties the list of the slots that changed, and gives it.
    fn take_changed(&mut self) -> Vec<GlobalSlot> {
        for slot in &self.changed {
            if let Some(global) = self.slots.get_mut(slot.index()) {
                global.noted = false;
            }
        }
        mem::take(&mut self.changed)
    }

    /// Every slot, in order.
    fn all(&self) -> impl Iterator<Item = GlobalSlot> {
        (0..self.slots.len()).filter_map(GlobalSlot::at)
    }

    /// Keeps every slot.
    pub(super) fn keep_all(&mut self) -> KeptGlobals {
        self.take_changed();
        self.keep(self.all())
    }

    /// Keeps each slot that was made or changed since the globals were last kept or went back.
    pub(super) fn keep_changed(&mut self) -> KeptGlobals {
        let changed = self.take_changed();
        self.keep(changed.into_iter())
    }

    fn keep(&self, slots: impl Iterator<Item = GlobalSlot>) -> KeptGlobals {
        let held = |slot: GlobalSlot| Some((slot, *self.slots.get(slot.index())?));
        KeptGlobals {
            slots: slots.filter_map(held).collect(),
            count: self.slots.len(),
            access: self.access,
        }
    }

    /// Goes back to what the globals held at the time of the newest of `layers`, which is the first of them, where the last keeps every slot. `between` is what was kept on the way there from what the globals were last kept as or went back to, and `None` where they share nothing.
    ///
    /// A slot that was made since is gone, so a name that is written again takes its place in the order a walk visits the globals in as it did before.
    pub(super) fn go_back(&mut self, layers: &[&KeptGlobals], between: Option<&[&KeptGlobals]>) {
        let Some(to) = layers.first() else {
            return;
        };
        let mut changed = self.take_changed();
        match between {
            Some(between) => {
                changed.extend(between.iter().flat_map(|kept| kept.slots.keys()));
            }
            None => changed = (0..to.count).filter_map(GlobalSlot::at).collect(),
        }
        changed.sort_unstable();
        changed.dedup();
        let held = Layered::of(layers.iter().map(|kept| &kept.slots));
        for slot in changed.into_iter().filter(|slot| slot.index() < to.count) {
            let Some(global) = held.get(slot) else {
                continue;
            };
            match self.slots.get_mut(slot.index()) {
                Some(own) if own.name == global.name => *own = global,
                Some(_) | None => {
                    self.keep_first(slot.index());
                    self.slots.push(global);
                    self.by_name.insert(global.name, slot);
                }
            }
        }
        self.keep_first(to.count);
        self.access = to.access;
    }

    /// Holds `value` as the global `name`, whatever the global was before: the reference to the global's own cell, or else what it holds. One that is not `assigned` never was, and is the next that is assigned once it is.
    fn take(&mut self, name: StringId, value: Value, assigned: bool) {
        let next = self.access.ordered;
        let Some(global) = self.slot_for(name).and_then(|slot| self.changing(slot)) else {
            return;
        };
        global.value = value;
        global.assigned = assigned;
        if !assigned {
            global.order = NEVER;
        } else if global.order == NEVER {
            global.order = next;
            self.access.ordered = next.saturating_add(1);
        }
    }

    /// Has the globals named `names` be those that were assigned first, in that order, and every other one be assigned after them.
    pub(super) fn assign_first(&mut self, names: impl Iterator<Item = StringId>) {
        for global in &mut self.slots {
            global.order = NEVER;
        }
        self.access.ordered = 0;
        for name in names {
            let next = self.access.ordered;
            if let Some(global) = self.slot_of(name).and_then(|slot| self.changing(slot)) {
                global.order = next;
                self.access.ordered = next.saturating_add(1);
            }
        }
    }

    /// Has the global `name` hold `held`, where `None` is one that was never assigned, in its cell where it has one. A reference to a variable binds the global to that.
    pub(super) fn give(&mut self, name: StringId, held: Option<Value>, heap: &mut Heap) {
        let slot = self
            .slot_of(name)
            .and_then(|slot| self.slots.get(slot.index()));
        let own = slot.map(|global| global.value);
        let value = match (own, held) {
            (Some(Value::VarPtr(cell)), held) => {
                heap.set_cell(cell, held.unwrap_or(Value::Void));
                Value::VarPtr(cell)
            }
            (_, Some(bound @ Value::VarPtr(_))) => Value::VarPtr(heap.new_cell(bound)),
            (_, held) => held.unwrap_or(Value::Nil),
        };
        self.take(name, value, held.is_some());
    }

    /// Has the global `name` live in `cell` from now on, with what it holds.
    pub(super) fn live_in(&mut self, name: StringId, cell: CellId, heap: &mut Heap) {
        let slot = self
            .slot_of(name)
            .and_then(|slot| self.slots.get(slot.index()));
        let held = match slot.map(|global| (global.value, global.assigned)) {
            Some((Value::VarPtr(own), _)) if own == cell => return,
            Some((Value::VarPtr(own), _)) => heap.cell(own).unwrap_or(Value::Void),
            Some((held, true)) => held,
            Some((_, false)) | None => Value::Void,
        };
        heap.set_cell(cell, held);
        self.take(name, Value::VarPtr(cell), held != Value::Void);
    }

    /// Takes what a script did to the globals as a whole from `access`, whose namespaces are those of the globals that are assigned or that a closure captured.
    pub(super) fn take_access(&mut self, access: Access) {
        self.access = Access {
            shadowing: self.shadowing(),
            ordered: self.access.ordered,
            ..access
        };
    }

    /// The name of each global that has a slot.
    pub(super) fn names(&self) -> Vec<StringId> {
        self.slots.iter().map(|global| global.name).collect()
    }

    /// Drops every slot past the first `count`.
    pub(super) fn keep_first(&mut self, count: usize) {
        for dropped in self.slots.drain(count.min(self.slots.len())..) {
            self.by_name.remove(&dropped.name);
        }
    }

    /// Keeps on its own what `layers`, the newest first, keep together. `None` where there is none.
    pub(super) fn keep_again(layers: &[&KeptGlobals]) -> Option<KeptGlobals> {
        let to = layers.first()?;
        Some(KeptGlobals {
            slots: Layered::of(layers.iter().map(|kept| &kept.slots)).gathered(),
            count: to.count,
            access: to.access,
        })
    }

    /// What the global in `slot` holds, or `None` when it was never assigned, by the script or by a closure that captured it.
    pub(crate) fn get(&self, slot: GlobalSlot, heap: &Heap) -> Option<Value> {
        let global = self.slots.get(slot.index())?;
        if let Value::VarPtr(cell) = global.value {
            assigned(heap.cell(referred(heap, cell)).unwrap_or(Value::Nil))
        } else {
            global.assigned.then_some(global.value)
        }
    }

    /// Assigns `value` to the global in `slot`: through its cell where it has one, which reaches the variable the global is bound to where it is bound, and the write is then that variable's alone. No value at all is nil, so that a global that was assigned holds a value.
    pub(crate) fn set(&mut self, slot: GlobalSlot, value: Value, heap: &mut Heap) {
        let Some(global) = self.changing(slot) else {
            return;
        };
        let value = value.or_nil();
        if let Value::VarPtr(cell) = global.value {
            let reached = referred(heap, cell);
            heap.set_cell(reached, value);
            if reached != cell {
                return;
            }
        } else {
            global.value = value;
        }
        global.assigned = true;
        self.shadow(slot);
        self.note_written(slot);
    }

    /// Declares the global in `slot` with `value`, as a write that declares it does. A value that is a reference to a variable binds the global to that variable: the global's own cell, which it is given where it has none, refers to the variable's cell from then on, so the global and every closure that captured it read and write the variable, and a later declaration binds them all to another. A reference to the global itself binds nothing, and the caller gives one to the variable that is to be bound (`Story::bound_to`). Any other value is the global's own again, whatever it was bound to.
    pub(crate) fn declare(&mut self, slot: GlobalSlot, value: Value, heap: &mut Heap) {
        let Some(global) = self.changing(slot) else {
            return;
        };
        let own = match global.value {
            Value::VarPtr(own) => Some(own),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_) => None,
        };
        let held = value.or_nil();
        match own {
            Some(own) if held == Value::VarPtr(own) => {}
            Some(own) => {
                heap.set_cell(own, held);
            }
            None if matches!(held, Value::VarPtr(_)) => {
                global.value = Value::VarPtr(heap.new_cell(held));
            }
            None => global.value = held,
        }
        global.assigned = true;
        self.shadow(slot);
        self.note_written(slot);
    }

    /// The cell of the global in `slot`, which every closure that captures the global shares. The global is given one when it has none, holding what the global held, or no value at all where the global was never assigned. A closure writes the cell without the global's being told, so a namespace's global counts as shadowing its library from then on.
    pub(crate) fn cell(&mut self, slot: GlobalSlot, heap: &mut Heap) -> Option<CellId> {
        let global = self.slots.get(slot.index())?;
        if let Value::VarPtr(cell) = global.value {
            return Some(cell);
        }
        let global = self.changing(slot)?;
        let held = if global.assigned {
            global.value
        } else {
            Value::Void
        };
        let cell = heap.new_cell(held);
        global.value = Value::VarPtr(cell);
        self.shadow(slot);
        Some(cell)
    }

    /// Notes that the global in `slot` was assigned or captured, so that it shadows the library's namespace of its name, where there is one.
    fn shadow(&mut self, slot: GlobalSlot) {
        if let Some(bit) = self.namespaces.get(slot.index()).copied().flatten() {
            self.access.shadowing |= 1 << bit;
        }
    }

    /// Whether `cell` is the cell of the global in `slot`, which is what a closure that captured the global holds in its own local of the global's name.
    pub(crate) fn holds_cell(&self, slot: GlobalSlot, cell: CellId) -> bool {
        let global = self.slots.get(slot.index());
        global.is_some_and(|global| global.value == Value::VarPtr(cell))
    }

    /// The global's own cell, which every closure that captured the global in `slot` holds, or `None` for a global that has none.
    pub(crate) fn own_cell(&self, slot: GlobalSlot) -> Option<CellId> {
        let global = self.slots.get(slot.index())?;
        if let Value::VarPtr(cell) = global.value {
            Some(cell)
        } else {
            None
        }
    }

    /// The cell of the variable that the global in `slot` is bound to, which a write of the global reaches, or `None` for a global that is its own.
    pub(crate) fn bound(&self, slot: GlobalSlot, heap: &Heap) -> Option<CellId> {
        let global = self.slots.get(slot.index())?;
        let Value::VarPtr(own) = global.value else {
            return None;
        };
        let reached = referred(heap, own);
        (reached != own).then_some(reached)
    }

    /// The name of the global whose cell is `cell`, or `None` where the cell is no global's: that of a local a closure captured. A local that refers to a variable holds the variable's cell, so this tells a reference to a global from any other.
    pub(crate) fn name_of_cell(&self, cell: CellId) -> Option<StringId> {
        let held = Value::VarPtr(cell);
        let global = self.slots.iter().find(|global| global.value == held);
        global.map(|global| global.name)
    }

    /// Whether a global of the namespace with the bit `bit` was assigned or captured, so that it may hold a table that replaces the library's functions.
    pub(crate) const fn is_shadowing(&self, bit: u8) -> bool {
        self.access.shadowing & (1 << bit) != 0
    }

    /// The name of the global in `slot`.
    pub(crate) fn name(&self, slot: GlobalSlot) -> Option<StringId> {
        self.slots.get(slot.index()).map(|global| global.name)
    }

    /// Every slot, in the order in which the globals were first assigned, and after those the slots of the others.
    pub(super) fn in_order(&self) -> Vec<GlobalSlot> {
        let order = |slot: &GlobalSlot| self.slots.get(slot.index()).map(|global| global.order);
        let mut slots: Vec<GlobalSlot> = self.all().collect();
        slots.sort_by_key(order);
        slots
    }

    /// The slot after `slot`, or the first where that is `None`. `None` past the last.
    pub(crate) fn slot_after(&self, slot: Option<GlobalSlot>) -> Option<GlobalSlot> {
        let next = slot.map_or(0, |slot| slot.index().saturating_add(1));
        GlobalSlot::at(next).filter(|slot| slot.index() < self.slots.len())
    }

    /// The table a script reads its globals through, or `None` until the story has made it.
    pub(crate) const fn table(&self) -> Option<TableId> {
        self.access.table
    }

    /// Reads the globals through `table` from now on.
    pub(crate) const fn set_table(&mut self, table: TableId) {
        self.access.table = Some(table);
    }

    /// Whether `table` is the table a script reads its globals through.
    pub(crate) fn is_table(&self, table: TableId) -> bool {
        self.access.table == Some(table)
    }

    /// Whether a script froze the table of globals, which then takes no write of a global.
    pub(crate) fn is_frozen(&self, heap: &Heap) -> bool {
        let table = self.access.table.and_then(|table| heap.table(table));
        table.is_some_and(Table::is_frozen)
    }

    /// Whether a script froze the table of globals or gave it a metatable. A write of a global by its name then goes the way a write through the table goes, and a read that finds nothing asks the table, as Luau reads and writes a global. The metatable the table begins with takes no write and gives the library alone, so it guards nothing. `false` for a story whose script never read the table, which is how a story that leaves the table alone pays nothing for it.
    pub(crate) fn is_guarded(&self, heap: &Heap) -> bool {
        let table = self.access.table.and_then(|table| heap.table(table));
        table.is_some_and(|table| {
            table.is_frozen() || (self.access.metatable_set && table.metatable().is_some())
        })
    }

    /// Notes that a script was given the table of globals as the environment of its functions.
    pub(crate) const fn note_environment(&mut self) {
        self.access.environment_given = true;
    }

    /// Whether a name that linking found imported is what the library holds under it. Luau resolves such a name when the script loads, and reads every name through the table of globals once a script was given that table as an environment, by `getfenv`, since it may then write anything there.
    pub(crate) const fn keeps_imports(&self) -> bool {
        !self.access.environment_given
    }

    /// Notes that a script gave the table of globals a metatable, or took its metatable away.
    pub(crate) const fn note_metatable(&mut self) {
        self.access.metatable_set = true;
    }

    /// Whether the library stands behind the table of globals, so that the table gives what the library holds under a name it holds nothing under itself. The table reaches the library through the metatable it begins with, so the library stands there until a script gives the table a metatable or takes its metatable away, and from then on the table gives only what the script's metatable gives.
    pub(crate) const fn gives_library(&self) -> bool {
        !self.access.metatable_set
    }
}

/// What a global's cell holds, or `None` for the cell of a global that was never assigned, which holds no value at all. A reference where a chain of them was cut short is nil.
const fn assigned(held: Value) -> Option<Value> {
    match held {
        Value::Void => None,
        Value::VarPtr(_) => Some(Value::Nil),
        Value::Nil
        | Value::Bool(_)
        | Value::Number(_)
        | Value::String(_)
        | Value::Text(_)
        | Value::Table(_)
        | Value::Closure(_)
        | Value::Tuple(_)
        | Value::Symbol(_)
        | Value::Builtin(_)
        | Value::Iterator(_)
        | Value::Tag(_)
        | Value::Userdata(_) => Some(held),
    }
}

impl Trace for Globals {
    fn trace(&self, marker: &mut Marker<'_>) {
        for global in &self.slots {
            marker.string(global.name);
            marker.value(global.value);
        }
        if let Some(table) = self.access.table {
            marker.table(table);
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::boxed::Box;

    use super::{Globals, referred};
    use crate::heap::{Heap, Table};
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
        assert_eq!(globals.table(), None);
        let table = heap.new_table(Table::new());

        globals.set_table(table);

        assert_eq!(globals.table(), Some(table));
        assert!(globals.is_table(table));
        assert!(!globals.is_table(heap.new_table(Table::new())));
    }

    #[test]
    fn a_global_declared_with_a_reference_is_bound_to_that_variable_with_all_who_hold_its_cell() {
        let mut heap = Heap::new();
        let names = [named(b"bound", None), named(b"plain", None)];
        let mut globals = Globals::new(&names, &mut heap);
        let bound = globals.slot_of(heap.intern(b"bound")).unwrap();
        let plain = globals.slot_of(heap.intern(b"plain")).unwrap();
        let own = globals.cell(bound, &mut heap).unwrap();
        let first = heap.new_cell(Value::Number(8.0));
        let second = heap.new_cell(Value::Number(13.0));

        globals.declare(bound, Value::VarPtr(first), &mut heap);
        assert_eq!(globals.get(bound, &heap), Some(Value::Number(8.0)));
        assert!(globals.holds_cell(bound, own));
        assert_eq!(referred(&heap, own), first);

        globals.set(bound, Value::Number(9.0), &mut heap);
        assert_eq!(heap.cell(first), Some(Value::Number(9.0)));

        globals.declare(bound, Value::VarPtr(second), &mut heap);
        assert_eq!(globals.get(bound, &heap), Some(Value::Number(13.0)));
        assert_eq!(heap.cell(first), Some(Value::Number(9.0)));

        globals.declare(bound, Value::VarPtr(own), &mut heap);
        assert_eq!(globals.get(bound, &heap), Some(Value::Number(13.0)));

        globals.declare(bound, Value::Number(1.0), &mut heap);
        assert_eq!(globals.get(bound, &heap), Some(Value::Number(1.0)));
        assert_eq!(heap.cell(second), Some(Value::Number(13.0)));
        assert_eq!(referred(&heap, own), own);

        globals.declare(plain, Value::VarPtr(own), &mut heap);
        assert_eq!(globals.get(plain, &heap), Some(Value::Number(1.0)));
        globals.set(plain, Value::Number(2.0), &mut heap);
        assert_eq!(globals.get(bound, &heap), Some(Value::Number(2.0)));
        assert_eq!(globals.name_of_cell(own), Some(heap.intern(b"bound")));
    }

    #[test]
    fn the_library_stands_behind_the_table_of_globals_until_its_metatable_is_set() {
        let mut heap = Heap::new();
        let mut globals = Globals::new(&[], &mut heap);
        let mut table = Table::new();
        table.set_metatable(Some(heap.new_table(Table::new())));
        globals.set_table(heap.new_table(table));
        assert!(globals.gives_library());
        assert!(!globals.is_guarded(&heap));

        globals.note_metatable();

        assert!(!globals.gives_library());
        assert!(globals.is_guarded(&heap));
    }
}
