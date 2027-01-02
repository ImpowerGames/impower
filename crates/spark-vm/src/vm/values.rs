//! Reading and writing a story's values from outside it.
//!
//! A caller writes in two ways. [`Vm::set_global`] and [`Vm::set_entry`] write as the script could have: the next snapshot, the write summary and the changed set all hear of it, and the story is no longer untouched. [`Vm::set_host_field`] publishes state that is the host's own: no snapshot and no write summary holds it, and a restore does not undo it, and the changed set alone hears of it, so that a layout which shows it is drawn again.
//!
//! A table that a caller names by an id is read and written here as the script would: the table of globals holds the globals, and a block of a definition what it reads from the definition.

use alloc::vec::Vec;

use super::link::GlobalSlot;
use super::{Story, Vm};
use crate::error::{HostWriteError, SetGlobalError};
use crate::heap::{HostFieldError, SetError, Table, TableId};
use crate::host::Host;
use crate::literal::Literal;
use crate::refs::{EntryKey, SetEntryError, TableEntry, TableRefId, ValueRef};
use crate::value::{SurfaceValue, Value};

/// The field of a table that a host publishes its own state in, as `game.screens.loading`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HostField<'path> {
    /// The global that holds the table, or the table the path goes on from.
    pub global: &'path str,
    /// The fields that lead from the global to the table, each a table's own.
    pub within: &'path [&'path str],
    /// The field that is written.
    pub field: &'path str,
}

impl<H: Host> Vm<H> {
    /// Assigns `value`, which is copied in, to the global `name`, as the script could have.
    ///
    /// # Errors
    ///
    /// [`SetGlobalError::UnknownGlobal`] when the story holds no global of that name, and [`SetGlobalError::Constant`] for a constant.
    pub fn set_global(&mut self, name: &str, value: &SurfaceValue) -> Result<(), SetGlobalError> {
        let story = &mut self.story;
        let slot = story.settable_global(name)?;
        let value = story.heap.copy_in(value);
        story.assign_global(slot, value);
        story.note_changed_by_caller();
        Ok(())
    }

    /// Writes `value`, which is copied in, to a field in which the host publishes its own state, or removes the field where `value` is nil. A frozen table takes the write. No snapshot and no write summary holds it, so a restore does not undo it, and the changed set lists the table.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{HostField, HostWriteError, SurfaceValue, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("reactive", "a-tracked-call-returns-its-reads-and-passes-a-table-by-id")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// let loading = HostField { global: "bag", within: &[], field: "loading" };
    /// vm.set_host_field(loading, &SurfaceValue::Bool(true))?;
    /// assert!(vm.standing().untouched);
    ///
    /// let deeper = HostField { within: &["coins"], ..loading };
    /// let written = vm.set_host_field(deeper, &SurfaceValue::Bool(true));
    /// assert_eq!(written, Err(HostWriteError::NotTable { depth: 1 }));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`HostWriteError::UnknownGlobal`] when the story holds no global of that name, [`HostWriteError::NotTable`] when the global or a field on the way holds no table, and [`HostWriteError::TooLarge`] and [`HostWriteError::OutOfMemory`] when the table cannot be given the part the field needs.
    pub fn set_host_field(
        &mut self,
        path: HostField<'_>,
        value: &SurfaceValue,
    ) -> Result<(), HostWriteError> {
        let story = &mut self.story;
        let table = story.table_at(path.global, path.within)?;
        let field = Value::String(story.heap.intern(path.field.as_bytes()));
        let value = story.heap.copy_in(value);
        let written = story.heap.set_host_field(table, field, value);
        written.map_err(|error| match error {
            HostFieldError::Table(SetError::OutOfMemory) => HostWriteError::OutOfMemory,
            HostFieldError::Stale
            | HostFieldError::Table(SetError::NilKey | SetError::NanKey | SetError::TooLarge) => {
                HostWriteError::TooLarge
            }
        })
    }

