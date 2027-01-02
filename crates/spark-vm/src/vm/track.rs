//! Tracked calls and the changed set: noting what the script reads and assigns, and telling a caller of it.
//!
//! Each place in the VM that reads something of the script's notes it here: a name that resolves to no local notes the global of that name, whether or not there is one, an index and a library function note the table they read, and an operation that looks for a metamethod notes the metatable as well. Nothing is kept unless a tracked call is running, so a run pays for one test. A name read through the table of globals notes the global and not the table, and the table itself is noted where something else of it was read: an entry under a key that is no string or a name that has no slot, a walk, its metatable, or a metatable that a script gave it.
//!
//! Each place that assigns a global notes it too, where changes are tracked. The tables that are written are noted by the heap.

use alloc::boxed::Box;
use alloc::collections::BTreeSet;
use alloc::vec::Vec;
use core::iter;

use super::call::{Caller, Did};
use super::globals::{references, referred, referred_until};
use super::link::GlobalSlot;
use super::{Story, Vm};
use crate::error::{TrackedCallError, TrackedError, TrackedTextError};
use crate::heap::{CellId, HoldsTables, StringId, TableId, Tracking};
use crate::host::Host;
use crate::native::VmAbort;
use crate::num::number_text;
use crate::reactive::{Deps, MOST_READS, Noted, OnError, TrackedCall, TrackedText};
use crate::refs::{Argument, Scalar, ValueRef};
use crate::story_part::shown_text;
use crate::value::{SurfaceValue, Value};

impl<H: Host> Vm<H> {
    /// Begins or stops keeping the changed set, which holds each global that is assigned and each table that is written, and recording what a tracked call reads. Stopping empties the set.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Deps, OnError, SurfaceValue, Tracking, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("reactive", "a-tracked-call-returns-its-reads-and-passes-a-table-by-id")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// vm.track_changes(Tracking::On);
    ///
    /// let worth = vm.call_tracked("worth", &[], OnError::Stops)?;
    /// let read: Vec<_> = worth.reads.globals.iter().map(|name| &**name).collect();
    /// assert!(read.contains(&&b"gold"[..]) && read.contains(&&b"bag"[..]));
    /// assert_eq!(vm.take_changes(), Deps::default());
    ///
    /// vm.set_global("gold", &SurfaceValue::Number(9.0))?;
    /// let changed = vm.take_changes();
    /// assert!(changed.globals.iter().any(|name| worth.reads.globals.contains(name)));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn track_changes(&mut self, tracking: Tracking) {
        self.story.heap.track_changes(tracking);
        self.story.tracker.track(tracking);
    }

    /// Runs the function or the scene `name` as [`Vm::call`](Vm::call) does, except that a table and a function cross by their ids, as an argument and as what is returned, and that the answer says what the call read. An id that the operation before returned is good as an argument. A reference to a scene or a label that is returned comes back as the text that names it.
    ///
    /// With [`OnError::Trapped`] an error that the call raises is its answer alone: the story stands where it stood, and what the call wrote and drew before the error stays written and drawn. Such a call takes a function and no scene.
    ///
    /// # Errors
    ///
    /// [`TrackedCallError::UnknownFunction`] when the program defines no function and no scene of that name, [`TrackedCallError::Paused`] when the story stands inside a line, and [`TrackedCallError::StaleArgument`] when an argument's id is stale, each with nothing run. [`TrackedCallError::Raised`] when the function raised an error, with what it read before the error.
    pub fn call_tracked(
        &mut self,
        name: &str,
        arguments: &[Argument],
        on_error: OnError,
    ) -> Result<TrackedCall, TrackedCallError> {
        let story = &mut self.story;
        let function = story.function_named(name.as_bytes());
        let function = function.filter(|function| {
            on_error == OnError::Stops || story.linked.target(*function).is_some()
        });
        let function = function.ok_or(TrackedCallError::UnknownFunction)?;
        if story.paused {
            return Err(TrackedCallError::Paused);
        }
        let mut passed = Vec::with_capacity(arguments.len());
        for (index, argument) in arguments.iter().enumerate() {
            let value = story.refs.resolve(&mut story.heap, argument);
            passed.push(value.ok_or(TrackedCallError::StaleArgument { index })?);
        }
        let outside = story.begin_outside();
        story.tracker.begin_reads();
        let done = story.call_from_outside(&mut self.host, function, &passed);
        let reads = story.tracker.end_reads();
        let (returned, did) = story.end_outside(outside, done, on_error);
        let called = match returned {
            Some(returned) => {
                let values = returned.into_iter().map(|value| story.returned_ref(value));
                let values = values.collect();
                let reads = story.deps_of(reads);
                let Did {
                    diagnostics,
                    conditions,
                    draws,
                    ambient_reads,
                } = did;
                Ok(TrackedCall {
                    values,
                    reads,
                    diagnostics,
                    conditions,
                    draws,
                    ambient_reads,
                })
            }
            None => Err(TrackedCallError::Raised(story.tracked_error(reads, did))),
        };
        story.collect_when_wanted();
        called
    }

    /// Writes `value` as text, as a line writes it and `tostring` does. The `__tostring` of a table runs as a tracked call does, and what it reads is recorded. A table without one is written by a number that the story gives it the first time it is written, which counts as no ambient read here. Anything that is no table and no function is written without running the script, whatever the story is doing.
    ///
    /// # Errors
    ///
    /// [`TrackedTextError::Paused`] for a table or a function while the story stands inside a line, and [`TrackedTextError::StaleArgument`] for one whose id is stale, each with nothing run. [`TrackedTextError::Raised`] when the `__tostring` raised an error or returned neither a string nor a number, with what it read before the error. The story has then stopped, as after an error in a run.
    pub fn text_tracked(&mut self, value: &Argument) -> Result<TrackedText, TrackedTextError> {
        if let Some(text) = plain_text(value) {
            return Ok(TrackedText {
                text,
                ..TrackedText::default()
            });
        }
        let story = &mut self.story;
        if story.paused {
            return Err(TrackedTextError::Paused);
        }
        let value = story.refs.resolve(&mut story.heap, value);
        let value = value.ok_or(TrackedTextError::StaleArgument)?;
        let outside = story.begin_outside();
        story.tracker.begin_reads();
        let has_text_of_its_own = story.asks_for_text(value);
        let written = story.text_for(&mut self.host, value, Caller::OutsideText);
        let reads = story.tracker.end_reads();
        if !has_text_of_its_own {
            story.ambient_reads = 0;
        }
        let text = written.as_ref().ok().copied();
        let text = text.and_then(|text| story.heap.string(text));
        let text: Box<[u8]> = text.unwrap_or_default().into();
        let (returned, did) = story.end_outside(outside, written.map(drop), OnError::Stops);
        let written = if returned.is_some() {
            let Did {
                diagnostics,
                conditions,
                draws,
                ambient_reads,
            } = did;
            Ok(TrackedText {
                text,
                reads: story.deps_of(reads),
                diagnostics,
                conditions,
                draws,
                ambient_reads,
            })
        } else {
            Err(TrackedTextError::Raised(story.tracked_error(reads, did)))
        };
        story.collect_when_wanted();
        written
    }

    /// The globals that were assigned and the tables that were written, by the story or by a caller, since this was last called or changes began to be tracked, and empties the set. A write counts whether or not it changed the value. What a restore, a load or a reset put in place is no write.
    ///
    /// A table is listed whether or not the story still reaches it. Its id is good until the script next runs, as an argument and to write it.
    pub fn take_changes(&mut self) -> Deps {
        let story = &mut self.story;
        story.settle_written_cells();
        let mut changed = story.tracker.take_changed();
        changed.tables.extend(story.heap.take_changed());
        story.deps_of(changed)
    }

    /// Puts `changes` back in the changed set, for a caller that took the set for a purpose of its own and leaves it for the caller who shows values. A table whose id is stale adds nothing, and so does everything while changes are not tracked.
    pub fn restore_changes(&mut self, changes: &Deps) {
        let story = &mut self.story;
        if !story.tracker.tracks() {
            return;
        }
        for name in &changes.globals {
            let name = story.heap.intern(name);
            story.tracker.changed(|changed| {
                changed.globals.insert(name);
            });
        }
        let tables = changes.tables.iter();
        let tables = tables.filter_map(|table| story.refs.table(&story.heap, *table));
        let tables: Vec<TableId> = tables.collect();
        story.heap.restore_changed(&tables);
    }
}

