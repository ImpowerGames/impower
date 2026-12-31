//! What a story writes while its writes are tracked.
//!
//! The heap lists the tables and the captured variables that were written, and the globals and the counts list their own, each only while tracking is on, so a story that is not tracked pays nothing for it. A [`Writes`] holds what those lists do not: how many calls the story had made and what its random generator was when the summary began. The cell of a global that a closure captured is the global's, so a write to it is one of the global, whichever way it was written.
//!
//! Going back to a snapshot is no write. What was written before it stays in the summary, and what it changes is not added: [`Story::settle_writes`] takes over what the lists hold before the story goes back, since the slot of a global that was made since is gone afterwards.

use alloc::boxed::Box;
use alloc::collections::BTreeSet;
use core::mem;

use super::{Story, Vm};
use crate::heap::{CellId, Tracking};
use crate::host::Host;
use crate::refs::ValueRef;
use crate::search::WriteSummary;
use crate::value::Value;

/// What a story wrote since its summary began, as far as it is known by now.
#[derive(Debug)]
pub(super) struct Writes {
    globals: BTreeSet<Box<[u8]>>,
    captures: BTreeSet<CellId>,
    /// How many calls the story had made when the summary began.
    calls: u64,
    /// The seed and the last draw of the random generator when the summary began, or when the story last went back.
    random: (i64, u32),
    /// Whether the generator changed before the story last went back.
    drew: bool,
}

impl<H: Host> Vm<H> {
    /// Begins or stops tracking what the story writes. Beginning while it is tracked changes nothing, and stopping drops what was written. A reset stops it as well.
    pub fn track_writes(&mut self, tracking: Tracking) {
        self.story.track_writes(tracking);
    }

    /// What the story did since tracking began or this was last called, in runs and in calls alike, and begins again with nothing. It is nothing while writes are not tracked. A field that the host wrote is no write of the story's, and neither is what going back to a snapshot changed.
    ///
    /// The id of each table is good until the script next runs, as every id that an operation returns is.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::heap::Tracking;
    /// use spark_vm::{RunOptions, Vm, VmOptions, WriteSummary};
    ///
    /// let program = spark_corpus::program("write-tracking", "summarizes-nothing-while-tracking-is-off")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// vm.track_writes(Tracking::On);
    /// vm.run(&RunOptions::default());
    /// vm.run(&RunOptions::default());
    /// let summary = vm.take_write_summary();
    /// assert_eq!(summary.globals, [Box::from(&b"gold"[..])]);
    /// assert_eq!((summary.tables.len(), summary.visits.len()), (1, 2));
    /// assert!(summary.random);
    /// assert_eq!(vm.take_write_summary(), WriteSummary::default());
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn take_write_summary(&mut self) -> WriteSummary {
        self.story.take_write_summary()
    }
}

impl Story {
    pub(super) fn track_writes(&mut self, tracking: Tracking) {
        if tracking == Tracking::On && self.writes.is_some() {
            return;
        }
        self.heap.track_writes(tracking);
        self.globals.track_writes(tracking);
        self.counts.track_visits(tracking);
        self.writes = match tracking {
            Tracking::On => Some(self.nothing_written()),
            Tracking::Off => None,
        };
    }

    /// What a summary that begins now holds.
    const fn nothing_written(&self) -> Writes {
        Writes {
            globals: BTreeSet::new(),
            captures: BTreeSet::new(),
            calls: self.calls,
            random: self.random.state(),
            drew: false,
        }
    }

    /// Takes over what the globals and the heap list as written, where writes are tracked. It is called before the story goes back to a snapshot, and before a summary is given.
    pub(super) fn settle_writes(&mut self) {
        let Some(writes) = &mut self.writes else {
            return;
        };
        let heap = &mut self.heap;
        let mut cells = heap.take_written_cells();
        let mut slots = self.globals.take_written();
        slots.extend(self.globals.take_own(&mut cells));
        writes.captures.append(&mut cells);
        let names = slots.iter().filter_map(|slot| self.globals.name(*slot));
        let names = names.filter_map(|name| heap.string(name));
        writes.globals.extend(names.map(Box::from));
        writes.drew |= writes.random != self.random.state();
    }

    /// Notes that the story went back to a snapshot, whose random generator is no change of the story's.
    pub(super) const fn note_gone_back(&mut self) {
        let random = self.random.state();
        if let Some(writes) = &mut self.writes {
            writes.random = random;
        }
    }

