//! The digest of a snapshot: a number that says whether two snapshots hold stories that no run can tell apart.
//!
//! The roots of a story's state are its globals, each a root of its own in the order of their slots, and then where the story stood with the table its globals are read through. `heap::digest` hashes what they reach. The counts hold no object, so each symbol's visits are hashed by themselves and summed.
//!
//! What a story executed last is part of its state only where nothing comes next: an instruction that is executed takes its place, and only a menu and the end of a story show it. So a story that came to one instruction by two ways holds one state there. What the running operation counted is no part of it, as it is in no snapshot.
//!
//! A digest is taken of each state a search comes to, and most of a story's state is the same in all of them. What a keyframe's globals and counts came to is kept for as long as the keyframe is, and the digest of a snapshot over it hashes again what the deltas between them changed.

use alloc::collections::BTreeMap;

use super::capture::{Captured, captured_in, each};
use super::count::KeptCounts;
use super::globals::KeptGlobals;
use super::{Story, Vm};
use crate::heap::{Digest, Digester, Digests};
use crate::host::Host;
use crate::snapshot::SnapshotId;

/// What the keyframes that a digest was asked over came to.
#[derive(Debug, Default)]
pub(super) struct KnownDigests(BTreeMap<SnapshotId, Known>);

/// What one keyframe came to.
#[derive(Debug)]
struct Known {
    /// How often the host had written a field by then. It writes one in what a snapshot holds as well, which can give a table another size.
    host_writes: u64,
    globals: Digests,
    counts: u64,
}

impl KnownDigests {
    /// Forgets what the keyframe `snapshot` came to, which is let go.
    pub(super) fn forget(&mut self, snapshot: SnapshotId) {
        self.0.remove(&snapshot);
    }
}

/// Where a story stood, with the globals as a whole.
struct Stood<'then>(&'then Captured, &'then dyn Digest);

impl Digest for Stood<'_> {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        self.0.digest(to);
        self.1.digest(to);
    }
}

impl<H: Host> Vm<H> {
    /// A digest of the story that `snapshot` holds, or `None` for a snapshot that was let go. Two snapshots of this VM with equal digests hold stories that no run can tell apart, and two whose stories differ have different ones: in where they stand, their stacks, their output, their counts, their random generator or a value, where 0 and -0 are two numbers. A story that came to one state by two ways has one digest, whichever tables and functions it made on the way and however its snapshots were taken.
    ///
    /// A field that the host wrote is left out. The digest means nothing in another VM, and is not for keeping.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Placement, RunOptions, SnapshotKind, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("route-search", "counts-the-verdicts-taken-at-each-site")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// let beginning = vm.capture(SnapshotKind::Keyframe);
    /// vm.run(&RunOptions::default());
    /// let first = vm.capture(SnapshotKind::Delta);
    /// vm.restore(beginning, Placement::Translated)?;
    /// vm.run(&RunOptions::default());
    /// let again = vm.capture(SnapshotKind::Keyframe);
    ///
    /// assert_eq!(vm.snapshot_digest(first), vm.snapshot_digest(again));
    /// assert_ne!(vm.snapshot_digest(first), vm.snapshot_digest(beginning));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn snapshot_digest(&mut self, snapshot: SnapshotId) -> Option<u64> {
        self.story.snapshot_digest(snapshot)
    }
}

impl Story {
    fn snapshot_digest(&mut self, snapshot: SnapshotId) -> Option<u64> {
        let chain = self.snapshots.chain(snapshot);
        let layers = captured_in(&self.snapshots, &chain);
        let (keyframe, whole) = (*chain.last()?, *layers.last()?);
        let host_writes = self.heap.host_writes();
        let known = self.digests.0.get(&keyframe);
        if known.is_none_or(|known| known.host_writes != host_writes) {
            let globals = KeptGlobals::then(&[&whole.globals])?;
            let then = self.heap.then(&[&whole.objects], globals.table());
            let known = Known {
                host_writes,
                globals: Digests::of(&then, &globals),
                counts: whole.counts.digest(),
            };
            self.digests.0.insert(keyframe, known);
        }
        let known = self.digests.0.get(&keyframe)?;
        let globals = KeptGlobals::then(&each(&layers, |captured| &captured.globals))?;
        let objects = each(&layers, |captured| &captured.objects);
        let then = self.heap.then(&objects, globals.table());
        let stood = Stood(*layers.first()?, &globals);
        let held = known
            .globals
            .with(&then, &globals, globals.changed(), &stood);
        let counts = each(&layers, |captured| &captured.counts);
        Some(held.wrapping_add(KeptCounts::digest_with(&counts, known.counts)))
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Packed, Statement};
    use spark_program::{Decision, Truth};

