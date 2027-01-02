//! The VM over code that no compiler wrote: programs of the corpus with a bit changed, and programs packed from arbitrary instructions. Each is refused when a VM is made of it, or runs until it ends, raises an error, reaches the limit its run was given or spends what its host allows it, and none makes the VM panic.
//!
//! A declaration and a call from outside take no limit, so the host of these tests counts the progress calls it hears and gives up after a fixed number, which unwinds out of the VM with a payload of its own. Any other unwinding is a panic of the VM's, and fails the test.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;
use core::cell::Cell;
use core::panic::AssertUnwindSafe;
use std::panic::{catch_unwind, resume_unwind};
use std::thread;

use proptest::collection::vec;
use proptest::prelude::{ProptestConfig, Strategy, any, proptest};

use spark_corpus::{
    Area, Body, BodyKind, ChoiceMark, Code, Function, LineMark, Packed, Scene, Statement, Write,
    areas, program,
};
use spark_program::{
    Address, CallResult, CalleePlace, CaptureForm, CountForm, Decision, DivertArguments,
    IntrinsicOp, Keep, LeaveTo, NativeForm, Program, ReceiverPlace, Truth,
};
use spark_vm::heap::Tracking;
use spark_vm::native::{Builtin, Library, NativeContext, NativeFault, Protected, ScriptError};
use spark_vm::refs::Argument;
use spark_vm::value::{SurfaceValue, Value};
use spark_vm::{
    Beats, Break, CallError, ChooseError, Console, Decisions, Diagnostic, History, Host, LineEnd,
    Literal, LogLevel, OnError, Placement, RunOptions, SetVariableError, SnapshotId, SnapshotKind,
    Standing, StartTarget, Status, Stop, TrackedCallError, TunnelAtBase, VariableScope, Verdict,
    Vm, VmOptions, Watch, WatchCheck, WriteSummary,
};

/// How many progress calls a host hears before it gives up, each one 1,024 instructions.
const PATIENCE: u32 = 96;

/// How many instructions a run of these tests may execute, and how many one instruction may execute in callbacks.
const STEPS: u64 = 300;

/// How many runs a story is given before the test leaves it.
const RUNS: usize = 12;

/// How many bits of each program of the corpus are changed, one at a time.
const SAMPLES: usize = 6;

/// What the host unwinds with when it has heard as many progress calls as it waits for.
struct GaveUp;

/// A host that gives up on a VM that goes on running.
struct Impatient {
    left: u32,
}

impl Impatient {
    const fn new() -> Self {
        Self { left: PATIENCE }
    }
}

impl Host for Impatient {
    fn log(
        &mut self,
        _level: LogLevel,
        _text: &str,
        _at: Option<Address>,
        _warned_before: &[Diagnostic],
    ) {
    }

    fn unix_time(&mut self) -> f64 {
        0.0
    }

    fn clock(&mut self) -> f64 {
        0.0
    }

    fn local_offset(&mut self, _unix_time: f64) -> i32 {
        0
    }

    fn toggle_console(&mut self, _console: Console) {}

    fn progress(&mut self, _at: Option<Address>) {
        match self.left.checked_sub(1) {
            Some(left) => self.left = left,
            None => resume_unwind(Box::new(GaveUp)),
        }
    }
}

/// Runs `play`, and says whether it finished: `false` when the host gave up on it. A panic of any other kind goes on.
fn finishes(play: impl FnOnce()) -> bool {
    match catch_unwind(AssertUnwindSafe(play)) {
        Ok(()) => true,
        Err(payload) if payload.is::<GaveUp>() => false,
        Err(payload) => resume_unwind(payload),
    }
}

fn protect(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Some(arguments) = context.arguments().checked_sub(1) else {
        return Err(context.error("missing argument #1"));
    };
    let returned = match context.call_protected(arguments)? {
        Protected::Returned(returned) => returned,
        Protected::Raised => 1,
    };
    context.insert(0, Value::Bool(true));
    Ok(returned + 1)
}

/// Calls its first argument with those after the second, which handles the error it raises.
fn handle(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Some(arguments) = context.arguments().checked_sub(2) else {
        return Err(context.error("missing argument #2"));
    };
    let (function, handler) = (context.value(0), context.value(1));
    context.set(0, handler);
    context.set(1, function);
    let returned = match context.call_handled(arguments, handler)? {
        Protected::Returned(returned) => returned,
        Protected::Raised => 1,
    };
    Ok(returned + 1)
}

/// Calls its first argument, and goes on whether or not it raised an error.
fn ignore(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    context.push(context.value(0));
    let _ = context.call(0);
    context.push(context.value(0));
    let returned = context.call(0).unwrap_or(0);
    Ok(returned)
}

fn raise(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let raised = context.value(0);
    Err(match context.bytes(raised) {
        Some(bytes) => context.error(String::from_utf8_lossy(bytes)),
        None => NativeFault::ScriptError(ScriptError::value(raised)),
    })
}

fn give_metatable(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Some(table) = context.table(0) else {
        return Err(context.error("table expected"));
    };
    context.set_metatable(table, context.table(1))?;
    context.truncate(1);
    Ok(1)
}

fn metatable_of(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let metatable = context.metatable(context.value(0));
    context.push(metatable.map_or(Value::Nil, Value::Table));
    Ok(1)
}