    /// The entries of the table `table`, in the order `next` visits them, or `None` for a stale id. Each is its key, a number or a string, and its value, where a table and a function are their ids, which are good until the script next runs. An entry with a key of another kind is left out. A tracked call reads nothing by it.
    pub fn entries(&mut self, table: TableRefId) -> Option<Vec<TableEntry>> {
        let story = &mut self.story;
        let table = story.refs.table(&story.heap, table)?;
        let entries = story.entries_of(table);
        Some(story.refs.listed(&story.heap, entries))
    }

    /// Writes `value` under `key` of the table `table` as the script could have, or removes the entry where `value` is nil. A table that names a definition by its `$type` and `$name` is that definition.
    ///
    /// # Errors
    ///
    /// Those of [`Refs::set_entry`](crate::refs::Refs::set_entry). The table is then as it was.
    pub fn set_entry(
        &mut self,
        table: TableRefId,
        key: &EntryKey,
        value: &Literal,
    ) -> Result<(), SetEntryError> {
        let story = &mut self.story;
        let held = story.refs.table(&story.heap, table);
        let globals = held.filter(|held| story.globals.is_table(*held));
        if let (Some(globals), EntryKey::String(name)) = (globals, key) {
            if story.heap.table(globals).is_some_and(Table::is_frozen) {
                return Err(SetEntryError::Frozen);
            }
            let name = story.heap.try_intern(name);
            let name = name.map_err(|_| SetEntryError::OutOfMemory)?;
            let value = story.value_of_literal(value);
            let written = story.raw_set(globals, Value::String(name), value);
            written.map_err(|_| SetEntryError::TooLarge)?;
        } else {
            let value = story.value_of_literal(value);
            let heap = &mut story.heap;
            story.refs.set_entry_to(heap, table, key, value)?;
        }
        story.note_changed_by_caller();
        Ok(())
    }

    /// Keeps the table or the function that `reference` names for the caller, so that its id stays good across runs even when nothing in the story reaches it. Holds are counted, and each is ended by one [`Vm::release_ref`]. `false` for a stale id, and `true`, with nothing to keep, for a reference that names neither.
    pub fn hold_ref(&mut self, reference: &ValueRef) -> bool {
        self.story.refs.hold(&self.story.heap, reference)
    }

    /// Ends one hold on what `reference` names. Releasing what is not held, or a stale id, does nothing.
    pub fn release_ref(&mut self, reference: &ValueRef) {
        self.story.refs.release(reference);
    }
}

impl Story {
    /// Notes that a caller wrote to the story as the script could have: it is no longer untouched, and no longer as the choice it took last left it. It is at the beat it was at.
    pub(super) fn note_changed_by_caller(&mut self) {
        self.untouched = false;
        self.history.forget_choice(&mut self.snapshots);
        self.let_go_of_freed();
    }

    /// The slot of the global `name`, where a caller can assign it.
    pub(super) fn settable_global(&self, name: &str) -> Result<GlobalSlot, SetGlobalError> {
        let slot = self.heap.find(name.as_bytes());
        let slot = slot.and_then(|name| self.globals.slot_of(name));
        let slot = slot.filter(|slot| self.globals.get(*slot, &self.heap).is_some());
        let slot = slot.ok_or(SetGlobalError::UnknownGlobal)?;
        let is_constant = |constant| constant == name.as_bytes();
        if self.program.constant_names().any(is_constant) {
            return Err(SetGlobalError::Constant);
        }
        Ok(slot)
    }

