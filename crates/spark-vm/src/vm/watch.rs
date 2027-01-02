//! The variables a caller watches, and which of them an instruction assigned.
//!
//! [`Watches`] holds the caller's watches in their order, each with the variable it follows now: a global, a local of a frame, or the variable that a frame's local refers to, as a closure's locals refer to the variables it captured. A watch that found its variable through such a reference goes on following it once the frame is gone, though no frame may hold the variable by then. A watch finds its variable by name when it is set, when a run that checks watches begins and after each instruction of the story's own code, and keeps the one it has for as long as that is in scope. Only a run that checks watches notes what is assigned, so an assignment costs any other run one test. A run that checks none still has a watch let go of a local whose scope closes, since another local can then stand in its place.
//!
//! Watches are the caller's and no part of the story: no snapshot and no save holds them, and everything that puts the story elsewhere leaves them set. Going back to a snapshot has a watch find its local again and leaves it at a captured variable, which is the same variable afterwards. Where the story's variables are replaced, by a reset, by the next version of the program or by a save, a watch finds its variable anew, except that a captured variable can be followed into a save and out of it again. What ties the two is the variable's lineage, a number that [`Vm::to_save`] hands out and [`Vm::load_save`] takes back. It has to differ from that of any variable of another VM, and the host is asked for nothing while no script runs, so it is made of the time at which the VM was made, where in memory the VM keeps its strings, and a count. Nothing but a lineage follows from those.

use alloc::collections::BTreeMap;
use alloc::vec::Vec;
use core::mem;

use super::frame::Frames;
use super::globals::referred;
use super::inspect::NO_FLOW;
use super::link::GlobalSlot;
use super::thread::Threads;
use super::{Story, Vm};
use crate::debug::{Break, Watch, WatchedCapture};
use crate::heap::{CellId, Heap, StringId};
use crate::host::Host;
use crate::value::Value;

/// The highest lineage, the largest whole number that a 64-bit float holds with every number below it.
const MOST_LINEAGE: u64 = (1 << 53) - 1;

/// A local of a frame, for as long as the call stack holds it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Local {
    /// The number of its thread.
    thread: u32,
    /// Its place among the locals of the thread's call stack.
    place: usize,
    /// Its name and the number of its declaration.
    declared: (StringId, u32),
}

/// Where the variable that a watch follows is written.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Home {
    /// Nowhere, since there is no such variable now.
    Nowhere,
    /// The slot of a global.
    Global(GlobalSlot),
    /// The place among the locals of the thread that runs.
    Local(usize),
    /// The cell of a captured variable.
    Cell(CellId),
}

/// A watch with the variable it follows.
#[derive(Clone, Debug)]
struct Followed {
    watch: Watch,
    /// The local it found, while a frame holds it.
    local: Option<Local>,
    /// The cell of the variable that it follows through a local that refers to one, which outlives the local.
    cell: Option<CellId>,
    /// The lineage of the captured variable that it followed when the story's variables were replaced, until it finds its variable anew.
    left: Option<u64>,
    home: Home,
    /// What the variable held when the watch last found it.
    before: Value,
    /// What the instruction that is executing assigned to the variable last.
    written: Option<Value>,
}

/// The watches of a VM.
#[derive(Debug, Default)]
pub(super) struct Watches {
    followed: Vec<Followed>,
    /// The lineage of each captured variable that was given one.
    lineages: BTreeMap<CellId, u64>,
    /// What tells the lineages that this VM gives from those of another.
    origin: u64,
    /// How many lineages it gave.
    given: u64,
    /// Whether the run that is going on asks which variables are assigned.
    checks: bool,
}