/// The text of a value that is written without the script, or `None` for a table and a function.
fn plain_text(value: &Argument) -> Option<Box<[u8]>> {
    Some(match value {
        Argument::Value(SurfaceValue::Nil) => b"nil"[..].into(),
        Argument::Value(SurfaceValue::Bool(true)) => b"true"[..].into(),
        Argument::Value(SurfaceValue::Bool(false)) => b"false"[..].into(),
        Argument::Value(SurfaceValue::Number(number)) => number_text(*number).as_bytes().into(),
        Argument::Value(SurfaceValue::String(string)) => string.clone(),
        Argument::Text(parts) => shown_text(parts).ok()?.bytes().into(),
        Argument::Value(SurfaceValue::List(_) | SurfaceValue::Map(_))
        | Argument::Table(_)
        | Argument::Function(_) => return None,
    })
}

impl Story {
    /// What a tracked call gives for a value that it returned: a reference to a scene or a label as the text that names it, and anything else as it leaves the VM.
    fn returned_ref(&mut self, value: Value) -> ValueRef {
        match self.place_text(value) {
            Some(text) => ValueRef::Scalar(Scalar::String(text)),
            None => self.refs.ref_of(&self.heap, value),
        }
    }

    /// The error of something that a caller tracks, which read `reads` before it.
    fn tracked_error(&mut self, reads: Noted, did: Did) -> TrackedError {
        let Did {
            diagnostics,
            conditions,
            draws,
            ambient_reads,
        } = did;
        TrackedError {
            reads: self.deps_of(reads),
            diagnostics,
            conditions,
            draws,
            ambient_reads,
        }
    }

    /// `noted` as a caller is told of it, where a variable that was reached through its cell is each global that the cell is, and a table is given its id.
    fn deps_of(&mut self, noted: Noted) -> Deps {
        let Noted {
            mut globals,
            tables,
            cells,
        } = noted;
        if !cells.is_empty() {
            globals.extend(self.globals_through(&cells));
        }
        let names = globals.iter().filter_map(|name| self.heap.string(*name));
        let globals = names.map(Into::into).collect();
        let tables = tables.into_iter().filter_map(|table| {
            match self.refs.ref_of(&self.heap, Value::Table(table)) {
                ValueRef::Table(table) => Some(table),
                ValueRef::Scalar(_) | ValueRef::Text(_) | ValueRef::Function(_) => None,
            }
        });
        Deps {
            globals,
            tables: tables.collect(),
        }
    }

    /// The name of each global whose variable is one of `cells`, or is bound to one of them.
    fn globals_through(&self, cells: &BTreeSet<CellId>) -> Vec<StringId> {
        let slots = self.slots().filter(|slot| {
            let own = self.globals.own_cell(*slot);
            own.is_some_and(|own| {
                let reached = referred_until(&self.heap, own, |cell| cells.contains(&cell));
                cells.contains(&reached)
            })
        });
        let names = slots.filter_map(|slot| self.globals.name(slot));
        names.collect()
    }