    fn take_write_summary(&mut self) -> WriteSummary {
        self.settle_writes();
        let begun = self.nothing_written();
        let Some(writes) = &mut self.writes else {
            return WriteSummary::default();
        };
        let taken = mem::replace(writes, begun);
        let tables = self.heap.take_written().tables.into_iter();
        let tables = tables.filter_map(|table| {
            let table = self.refs.ref_of(&self.heap, Value::Table(table));
            match table {
                ValueRef::Table(table) => Some(table),
                ValueRef::Scalar(_) | ValueRef::Text(_) | ValueRef::Function(_) => None,
            }
        });
        WriteSummary {
            globals: taken.globals.into_iter().collect(),
            tables: tables.collect(),
            captures: u32::try_from(taken.captures.len()).unwrap_or(u32::MAX),
            visits: self.counts.take_visited(),
            calls: self.calls.saturating_sub(taken.calls),
            random: taken.drew,
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Statement};
    use spark_program::IntrinsicOp;

    use crate::fixture::{Silent, called, local_function, run, vm};
    use crate::heap::Tracking;
    use crate::search::WriteSummary;
    use crate::snapshot::{Placement, SnapshotKind};
    use crate::value::Value;
    use crate::vm::Vm;

    /// A function that adds 1 to the variable `name`.
    fn raising(name: &str) -> [Code; 4] {
        [
            Code::get(name),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set(name),
        ]
    }

    fn function(name: &str, code: &[Code]) -> Function {
        Function::named(name).body(&[code, &[Code::Void, Code::Return]].concat())
    }

    /// A VM over `functions` that tracks its writes, with the globals `gold` and `bag`, which holds a table.
    fn tracked(functions: &[Function]) -> Vm<Silent> {
        let mut packed = Packed::new();
        for function in functions {
            packed.function(function.clone());
        }
        packed.declare(Statement::new(&[Code::Int(0), Code::global("gold")]));
        let bag = [Code::MakeTable { pairs: 0 }, Code::global("bag")];
        packed.declare(Statement::new(&bag));
        let mut vm = vm(&packed);
        vm.track_writes(Tracking::On);
        vm
    }

    /// The names of the globals that `summary` lists.
    fn globals(summary: &WriteSummary) -> Vec<&[u8]> {
        summary.globals.iter().map(|name| &**name).collect()
    }

    #[test]
    fn a_field_the_host_wrote_is_in_no_summary() {
        let fill = [
            Code::get("bag"),
            Code::str("own"),
            Code::Int(1),
            Code::StoreIndex,
        ];
        let mut vm = tracked(&[function("fill", &fill)]);
        let story = &mut vm.story;
        let name = story.heap.find(b"bag").unwrap();
        let slot = story.globals.slot_of(name).unwrap();
        let Some(Value::Table(bag)) = story.globals.get(slot, &story.heap) else {
            panic!("no table");
        };
        let loading = Value::String(story.heap.intern(b"loading"));

        story
            .heap
            .set_host_field(bag, loading, Value::Bool(true))
            .unwrap();
        assert_eq!(vm.take_write_summary(), WriteSummary::default());

        called(&mut vm, "fill").unwrap();
        assert_eq!(vm.take_write_summary().tables.len(), 1);
    }

    #[test]
    fn a_global_written_through_a_closure_is_a_global_and_a_captured_local_is_a_capture() {
        let make = Function::named("make").statements(&[
            Statement::new(&[Code::Int(0), Code::local("own")]),
            local_function(
                "add",
                "\0add",
                &[],
                &["own", "gold"],
                &[
                    &raising("own")[..],
                    &raising("own"),
                    &raising("gold"),
                    &[Code::Void, Code::Return],
                ]
                .concat(),
            ),
            Statement::new(&[
                Code::get("add"),
                Code::global("add"),
                Code::Void,
                Code::Return,
            ]),
        ]);
        let up = [Code::get("add"), Code::call_value(0), Code::Pop];
        let mut vm = tracked(&[make, function("up", &up)]);
        called(&mut vm, "make").unwrap();
        assert_eq!(globals(&vm.take_write_summary()), [b"add"]);

        called(&mut vm, "up").unwrap();

        let summary = vm.take_write_summary();
        assert_eq!(globals(&summary), [b"gold"]);
        assert_eq!((summary.captures, summary.calls), (1, 1));
        assert_eq!(vm.take_write_summary(), WriteSummary::default());
    }

    #[test]
    fn a_write_of_a_global_that_is_bound_to_a_variable_is_one_of_the_variable() {
        let binds = |name: &str, global: &str| [Code::var_ptr(name), Code::global(global)];
        let make = Function::named("make").statements(&[
            Statement::new(&[Code::Int(0), Code::local("own")]),
            Statement::new(&binds("own", "local")),
            Statement::new(&binds("gold", "other")),
            Statement::new(&[Code::Void, Code::Return]),
        ]);
        let guards = [
            Code::get("_G"),
            Code::MakeTable { pairs: 0 },
            Code::call_std("setmetatable", 2),
            Code::Pop,
        ];
        let gives = |name: &str| [Code::Int(5), Code::set(name)];
        let mut vm = tracked(&[
            make,
            function("local", &gives("local")),
            function("other", &gives("other")),
            function("guard", &guards),
        ]);
        called(&mut vm, "make").unwrap();
        vm.take_write_summary();

        for _ in 0..2 {
            called(&mut vm, "local").unwrap();
            let summary = vm.take_write_summary();
            assert_eq!((globals(&summary), summary.captures), ([].into(), 1));
            called(&mut vm, "other").unwrap();
            let summary = vm.take_write_summary();
            assert_eq!(
                (globals(&summary), summary.captures),
                ([&b"gold"[..]].into(), 0)
            );
            called(&mut vm, "guard").unwrap();
            vm.take_write_summary();
        }
    }

    #[test]
    fn an_operator_that_does_what_a_library_function_does_is_a_call_and_a_sign_is_none() {
        let two = [Code::Int(2), Code::Int(3)];
        let of = |operator| [&two[..], &[Code::Intrinsic(operator), Code::Pop]].concat();
        let least = function("least", &of(IntrinsicOp::Min));
        let mut vm = tracked(&[least, function("sum", &of(IntrinsicOp::Add))]);

        called(&mut vm, "least").unwrap();
        assert_eq!(vm.take_write_summary().calls, 1);
        called(&mut vm, "sum").unwrap();
        assert_eq!(vm.take_write_summary().calls, 0);
    }

    #[test]
    fn a_fork_writes_no_variable_that_its_thread_captured() {
        let forks = [Code::Thread { to: 2 }, Code::Done, Code::Done];
        let mut packed = Packed::new();
        packed.scene(&[
            Statement::new(&[Code::Int(1), Code::local("own")]),
            local_function(
                "read",
                "\0read",
                &[],
                &["own"],
                &[Code::get("own"), Code::Return],
            ),
            Statement::new(&forks),
        ]);
        let mut vm = vm(&packed);
        vm.track_writes(Tracking::On);

        run(&mut vm);

        assert_eq!(vm.take_write_summary().captures, 0);
    }

    #[test]
    fn going_back_adds_no_write_and_takes_none_away() {
        let draws = [Code::call_std("draw", 0), Code::Pop];
        let mut vm = tracked(&[
            function("up", &raising("gold")),
            function(
                "new",
                &[
                    Code::get("_G"),
                    Code::str("late"),
                    Code::Int(1),
                    Code::StoreIndex,
                ],
            ),
            function("draws", &draws),
        ]);
        let before = vm.capture(SnapshotKind::Keyframe);
        called(&mut vm, "new").unwrap();
        called(&mut vm, "draws").unwrap();
        let after = vm.capture(SnapshotKind::Delta);

        vm.restore(before, Placement::Exact).unwrap();
        let summary = vm.take_write_summary();
        assert_eq!(globals(&summary), [b"late"]);
        assert!(summary.random);

        vm.restore(after, Placement::Exact).unwrap();
        assert_eq!(vm.take_write_summary(), WriteSummary::default());
        called(&mut vm, "up").unwrap();
        assert_eq!(globals(&vm.take_write_summary()), [b"gold"]);
    }

    #[test]
    fn beginning_again_keeps_the_summary_and_stopping_or_a_reset_drops_it() {
        let mut vm = tracked(&[function("up", &raising("gold"))]);
        called(&mut vm, "up").unwrap();
        vm.track_writes(Tracking::On);
        assert_eq!(globals(&vm.take_write_summary()), [b"gold"]);

        called(&mut vm, "up").unwrap();
        vm.track_writes(Tracking::Off);
        assert_eq!(vm.take_write_summary(), WriteSummary::default());
        vm.track_writes(Tracking::On);
        assert_eq!(vm.take_write_summary(), WriteSummary::default());

        vm.reset(Some(1));
        called(&mut vm, "up").unwrap();
        assert_eq!(vm.take_write_summary(), WriteSummary::default());
    }
}