    use crate::fixture::{Silent, run, vm};
    use crate::heap::{Closure, Table, TableId};
    use crate::search::{Decisions, Verdict};
    use crate::snapshot::{Placement, SnapshotId, SnapshotKind};
    use crate::value::{SymbolRef, Value};
    use crate::vm::random::Random;
    use crate::vm::{RunOptions, Stop, Vm};

    /// How many globals the stories of these tests have.
    const GLOBALS: usize = 5;

    /// A story with the globals `g0` to `g4` that is ready to be given values.
    fn story() -> Vm<Silent> {
        let mut packed = Packed::of_scene(&[Code::text("Hi."), Code::Newline]);
        for name in ["g0", "g1", "g2", "g3", "g4"] {
            packed.declare(Statement::new(&[Code::Nil, Code::global(name)]));
        }
        vm(&packed)
    }

    fn give(vm: &mut Vm<Silent>, global: usize, value: Value) {
        let story = &mut vm.story;
        let name = story.heap.intern(alloc::format!("g{global}").as_bytes());
        let slot = story.globals.slot_of(name).unwrap();
        story.globals.set(slot, value, &mut story.heap);
    }

    fn write(vm: &mut Vm<Silent>, table: TableId, key: Value, value: Value) {
        let mut table = vm.story.heap.table_mut(table).unwrap();
        table.set(key, value).unwrap();
    }

    fn table(vm: &mut Vm<Silent>) -> TableId {
        vm.story.heap.new_table(Table::new())
    }

    fn closure(vm: &mut Vm<Silent>, holds: Value) -> Value {
        let cell = vm.story.heap.new_cell(holds);
        let closure = Closure::new(SymbolRef::new(0, 0), 0, vec![cell]);
        Value::Closure(vm.story.heap.new_closure(closure))
    }

    fn taken(vm: &mut Vm<Silent>, kind: SnapshotKind) -> (SnapshotId, u64) {
        let snapshot = vm.capture(kind);
        (snapshot, vm.snapshot_digest(snapshot).unwrap())
    }

    /// The digest of the story as it stands, which is one whichever way it is captured.
    fn digest(vm: &mut Vm<Silent>) -> u64 {
        let kinds = [SnapshotKind::Delta, SnapshotKind::Keyframe];
        let [(delta, digest), (whole, again)] = kinds.map(|kind| taken(vm, kind));
        assert_eq!(digest, again);
        vm.release_snapshot(delta);
        vm.release_snapshot(whole);
        digest
    }

    fn number(number: f64) -> Value {
        Value::Number(number)
    }

    #[test]
    fn a_value_differs_from_every_other_and_zero_from_negative_zero() {
        let mut vm = story();
        vm.capture(SnapshotKind::Keyframe);
        let text = Value::String(vm.story.heap.intern(b"1"));
        let values = [
            Value::Nil,
            Value::Bool(false),
            Value::Bool(true),
            number(0.0),
            number(-0.0),
            number(1.0),
            number(f64::NAN),
            text,
            Value::Symbol(SymbolRef::new(0, 0)),
        ];
        let digests = values.map(|value| {
            give(&mut vm, 0, value);
            digest(&mut vm)
        });

        for (index, value) in values.iter().enumerate() {
            let same = digests.iter().filter(|digest| **digest == digests[index]);
            assert_eq!(same.count(), 1, "{value:?}");
            give(&mut vm, 0, *value);
            assert_eq!(digest(&mut vm), digests[index]);
        }
    }