fn proxy(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let metatable = context.new_table(0, 0)?;
    context.push(Value::Table(metatable));
    let proxy = context.new_userdata(Some(metatable));
    context.push(proxy);
    Ok(1)
}

fn thrice(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut returned = 0;
    for _ in 0..3 {
        context.push(context.value(0));
        context.push(context.value(1));
        returned = context.call(1)?;
    }
    Ok(returned)
}

fn every(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    Ok(context.arguments())
}

fn write_raw(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if let Some(table) = context.table(0) {
        context.raw_set(table, context.value(1), context.value(2))?;
        let read = context.raw_get(table, context.value(1));
        context.push(read);
    }
    Ok(1)
}

fn freeze(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if let Some(table) = context.table(0) {
        context.freeze(table);
    }
    Ok(context.arguments().min(1))
}

fn iterate(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let step = context.function("every").unwrap_or(Value::Nil);
    let state = [context.value(0), context.value(1)];
    let iterator = context.new_iterator(step, &state);
    context.push(iterator.unwrap_or(Value::Nil));
    Ok(1)
}

fn overreach(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    context.set(40, Value::Nil);
    context.truncate(40);
    let _ = context.pop();
    context.call(context.slots())
}

/// Shows its first argument where it is a table, and ends the line as the number of its arguments says.
fn show(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if let Some(table) = context.table(0) {
        context.show(table)?;
    }
    match context.arguments() {
        0 | 1 => context.end_line(LineEnd::Written),
        2 => context.end_line(LineEnd::Offered),
        3 => context.end_line(LineEnd::Extended),
        _ => {}
    }
    Ok(0)
}

fn hold(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let text = context.story_text(&[context.value(0), context.value(1)])?;
    context.push(text);
    context.show_tag(context.value(0))?;
    context.end_line(LineEnd::Held);
    Ok(1)
}

fn join(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if !context.join_line() {
        context.warn(b"no line to join")?;
    }
    if let Some(table) = context.table(0) {
        let copy = context.copy_table(table)?;
        context.push(Value::Table(copy));
        return Ok(1);
    }
    context.push(Value::Nil);
    Ok(1)
}

/// The library functions a packed program of these tests calls by name.
const LIBRARY: [&str; 18] = [
    "pcall",
    "xpcall",
    "ignore",
    "error",
    "setmetatable",
    "getmetatable",
    "newproxy",
    "thrice",
    "every",
    "rawset",
    "freeze",
    "iterate",
    "overreach",
    "display",
    "hold",
    "join",
    "math.floor",
    "string.len",
];

fn library() -> Arc<Library> {
    let functions = [
        Builtin::new(protect),
        Builtin::new(handle),
        Builtin::new(ignore),
        Builtin::new(raise),
        Builtin::new(give_metatable),
        Builtin::new(metatable_of),
        Builtin::new(proxy),
        Builtin::new(thrice),
        Builtin::new(every),
        Builtin::new(write_raw),
        Builtin::new(freeze),
        Builtin::new(iterate),
        Builtin::new(overreach),
        Builtin::new(show).uncounted(),
        Builtin::new(hold),
        Builtin::new(join),
        Builtin::new(every).taking(1),
        Builtin::new(every).taking(1),
    ];
    let mut library = Library::new();
    for (name, function) in LIBRARY.iter().zip(functions) {
        library.define(name, function);
    }
    Arc::new(library)
}

/// The limits every run of these tests is given.
fn limits() -> RunOptions<'static> {
    let mut options = RunOptions::default();
    options.steps = Some(STEPS);
    options.callback_steps = Some(STEPS);
    options.record_beat_addresses = true;
    options
}

fn assert_placed(diagnostics: &[Diagnostic]) {
    for raised in diagnostics {
        assert!(raised.address.is_some(), "{raised:?} names no instruction");
    }
}

/// Calls each function with `given` as a trapped call that says what it read, which leaves the story where it stood whether or not it raises an error, and reads what each table it names holds. The tables that were written are then put back in the changed set, and taken from it again.
fn call_tracked(vm: &mut Vm<Impatient>, given: &[SurfaceValue]) {
    let given: Vec<Argument> = given.iter().cloned().map(Argument::Value).collect();
    vm.track_changes(Tracking::On);
    for name in FUNCTIONS {
        let stood = vm.standing();
        let reads = match vm.call_tracked(name, &given, OnError::Trapped) {
            Ok(called) => called.reads,
            Err(TrackedCallError::Raised(raised)) => raised.reads,
            Err(
                TrackedCallError::UnknownFunction
                | TrackedCallError::Paused
                | TrackedCallError::StaleArgument { .. },
            ) => continue,
        };
        let now = vm.standing();
        assert_eq!((now.at, now.status), (stood.at, stood.status));
        assert_eq!(now.call_depth, stood.call_depth);
        for table in reads.tables {
            assert!(vm.entries(table).is_some(), "a table that a call read");
        }
    }
    let changed = vm.take_changes();
    vm.restore_changes(&changed);
    assert_eq!(vm.take_changes().tables.len(), changed.tables.len());
    vm.track_changes(Tracking::Off);
}

