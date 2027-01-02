//! The digest of a snapshot: a number that says whether two snapshots hold stories that no run can tell apart.
//!
//! The roots of a story's state are its globals, each a root of its own in the order of their slots, and then where the story stood with the table its globals are read through. `heap::digest` hashes what they reach. The counts hold no object, so each symbol's visits are hashed by themselves and summed.
//!
//! What a story executed last is part of its state only where nothing comes next: an instruction that is executed takes its place, and only a menu and the end of a story show it. So a story that came to one instruction by two ways holds one state there. What the running operation counted is no part of it, as it is in no snapshot.
//!
//! A digest is taken of each state a search comes to, and most of a story's state is the same in all of them. What a keyframe's globals and counts came to is kept for as long as the keyframe is, and the digest of a snapshot over it hashes again what the deltas between them changed.

use alloc::collections::BTreeMap;
use alloc::vec::Vec;
use core::iter;

use super::capture::{Captured, captured_in, each};
use super::count::KeptCounts;
use super::globals::{GlobalsThen, KeptGlobals};
use super::library::LibraryTables;
use super::{Story, Vm};
use crate::heap::{Asked, Digest, Digester, Digests, TableId, TextId};
use crate::host::Host;
use crate::snapshot::SnapshotId;

/// The number that the table of globals goes by in a digest.
const GLOBALS: u64 = 0;

/// The number that the metatable goes by which the table of globals begins with.
const METATABLE: u64 = 1;

/// The number that the mark of a cleared property goes by.
const CLEARED: u64 = 2;

/// The number that the first table of the library goes by.
const LIBRARY: u64 = 3;

/// What the keyframes that a digest was asked over came to.
#[derive(Debug, Default)]
pub(super) struct KnownDigests {
    keyframes: BTreeMap<SnapshotId, Known>,
    texts: Option<ProgramTexts>,
}

/// The story texts of a program, which the story holds for as long as it plays it.
#[derive(Debug)]
struct ProgramTexts {
    /// The program's id.
    program: u32,
    /// The texts, in the order of their ids.
    texts: Vec<TextId>,
}

/// What one keyframe came to.
#[derive(Debug)]
struct Known {
    /// How often the host had written a field by then. It writes one in what a snapshot holds as well, which can give a table another size.
    host_writes: u64,
    /// The metatable that the table of globals begins with, where it had it. Once a script gives the table another, the first is a table like any other, and every root that refers to it is another one.
    metatable: Option<TableId>,
    globals: Digests,
    counts: u64,
}

impl KnownDigests {
    /// Forgets what the keyframe `snapshot` came to, which is let go.
    pub(super) fn forget(&mut self, snapshot: SnapshotId) {
        self.keyframes.remove(&snapshot);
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
        self.find_program_texts();
        let chain = self.snapshots.chain(snapshot);
        let layers = captured_in(&self.snapshots, &chain);
        let (keyframe, whole) = (*chain.last()?, *layers.last()?);
        let host_writes = self.heap.host_writes();
        let known = self.digests.keyframes.get(&keyframe);
        if known.is_none_or(|known| known.host_writes != host_writes) {
            let known = self.known_of(whole, host_writes)?;
            self.digests.keyframes.insert(keyframe, known);
        }
        let known = self.digests.keyframes.get(&keyframe)?;
        let globals = KeptGlobals::then(&each(&layers, |captured| &captured.globals))?;
        let asked = self.asked_for(&layers, &globals);
        let objects = each(&layers, |captured| &captured.objects);
        let then = self.heap.then(&objects, self.asked(&asked));
        let stood = Stood(*layers.first()?, &globals);
        let named = asked.iter().find(|(_, number)| *number == METATABLE);
        let has_same =
            known.metatable.is_none() || known.metatable == named.map(|(table, _)| *table);
        let held = if has_same {
            let changed = globals.changed();
            known.globals.with(&then, &globals, changed, &stood)
        } else {
            Digests::default().with(&then, &globals, iter::empty(), &stood)
        };
        let counts = each(&layers, |captured| &captured.counts);
        Some(held.wrapping_add(KeptCounts::digest_with(&counts, known.counts)))
    }

    /// What the keyframe that captured `whole` comes to.
    fn known_of(&self, whole: &Captured, host_writes: u64) -> Option<Known> {
        let globals = KeptGlobals::then(&[&whole.globals])?;
        let asked = self.asked_for(&[whole], &globals);
        let then = self.heap.then(&[&whole.objects], self.asked(&asked));
        let metatable = asked.iter().find(|(_, number)| *number == METATABLE);
        Some(Known {
            host_writes,
            metatable: metatable.map(|(table, _)| *table),
            globals: Digests::of(&then, &globals),
            counts: whole.counts.digest(),
        })
    }