    #[test]
    fn a_table_is_the_same_whichever_one_it_is_and_one_that_two_hold_is_not_two() {
        let mut vm = story();
        let mut made = |shares: bool| {
            let first = table(&mut vm);
            let second = if shares { first } else { table(&mut vm) };
            give(&mut vm, 0, Value::Table(first));
            give(&mut vm, 3, Value::Table(second));
            digest(&mut vm)
        };

        let [apart, shared] = [made(false), made(true)];

        assert_eq!((made(false), made(true)), (apart, shared));
        assert_ne!(apart, shared);
    }

    #[test]
    fn what_no_root_reaches_and_what_the_host_wrote_change_nothing() {
        let mut vm = story();
        let held = table(&mut vm);
        write(&mut vm, held, number(0.5), number(1.0));
        give(&mut vm, 2, Value::Table(held));
        let (before, first) = taken(&mut vm, SnapshotKind::Keyframe);

        let garbage = table(&mut vm);
        write(&mut vm, garbage, number(1.0), number(1.0));
        assert_eq!(digest(&mut vm), first);
        let loading = Value::String(vm.story.heap.intern(b"loading"));
        let heap = &mut vm.story.heap;
        heap.set_host_field(held, loading, Value::Bool(true))
            .unwrap();
        assert_eq!(digest(&mut vm), first);
        assert_eq!(vm.snapshot_digest(before), Some(first));
        let heap = &mut vm.story.heap;
        heap.set_host_field(held, loading, Value::Nil).unwrap();
        assert_eq!(digest(&mut vm), first);

        write(&mut vm, held, number(0.5), number(2.0));
        assert_ne!(digest(&mut vm), first);
    }

    #[test]
    fn a_cleared_key_counts_and_one_that_is_an_object_by_the_object_it_is() {
        let mut vm = story();
        let mut cleared = |keys: [usize; 2]| {
            let objects = [(); 2].map(|()| table(&mut vm));
            let list = table(&mut vm);
            write(&mut vm, objects[1], number(1.0), number(1.0));
            for key in keys {
                write(&mut vm, list, Value::Table(objects[key]), number(1.0));
            }
            write(&mut vm, list, Value::Table(objects[keys[0]]), Value::Nil);
            give(&mut vm, 0, Value::Table(list));
            for (global, object) in (3..).zip(objects) {
                give(&mut vm, global, Value::Table(object));
            }
            digest(&mut vm)
        };

        let first = cleared([0, 0]);
        let second = cleared([1, 1]);
        assert_ne!(first, second);
        assert_eq!([cleared([0, 0]), cleared([1, 1])], [first, second]);
    }

    #[test]
    fn two_ways_to_one_instruction_come_to_one_state() {
        let decide = |to| Code::JumpIfFalse {
            to,
            truth: Truth::Story,
            decision: Decision::Site,
        };
        let code = [
            Code::Int(1),
            decide(5),
            Code::Int(1),
            Code::Pop,
            Code::Jump { to: 7 },
            Code::Int(2),
            Code::Pop,
            Code::Int(1),
            decide(9),
            Code::text("Hi."),
            Code::Newline,
        ];
        let mut vm = vm(&Packed::of_scene(&code));
        let options = RunOptions {
            decisions: Decisions::Pause,
            ..RunOptions::default()
        };
        let Stop::Decision { site, .. } = vm.run(&options).stop else {
            panic!("no decision");
        };
        let (fork, _) = taken(&mut vm, SnapshotKind::Keyframe);

        let digests = [true, false].map(|value| {
            vm.restore(fork, Placement::Exact).unwrap();
            vm.set_decisions(&[Verdict::Condition { site, value }]);
            let stop = vm.run(&options).stop;
            assert!(matches!(stop, Stop::Decision { site: other, .. } if other != site));
            digest(&mut vm)
        });

        assert_eq!(digests[0], digests[1]);
    }

    #[test]
    fn a_story_that_was_played_differs_in_its_counts_its_turns_and_its_draws() {
        let mut vm = story();
        let mut digests = vec![digest(&mut vm)];
        run(&mut vm);
        digests.push(digest(&mut vm));
        vm.story.random.draw();
        digests.push(digest(&mut vm));
        vm.story.counts.begin_turn();
        digests.push(digest(&mut vm));
        vm.story.visit(vm.story.beginning.unwrap().symbol);
        digests.push(digest(&mut vm));

        let count = digests.len();
        digests.sort_unstable();
        digests.dedup();
        assert_eq!(digests.len(), count);
    }