    /// The table that the fields `within` lead to from the global `global`, each read as a table's own.
    fn table_at(&self, global: &str, within: &[&str]) -> Result<TableId, HostWriteError> {
        let slot = self.heap.find(global.as_bytes());
        let slot = slot.and_then(|name| self.globals.slot_of(name));
        let held = slot.and_then(|slot| self.globals.get(slot, &self.heap));
        let mut held = held.ok_or(HostWriteError::UnknownGlobal)?;
        for (depth, field) in within.iter().enumerate() {
            let Value::Table(table) = held else {
                return Err(HostWriteError::NotTable { depth });
            };
            let field = self.heap.find(field.as_bytes()).map(Value::String);
            held = field.map_or(Value::Nil, |field| self.own_entry(table, field));
        }
        if let Value::Table(table) = held {
            Ok(table)
        } else {
            Err(HostWriteError::NotTable {
                depth: within.len(),
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;

    use spark_corpus::{Code, Function};

    use super::HostField;
    use crate::error::HostWriteError;
    use crate::fixture::{called, number, story, vm};
    use crate::literal::Literal;
    use crate::reactive::OnError;
    use crate::refs::{EntryKey, Scalar, SetEntryError, ValueRef};
    use crate::snapshot::{Placement, SnapshotKind};
    use crate::value::SurfaceValue;

    /// The function that gives the global `game` a frozen table that holds the table `inner` under `inner`.
    fn fill() -> Function {
        Function::named("fill").body(&[
            Code::str("inner"),
            Code::MakeTable { pairs: 0 },
            Code::MakeTable { pairs: 1 },
            Code::set("game"),
            Code::get("game"),
            Code::call_std("freeze", 1),
            Code::Return,
        ])
    }

    #[test]
    fn a_host_s_field_is_written_through_a_path_into_a_frozen_table_and_stays_after_a_restore() {
        let read = Function::named("read").body(&[
            Code::get("game.inner.loading"),
            Code::get("game.ending"),
            Code::Pack(2),
            Code::Return,
        ]);
        let mut vm = vm(&story(&[fill(), read]));
        let at = |within: &'static [&'static str], field| HostField {
            global: "game",
            within,
            field,
        };
        let yes = SurfaceValue::Bool(true);
        assert_eq!(
            vm.set_host_field(at(&[], "ending"), &yes),
            Err(HostWriteError::UnknownGlobal)
        );
        called(&mut vm, "fill").unwrap();
        let before = vm.capture(SnapshotKind::Keyframe);

        vm.set_host_field(at(&["inner"], "loading"), &number(0.5))
            .unwrap();
        vm.set_host_field(at(&[], "ending"), &yes).unwrap();
        assert_eq!(
            vm.set_host_field(at(&["inner", "deep"], "x"), &yes),
            Err(HostWriteError::NotTable { depth: 2 })
        );
        vm.restore(before, Placement::Translated).unwrap();

        assert_eq!(called(&mut vm, "read"), Ok(vec![number(0.5), yes]));
        vm.set_host_field(at(&[], "ending"), &SurfaceValue::Nil)
            .unwrap();
        assert_eq!(
            called(&mut vm, "read"),
            Ok(vec![number(0.5), SurfaceValue::Nil])
        );
    }

    #[test]
    fn the_table_of_globals_is_listed_and_written_from_outside_as_the_globals_it_holds() {
        let globals = Function::named("globals").body(&[Code::get("_G"), Code::Return]);
        let freeze = Function::named("freeze_globals").body(&[
            Code::get("_G"),
            Code::call_std("freeze", 1),
            Code::Return,
        ]);
        let mut vm = vm(&story(&[fill(), globals, freeze]));
        called(&mut vm, "fill").unwrap();
        let answer = vm.call_tracked("globals", &[], OnError::Stops).unwrap();
        let [ValueRef::Table(globals)] = answer.values[..] else {
            panic!("the table of globals")
        };
        let score = EntryKey::String(b"score"[..].into());

        vm.set_entry(globals, &score, &Literal::Number(3.0))
            .unwrap();

        assert_eq!(vm.global("score"), Ok(number(3.0)));
        let entries = vm.entries(globals).unwrap();
        let held = entries.iter().find(|entry| entry.key == score);
        let three = ValueRef::Scalar(Scalar::Number(3.0));
        assert_eq!(held.map(|entry| &entry.value), Some(&three));
        called(&mut vm, "freeze_globals").unwrap();
        assert_eq!(
            vm.set_entry(globals, &score, &Literal::Number(4.0)),
            Err(SetEntryError::Frozen)
        );
    }
}