    /// What a script could ask the story for, of which `tables` are the tables.
    fn asked<'story>(&'story self, tables: &'story [(TableId, u64)]) -> Asked<'story> {
        let texts = self.digests.texts.as_ref();
        Asked {
            tables,
            texts: texts.map_or(&[], |held| &held.texts),
        }
    }

    /// Lists the story texts of the program, where they are not listed yet.
    fn find_program_texts(&mut self) {
        let program = self.program.id();
        let held = self.digests.texts.as_ref();
        if held.is_none_or(|held| held.program != program) {
            let mut texts: Vec<TextId> = self.texts.iter().copied().flatten().collect();
            texts.sort_unstable();
            self.digests.texts = Some(ProgramTexts { program, texts });
        }
    }

    /// The tables that a script could ask the story for at the time of the newest of `layers`, which `globals` are the globals of, each with the number it goes by: the table of globals, the metatable that table begins with for as long as it has it, the mark of a cleared property, and those of the library.
    fn asked_for(&self, layers: &[&Captured], globals: &GlobalsThen<'_>) -> Vec<(TableId, u64)> {
        let table = globals.table();
        let metatable = table.filter(|_| !globals.has_given_metatable());
        let metatable = metatable.and_then(|table| {
            let objects = each(layers, |captured| &captured.objects);
            self.heap.metatable_then(&objects, table)
        });
        let first = [
            table.map(|table| (table, GLOBALS)),
            metatable.map(|table| (table, METATABLE)),
            self.definitions.cleared().map(|table| (table, CLEARED)),
        ];
        let library = self.library_tables.iter().flat_map(LibraryTables::all);
        let first = first.into_iter().flatten();
        first.chain(library.zip(LIBRARY..)).collect()
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Statement};
    use spark_program::{Decision, Truth};

    use crate::fixture::{Silent, draw, library, run, vm, vm_with};
    use crate::heap::{BlockPlace, CellId, Closure, Notes, Role, StringId, Table, TableId};
    use crate::native::Builtin;
    use crate::search::{Decisions, Verdict};
    use crate::snapshot::{Placement, SnapshotId, SnapshotKind};
    use crate::value::{SymbolRef, Value};
    use crate::vm::link::GlobalSlot;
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
        assert_eq!(vm.story.digests.keyframes.len(), 1);
        vm.release_snapshot(whole);
        assert_eq!(vm.snapshot_digest(whole), Some(digest));

        vm.release_snapshot(delta);