/// Calls a function while `vm` shows a menu, and then takes the choice at `index` of the menu, counted round, or leaves the story stopped where the call raised an error.
fn call_and_choose(vm: &mut Vm<Impatient>, index: usize) {
    let shown = vm.run(&limits()).stop;
    let Stop::Choices { menu } = &shown else {
        panic!("{shown:?}");
    };
    let choices = menu.choices.len();
    assert_eq!(
        vm.choose(choices),
        Err(ChooseError::NoSuchChoice { choices })
    );
    match vm.call(FUNCTIONS[index % FUNCTIONS.len()], &[]) {
        Err(CallError::Raised { .. }) => {
            assert_eq!(vm.standing().status, Status::Stopped);
            assert_eq!(vm.choose(0), Err(ChooseError::NoMenu));
        }
        Ok(_) | Err(CallError::UnknownFunction | CallError::Paused) => {
            assert_eq!(vm.standing().status, Status::Choosing);
            assert_eq!(vm.choose(index % choices), Ok(()));
            assert_eq!(vm.standing().status, Status::Ready);
        }
    }
}

/// Has `vm` search from where it stands, pausing at each decision and staying within a scene, with a verdict on every decision it pauses at and on every menu, and holds the digest of each state it comes to to being one however the state is captured. It then goes back to where the search began.
fn search(vm: &mut Vm<Impatient>, seed: usize) {
    let before = vm.capture(SnapshotKind::Keyframe);
    vm.track_writes(Tracking::On);
    let mut options = limits();
    options.history = History::Skip;
    options.beats = Beats::Pass;
    options.decisions = Decisions::Pause;
    options.within = [None, Some("start"), Some("nowhere")][seed % 3];
    for run in seed..seed + RUNS {
        let ran = vm.run(&options);
        assert_placed(&ran.diagnostics);
        assert!(ran.steps <= STEPS * 2 + 1, "{} steps", ran.steps);
        match ran.stop {
            Stop::Decision { site, .. } => {
                assert_eq!(ran.standing.status, Status::Paused);
                let value = run % 2 == 0;
                vm.extend_decisions(&[Verdict::Condition { site, value }]);
            }
            Stop::Choices { menu } => {
                let choice = menu.choices[run % menu.choices.len()].address;
                let site = menu.site;
                vm.set_decisions(&[Verdict::Choice { site, choice }]);
                assert!(matches!(vm.run(&options).stop, Stop::Chose { .. }));
                assert_eq!(vm.decision_cursors().taken, 1);
            }
            Stop::Left { .. } => options.within = None,
            Stop::Ended { .. } => break,
            Stop::Chose { .. } | Stop::StepLimit | Stop::DepthLimit | Stop::Breakpoint => {}
            Stop::Beat { beat } => panic!("{beat:?}"),
        }
        let kinds = [SnapshotKind::Delta, SnapshotKind::Keyframe];
        let taken = kinds.map(|kind| vm.capture(kind));
        let digests = taken.map(|snapshot| vm.snapshot_digest(snapshot));
        assert!(digests[0].is_some());
        assert_eq!(digests[0], digests[1]);
        vm.release_snapshot(taken[run % 2]);
        vm.take_write_summary();
        assert_eq!(vm.take_write_summary(), WriteSummary::default());
    }
    vm.set_decisions(&[]);
    vm.track_writes(Tracking::Off);
    assert_eq!(vm.restore(before, Placement::Exact), Ok(()));
}

/// Assigns `assigned` to each variable of the newest frames of every thread of `vm` and watches each of those and every global. The answer is how many it watches.
fn watch_everything(vm: &mut Vm<Impatient>, assigned: f64) -> usize {
    let mut watches = Vec::new();
    for thread in vm.threads() {
        let frames = vm.frames(thread.id).unwrap();
        for (frame, called) in frames.iter().enumerate().rev().take(3) {
            let scope = VariableScope::Frame {
                thread: thread.id,
                frame,
            };
            for local in vm.variables(scope).unwrap() {
                let Ok(name) = String::from_utf8(local.name.into()) else {
                    continue;
                };
                let value = Literal::Number(assigned);
                let set = vm.set_variable(scope, &name, &value);
                assert!(matches!(
                    set,
                    Ok(()) | Err(SetVariableError::BoundElsewhere)
                ));
                watches.push(Watch {
                    scope: Some(called.scope.clone()),
                    name,
                });
            }
        }
    }
    for global in vm.variables(VariableScope::Globals).unwrap() {
        let name = String::from_utf8_lossy(&global.name).into_owned();
        watches.push(Watch { scope: None, name });
    }
    let watched = watches.len();
    vm.set_watches(watches);
    watched
}