    /// Every slot of the globals.
    fn slots(&self) -> impl Iterator<Item = GlobalSlot> {
        let first = self.globals.slot_after(None);
        iter::successors(first, |slot| self.globals.slot_after(Some(*slot)))
    }

    /// Notes a read with `note`. A call that has read more than it may is ended.
    fn note_read(&mut self, note: impl FnOnce(&mut Noted)) {
        if !self.tracker.read(note) {
            self.end(VmAbort::Reads { limit: MOST_READS });
        }
    }

    /// Notes that the script read the global named `name`, or looked for one of that name.
    pub(crate) fn note_global(&mut self, name: StringId) {
        self.note_read(|reads| {
            reads.globals.insert(name);
        });
    }

    /// Notes that the script read the variable that `cell` leads to, through a value that refers to it. Each variable on the way there is read as well, since a declaration can bind it to another.
    pub(super) fn note_reference(&mut self, cell: CellId) {
        if !self.tracker.records() {
            return;
        }
        for cell in references(&self.heap, cell).collect::<Vec<CellId>>() {
            self.note_read(|reads| {
                reads.cells.insert(cell);
            });
        }
    }

    /// Notes that a library function is given what the variables hold that the stack's values from `base` on refer to.
    pub(super) fn note_references(&mut self, base: usize) {
        if !self.tracker.records() {
            return;
        }
        let given = self.stack.get(base..).unwrap_or_default().iter();
        let cells = given.filter_map(|value| {
            if let Value::VarPtr(cell) = value {
                Some(*cell)
            } else {
                None
            }
        });
        for cell in cells.collect::<Vec<CellId>>() {
            self.note_reference(cell);
        }
    }

    /// Notes that the script read something of `table`, unless it is a table of the library's, which never changes.
    pub(crate) fn note_table(&mut self, table: TableId) {
        if !self.tracker.records() || self.is_of_library(table) {
            return;
        }
        self.note_read(|reads| {
            reads.tables.insert(table);
        });
    }

    /// Notes that the script read what `table` holds under `key`. Under a string key the table of globals holds the global of that name, and a name that has no slot is one that only a write of the table itself, or of its metatable, tells of.
    pub(crate) fn note_entry(&mut self, table: TableId, key: Value) {
        if !self.tracker.records() {
            return;
        }
        if let Value::String(name) = key
            && self.globals.is_table(table)
        {
            self.note_global(name);
            if self.globals.slot_of(name).is_none() {
                self.note_table(table);
            }
        } else if self.heap.is_block(table) || self.heap.name_field(table, key).is_some() {
            self.note_inheritance(table);
        } else {
            self.note_table(table);
        }
    }

    /// Notes that the script read every field of `table`, or how many it has. A block of a definition has those it reads from the definition as well.
    pub(crate) fn note_fields(&mut self, table: TableId) {
        if !self.tracker.records() {
            return;
        }
        if self.heap.is_block(table) {
            self.note_inheritance(table);
        } else {
            self.note_table(table);
        }
    }

    /// Notes that the script read what `table` holds and inherits.
    pub(crate) fn note_inheritance(&mut self, table: TableId) {
        if self.tracker.records() {
            for level in self.heap.inheritance(table) {
                self.note_table(level);
            }
        }
    }

    /// Notes that the script read the metatable of `value`, where it is a table or a userdata, with what that metatable holds.
    pub(crate) fn note_metatable(&mut self, value: Value) {
        if !self.tracker.records() {
            return;
        }
        if let Value::Table(table) = value {
            self.note_table(table);
        }
        if let Some(metatable) = self.metatable(value) {
            self.note_table(metatable);
        }
    }

    /// Notes that a method call looked for the `__namecall` of `receiver`, which Luau asks of no table.
    pub(super) fn note_named_call(&mut self, receiver: Value) {
        if !matches!(receiver, Value::Table(_)) {
            self.note_metatable(receiver);
        }
    }

    /// Assigns `value` to the global in `slot`, and notes that it was assigned.
    pub(super) fn assign_global(&mut self, slot: GlobalSlot, value: Value) {
        self.globals.set(slot, value, &mut self.heap);
        self.note_assigned(slot);
        self.note_global_assigned(slot, value);
    }

    /// Notes that the global in `slot` was assigned or declared, and with it whatever else reads the variable that the global is bound to.
    pub(super) fn note_assigned(&mut self, slot: GlobalSlot) {
        if !self.tracker.tracks() {
            return;
        }
        let name = self.globals.name(slot);
        let own = self.globals.own_cell(slot);
        let reached = own.map(|cell| referred(&self.heap, cell));
        self.tracker.changed(|changed| {
            changed.globals.extend(name);
            changed.cells.extend(own);
            changed.cells.extend(reached);
        });
    }

    /// Gives the captured variable whose cell is `cell` what it held in another thread, or when a choice was raised. The story writes nothing by it, so the write summary does not hear of it. The changed set does, since a global that is bound to the variable reads another value from then on.
    pub(super) fn move_variable(&mut self, cell: CellId, value: Value) {
        self.heap.move_cell(cell, value);
        self.note_written_cell(cell);
    }

    /// Notes that the variable whose cell is `cell` holds another value, which can be a global's or one that a global is bound to.
    pub(super) fn note_written_cell(&mut self, cell: CellId) {
        self.tracker.changed(|changed| {
            changed.cells.insert(cell);
        });
    }