/// `seed` with `value` mixed into every bit of it, as the finalizer of the generator `SplitMix64` mixes its state.
const fn mixed(seed: u64, value: u64) -> u64 {
    let state = (seed ^ value).wrapping_add(0x9e37_79b9_7f4a_7c15);
    let state = (state ^ (state >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    let state = (state ^ (state >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    state ^ (state >> 31)
}

/// Whether `value` is one that is the same object after it was assigned to the variable that held it, which is no assignment that a watch is for.
const fn keeps_identity(value: Value) -> bool {
    match value {
        Value::Table(_)
        | Value::Closure(_)
        | Value::Symbol(_)
        | Value::Builtin(_)
        | Value::Iterator(_)
        | Value::Userdata(_) => true,
        Value::Nil
        | Value::Void
        | Value::Bool(_)
        | Value::Number(_)
        | Value::String(_)
        | Value::Text(_)
        | Value::Tuple(_)
        | Value::Tag(_)
        | Value::VarPtr(_) => false,
    }
}

impl Followed {
    const fn new(watch: Watch) -> Self {
        Self {
            watch,
            local: None,
            cell: None,
            left: None,
            home: Home::Nowhere,
            before: Value::Nil,
            written: None,
        }
    }

    /// Whether the instruction that has run assigned the variable, other than the very table or function it held.
    fn is_hit(&self) -> bool {
        self.written
            .is_some_and(|written| !(keeps_identity(written) && written == self.before))
    }
}

impl Watches {
    /// Tells the lineages of this VM from those of one made at another time than `time`, or beside it, where `strings` is where in memory the VM keeps its strings.
    pub(super) const fn begin(&mut self, time: f64, strings: u64) {
        self.origin = mixed(mixed(0, time.to_bits()), strings);
    }

    /// Whether a run that checks them has any to check.
    pub(super) const fn is_empty(&self) -> bool {
        self.followed.is_empty()
    }

    /// Whether a watch follows a local of a frame, which a run has to let go of where its scope closes, whether or not the run checks watches.
    pub(super) fn has_local(&self) -> bool {
        let mut followed = self.followed.iter();
        followed.any(|followed| followed.local.is_some())
    }

    /// Has each watch let go of its local where no thread holds it: the thread that runs has `frames` as its call stack now, which may no longer reach the local, and a thread that waits holds what it held. Another local can have its place from then on. No instruction closes a scope and declares a local after that, so a place that is taken again was seen empty before.
    fn leave_closed(&mut self, threads: &Threads, frames: &Frames) {
        let holds = |local: &Local| {
            if local.thread == threads.running() {
                return frames.at(local.place).is_some();
            }
            let mut waiting = threads.each().iter();
            waiting.any(|thread| thread.number == local.thread)
        };
        for followed in &mut self.followed {
            followed.local = followed.local.filter(holds);
        }
    }

    /// Has each watch look for its local again, since the frames are others now.
    pub(super) fn leave_frames(&mut self) {
        for followed in &mut self.followed {
            followed.local = None;
        }
    }

    /// Has each watch find its variable anew, since the story's variables are replaced. Each keeps the lineage of the captured variable it followed, which a save that is loaded next can bring back.
    pub(super) fn leave_story(&mut self) {
        for followed in &mut self.followed {
            let cell = followed.cell.take();
            let left = cell.and_then(|cell| self.lineages.get(&cell));
            followed.left = left.copied().or(followed.left);
            followed.local = None;
            followed.home = Home::Nowhere;
        }
        self.lineages.clear();
    }

    /// Forgets the lineages of the captured variables that the last collection of `heap` freed, except of those that a watch follows, which answers as it would have without the collection.
    pub(super) fn forget_freed(&mut self, heap: &Heap) {
        let followed = &self.followed;
        self.lineages.retain(|cell, _| {
            let is_followed = || followed.iter().any(|watch| watch.cell == Some(*cell));
            heap.cell(*cell).is_some() || is_followed()
        });
    }

    /// The cell of the captured variable that each watch follows, with the watch's place, for those that follow one.
    pub(super) fn cells(&self) -> Vec<(usize, CellId)> {
        let followed = self.followed.iter().enumerate();
        let cells = followed.filter_map(|(watch, followed)| Some((watch, followed.cell?)));
        cells.collect()
    }

    /// The lineage of the captured variable in `cell`, which is given one where it has none.
    fn lineage(&mut self, cell: CellId) -> u64 {
        if let Some(lineage) = self.lineages.get(&cell) {
            return *lineage;
        }
        self.given = self.given.saturating_add(1);
        let lineage = mixed(self.origin, self.given) % MOST_LINEAGE + 1;
        self.lineages.insert(cell, lineage);
        lineage
    }

    /// What a save says of the watches, where `saved` gives each that follows a captured variable which the save holds: its place, the variable's cell and the number the save gave the variable.
    pub(super) fn captured(
        &mut self,
        saved: impl Iterator<Item = (usize, CellId, u64)>,
    ) -> Vec<WatchedCapture> {
        let captured = saved.map(|(watch, cell, saved_as)| WatchedCapture {
            watch,
            saved_as,
            lineage: self.lineage(cell),
        });
        captured.collect()
    }

    /// Has each watch follow the variable of a save that was loaded which `captured` says it followed when that was written, where it still followed that variable when the save was loaded. `loaded` gives the cell of the variable that the save gave a number. Every other watch finds its variable anew.
    pub(super) fn follow_loaded(
        &mut self,
        captured: &[WatchedCapture],
        loaded: impl Fn(u64) -> Option<CellId>,
    ) {
        let lineages = mem::take(&mut self.lineages);
        for (watch, followed) in self.followed.iter_mut().enumerate() {
            let cell = followed.cell.take();
            let lineage = cell.and_then(|cell| lineages.get(&cell).copied());
            let lineage = lineage.or(followed.left.take());
            followed.local = None;
            followed.home = Home::Nowhere;
            let told = captured.iter().find(|told| told.watch == watch);
            let told = told.filter(|told| lineage == Some(told.lineage));
            if let Some((cell, told)) = told.and_then(|told| Some((loaded(told.saved_as)?, told))) {
                self.lineages.insert(cell, told.lineage);
                followed.cell = Some(cell);
            }
        }
    }
}

impl<H: Host> Vm<H> {
    /// Watches the variables that `watches` name, in the place of any that were watched before. A run that is asked to check them stops after an instruction that assigned one.
    ///
    /// A watch follows one variable: the global of the name, or the local of the name in the innermost scope of the innermost frame with the label that the watch names. It looks for the variable now, when a run that checks watches begins and after every instruction of the story's own code, so it can be set before its local is declared, and the next assignment to the local is then its first hit. It keeps the variable it follows for as long as that is in scope. Where the local refers to another variable, as the locals of a closure refer to those it captured, the watch follows that one, and for as long as it finds no other.
    ///
    /// The watches stay for as long as the VM lives, whatever becomes of the story.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Break, RunOptions, Stop, SurfaceValue, Vm, VmOptions, Watch, WatchCheck};
    ///
    /// let program = spark_corpus::program("debugger", "stops-where-a-watched-global-is-assigned")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// vm.set_watches(vec![Watch { scope: None, name: "health".into() }]);
    /// vm.run(&RunOptions::default());
    /// let mut options = RunOptions::default();
    /// options.watches = WatchCheck::Check;
    /// let hit = vm.run(&options);
    /// assert_eq!(hit.stop, Stop::Breakpoint);
    /// assert_eq!(hit.breaks, [Break::Write { watch: 0 }]);
    /// assert_eq!(vm.global("health"), Ok(SurfaceValue::Number(75.0)));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn set_watches(&mut self, watches: Vec<Watch>) {
        let story = &mut self.story;
        story.watches.followed = watches.into_iter().map(Followed::new).collect();
        story.find_watched();
    }
}

impl Story {
    /// Begins a run that checks the watches: each finds its variable, and from then on each assignment is noted, until [`Story::end_watching`].
    pub(super) fn begin_watching(&mut self) {
        self.find_watched();
        self.watches.checks = true;
    }

    /// Ends the noting of assignments.
    pub(super) const fn end_watching(&mut self) {
        self.watches.checks = false;
    }

    /// Whether a watch follows a local of a frame that the story still has, which a run has to have it let go of where the scope closes, whether or not the run checks watches.
    pub(super) fn follows_local(&mut self) -> bool {
        self.leave_closed_scopes();
        self.watches.has_local()
    }

    /// Notes for a run that checks no watch that an instruction of the story's own code has run, which may have closed the scope of a watched local.
    pub(super) fn leave_closed_scopes(&mut self) {
        if !self.watches.checks {
            self.watches.leave_closed(&self.threads, &self.frames);
        }
    }

    /// Adds a break to `breaks` for each watch whose variable the instruction that has run assigned, in the order of the watches, and has each watch find its variable again.
    pub(super) fn take_watch_hits(&mut self, breaks: &mut Vec<Break>) {
        if !self.watches.checks {
            return;
        }
        let followed = self.watches.followed.iter().enumerate();
        let hit = followed.filter(|(_, followed)| followed.is_hit());
        breaks.extend(hit.map(|(watch, _)| Break::Write { watch }));
        self.find_watched();
    }

    /// Has each watch find the variable it follows, and notes what the variable holds.
    pub(super) fn find_watched(&mut self) {
        let mut followed = mem::take(&mut self.watches.followed);
        for followed in &mut followed {
            self.find_variable(followed);
        }
        self.watches.followed = followed;
    }

    fn find_variable(&self, followed: &mut Followed) {
        followed.written = None;
        followed.left = None;
        let name = self.heap.find(followed.watch.name.as_bytes());
        let Some(scope) = &followed.watch.scope else {
            let slot = name.and_then(|name| self.globals.slot_of(name));
            followed.home = slot.map_or(Home::Nowhere, Home::Global);
            let held = slot.and_then(|slot| self.globals.get(slot, &self.heap));
            followed.before = held.unwrap_or(Value::Nil);
            return;
        };
        let held = followed.local.filter(|local| self.holds(local));
        let held = held.and_then(|local| self.frames.newest_beside(local.place));
        let found = || self.find_local(scope.as_bytes(), name?);
        let place = held.or_else(found);
        let local = place.and_then(|place| Some((place, self.frames.at(place)?)));
        followed.local = local.map(|(place, local)| Local {
            thread: self.threads.running(),
            place,
            declared: (local.name, local.number),
        });
        let mut captured = None;
        if let Some((_, local)) = local {
            captured = local.captured();
            followed.cell = match (captured, local.value) {
                (None, Value::VarPtr(cell)) => Some(cell),
                _ => None,
            };
        }
        let cell = captured.or(followed.cell);
        let cell = cell.filter(|cell| self.heap.cell(*cell).is_some());
        (followed.home, followed.before) = match (cell, local) {
            (Some(cell), _) => {
                let cell = referred(&self.heap, cell);
                let held = self.heap.cell(cell).unwrap_or(Value::Nil);
                (Home::Cell(cell), held)
            }
            (None, Some((place, local))) => (Home::Local(place), local.value),
            (None, None) => (Home::Nowhere, Value::Nil),
        };
    }

    /// Whether the call stack of the thread that runs still holds `local`.
    fn holds(&self, local: &Local) -> bool {
        let held = self.frames.at(local.place);
        let held = held.map(|held| (held.name, held.number));
        local.thread == self.threads.running() && held == Some(local.declared)
    }

    /// The place, among the call stack's locals, of the local `name` in the innermost scope that holds one of the innermost frame labelled `scope`.
    fn find_local(&self, scope: &[u8], name: StringId) -> Option<usize> {
        let mut passed = None;
        let mut frames = (0..self.frames.depth()).rev();
        let frame = frames.find(|frame| {
            let symbol = self.symbol_of_frame(*frame);
            if passed == Some(symbol) {
                return false;
            }
            passed = Some(symbol);
            let label = symbol.and_then(|symbol| self.program.symbol_label(symbol));
            *scope == *label.as_deref().unwrap_or(NO_FLOW.as_bytes())
        })?;
        self.frames.newest(frame, name)
    }

    /// Notes that `value` is assigned to the local at `place` among the call stack's, where a run checks watches.
    #[inline]
    pub(super) fn note_local_assigned(&mut self, place: usize, value: Value) {
        if self.watches.checks {
            self.note_home_assigned(Home::Local(place), value);
        }
    }

    /// Notes that `value` is assigned to the variable in `cell`, where a run checks watches. Where the cell is a global's, it is the global that is assigned.
    #[inline]
    pub(super) fn note_cell_assigned(&mut self, cell: CellId, value: Value) {
        if self.watches.checks {
            self.note_variable_assigned(cell, value);
        }
    }

    /// Notes that `value` is assigned to the global in `slot`, where a run checks watches, and to the variable it is bound to where it is bound to one.
    #[inline]
    pub(super) fn note_global_assigned(&mut self, slot: GlobalSlot, value: Value) {
        if self.watches.checks {
            self.note_slot_assigned(slot, value);
            if let Some(own) = self.globals.own_cell(slot) {
                self.note_variable_assigned(referred(&self.heap, own), value);
            }
        }
    }

    /// Notes that the global in `slot` is declared with `value`, where a run checks watches. Where the declaration binds it to another variable, that one is not assigned. A watch that found the global through the local of a closure is told by the global's own cell.
    #[inline]
    pub(super) fn note_global_declared(&mut self, slot: GlobalSlot, value: Value) {
        if self.watches.checks {
            self.note_slot_assigned(slot, value);
            if let Some(own) = self.globals.own_cell(slot) {
                self.note_own_cell_assigned(own, value);
            }
        }
    }

    #[cold]
    fn note_own_cell_assigned(&mut self, own: CellId, value: Value) {
        for followed in &mut self.watches.followed {
            if followed.cell == Some(own) {
                followed.written = Some(value);
            }
        }
    }

    /// Notes that `value` is assigned to the global in `slot`, which the instruction that is executing may have made.
    #[cold]
    fn note_slot_assigned(&mut self, slot: GlobalSlot, value: Value) {
        self.note_home_assigned(Home::Global(slot), value);
        let name = self.globals.name(slot);
        let name = name.and_then(|name| self.heap.string(name));
        for followed in &mut self.watches.followed {
            let watch = &followed.watch;
            let is_unmade = watch.scope.is_none() && followed.home == Home::Nowhere;
            if is_unmade && name == Some(watch.name.as_bytes()) {
                followed.written = Some(value);
            }
        }
    }

    #[cold]
    fn note_variable_assigned(&mut self, cell: CellId, value: Value) {
        self.note_home_assigned(Home::Cell(cell), value);
        let (globals, heap) = (&self.globals, &self.heap);
        for followed in &mut self.watches.followed {
            if let Home::Global(slot) = followed.home
                && globals.own_cell(slot).map(|own| referred(heap, own)) == Some(cell)
            {
                followed.written = Some(value);
            }
        }
    }

    #[cold]
    fn note_home_assigned(&mut self, home: Home, value: Value) {
        for followed in &mut self.watches.followed {
            if followed.home == home {
                followed.written = Some(value);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Scene, Statement};
    use spark_program::Instruction;

    use super::{Watches, mixed};
    use crate::debug::{Break, VariableScope, Watch, WatchCheck};
    use crate::fixture::{
        Silent, address_where, library, local_function, number, run, vm, vm_with,
    };
    use crate::literal::Literal;
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::save::Save;
    use crate::snapshot::{Placement, SnapshotKind};
    use crate::value::Value;
    use crate::vm::{RunOptions, RunResult, StartTarget, Stop, Vm, VmOptions};

    fn watch(scope: Option<&str>, name: &str) -> Watch {
        Watch {
            scope: scope.map(Into::into),
            name: name.into(),
        }
    }

    fn checking() -> RunOptions<'static> {
        RunOptions {
            watches: WatchCheck::Check,
            ..RunOptions::default()
        }
    }

    /// The watches that each stop of `vm` was hit by, until its story ends.
    fn hits(vm: &mut Vm<Silent>) -> Vec<Vec<usize>> {
        let mut hits = Vec::new();
        loop {
            let ran = vm.run(&checking());
            if matches!(ran.stop, Stop::Ended { .. }) {
                return hits;
            }
            hits.push(written(&ran));
        }
    }

    fn written(ran: &RunResult) -> Vec<usize> {
        let breaks = ran.breaks.iter().map(|hit| match hit {
            Break::Write { watch } => *watch,
            Break::Address(address) => panic!("a breakpoint at {address:?}"),
        });
        breaks.collect()
    }

    /// Calls its argument twice.
    fn twice_called(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        for _ in 0..2 {
            let callee = context.value(0);
            context.push(callee);
            context.call(0)?;
        }
        Ok(0)
    }

    #[test]
    fn an_assignment_to_a_watched_global_is_a_hit_whatever_it_assigns_but_the_table_it_holds() {
        let packed = Packed::of_scene(&[
            Code::MakeTable { pairs: 0 },
            Code::set("held"),
            Code::get("held"),
            Code::set("held"),
            Code::Int(1),
            Code::set("held"),
            Code::Int(1),
            Code::set("held"),
            Code::Int(1),
            Code::set("other"),
            Code::Done,
        ]);
        let mut vm = vm(&packed);
        vm.set_watches(vec![watch(None, "other"), watch(None, "held")]);

        assert_eq!(hits(&mut vm), [[1], [1], [1], [0]]);
    }

    #[test]
    fn the_first_assignment_of_a_global_that_the_program_does_not_name_is_a_hit() {
        let packed = Packed::of_scene(&[
            Code::get("_G"),
            Code::str("ma"),
            Code::str("de"),
            Code::Intrinsic(spark_program::IntrinsicOp::Concat),
            Code::Int(1),
            Code::StoreIndex,
            Code::Done,
        ]);
        let mut vm = vm(&packed);
        vm.set_watches(vec![watch(None, "made")]);

        assert_eq!(hits(&mut vm), [[0]]);
        assert_eq!(vm.global("made"), Ok(number(1.0)));
    }

    #[test]
    fn a_run_that_checks_no_watch_passes_over_an_assignment() {
        let packed = Packed::of_scene(&[Code::Int(1), Code::set("held"), Code::Done]);
        let mut vm = vm(&packed);
        vm.set_watches(vec![watch(None, "held")]);

        let ran = vm.run(&RunOptions::default());

        assert!(matches!(ran.stop, Stop::Ended { .. }));
        assert_eq!(ran.breaks, []);
    }

    #[test]
    fn a_global_that_is_bound_to_a_local_hits_the_local_s_watch_where_it_is_assigned_and_not_where_it_is_bound()
     {
        let packed = Packed::of_scene(&[
            Code::Int(1),
            Code::local("x"),
            Code::var_ptr("x"),
            Code::global("bound"),
            Code::Int(2),
            Code::set("bound"),
            Code::Done,
        ]);
        let mut vm = vm(&packed);
        vm.set_watches(vec![watch(Some("start"), "x")]);

        assert_eq!(hits(&mut vm), [[0]]);
        assert_eq!(vm.global("bound"), Ok(number(2.0)));
    }

    /// `f` captures the global `g`, and the scene calls `f` and then declares `g` anew while a watch follows `g` through the local of `f`.
    #[test]
    fn a_declaration_of_a_global_hits_the_watch_that_found_it_through_a_closure() {
        let mut packed = Packed::new();
        packed.scene(&[
            Statement::new(&[Code::Int(1), Code::global("g")]),
            local_function("f", "start.f", &[], &["g"], &[Code::get("g"), Code::Pop]),
            Statement::new(&[Code::get("f"), Code::call_value(0), Code::Pop]),
            Statement::new(&[Code::Int(2), Code::global("g"), Code::Done]),
        ]);
        let mut vm = vm(&packed);
        vm.set_watches(vec![watch(Some("start.f"), "g")]);

        assert_eq!(hits(&mut vm), [[0]]);
        assert_eq!(vm.global("g"), Ok(number(2.0)));
    }

    /// A scene that declares `x` and assigns it, inside and after a scope that declares another `x`.
    fn shadowing() -> Packed {
        Packed::of_scene(&[
            Code::Int(1),
            Code::local("x"),
            Code::Int(2),
            Code::set("x"),
            Code::BeginScope,
            Code::Int(3),
            Code::local("x"),
            Code::Int(4),
            Code::set("x"),
            Code::EndScope,
            Code::Int(5),
            Code::set("x"),
            Code::Done,
        ])
    }

    #[test]
    fn a_watch_follows_a_local_from_its_declaration_and_keeps_it_while_another_hides_it() {
        let mut vm = vm(&shadowing());
        vm.set_watches(vec![watch(Some("start"), "x")]);

        assert_eq!(hits(&mut vm), [[0], [0]]);
        assert_eq!(
            vm.variables(VariableScope::Frame {
                thread: 1,
                frame: 0
            }),
            None
        );
    }

    #[test]
    fn a_watch_that_is_set_inside_a_scope_follows_the_local_of_that_scope_and_then_the_outer_one() {
        let mut vm = vm(&shadowing());
        let inside = RunOptions {
            steps: Some(7),
            ..RunOptions::default()
        };
        vm.run(&inside);
        vm.set_watches(vec![watch(Some("start"), "x")]);

        assert_eq!(written(&vm.run(&checking())), [0]);
        let scope = VariableScope::Frame {
            thread: 0,
            frame: 0,
        };
        let held = |vm: &mut Vm<Silent>| vm.variables(scope).unwrap().remove(0).value;
        let inner = held(&mut vm);
        assert_eq!(written(&vm.run(&checking())), [0]);
        assert_ne!(held(&mut vm), inner);
    }

    #[test]
    fn a_watch_keeps_the_local_of_a_waiting_thread_while_a_fork_leaves_its_scope_in_an_unchecked_run()
     {
        let mut packed = Packed::new();
        packed.scene(&[
            Statement::new(&[Code::Int(1), Code::local("x")]),
            Statement::new(&[Code::BeginScope, Code::Int(2), Code::local("x")]),
            Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("away")]),
            Statement::new(&[Code::text("Line."), Code::Newline]),
            Statement::new(&[Code::Int(3), Code::set("x"), Code::EndScope]),
            Statement::new(&[Code::Int(4), Code::set("x"), Code::Done]),
        ]);
        packed.add_scene(Scene::named("away", &[Statement::new(&[Code::Done])]));
        let mut vm = vm(&packed);
        let declared = RunOptions {
            steps: Some(2),
            ..RunOptions::default()
        };
        vm.run(&declared);
        vm.set_watches(vec![watch(Some("start"), "x")]);

        let ran = vm.run(&RunOptions::default());
        assert!(matches!(ran.stop, Stop::Beat { .. }));
        assert_eq!(hits(&mut vm), [[0]]);
    }

    #[test]
    fn a_run_that_checks_no_watch_lets_go_of_the_local_of_a_thread_that_ended() {
        let line = |words: &str| Statement::new(&[Code::text(words), Code::Newline]);
        let mut packed = Packed::new();
        packed.scene(&[
            Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("away")]),
            line("Back."),
            Statement::new(&[Code::Done]),
        ]);
        packed.add_scene(Scene::named(
            "away",
            &[
                Statement::new(&[Code::Int(1), Code::local("x")]),
                line("Away."),
                Statement::new(&[Code::Done]),
            ],
        ));
        let mut vm = vm(&packed);
        vm.run(&RunOptions::default());
        vm.set_watches(vec![watch(Some("away"), "x")]);
        assert!(vm.story.follows_local());

        vm.run(&RunOptions::default());

        assert!(!vm.story.follows_local());
    }

    #[test]
    fn a_watch_follows_a_local_of_a_frame_that_stands_in_no_flow() {
        let mut packed = Packed::of_scene(&[Code::Done]);
        packed.declare(Statement::new(&[
            Code::Int(7),
            Code::local("x"),
            Code::Int(8),
            Code::set("x"),
        ]));
        let mut vm = vm(&packed);
        let address = address_where(&vm, |code| matches!(code, Instruction::Int(7)));
        let start = StartTarget::Address {
            address,
            arguments: None,
        };
        vm.start(&start, None).unwrap();
        let scope = vm.frames(0).unwrap().remove(0).scope;
        vm.set_watches(vec![watch(Some(&scope), "x")]);

        assert_eq!(hits(&mut vm), [[0]]);
    }

    /// A story that gives the global `bump` the function `make.raise`, which adds 1 to the local `n` of `make` that it captured, and then calls it before each of its three lines: first itself, and then through the library function `twice`, where a watch sees no frame of the call.
    fn captured() -> Vm<Silent> {
        let raise = [
            Code::get("n"),
            Code::Int(1),
            Code::Intrinsic(spark_program::IntrinsicOp::Add),
            Code::set("n"),
            Code::get("n"),
            Code::set("seen"),
        ];
        let make = Function::named("make").statements(&[
            Statement::new(&[Code::Int(0), Code::local("n")]),
            local_function("raise", "make.raise", &[], &["n"], &raise),
            Statement::new(&[Code::get("raise"), Code::Return]),
        ]);
        let twice = || Statement::new(&[Code::get("bump"), Code::run_std("twice", 1)]);
        let line = |words: &str| Statement::new(&[Code::text(words), Code::Newline]);
        let mut packed = Packed::new();
        packed.function(make);
        packed.scene(&[
            Statement::new(&[Code::call("make", 0), Code::set("bump")]),
            Statement::new(&[Code::get("bump"), Code::call_value(0), Code::Pop]),
            line("made"),
            twice(),
            line("called"),
            twice(),
            line("again"),
        ]);
        let mut library = library();
        library.define("twice", Builtin::new(twice_called));
        vm_with(&packed, library)
    }

    /// Plays `vm`, a story that [`captured`] made, to its first line, with a watch of the `n` that `make.raise` captured, which the first call hits.
    fn followed(vm: &mut Vm<Silent>) {
        vm.set_watches(vec![watch(Some("make.raise"), "n")]);
        assert_eq!(written(&vm.run(&checking())), [0]);
        assert!(matches!(vm.run(&checking()).stop, Stop::Beat { .. }));
    }

    #[test]
    fn a_watch_goes_on_following_the_variable_that_a_closure_captured_once_the_closure_has_returned()
     {
        let mut vm = captured();
        followed(&mut vm);

        assert_eq!(written(&vm.run(&checking())), [0]);
        assert!(matches!(vm.run(&checking()).stop, Stop::Beat { .. }));
        assert_eq!(written(&vm.run(&checking())), [0]);
    }

    #[test]
    fn what_a_library_function_has_the_script_assign_is_a_hit_of_the_instruction_that_called_it() {
        let mut vm = captured();
        followed(&mut vm);

        let hit = vm.run(&checking());

        assert_eq!((&hit.stop, written(&hit)), (&Stop::Breakpoint, vec![0]));
        assert_eq!(vm.global("seen"), Ok(number(3.0)));
    }

    #[test]
    fn a_watch_of_a_captured_local_follows_it_through_a_save_that_it_is_handed_back_with() {
        let mut vm = captured();
        followed(&mut vm);
        let saved = vm.to_save("").unwrap();
        let save = Save::parse(&saved.text).unwrap();
        let [captured] = saved.watched[..] else {
            panic!("the one watch: {:?}", saved.watched);
        };
        assert_eq!(captured.watch, 0);

        vm.load_save(&save, &saved.watched).unwrap();
        assert_eq!(vm.to_save("").unwrap().watched[0].lineage, captured.lineage);
        assert_eq!(written(&vm.run(&checking())), [0]);

        vm.load_save(&save, &[]).unwrap();
        assert_eq!(vm.to_save("").unwrap().watched, []);
        assert_eq!(hits(&mut vm), vec![Vec::<usize>::new(); 2]);
    }

    #[test]
    fn a_save_hands_a_watch_back_after_a_reset_but_not_once_the_watch_has_looked_again() {
        let mut vm = captured();
        followed(&mut vm);
        let saved = vm.to_save("").unwrap();
        let save = Save::parse(&saved.text).unwrap();

        vm.reset(Some(1));
        vm.load_save(&save, &saved.watched).unwrap();
        assert_eq!(written(&vm.run(&checking())), [0]);

        vm.reset(Some(1));
        let options = RunOptions {
            steps: Some(1),
            ..checking()
        };
        vm.run(&options);
        vm.load_save(&save, &saved.watched).unwrap();
        assert_eq!(hits(&mut vm), vec![Vec::<usize>::new(); 2]);
    }

    #[test]
    fn a_watch_of_a_local_that_a_closure_captured_ends_with_the_local_s_frame() {
        let mut vm = captured();
        vm.set_watches(vec![watch(Some("make"), "n")]);

        let ran = vm.run(&checking());

        assert!(matches!(ran.stop, Stop::Beat { .. }));
        assert_eq!(vm.to_save("").unwrap().watched, []);
    }

    /// The scene declares `x`, and then another `x` in the same scope, which it assigns.
    #[test]
    fn a_watch_follows_the_declaration_of_its_local_that_the_scope_s_later_code_means() {
        let packed = Packed::of_scene(&[
            Code::Int(1),
            Code::local("x"),
            Code::Int(2),
            Code::local("x~1"),
            Code::Int(3),
            Code::set("x~1"),
            Code::Done,
        ]);
        let mut vm = vm(&packed);
        vm.set_watches(vec![watch(Some("start"), "x")]);

        assert_eq!(hits(&mut vm), [[0]]);
    }

    #[test]
    fn a_save_of_another_vm_hands_no_watch_back() {
        let mut vm = captured();
        followed(&mut vm);
        let saved = vm.to_save("").unwrap();
        let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
        followed(&mut other);
        let own = other.to_save("").unwrap().watched;
        assert_ne!(own[0].lineage, saved.watched[0].lineage);

        let save = Save::parse(&saved.text).unwrap();
        other.load_save(&save, &saved.watched).unwrap();

        assert_eq!(other.to_save("").unwrap().watched, []);
    }

    #[test]
    fn a_watch_looks_for_its_local_again_after_a_restore_and_keeps_a_captured_one() {
        let mut vm = captured();
        followed(&mut vm);
        let made = vm.capture(SnapshotKind::Keyframe);
        vm.run(&RunOptions::default());

        vm.restore(made, Placement::Translated).unwrap();

        assert_eq!(written(&vm.run(&checking())), [0]);
    }

    #[test]
    fn what_a_caller_assigns_is_no_hit() {
        let line = |words: &str| Statement::new(&[Code::text(words), Code::Newline]);
        let mut packed = Packed::new();
        packed.scene(&[
            Statement::new(&[Code::Int(1), Code::set("held")]),
            line("one"),
            line("two"),
        ]);
        let mut vm = vm(&packed);
        vm.set_watches(vec![watch(None, "held")]);
        run(&mut vm);

        vm.set_variable(VariableScope::Globals, "held", &Literal::Number(2.0))
            .unwrap();

        assert_eq!(hits(&mut vm), vec![Vec::<usize>::new()]);
        assert_eq!(vm.global("held"), Ok(number(2.0)));
    }

    #[test]
    fn a_lineage_is_a_whole_number_that_a_float_holds_and_differs_by_time_place_and_count() {
        let mut heap = crate::heap::Heap::default();
        let (one, two) = (heap.new_cell(Value::Nil), heap.new_cell(Value::Nil));
        let of = |time, strings| {
            let mut watches = Watches::default();
            watches.begin(time, strings);
            [one, two, one].map(|cell| watches.lineage(cell))
        };
        let [first, second, again] = of(1.0, 16);

        assert_eq!(first, again);
        assert_eq!((first as f64) as u64, first);
        let all = [first, second, of(1.0, 32)[0], of(2.0, 16)[0]];
        let distinct: alloc::collections::BTreeSet<u64> = all.into();
        assert_eq!(distinct.len(), all.len());
        assert_ne!(mixed(0, 0), 0);
    }
}