/// Runs `vm` from where it stands as a debugger does, one instruction at a time and then to a breakpoint, watching every variable it comes to, and reads and assigns the variables of every frame of every thread at each stop. A run that lists what it executes does what a plain one does, where neither reads what the story does not hold, as the number a table is written by. The story then goes back to where it began.
fn debug(vm: &mut Vm<Impatient>) {
    let before = vm.capture(SnapshotKind::Keyframe);
    let plain = vm.run(&limits());
    assert_eq!(vm.restore(before, Placement::Exact), Ok(()));
    let mut options = limits();
    options.record_executed = true;
    let listed = vm.run(&options);
    if plain.ambient_reads == 0 {
        assert_eq!((&listed.stop, listed.steps), (&plain.stop, plain.steps));
        assert_eq!(listed.diagnostics, plain.diagnostics);
    }
    assert!(listed.executed.len() as u64 <= listed.steps);
    let starts = &listed.instruction_starts;
    assert_eq!(starts.executed.len(), starts.diagnostics.len());
    for places in [&starts.executed, &starts.diagnostics] {
        assert!(places.is_sorted());
    }
    assert_eq!(vm.restore(before, Placement::Exact), Ok(()));

    let breakpoints: Vec<Address> = listed.executed.iter().rev().take(3).copied().collect();
    for run in 0..RUNS {
        let watched = watch_everything(vm, run as f64);
        options.watches = WatchCheck::Check;
        options.steps = Some(if run % 2 == 0 { 1 } else { STEPS });
        options.breakpoints = if run % 2 == 0 { &[] } else { &breakpoints };
        let ran = vm.run(&options);
        for hit in &ran.breaks {
            match hit {
                Break::Address(address) => assert!(breakpoints.contains(address)),
                Break::Write { watch } => assert!(*watch < watched),
            }
        }
        match ran.stop {
            Stop::Breakpoint => assert!(!ran.breaks.is_empty()),
            Stop::StepLimit | Stop::DepthLimit => assert!(ran.breaks.is_empty()),
            Stop::Ended { .. } => break,
            Stop::Beat { .. }
            | Stop::Choices { .. }
            | Stop::Chose { .. }
            | Stop::Decision { .. }
            | Stop::Left { .. } => {}
        }
    }
    vm.set_watches(Vec::new());
    assert_eq!(vm.restore(before, Placement::Exact), Ok(()));
}

/// Searches from where `vm` stands, and then runs it until its story ends or it has had its runs, within the limits, taking a choice of each menu it shows, and checks what each run says of itself. It then goes back to where each run began. The answer is how many menus it showed.
fn run_out(vm: &mut Vm<Impatient>) -> u32 {
    let mut menus = 0;
    let mut taken = Vec::new();
    let started = vm.stack().len();
    search(vm, started);
    debug(vm);
    for run in 0..RUNS {
        let kind = [SnapshotKind::Keyframe, SnapshotKind::Delta][run.min(1)];
        taken.push((vm.capture(kind), vm.standing()));
        let ran = vm.run(&limits());
        assert!(ran.steps <= STEPS * 2 + 1, "{} steps", ran.steps);
        assert_placed(&ran.diagnostics);
        for address in &ran.beat_addresses {
            assert!(vm.program().location_of(*address).is_some());
        }
        for address in vm.stack() {
            assert!(vm.program().location_of(address).is_some());
        }
        assert_eq!(ran.standing, vm.standing());
        match ran.stop {
            Stop::Ended { .. } => {
                assert_eq!(ran.standing.status, Status::Stopped);
                break;
            }
            Stop::Choices { menu } => {
                assert_eq!(ran.standing.status, Status::Choosing);
                for choice in &menu.choices {
                    assert!(vm.program().location_of(choice.address).is_some());
                }
                menus += 1;
                call_and_choose(vm, run);
            }
            Stop::Beat { .. }
            | Stop::Chose { .. }
            | Stop::StepLimit
            | Stop::DepthLimit
            | Stop::Breakpoint
            | Stop::Decision { .. }
            | Stop::Left { .. } => {}
        }
    }
    go_back(vm, &taken);
    menus
}

/// Takes the story back to each of `taken`, the last first, where it has to stand as it stood when that one was taken, and runs it on from there. It then goes back to each record of its history, and releases what it took.
fn go_back(vm: &mut Vm<Impatient>, taken: &[(SnapshotId, Standing)]) {
    for (snapshot, stood) in taken.iter().rev() {
        assert_eq!(vm.restore(*snapshot, Placement::Exact), Ok(()));
        let untouched = false;
        assert_eq!(
            vm.standing(),
            Standing {
                untouched,
                ..*stood
            }
        );
        vm.run(&limits());
        let beat = vm.capture_beat(SnapshotKind::Keyframe);
        assert!(vm.snapshots_size(&[beat, *snapshot]).is_some());
        vm.release_snapshot(beat);
    }
    for record in vm.history().iter().rev() {
        assert_eq!(vm.restore(record.snapshot, Placement::Translated), Ok(()));
    }
    for (snapshot, _) in taken {
        vm.release_snapshot(*snapshot);
    }
}

/// Numbers that look arbitrary and are the same in every run.
struct Numbers(u64);

impl Numbers {
    /// A number below `bound`.
    fn below(&mut self, bound: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        usize::try_from(self.0 >> 33).unwrap() % bound
    }
}

#[test]
fn no_program_of_the_corpus_with_a_bit_changed_makes_the_vm_panic() {
    let areas = areas().unwrap();
    let threads = thread::available_parallelism().map_or(1, usize::from);
    let share = areas.len().div_ceil(threads);
    let played = thread::scope(|scope| {
        let workers: Vec<_> = (1..)
            .zip(areas.chunks(share))
            .map(|(first, areas)| {
                scope.spawn(move || {
                    let library = library();
                    let mut numbers = Numbers(first);
                    let mut played = 0_usize;
                    for area in areas {
                        for name in Area::read(area).unwrap().case_names() {
                            let bytes = program(area, name).unwrap();
                            for _ in 0..SAMPLES {
                                let mut changed = bytes.clone();
                                changed[numbers.below(bytes.len())] ^= 1 << numbers.below(8);
                                let Ok(program) = Program::from_bytes(&changed) else {
                                    continue;
                                };
                                let (program, library) = (Arc::new(program), Arc::clone(&library));
                                finishes(|| {
                                    let options = VmOptions::default();
                                    let made = Vm::new(program, library, Impatient::new(), options);
                                    if let Ok((mut vm, declared)) = made {
                                        for raised in &declared.diagnostics {
                                            assert!(raised.diagnostic.address.is_some());
                                        }
                                        run_out(&mut vm);
                                        played += 1;
                                    }
                                });
                            }
                        }
                    }
                    played
                })
            })
            .collect();
        let played = workers.into_iter().map(|worker| worker.join().unwrap());
        played.sum::<usize>()
    });

    assert!(played > 600, "only {played} changed programs were played");
}