    /// Notes each global that holds no value as changed. What its name reads is what stands behind the table of globals, which a script has just put another metatable on.
    pub(super) fn note_unheld_globals(&mut self) {
        if !self.tracker.tracks() {
            return;
        }
        let slots = self.slots();
        let unheld = slots.filter(|slot| {
            let held = self.globals.get(*slot, &self.heap);
            held.is_none_or(Value::is_nil)
        });
        let names = unheld.filter_map(|slot| self.globals.name(slot));
        let names: Vec<StringId> = names.collect();
        self.tracker
            .changed(|changed| changed.globals.extend(names));
    }

    /// Puts each global whose variable was written through a cell in the changed set by its name: the one whose own cell it is, and each that is bound to it. The story does so before the globals go back to what a snapshot holds, since a global may have had no cell then.
    pub(super) fn settle_written_cells(&mut self) {
        let cells = self.tracker.take_changed_cells();
        if cells.is_empty() {
            return;
        }
        let names = self.globals_through(&cells);
        self.tracker
            .changed(|changed| changed.globals.extend(names));
    }

    /// Empties the changed set, for a story whose values were all replaced.
    pub(super) fn forget_changes(&mut self) {
        self.heap.take_changed();
        self.tracker.take_changed();
    }
}

#[cfg(test)]
mod tests {
    use alloc::collections::BTreeSet;
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Statement};
    use spark_program::IntrinsicOp;

    use crate::error::{SetGlobalError, TrackedCallError, TrackedTextError};
    use crate::fixture::{
        Silent, called, library, local_function, number, run, story, table_with_metatable, vm,
        vm_with,
    };
    use crate::heap::Tracking;
    use crate::literal::Literal;
    use crate::native::{Builtin, NativeContext, NativeFault, VmAbort};
    use crate::reactive::{Deps, MOST_READS, OnError, TrackedCall};
    use crate::refs::{Argument, EntryKey, FunctionId, Scalar, TableRefId, ValueRef};
    use crate::snapshot::{Placement, SnapshotKind};
    use crate::story_part::StoryPart;
    use crate::value::{SurfaceValue, Value};
    use crate::vm::{RunOptions, Status, Vm};

    /// A VM of `functions` that tracks changes, once `fill` has given the global `t` a table that holds `n` 1 and the global `score` 2.
    fn tracked(functions: &[Function]) -> Vm<Silent> {
        let fill = Function::named("fill").body(&[
            Code::str("n"),
            Code::Int(1),
            Code::MakeTable { pairs: 1 },
            Code::set("t"),
            Code::Int(2),
            Code::set("score"),
            Code::Void,
            Code::Return,
        ]);
        let mut vm = vm(&story(&[&[fill], functions].concat()));
        called(&mut vm, "fill").unwrap();
        vm.track_changes(Tracking::On);
        vm
    }

    /// The function `main` whose body returns what `code` leaves.
    fn returning(code: &[Code]) -> Function {
        Function::named("main").body(&[code, &[Code::Return]].concat())
    }

    fn call(vm: &mut Vm<Silent>, name: &str, arguments: &[Argument]) -> TrackedCall {
        vm.call_tracked(name, arguments, OnError::Stops).unwrap()
    }

    fn globals(deps: &Deps) -> BTreeSet<String> {
        let names = deps.globals.iter();
        names
            .map(|name| String::from_utf8_lossy(name).into_owned())
            .collect()
    }

    fn names(names: &[&str]) -> BTreeSet<String> {
        names.iter().map(|name| String::from(*name)).collect()
    }

    fn table_of(reference: &ValueRef) -> TableRefId {
        let ValueRef::Table(table) = reference else {
            panic!("a table leaves by its id")
        };
        *table
    }

    /// The id of the table that the global `t` holds.
    fn id_of_t(vm: &mut Vm<Silent>) -> TableRefId {
        let slot = vm.story.heap.find(b"t").unwrap();
        let slot = vm.story.globals.slot_of(slot).unwrap();
        let held = vm.story.globals.get(slot, &vm.story.heap).unwrap();
        table_of(&vm.story.refs.ref_of(&vm.story.heap, held))
    }

    #[test]
    fn a_stale_argument_is_declined_by_its_place_and_nothing_runs() {
        let mut vm = tracked(&[
            Function::named("make").body(&[Code::MakeTable { pairs: 0 }, Code::Return]),
            Function::named("drop_all").body(&[
                Code::call_std("churn", 0),
                Code::Pop,
                Code::Void,
                Code::Return,
            ]),
            Function::named("write").parameters(&["a", "b"]).body(&[
                Code::Int(9),
                Code::set("score"),
                Code::Void,
                Code::Return,
            ]),
        ]);
        let made = call(&mut vm, "make", &[]).values;
        let made = Argument::from(made[0].clone());
        call(&mut vm, "drop_all", &[]);
        vm.take_changes();
        let live = Argument::Table(id_of_t(&mut vm));
        let never = Argument::Function(FunctionId::from_bits(99).unwrap());
        let scalar = Argument::Value(SurfaceValue::Nil);

        for (arguments, index) in [
            (vec![made.clone(), scalar.clone()], 0),
            (vec![scalar, never.clone()], 1),
            (vec![live, made], 1),
        ] {
            for on_error in [OnError::Stops, OnError::Trapped] {
                assert_eq!(
                    vm.call_tracked("write", &arguments, on_error),
                    Err(TrackedCallError::StaleArgument { index })
                );
            }
        }

        assert_eq!(
            vm.text_tracked(&never),
            Err(TrackedTextError::StaleArgument)
        );
        assert_eq!(vm.global("score"), Ok(number(2.0)));
        assert_eq!(vm.take_changes(), Deps::default());
    }

    #[test]
    fn an_error_says_what_was_read_before_it_and_a_trapped_one_leaves_the_story_where_it_stood() {
        let fails = Function::named("fails").body(&[
            Code::MakeTable { pairs: 0 },
            Code::set("t"),
            Code::get("t.n"),
            Code::Pop,
            Code::Int(5),
            Code::set("score"),
            Code::str("no"),
            Code::call_std("error", 1),
            Code::Pop,
            Code::get("never"),
            Code::Return,
        ]);
        let mut packed = story(&[fails]);
        packed.scene(&[
            Statement::new(&[Code::text("One."), Code::Newline]),
            Statement::new(&[Code::text("Two."), Code::Newline]),
        ]);
        let mut vm = vm(&packed);
        vm.track_changes(Tracking::On);
        run(&mut vm);
        let stood = vm.standing();

        let trapped = vm.call_tracked("fails", &[], OnError::Trapped);

        let Err(TrackedCallError::Raised(raised)) = trapped else {
            panic!("the call raised an error: {trapped:?}")
        };
        assert_eq!(globals(&raised.reads), names(&["t"]));
        assert_eq!(raised.diagnostics, []);
        assert_eq!(vm.standing(), stood);
        assert_eq!(globals(&vm.take_changes()), names(&["score", "t"]));

        let stopped = vm.call_tracked("fails", &[], OnError::Stops);

        let Err(TrackedCallError::Raised(raised)) = stopped else {
            panic!("the call raised an error: {stopped:?}")
        };
        assert_eq!(globals(&raised.reads), names(&["t"]));
        assert_eq!(raised.diagnostics.len(), 1);
        assert_eq!(vm.standing().status, Status::Stopped);
    }

    #[test]
    fn a_trapped_call_takes_no_scene_and_an_abort_in_one_leaves_the_story_to_go_on() {
        let deep = Function::named("deep").body(&[
            Code::get("deep"),
            Code::call_std("pcall", 1),
            Code::Return,
        ]);
        let mut packed = story(&[deep]);
        packed.scene(&[Statement::new(&[Code::text("One."), Code::Newline])]);
        let mut vm = vm(&packed);
        let scene = packed_scene_name(&vm);

        assert_eq!(
            vm.call_tracked(&scene, &[], OnError::Trapped),
            Err(TrackedCallError::UnknownFunction)
        );
        let deep = vm.call_tracked("deep", &[], OnError::Trapped);
        assert!(matches!(deep, Err(TrackedCallError::Raised(_))));
        assert!(matches!(run(&mut vm), crate::vm::Stop::Beat { .. }));
    }

    /// The name of the one scene of the program.
    fn packed_scene_name(vm: &Vm<Silent>) -> String {
        let program = vm.program();
        let flow = program.flows()[0];
        let Some(spark_program::Place::Flow { symbol, .. }) =
            program.sequence(flow).map(|held| held.place())
        else {
            panic!("the program's first flow")
        };
        let name = program.symbol_name(symbol).unwrap();
        String::from_utf8_lossy(name).into_owned()
    }

    #[test]
    fn an_id_that_a_call_returned_or_read_is_good_before_the_next_run_and_names_its_table_after_a_restore()
     {
        let mut vm = tracked(&[returning(&[
            Code::get("t.n"),
            Code::Pop,
            Code::get("t"),
            Code::MakeTable { pairs: 0 },
            Code::Pack(2),
        ])]);
        let before = vm.capture(SnapshotKind::Keyframe);
        let answer = call(&mut vm, "main", &[]);
        let [kept, made] = &answer.values[..] else {
            panic!("two tables were returned")
        };
        let read = answer.reads.tables[0];
        assert_eq!(answer.reads.tables, [table_of(kept)]);
        assert_eq!(vm.entries(read).map(|entries| entries.len()), Some(1));
        assert_eq!(vm.entries(table_of(made)), Some(vec![]));
        assert!(vm.hold_ref(made));

        let n = EntryKey::String(b"n"[..].into());
        vm.set_entry(read, &n, &Literal::Number(7.0)).unwrap();
        vm.restore(before, Placement::Translated).unwrap();

        assert_eq!(id_of_t(&mut vm), read);
        let entries = vm.entries(read).unwrap();
        assert_eq!(entries[0].value, ValueRef::Scalar(Scalar::Number(1.0)));
        assert_eq!(call(&mut vm, "main", &[]).reads.tables, [read]);
        assert!(vm.hold_ref(made));
        vm.release_ref(made);
        vm.release_ref(made);
    }

    #[test]
    fn a_table_that_left_the_story_is_good_as_an_argument_by_the_id_the_changed_set_gives() {
        let mut vm = tracked(&[
            Function::named("leave").body(&[
                Code::MakeTable { pairs: 0 },
                Code::Dup,
                Code::str("n"),
                Code::Int(3),
                Code::StoreIndex,
                Code::Pop,
                Code::Void,
                Code::Return,
            ]),
            Function::named("n_of")
                .parameters(&["held"])
                .body(&[Code::get("held.n"), Code::Return]),
        ]);
        call(&mut vm, "leave", &[]);

        let [left] = vm.take_changes().tables[..] else {
            panic!("the one table that was written")
        };

        let n = EntryKey::String(b"n"[..].into());
        vm.set_entry(left, &n, &Literal::Number(4.0)).unwrap();
        let read = call(&mut vm, "n_of", &[Argument::Table(left)]);
        assert_eq!(read.values, [ValueRef::Scalar(Scalar::Number(4.0))]);
        assert_eq!(read.reads.tables, [left]);
        assert_eq!(vm.take_changes().tables, [left]);
    }

    #[test]
    fn a_global_written_through_a_closure_or_a_reference_is_changed_by_its_name() {
        let through_closure = Function::named("through_closure").statements(&[
            local_function(
                "write",
                "\0write",
                &[],
                &["score"],
                &[Code::Int(8), Code::set("score"), Code::Void, Code::Return],
            ),
            Statement::new(&[Code::get("write"), Code::call_value(0), Code::Return]),
        ]);
        let set = Function::named("set").parameters(&["held"]).body(&[
            Code::get("held"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("held"),
            Code::Void,
            Code::Return,
        ]);
        let through_reference = Function::named("through_reference").body(&[
            Code::GlobalPtr("score".into()),
            Code::call("set", 1),
            Code::Return,
        ]);
        let mut vm = tracked(&[through_closure, set, through_reference]);
        let before = vm.capture(SnapshotKind::Keyframe);

        let by_closure = call(&mut vm, "through_closure", &[]);
        assert_eq!(by_closure.reads, Deps::default());
        assert_eq!(globals(&vm.take_changes()), names(&["score"]));

        let by_reference = call(&mut vm, "through_reference", &[]);
        assert_eq!(globals(&by_reference.reads), names(&["score"]));
        assert_eq!(vm.global("score"), Ok(number(9.0)));

        vm.restore(before, Placement::Translated).unwrap();
        assert_eq!(globals(&vm.take_changes()), names(&["score"]));
        assert_eq!(vm.take_changes(), Deps::default());
    }

    #[test]
    fn a_global_that_is_bound_to_another_changes_with_it() {
        let bind = Function::named("bind").body(&[
            Code::GlobalPtr("score".into()),
            Code::global("alias"),
            Code::Void,
            Code::Return,
        ]);
        let write = |name: &str, value| {
            let body = [Code::Int(value), Code::set(name), Code::Void, Code::Return];
            Function::named(&alloc::format!("write_{name}")).body(&body)
        };
        let mut vm = tracked(&[bind, write("score", 5), write("alias", 6)]);
        called(&mut vm, "bind").unwrap();
        vm.take_changes();

        for writer in ["write_score", "write_alias"] {
            called(&mut vm, writer).unwrap();
            assert_eq!(globals(&vm.take_changes()), names(&["alias", "score"]));
        }
    }

    #[test]
    fn a_reference_to_a_bound_global_reads_the_global_and_what_it_is_bound_to() {
        let bind = Function::named("bind").body(&[
            Code::GlobalPtr("score".into()),
            Code::global("alias"),
            Code::Void,
            Code::Return,
        ]);
        let by_closure = Function::named("by_closure").statements(&[
            local_function(
                "read",
                "\0read",
                &[],
                &["alias"],
                &[Code::get("alias"), Code::Return],
            ),
            Statement::new(&[Code::get("read"), Code::call_value(0), Code::Return]),
        ]);
        let held = Function::named("held")
            .parameters(&["held"])
            .body(&[Code::get("held"), Code::Return]);
        let by_reference = Function::named("by_reference").body(&[
            Code::GlobalPtr("alias".into()),
            Code::call("held", 1),
            Code::Return,
        ]);
        let mut vm = tracked(&[bind, by_closure, held, by_reference]);
        called(&mut vm, "bind").unwrap();

        for reader in ["by_closure", "by_reference"] {
            let read = call(&mut vm, reader, &[]);
            assert_eq!(read.values, [ValueRef::Scalar(Scalar::Number(2.0))]);
            assert_eq!(globals(&read.reads), names(&["alias", "score"]));
        }
    }

    /// `asked()`: the variables `score` and `lang.current` where it is called.
    fn asked(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        for name in ["score", "lang.current"] {
            let held = context.variable(name);
            context.push(held);
        }
        Ok(2)
    }

    #[test]
    fn a_library_function_that_asks_for_a_variable_reads_what_the_variable_refers_to() {
        let mut library = library();
        library.define("asked", Builtin::new(asked));
        let given = Function::named("given")
            .parameters(&["score"])
            .body(&[Code::call_std("asked", 0), Code::Return]);
        let main = returning(&[Code::GlobalPtr("gold".into()), Code::call("given", 1)]);
        let mut vm = vm_with(&story(&[given, main]), library);
        vm.track_changes(Tracking::On);

        let read = call(&mut vm, "main", &[]).reads;

        assert_eq!(globals(&read), names(&["gold", "lang.current"]));
    }

    #[test]
    fn a_metatable_given_to_the_table_of_globals_changes_what_asked_for_the_one_it_had() {
        let give = Function::named("give").body(&[
            Code::get("_G"),
            Code::MakeTable { pairs: 0 },
            Code::call_std("setmetatable", 2),
            Code::Pop,
            Code::Void,
            Code::Return,
        ]);
        let asks = [
            vec![Code::get("_G"), Code::call_std("getmetatable", 1)],
            vec![
                Code::get("_G"),
                Code::MakeTable { pairs: 0 },
                Code::Intrinsic(IntrinsicOp::Equal),
            ],
            vec![Code::get("_G"), Code::str("unwritten"), Code::Index],
        ];
        for ask in asks {
            let mut vm = tracked(&[returning(&ask), give.clone()]);
            let read = call(&mut vm, "main", &[]).reads.tables;
            call(&mut vm, "give", &[]);
            let changed = vm.take_changes().tables;
            assert!(
                read.iter().any(|table| changed.contains(table)),
                "{ask:?}: {read:?} {changed:?}"
            );
        }
    }

    /// `made(function)`: makes a table that holds 1 under the key 1, calls the function with it, puts 2 under the key 2 and returns the table.
    fn made(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let table = context.new_table(2, 0)?;
        context.raw_set(table, Value::Number(1.0), Value::Number(1.0))?;
        context.push(context.value(0));
        context.push(Value::Table(table));
        context.call(1)?;
        context.raw_set(table, Value::Number(2.0), Value::Number(2.0))?;
        context.push(Value::Table(table));
        Ok(1)
    }

    /// `put(table)`: puts 3 under the key 1 of the table.
    fn put(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let table = context.table(0).unwrap();
        context.raw_set(table, Value::Number(1.0), Value::Number(3.0))?;
        Ok(0)
    }

    #[test]
    fn what_a_library_function_puts_in_a_table_it_makes_is_no_change_and_any_other_write_is_one() {
        let changed = |body: &[Code]| {
            let mut library = library();
            library.define("made", Builtin::new(made));
            library.define("put", Builtin::new(put));
            let given = [body, &[Code::Void, Code::Return]].concat();
            let given = Function::named("given").parameters(&["held"]).body(&given);
            let main = returning(&[Code::get("given"), Code::call_std("made", 1)]);
            let mut vm = vm_with(&story(&[given, main]), library);
            vm.track_changes(Tracking::On);
            let returned = call(&mut vm, "main", &[]).values;
            let changed = vm.take_changes().tables;
            assert!(changed.iter().all(|table| *table == table_of(&returned[0])));
            changed.len()
        };

        assert_eq!(changed(&[]), 0);
        let by_script = [
            Code::get("held"),
            Code::Int(1),
            Code::Int(5),
            Code::StoreIndex,
        ];
        assert_eq!(changed(&by_script), 1);
        let by_another_call = [Code::get("held"), Code::call_std("put", 1), Code::Pop];
        assert_eq!(changed(&by_another_call), 1);
    }

    #[test]
    fn a_snapshot_s_digest_leaves_out_what_was_read_what_changed_and_which_call_made_a_table() {
        let make = Function::named("make").body(&[
            Code::get("nothing"),
            Code::call_std("made", 1),
            Code::set("t"),
            Code::Void,
            Code::Return,
        ]);
        let nothing = Function::named("nothing").parameters(&["held"]);
        let nothing = nothing.body(&[Code::Void, Code::Return]);
        let idle = [Code::Int(1), Code::call_std("type", 1), Code::Return];
        let idle = Function::named("idle").body(&idle);
        let main = returning(&[Code::get("t.n")]);
        let digest = |tracking, library_calls| {
            let mut library = library();
            library.define("made", Builtin::new(made));
            let functions = [idle.clone(), make.clone(), nothing.clone(), main.clone()];
            let mut vm = vm_with(&story(&functions), library);
            vm.track_changes(tracking);
            for _ in 0..library_calls {
                call(&mut vm, "idle", &[]);
            }
            call(&mut vm, "make", &[]);
            call(&mut vm, "main", &[]);
            let snapshot = vm.capture(SnapshotKind::Keyframe);
            vm.snapshot_digest(snapshot).unwrap()
        };

        let plain = digest(Tracking::Off, 0);
        assert_eq!(digest(Tracking::On, 0), plain);
        assert_eq!(digest(Tracking::On, 3), plain);
    }

    #[test]
    fn writes_from_outside_are_changes_and_what_a_restore_or_a_reset_puts_in_place_is_none() {
        let mut vm = tracked(&[]);
        let before = vm.capture(SnapshotKind::Keyframe);
        let t = id_of_t(&mut vm);
        let loading = crate::vm::HostField {
            global: "t",
            within: &[],
            field: "loading",
        };

        vm.set_global("score", &number(3.0)).unwrap();
        assert_eq!(globals(&vm.take_changes()), names(&["score"]));
        vm.set_host_field(loading, &SurfaceValue::Bool(true))
            .unwrap();
        assert_eq!(vm.take_changes().tables, [t]);
        assert_eq!(
            vm.set_global("nowhere", &number(3.0)),
            Err(SetGlobalError::UnknownGlobal)
        );

        vm.restore(before, Placement::Translated).unwrap();
        assert_eq!(vm.take_changes(), Deps::default());
        vm.set_global("score", &number(3.0)).unwrap();
        let kept = vm.take_changes();
        vm.restore_changes(&kept);
        vm.reset(Some(1));
        assert_eq!(vm.take_changes(), Deps::default());

        vm.restore_changes(&kept);
        assert_eq!(vm.take_changes(), kept);
        vm.track_changes(Tracking::Off);
        vm.restore_changes(&kept);
        assert_eq!(vm.take_changes(), Deps::default());
    }

    /// `next(table, key)`: the key after the given one.
    fn next(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let table = context.table(0).unwrap();
        let entry = context.next_entry(table, context.value(1))?;
        context.push(entry.map_or(Value::Nil, |(key, _)| key));
        Ok(1)
    }

    #[test]
    fn a_walk_of_the_globals_goes_out_of_date_with_each_name_it_comes_to_and_each_that_is_new() {
        let walk = returning(&[Code::get("_G"), Code::str("t"), Code::call_std("next", 2)]);
        let add = Function::named("add").body(&[
            Code::get("_G"),
            Code::str("brand_new"),
            Code::Int(1),
            Code::StoreIndex,
            Code::Void,
            Code::Return,
        ]);
        let mut library = library();
        library.define("next", Builtin::new(next));
        let fill = [Code::Int(1), Code::set("t"), Code::Void, Code::Return];
        let fill = Function::named("fill").body(&fill);
        let mut vm = vm_with(&story(&[walk, add, fill]), library);
        called(&mut vm, "fill").unwrap();
        vm.track_changes(Tracking::On);

        let walked = call(&mut vm, "main", &[]);
        assert_eq!(walked.reads.tables.len(), 1);
        assert_eq!(globals(&walked.reads), names(&[]));

        call(&mut vm, "add", &[]);
        let changed = vm.take_changes();
        assert_eq!(globals(&changed), names(&["brand_new"]));
        assert_eq!(changed.tables, walked.reads.tables);
    }

    #[test]
    fn a_metatable_that_a_script_gives_the_table_of_globals_changes_every_name_without_a_value() {
        let answers = Function::named("give").statements(&[
            local_function(
                "asked",
                "\0asked",
                &["held", "key"],
                &[],
                &[Code::get("key"), Code::Return],
            ),
            Statement::new(&[
                Code::get("_G"),
                Code::str("__index"),
                Code::get("asked"),
                Code::MakeTable { pairs: 1 },
                Code::call_std("setmetatable", 2),
                Code::Pop,
                Code::Void,
                Code::Return,
            ]),
        ]);
        let mut vm = tracked(&[returning(&[Code::get("later")]), answers]);
        let before = call(&mut vm, "main", &[]);
        assert_eq!(globals(&before.reads), names(&["later"]));
        assert!(before.reads.tables.is_empty());

        call(&mut vm, "give", &[]);

        let changed = globals(&vm.take_changes());
        assert!(changed.contains("later") && !changed.contains("score"));
        let after = call(&mut vm, "main", &[]);
        let later = ValueRef::Scalar(Scalar::String(b"later"[..].into()));
        assert_eq!(after.values, [later]);
        assert_eq!(after.reads.tables.len(), 2);
    }

    #[test]
    fn a_table_that_a_call_read_and_dropped_is_listed_whether_or_not_the_heap_collected() {
        let reads = |between: &[Code]| {
            let read = [
                Code::MakeTable { pairs: 0 },
                Code::str("n"),
                Code::Index,
                Code::Pop,
            ];
            let code = [&read[..], between, &[Code::Void]].concat();
            let mut vm = tracked(&[returning(&code)]);
            let read = call(&mut vm, "main", &[]).reads.tables;
            assert!(read.iter().all(|table| vm.entries(*table).is_some()));
            read.len()
        };

        assert_eq!(reads(&[]), 1);
        assert_eq!(reads(&[Code::call_std("churn", 0), Code::Pop]), 1);
    }

    #[test]
    fn a_call_that_reads_more_than_the_vm_keeps_is_ended_and_no_protected_call_catches_it() {
        let read = [
            Code::MakeTable { pairs: 0 },
            Code::str("n"),
            Code::Index,
            Code::Pop,
        ];
        let reading = |tables: usize| {
            let mut body: Vec<Code> = (0..tables).flat_map(|_| read.clone()).collect();
            body.extend([Code::Void, Code::Return]);
            let guarded = [Code::get("reads"), Code::call_std("pcall", 1)];
            tracked(&[Function::named("reads").body(&body), returning(&guarded)])
        };

        let most = call(&mut reading(MOST_READS), "main", &[]);
        assert_eq!(most.reads.tables.len(), MOST_READS);

        let mut vm = reading(MOST_READS + 1);
        let Err(TrackedCallError::Raised(raised)) = vm.call_tracked("main", &[], OnError::Stops)
        else {
            panic!("the call read too much")
        };
        let said = VmAbort::Reads { limit: MOST_READS };
        assert_eq!(
            raised.diagnostics[0].message,
            alloc::string::ToString::to_string(&said)
        );

        vm.track_changes(Tracking::Off);
        assert!(vm.call_tracked("main", &[], OnError::Stops).is_ok());
    }

    #[test]
    fn a_metamethod_s_operands_and_their_metatables_are_read_and_a_write_reads_nothing() {
        let add = [Code::Int(1), Code::Return];
        let with = |code: &[Code]| {
            let mut statements = table_with_metatable(&[("__add", &["a", "b"], &add)]);
            statements.push(Statement::new(code));
            let mut vm = tracked(&[Function::named("main").statements(&statements)]);
            call(&mut vm, "main", &[]).reads.tables.len()
        };

        let sum = [
            Code::get("t"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::Return,
        ];
        let write = [
            Code::get("t"),
            Code::str("n"),
            Code::Int(1),
            Code::StoreIndex,
            Code::Void,
            Code::Return,
        ];
        assert_eq!(with(&sum), 2);
        assert_eq!(with(&write), 0);
    }

    #[test]
    fn a_text_that_runs_no_script_is_written_inside_a_line_and_a_table_s_is_not() {
        let mut packed = story(&[]);
        packed.scene(&[Statement::new(&[Code::text("One."), Code::Newline])]);
        let mut vm = vm(&packed);
        let one = RunOptions {
            steps: Some(1),
            ..RunOptions::default()
        };
        vm.run(&one);
        assert_eq!(vm.standing().status, Status::Paused);
        let part = StoryPart::Text {
            text: br"a\*b"[..].into(),
        };

        let text = |vm: &mut Vm<Silent>, value| vm.text_tracked(&value).map(|written| written.text);
        assert_eq!(
            text(&mut vm, Argument::Text(vec![part])),
            Ok(b"a*b"[..].into())
        );
        let number = Argument::Value(number(0.5));
        assert_eq!(text(&mut vm, number), Ok(b"0.5"[..].into()));
        let list = Argument::Value(SurfaceValue::List(vec![]));
        assert_eq!(text(&mut vm, list.clone()), Err(TrackedTextError::Paused));

        vm.end();
        let written = vm.text_tracked(&list).unwrap();
        assert_eq!(&*written.text, b"table: 0x00000001");
        assert_eq!(written.ambient_reads, 0);
    }
}