    #[test]
    fn what_a_keyframe_came_to_goes_with_it() {
        let mut vm = story();
        let (whole, _) = taken(&mut vm, SnapshotKind::Keyframe);
        let (delta, digest) = taken(&mut vm, SnapshotKind::Delta);
        assert_eq!(vm.story.digests.0.len(), 1);
        vm.release_snapshot(whole);
        assert_eq!(vm.snapshot_digest(whole), Some(digest));

        vm.release_snapshot(delta);

        assert!(vm.story.digests.0.is_empty());
        assert_eq!(vm.snapshot_digest(delta), None);
    }

    /// One change that [`change`] makes, by numbers that pick what it is made to.
    type Change = [usize; 4];

    /// The objects of a story that [`change`] writes, in the order they were made.
    #[derive(Default)]
    struct Made {
        tables: Vec<TableId>,
        functions: Vec<Value>,
    }

    /// Changes the story of `vm` in one way that `change` picks, the same way in every VM whose changes were the same so far.
    fn change(vm: &mut Vm<Silent>, made: &mut Made, change: Change) {
        let [what, first, second, value] = change;
        let any = |made: &Made| -> Value {
            let functions = &made.functions;
            match value % 4 {
                0 if !functions.is_empty() => functions[second % functions.len()],
                1 | 2 if !made.tables.is_empty() => {
                    Value::Table(made.tables[second % made.tables.len()])
                }
                _ => number((value % 3) as f64),
            }
        };
        let held = any(made);
        let at = made.tables.get(first % made.tables.len().max(1)).copied();
        match (what % 8, at) {
            (0, _) | (_, None) => {
                let table = table(vm);
                made.tables.push(table);
                give(vm, first % GLOBALS, Value::Table(table));
            }
            (1, _) => {
                let function = closure(vm, held);
                made.functions.push(function);
                give(vm, first % GLOBALS, function);
            }
            (2, _) => give(vm, first % GLOBALS, held),
            (3 | 4, Some(table)) => write(vm, table, number((second % 4) as f64), held),
            (5, Some(table)) if !held.is_nil() => write(vm, table, held, number(1.0)),
            (6, Some(table)) if !held.is_nil() => write(vm, table, held, Value::Nil),
            (_, Some(table)) => {
                if let Some(Value::Closure(function)) = made.functions.last().copied() {
                    let cell = vm.story.heap.closure(function).unwrap().captures()[0];
                    vm.story.heap.set_cell(cell, held);
                }
                let mut table = vm.story.heap.table_mut(table).unwrap();
                table.set_metatable(made.tables.get(second % made.tables.len()).copied());
            }
        }
    }

    #[test]
    fn a_digest_found_from_a_state_near_it_is_the_one_that_the_whole_state_gives() {
        for seed in 0..40 {
            let mut random = Random::new(seed);
            let mut pick = || random.draw() as usize / 7;
            let mut vm = story();
            let mut other = story();
            let (mut made, mut made_there) = (Made::default(), Made::default());
            let mut digests = Vec::new();
            for step in 0..60 {
                let changed = [pick(), pick(), pick(), pick()];
                change(&mut vm, &mut made, changed);
                for _ in 0..step % 3 {
                    table(&mut other);
                }
                change(&mut other, &mut made_there, changed);
                let kind = if step % 16 == 0 {
                    SnapshotKind::Keyframe
                } else {
                    SnapshotKind::Delta
                };
                let (snapshot, near) = taken(&mut vm, kind);
                let (_, whole) = taken(&mut other, SnapshotKind::Keyframe);
                assert_eq!(near, whole, "seed {seed}, step {step}");
                digests.push((snapshot, near));
            }
            for (snapshot, digest) in digests.iter().rev().step_by(7) {
                vm.restore(*snapshot, Placement::Exact).unwrap();
                assert_eq!(taken(&mut vm, SnapshotKind::Delta).1, *digest);
                assert_eq!(vm.snapshot_digest(*snapshot), Some(*digest));
            }
        }
    }
}