const NAMES: [&str; 12] = [
    "a",
    "b",
    "c",
    "t",
    "f0",
    "f1",
    "f2",
    "_G",
    "math",
    "math.floor",
    "t.x",
    "__varargs$",
];

const STRINGS: [&str; 18] = [
    "__index",
    "__newindex",
    "__call",
    "__add",
    "__eq",
    "__lt",
    "__le",
    "__concat",
    "__len",
    "__unm",
    "__namecall",
    "__tostring",
    "text",
    "x",
    "",
    "10",
    "0x10",
    "floor",
];

const SYMBOLS: [&str; 11] = [
    "f0",
    "f1",
    "f2",
    "start",
    "start.in",
    "side",
    "side.in",
    "start.mark",
    "side.mark",
    "\0g0",
    "\0g1",
];

const FUNCTIONS: [&str; 3] = ["f0", "f1", "f2"];

/// The scenes and the branches of a program, beside the one it begins in, each with the label its first statement is where it has one.
const FLOWS: [(&str, Option<&str>); 3] = [
    ("start.in", None),
    ("side", Some("side.mark")),
    ("side.in", None),
];

const NATIVES: [&str; 4] = ["math.floor", "string.len", "every", "thrice"];

const NUMBERS: [f64; 10] = [
    0.0,
    -0.0,
    1.0,
    -1.0,
    0.5,
    2.0,
    9_007_199_254_740_992.0,
    f64::INFINITY,
    f64::NEG_INFINITY,
    f64::NAN,
];

const WRITES: [Write; 5] = [
    Write::Assign,
    Write::Local,
    Write::Global,
    Write::Varargs,
    Write::Every,
];

const OPERATORS: [IntrinsicOp; 26] = [
    IntrinsicOp::Add,
    IntrinsicOp::Subtract,
    IntrinsicOp::Multiply,
    IntrinsicOp::Divide,
    IntrinsicOp::FloorDivide,
    IntrinsicOp::Modulo,
    IntrinsicOp::Power,
    IntrinsicOp::Negate,
    IntrinsicOp::Equal,
    IntrinsicOp::NotEqual,
    IntrinsicOp::Less,
    IntrinsicOp::LessOrEqual,
    IntrinsicOp::Greater,
    IntrinsicOp::GreaterOrEqual,
    IntrinsicOp::Concat,
    IntrinsicOp::Length,
    IntrinsicOp::Not,
    IntrinsicOp::And,
    IntrinsicOp::Or,
    IntrinsicOp::Truthy,
    IntrinsicOp::Min,
    IntrinsicOp::Max,
    IntrinsicOp::Floor,
    IntrinsicOp::Ceiling,
    IntrinsicOp::Int,
    IntrinsicOp::Float,
];

const TEXTS: [&str; 9] = [
    "",
    " ",
    "\n",
    "a",
    " a \\* b\n",
    "\n \nb",
    "c\n\t\n ",
    "\\",
    "\u{e9}\n",
];