        assert!(vm.story.digests.keyframes.is_empty());
        assert_eq!(vm.snapshot_digest(delta), None);
    }

    #[test]
    fn a_table_a_script_can_ask_for_is_that_table_and_no_copy_of_it() {
        let mut library = library();
        for name in ["math.floor", "string.len"] {
            library.define(name, Builtin::new(draw));
        }
        let mut packed = Packed::of_scene(&[Code::text("Hi."), Code::Newline]);
        packed.declare(Statement::new(&[Code::Nil, Code::global("g0")]));
        let mut vm = vm_with(&packed, library);
        vm.capture(SnapshotKind::Keyframe);
        let globals = vm.story.globals_table();
        let math = vm.story.heap.intern(b"math");
        let math = vm.story.library_value(math);
        let asked = [
            Value::Table(vm.story.heap.table(globals).unwrap().metatable().unwrap()),
            math,
            Value::Table(vm.story.string_metatable().unwrap()),
        ];

        for asked in asked {
            give(&mut vm, 0, asked);
            let itself = digest(&mut vm);
            let Value::Table(table) = asked else {
                panic!("{asked:?}");
            };
            let copy = vm.story.heap.table(table).unwrap().clone();
            let copy = vm.story.heap.new_table(copy);
            give(&mut vm, 0, Value::Table(copy));
            assert_ne!(digest(&mut vm), itself);
            give(&mut vm, 0, asked);
            assert_eq!(digest(&mut vm), itself);
        }
    }

    #[test]
    fn a_story_text_of_the_program_is_told_from_one_that_shows_the_same() {
        let text = Code::StoryText(b"Hi."[..].into());
        let mut packed = Packed::of_scene(&[text, Code::global("g0"), Code::Done]);
        packed.declare(Statement::new(&[Code::Nil, Code::global("g0")]));
        let mut vm = vm(&packed);
        run(&mut vm);
        let first = slot(&mut vm, 0);
        let held = vm.story.globals.get(first, &vm.story.heap).unwrap();
        let Value::Text(text) = held else {
            panic!("{held:?}");
        };
        let itself = digest(&mut vm);

        let mut same = || {
            let parts = vm.story.heap.text(text).unwrap().to_vec();
            let copy = vm.story.heap.new_text(parts);
            give(&mut vm, 0, Value::Text(copy));
            digest(&mut vm)
        };

        let copied = same();
        assert_ne!(copied, itself);
        assert_eq!(same(), copied);
    }

    #[test]
    fn a_cleared_key_that_is_the_table_of_globals_is_told_from_one_that_is_gone() {
        let mut vm = story();
        let globals = vm.story.globals_table();
        let cleared = |vm: &mut Vm<Silent>, key: TableId| {
            let roomy = Table::with_capacity(0, 4).unwrap();
            let list = vm.story.heap.new_table(roomy);
            write(vm, list, Value::Table(key), number(1.0));
            write(vm, list, Value::Table(key), Value::Nil);
            write(vm, list, number(0.5), number(2.0));
            give(vm, 0, Value::Table(list));
            digest(vm)
        };

        let of_globals = cleared(&mut vm, globals);
        let gone = table(&mut vm);
        assert_ne!(cleared(&mut vm, gone), of_globals);
        assert_eq!(cleared(&mut vm, globals), of_globals);
    }

    #[test]
    fn a_field_the_host_wrote_in_the_table_of_globals_changes_nothing() {
        let mut vm = story();
        let globals = vm.story.globals_table();
        give(&mut vm, 0, Value::Table(globals));
        let before = digest(&mut vm);
        let loading = Value::String(vm.story.heap.intern(b"loading"));
        let heap = &mut vm.story.heap;

        heap.set_host_field(globals, loading, Value::Bool(true))
            .unwrap();

        assert_eq!(digest(&mut vm), before);
        write(&mut vm, globals, number(1.0), number(1.0));
        assert_ne!(digest(&mut vm), before);
    }

    #[test]
    fn a_metatable_that_the_globals_no_longer_have_is_a_table_like_any_other() {
        let mut vm = story();
        let globals = vm.story.globals_table();
        let first = vm.story.heap.table(globals).unwrap().metatable().unwrap();
        give(&mut vm, 0, Value::Table(first));
        vm.capture(SnapshotKind::Keyframe);
        let asked = digest(&mut vm);
        let empty = table(&mut vm);
        vm.story
            .heap
            .table_mut(globals)
            .unwrap()
            .set_metatable(Some(empty));
        vm.story.globals.note_metatable();

        let held = digest(&mut vm);
        assert_ne!(held, asked);
        let copy = vm.story.heap.table(first).unwrap().clone();
        let copy = vm.story.heap.new_table(copy);
        give(&mut vm, 0, Value::Table(copy));
        assert_eq!(digest(&mut vm), held);
    }

    /// The slot of the global numbered `global`.
    fn slot(vm: &mut Vm<Silent>, global: usize) -> GlobalSlot {
        let name = vm.story.heap.intern(alloc::format!("g{global}").as_bytes());
        vm.story.globals.slot_of(name).unwrap()
    }

    /// A function that captured `cell`.
    fn over(vm: &mut Vm<Silent>, cell: CellId) -> Value {
        let closure = Closure::new(SymbolRef::new(0, 0), 0, vec![cell]);
        Value::Closure(vm.story.heap.new_closure(closure))
    }

    #[test]
    fn a_global_is_what_it_holds_however_it_was_given_that_and_whatever_captured_it_once() {
        let mut vm = story();
        vm.capture(SnapshotKind::Keyframe);
        give(&mut vm, 1, number(1.0));
        let plain = digest(&mut vm);

        let first = slot(&mut vm, 1);
        let story = &mut vm.story;
        let own = story.globals.cell(first, &mut story.heap).unwrap();
        assert_eq!(digest(&mut vm), plain);
        give(&mut vm, 1, number(2.0));
        vm.story.heap.set_cell(own, number(1.0));
        assert_eq!(digest(&mut vm), plain);

        let holding = over(&mut vm, own);
        give(&mut vm, 0, holding);
        let captured = digest(&mut vm);
        let apart = closure(&mut vm, number(1.0));
        give(&mut vm, 0, apart);
        assert_ne!(digest(&mut vm), captured);
        vm.story.heap.set_cell(own, number(3.0));
        give(&mut vm, 0, holding);
        assert_ne!(digest(&mut vm), captured);
    }

    #[test]
    fn a_global_that_only_a_closure_assigned_is_as_one_that_was_assigned() {
        let mut digests = Vec::new();
        for by_name in [false, true] {
            let mut packed = Packed::of_scene(&[Code::get("late"), Code::Pop]);
            packed.function(Function::named("read").body(&[Code::get("late"), Code::Return]));
            let mut vm = vm(&packed);
            let name = vm.story.heap.intern(b"late");
            let slot = vm.story.globals.slot_of(name).unwrap();
            let story = &mut vm.story;
            let own = story.globals.cell(slot, &mut story.heap).unwrap();
            let unassigned = digest(&mut vm);
            if by_name {
                vm.story.globals.set(slot, number(1.0), &mut vm.story.heap);
            } else {
                vm.story.heap.set_cell(own, number(1.0));
            }
            let assigned = digest(&mut vm);
            assert_ne!(assigned, unassigned);
            vm.story.globals.set(slot, Value::Nil, &mut vm.story.heap);
            assert_ne!(digest(&mut vm), unassigned);
            digests.push(assigned);
        }
        assert_eq!(digests[0], digests[1]);
    }

    #[test]
    fn a_local_that_was_captured_is_told_from_one_that_was_not_by_who_shares_it_alone() {
        let mut vm = story();
        let [x, f] = [&b"x"[..], b"f"].map(|name| vm.story.heap.intern(name));
        vm.story.frames.declare(x, 0, number(1.0));
        vm.story.frames.declare(f, 0, Value::Nil);
        let plain = digest(&mut vm);
        let cell = vm.story.heap.new_cell(number(1.0));

        vm.story.frames.capture(0, cell);
        assert_eq!(digest(&mut vm), plain);

        let shared = over(&mut vm, cell);
        vm.story.frames.set_at(1, shared);
        let together = digest(&mut vm);
        let apart = closure(&mut vm, number(1.0));
        vm.story.frames.set_at(1, apart);
        assert_ne!(digest(&mut vm), together);
        vm.story.frames.declare(x, 0, number(1.0));
        let without = digest(&mut vm);
        vm.story.frames.set_at(1, shared);
        assert_eq!(digest(&mut vm), without);

        vm.story.frames.capture(0, cell);
        give(&mut vm, 2, shared);
        let through_a_global = digest(&mut vm);
        give(&mut vm, 2, apart);
        assert_ne!(digest(&mut vm), through_a_global);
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
        match (what % 11, at) {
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
            (9, _) => {
                let slot = slot(vm, first % GLOBALS);
                let variable = vm.story.heap.new_cell(held);
                let shares = over(vm, variable);
                made.functions.push(shares);
                let bound = Value::VarPtr(variable);
                vm.story.globals.declare(slot, bound, &mut vm.story.heap);
                give(vm, second % GLOBALS, shares);
            }
            (10, _) => {
                let slot = slot(vm, first % GLOBALS);
                vm.story.globals.declare(slot, held, &mut vm.story.heap);
            }
            (8, _) => {
                let slot = slot(vm, second % GLOBALS);
                let story = &mut vm.story;
                let own = story.globals.cell(slot, &mut story.heap).unwrap();
                let function = over(vm, own);
                made.functions.push(function);
                give(vm, first % GLOBALS, function);
            }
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
    fn what_is_noted_of_a_table_and_which_definitions_wait_are_part_of_the_state() {
        let mut vm = story();
        let [held, holder] = [(); 2].map(|()| table(&mut vm));
        let metatable = table(&mut vm);
        let name = vm.story.heap.intern(b"axe");
        let mut own = vm.story.heap.table_mut(held).unwrap();
        own.set_metatable(Some(metatable));
        drop(own);
        give(&mut vm, 0, Value::Table(held));
        give(&mut vm, 1, Value::Table(holder));
        vm.capture(SnapshotKind::Keyframe);
        let mut digests = vec![digest(&mut vm)];
        vm.story.heap.table_mut(held).unwrap().notes_mut();
        assert_eq!(digest(&mut vm), digests[0]);

        let changes: [fn(&mut Notes, TableId, StringId); 8] = [
            |notes, _, _| notes.written = true,
            |notes, _, name| notes.cleared.push(Value::String(name)),
            |notes, _, name| notes.copies = Some(vec![Value::String(name)]),
            |notes, _, name| notes.order = Some(vec![Value::String(name)]),
            |notes, table, _| notes.children.push(table),
            |notes, table, name| notes.waiting.push((name, table)),
            |notes, holder, name| {
                let field = Value::String(name);
                notes.role = Some(Role::Block(BlockPlace { holder, field }));
            },
            |notes, changes, _| notes.role = Some(Role::Changed { changes }),
        ];
        for change in changes {
            let mut own = vm.story.heap.table_mut(metatable).unwrap();
            change(own.notes_mut(), holder, name);
            drop(own);
            digests.push(digest(&mut vm));
        }

        let count = digests.len();
        digests.sort_unstable();
        digests.dedup();
        assert_eq!(digests.len(), count);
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