const TAGS: [&str; 2] = [r#"{"name":"b"}"#, r#"{"name":"b","closes":true}"#];

const DIRECTIVES: [&str; 3] = [
    r#"{"kind":"load","assets":["a"],"clauses":{"after":1}}"#,
    r#"{"kind":"text","assets":[],"clauses":{},"inline":true}"#,
    r#"{"kind":"text","assets":[],"clauses":{},"text":[{"kind":"text","text":"a "}],"inline":true}"#,
];

/// What one instruction is drawn from: which instruction, and two numbers its operands are taken from.
type Draw = (u8, u32, u32);

fn pick<T: Copy>(from: &[T], number: u32) -> T {
    from[number as usize % from.len()]
}

/// The instruction that `draw` makes at the place `at` of a statement of `length` instructions and `blocks` blocks.
fn instruction(draw: Draw, at: u32, length: u32, blocks: u32) -> Code {
    let to = (draw.1 ^ at) % (length + 1);
    match draw.0 % 88 {
        kind @ 80.. => choice_instruction(kind, draw.1, draw.2, to),
        kind @ 64.. => divert_instruction(kind, draw.1, draw.2, to),
        kind @ 0..30 => value_instruction(kind, draw.1, draw.2, to),
        kind @ 30..44 => flow_instruction(kind, draw.1, draw.2, to, blocks),
        kind => output_instruction(kind, draw.1),
    }
}

/// An instruction that goes to a flow or a label, comes back from one, forks the thread, counts a visit or reads a count, or ends the story.
fn divert_instruction(kind: u8, a: u32, b: u32, to: u32) -> Code {
    let name = pick(&SYMBOLS, a).to_owned();
    let arguments = pick(&[DivertArguments::Omitted, DivertArguments::Written], b);
    match kind {
        64 | 65 => Code::JumpSym { name, arguments },
        66 => Code::JumpVar(pick(&NAMES, a).into()),
        67..=69 => Code::Tunnel { name, arguments },
        70 => Code::TunnelVar(pick(&NAMES, a).into()),
        71 | 72 => Code::TunnelReturn,
        73..=75 => Code::Thread { to },
        76 => Code::Visit(name),
        77 => Code::GetCount(name),
        78 => {
            let forms = [CountForm::Visits, CountForm::TurnsSince, CountForm::Visited];
            Code::CountOf(pick(&forms, a))
        }
        _ => Code::End,
    }
}

/// An instruction that raises a choice, stops for those that were raised, or says which arm an alternator is at.
fn choice_instruction(kind: u8, a: u32, b: u32, to: u32) -> Code {
    let name = pick(&SYMBOLS, a).to_owned();
    let forms: [&[ChoiceMark]; 8] = [
        &[],
        &[],
        &[],
        &[ChoiceMark::Fallback],
        &[ChoiceMark::Start],
        &[ChoiceMark::ChoiceOnly, ChoiceMark::Start],
        &[ChoiceMark::Once],
        &[
            ChoiceMark::ChoiceOnly,
            ChoiceMark::Fallback,
            ChoiceMark::Once,
        ],
    ];
    match kind {
        80..=83 => Code::Choice {
            to,
            form: pick(&forms, b).to_vec(),
        },
        84 | 85 => Code::DoneForChoices,
        86 => Code::VisitIndex(name),
        _ => Code::ShuffleIndex(name),
    }
}

/// An instruction that writes to the line the story is writing.
fn output_instruction(kind: u8, a: u32) -> Code {
    let form = pick(&[CaptureForm::String, CaptureForm::StoryText], a);
    let directive = || pick(&DIRECTIVES, a).to_owned();
    match kind {
        44..=46 => Code::text(pick(&TEXTS, a)),
        47 | 48 => Code::Newline,
        49..=51 => Code::Out,
        52 => Code::BeginTag,
        53 => Code::EndTag,
        54 => Code::Tag(pick(&TEXTS, a).into()),
        55 | 56 => Code::BeginString,
        57 | 58 => Code::EndString(form),
        59 => Code::Run(LineMark::Tag(pick(&TAGS, a).into())),
        60 => Code::Run(match a % 2 {
            0 => LineMark::Directive(directive()),
            _ => LineMark::Raw(pick(&TEXTS, a >> 1).into()),
        }),
        61 => Code::Run(LineMark::DirectiveOpen(directive())),
        62 => Code::Run(LineMark::DirectiveClose),
        _ => Code::Run(match a % 2 {
            0 => LineMark::ValueOpen,
            _ => LineMark::ValueClose,
        }),
    }
}

/// An instruction that pushes a value, reads or writes a variable or a table, or computes.
fn value_instruction(kind: u8, a: u32, b: u32, to: u32) -> Code {
    let count = (b % 4) as u16;
    match kind {
        0 => Code::Nil,
        1 => Code::Void,
        2 => Code::True,
        3 => Code::False,
        4 => Code::Int(pick(&[0, 1, -1, 2, 3, i32::MAX, i32::MIN], a)),
        5 => Code::Num(pick(&NUMBERS, a)),
        6 => Code::str(pick(&STRINGS, a)),
        7 => Code::StoryText(pick(&STRINGS, a).into()),
        8 => Code::sym(pick(&SYMBOLS, a)),
        9 => Code::var_ptr(pick(&NAMES, a)),
        10 => Code::GlobalPtr(pick(&NAMES, a).into()),
        11 => Code::MakeTable { pairs: a % 4 },
        12 => Code::MakeTableSpread { pairs: a % 4 },
        13 => Code::MakeClosure {
            captures: a % 3,
            arity: count,
        },
        14 => Code::Dup,
        15 => Code::Pop,
        16 => Code::Pack(a % 4),
        17 => Code::Unpack(if a.is_multiple_of(64) {
            u32::MAX
        } else {
            a % 4
        }),
        18 => Code::DeclareValue(a % 3),
        19 => Code::GuardValue { to, values: count },
        20 => Code::Index,
        21 => Code::StoreIndex,
        22 | 23 => Code::get(pick(&NAMES, a)),
        24 | 25 => Code::SetVar {
            name: pick(&NAMES, a).into(),
            write: pick(&WRITES, b),
        },
        26 => Code::BeginScope,
        27 => Code::EndScope,
        _ => Code::Intrinsic(pick(&OPERATORS, a)),
    }
}

/// An instruction that calls, jumps, returns, enters or leaves a block or stops, or one of two arbitrary words.
fn flow_instruction(kind: u8, a: u32, b: u32, to: u32, blocks: u32) -> Code {
    let count = (b % 4) as u16;
    let either = a.is_multiple_of(2);
    let decision = pick(&[Decision::None, Decision::Site], b);
    let forms = [
        NativeForm::Fixed,
        NativeForm::Call,
        NativeForm::ReceiverLast,
    ];
    match kind {
        30 => Code::Native {
            name: pick(&NATIVES, a).into(),
            arguments: count,
            form: pick(&forms, b >> 2),
        },
        31 | 32 => Code::CallStd {
            name: pick(&LIBRARY, a).into(),
            arity: count,
            result: pick(&[CallResult::Push, CallResult::Discard], b >> 2),
        },
        33 => Code::Jump { to },
        34 => Code::JumpIfFalse {
            to,
            truth: if either { Truth::Luau } else { Truth::Story },
            decision,
        },
        35 => Code::JumpIfKeep {
            to,
            keep: if either { Keep::And } else { Keep::Or },
            decision,
        },
        36 => Code::call(pick(&FUNCTIONS, a), count),
        37 => Code::CallVar {
            name: pick(&NAMES, a).into(),
            arguments: count,
        },
        38 => Code::CallValue {
            arguments: count,
            callee: pick(
                &[CalleePlace::BelowArguments, CalleePlace::AboveArguments],
                a,
            ),
        },
        39 => Code::CallMethod {
            name: pick(&STRINGS, a).into(),
            arguments: count,
            receiver: pick(&[ReceiverPlace::First, ReceiverPlace::Last], a),
        },
        40 => Code::Return,
        41 if blocks > 0 => Code::EnterBlock(a % blocks),
        42 => Code::Leave(pick(&[LeaveTo::Break, LeaveTo::Continue], a)),
        _ if a.is_multiple_of(16) => Code::Raw {
            opcode: (b % 64) as u8,
            flags: (b >> 8) as u8 % 4,
            aux: (b >> 16) as u16 % 4,
            arg: (a >> 8) as i32 % 8,
        },
        _ => Code::Done,
    }
}

fn code(draws: &[Draw], blocks: u32) -> Vec<Code> {
    let length = u32::try_from(draws.len()).unwrap();
    let placed = draws.iter().zip(0..);
    placed
        .map(|(draw, at)| instruction(*draw, at, length, blocks))
        .collect()
}

/// A statement as it is drawn: its code, and for each of its blocks what the block is, where the statement goes on after it, where a `break` in it goes, and the code of the statements of its body.
#[derive(Clone, Debug)]
struct Drawn {
    code: Vec<Draw>,
    blocks: Vec<(u8, u32, u32, Vec<Vec<Draw>>)>,
}

impl Drawn {
    fn statement(&self) -> Statement {
        let blocks = u32::try_from(self.blocks.len()).unwrap();
        let length = u32::try_from(self.code.len()).unwrap();
        let mut statement = Statement::new(&code(&self.code, blocks));
        for (kind, resume, breaks, body) in &self.blocks {
            let kind = pick(
                &[
                    BodyKind::Plain,
                    BodyKind::Loop,
                    BodyKind::PassLoop,
                    BodyKind::Function,
                ],
                u32::from(*kind),
            );
            let statements: Vec<Statement> = body
                .iter()
                .map(|draws| Statement::new(&code(draws, 0)))
                .collect();
            let mut block = Body::new(kind, &[], resume % (length + 1)).of(&statements);
            if matches!(kind, BodyKind::Loop | BodyKind::PassLoop) {
                block = block.breaking_to(breaks % (length + 1));
            }
            statement = statement.block(block);
        }
        statement
    }
}

fn any_draws(most: usize) -> impl Strategy<Value = Vec<Draw>> {
    vec((any::<u8>(), any::<u32>(), any::<u32>()), 1..most)
}

fn any_statement() -> impl Strategy<Value = Drawn> {
    let block = (
        any::<u8>(),
        any::<u32>(),
        any::<u32>(),
        vec(any_draws(8), 1..3),
    );
    (any_draws(14), vec(block, 0..3)).prop_map(|(code, blocks)| Drawn { code, blocks })
}

/// A program as it is drawn: the statements of its scene, of its other scenes and branches, each with how many parameters it takes and whether it takes a `...`, of its three functions, each with how many parameters it takes and whether it takes a `...`, and of its declarations.
type DrawnProgram = (Vec<Drawn>, Vec<DrawnFlow>, Vec<DrawnFlow>, Vec<Drawn>);

/// A flow as it is drawn: how many parameters it takes, whether it takes a `...`, and its statements.
type DrawnFlow = (u8, bool, Vec<Drawn>);

fn any_program() -> impl Strategy<Value = DrawnProgram> {
    let flow = || (any::<u8>(), any::<bool>(), vec(any_statement(), 1..3));
    (
        vec(any_statement(), 1..4),
        vec(flow(), FLOWS.len()),
        vec(flow(), FUNCTIONS.len()),
        vec(any_statement(), 0..3),
    )
}

/// The statement that raises a choice which goes to `name` when it is taken, so that a story which runs out after it shows a menu.
fn offer(name: &str) -> Statement {
    let raise = Code::Choice {
        to: 2,
        form: Vec::new(),
    };
    Statement::new(&[raise, Code::Jump { to: 3 }, Code::jump_sym(name)])
}

/// The program of what was drawn. A quarter of the programs begin with a scene that offers a choice and holds nothing else, so that enough of them show a menu whatever is drawn.
fn packed((scene, flows, functions, declarations): &DrawnProgram) -> Packed {
    let statements = |drawn: &[Drawn]| drawn.iter().map(Drawn::statement).collect::<Vec<_>>();
    let mut packed = Packed::new();
    let offered = flows.first().filter(|(_, is_offered, _)| *is_offered);
    let is_bare = offered.is_some_and(|(number, ..)| number.is_multiple_of(2));
    let mut body = statements(if is_bare { &[] } else { scene });
    body.insert(body.len().min(1), Statement::label("start.mark"));
    if let Some((number, ..)) = offered {
        body.insert(0, offer(pick(&SYMBOLS, u32::from(*number))));
    }
    packed.scene(&body);
    let names = ["a", "b", "c"];
    for ((parameters, variadic, body), (name, label)) in flows.iter().zip(FLOWS) {
        let mut body = statements(body);
        body.splice(0..0, label.map(Statement::label));
        let taken = names.get(..usize::from(parameters % 4)).unwrap_or(&names);
        let flow = Scene::named(name, &body).parameters(taken);
        packed.add_scene(if *variadic { flow.variadic() } else { flow });
    }
    for ((parameters, variadic, body), (name, own)) in functions
        .iter()
        .zip(FUNCTIONS.iter().zip(["\0g0", "\0g1", "\0g2"]))
    {
        let mut body = statements(body);
        if let Some(first) = body.first_mut() {
            *first = first.clone().export(own, 0);
        }
        let taken = names.get(..usize::from(parameters % 4)).unwrap_or(&names);
        let function = Function::named(name).parameters(taken).statements(&body);
        packed.function(if *variadic {
            function.variadic()
        } else {
            function
        });
    }
    for declaration in statements(declarations) {
        packed.declare(declaration);
    }
    packed
}

fn arguments() -> Vec<SurfaceValue> {
    let text = |text: &str| SurfaceValue::String(text.as_bytes().into());
    let list = SurfaceValue::List(vec![SurfaceValue::Number(1.0), text("two")]);
    let map = SurfaceValue::Map(vec![(b"x"[..].into(), list.clone())]);
    vec![
        SurfaceValue::Nil,
        SurfaceValue::Number(0.5),
        text("10"),
        map,
    ]
}

/// Places a story that an error stopped at its beginning again.
fn restart(vm: &mut Vm<Impatient>) {
    vm.start(&StartTarget::Beginning, None).unwrap();
}

/// Starts the story of `vm` at each flow and label of the program, with arguments, and at every fifth instruction of each statement, and gives each a run in which a tunnel's return ends the flow where no tunnel is open.
fn start_everywhere(vm: &mut Vm<Impatient>) {
    let arguments = [Literal::Number(1.0), Literal::Bool(true)];
    let mut options = limits();
    options.tunnel_at_base = TunnelAtBase::End;
    for name in SYMBOLS {
        let flow = StartTarget::Flow {
            name,
            arguments: &arguments,
        };
        if vm.start(&flow, None).is_ok() {
            assert_eq!(vm.standing().status, Status::Ready);
            vm.run(&options);
        }
    }
    let program = Arc::clone(vm.program());
    for chunk in program.chunks() {
        for (index, _) in (0..).zip(chunk.code()).step_by(5) {
            let start = StartTarget::Address {
                address: chunk.address(index),
                arguments: index.is_multiple_of(10).then_some(&arguments[..]),
            };
            vm.start(&start, None).unwrap();
            assert_eq!(vm.standing().at, Some(chunk.address(index)));
            vm.run(&options);
        }
    }
}

/// Makes a VM of `packed` where the program is one a VM is made of, calls its functions, reads its globals and runs it out. The answer is how many menus it showed, or `None` where no VM was made.
fn play(packed: &Packed, library: &Arc<Library>) -> Option<u32> {
    let program = Program::from_bytes(&packed.pack()).ok()?;
    let options = VmOptions::default();
    let made = Vm::new(
        Arc::new(program),
        Arc::clone(library),
        Impatient::new(),
        options,
    );
    let (mut vm, declared) = made.ok()?;
    for raised in &declared.diagnostics {
        assert!(raised.diagnostic.address.is_some(), "{raised:?}");
    }
    let given = arguments();
    for name in FUNCTIONS {
        let stood = vm.standing();
        match vm.call(name, &given) {
            Ok(called) => {
                assert_placed(&called.diagnostics);
                assert_eq!(vm.standing().call_depth, stood.call_depth);
            }
            Err(CallError::Raised { diagnostics, .. }) => {
                assert_placed(&diagnostics);
                assert_eq!(vm.standing().status, Status::Stopped);
                restart(&mut vm);
            }
            Err(CallError::UnknownFunction | CallError::Paused) => {}
        }
        for global in NAMES {
            let _ = vm.global(global);
        }
    }
    call_tracked(&mut vm, &given);
    let mut menus = run_out(&mut vm);
    start_everywhere(&mut vm);
    vm.reset(None);
    menus += run_out(&mut vm);
    let (mut sibling, _) = vm.sibling(Impatient::new(), options);
    menus += run_out(&mut sibling);
    Some(menus)
}

#[test]
fn no_program_packed_from_arbitrary_instructions_makes_the_vm_panic() {
    let library = library();
    let (made, finished) = (Cell::new(0_u32), Cell::new(0_u32));
    let menus = Cell::new(0_u32);
    let config = ProptestConfig {
        cases: 1_500,
        failure_persistence: None,
        ..ProptestConfig::default()
    };

    proptest!(config, |(drawn in any_program())| {
        let packed = packed(&drawn);
        let done = finishes(|| {
            if let Some(shown) = play(&packed, &library) {
                made.set(made.get() + 1);
                menus.set(menus.get() + shown);
            }
        });
        if done {
            finished.set(finished.get() + 1);
        }
    });

    let (made, finished) = (made.get(), finished.get());
    assert!(made > 500, "a VM was made of only {made} programs");
    assert!(
        finished > 500,
        "only {finished} programs were played to the end"
    );
    let menus = menus.get();
    assert!(menus > 500, "the programs showed only {menus} menus");
}
