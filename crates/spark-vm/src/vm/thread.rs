//! Threads: a story's flow forked in two, one of which runs to its end before the other goes on.
//!
//! A story runs one thread. Forking it leaves a [`Waiting`] behind, which holds the call stack as it stood at the fork and the position the thread goes on at, and the story goes on in the fork, whose call stack is a copy: the same frames, scopes and blocks, with locals of its own. When the fork ends, the story takes up the newest waiting thread again, with every local as it was. A fork can fork again, so the waiting threads stand one above another. The threads of a story share its globals, its tables, its counts, its line and the values on its stack.
//!
//! # Captured variables
//!
//! A local that a closure captured lives in a cell, which the closure refers to. The fork has a variable of its own for such a local too, so it gets a cell of its own, and for as long as the fork holds that local the first cell refers to the fork's: a closure made before the fork then reads and writes the fork's variable while the fork runs, as it reads and writes the variable of whichever thread runs. A [`Link`] is that pair of cells with what the first one held, and what it held is put back when the fork ends, or as soon as the fork drops the local. It is also put back while a handler answers an error that ends the fork, since the handler is called for the thread that goes on. A closure made in the fork captures the fork's own cell and keeps that variable after the fork has ended. One that a function made before the fork returns there captures what that function did, the first cell, so a declaration that is given the function's reference binds its name to that cell and not to the fork's.
//!
//! A variable that no frame of the thread declares, as a global and one of a function that has returned, is the same in every thread.

use alloc::vec::Vec;
use core::mem;

use super::Story;
use super::flow::Position;
use super::frame::{Frames, MOST_FRAMES, MOST_SCOPES};
use crate::error::{Fault, Raised};
use crate::heap::{CellId, Digest, Digester, Marker, Trace};
use crate::native::VmAbort;
use crate::value::{SymbolRef, Value};

/// A captured variable of a thread that waits, and the variable the fork has in its place.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Link {
    /// The place of the local among the locals of the fork's call stack.
    pub(crate) place: usize,
    /// The cell of the waiting thread's variable, which refers to `copy` for as long as the link stands.
    pub(crate) original: CellId,
    /// The cell of the fork's variable.
    pub(crate) copy: CellId,
    /// What the waiting thread's variable holds.
    pub(crate) kept: Value,
}

/// A thread that waits for the one forked from it to end.
#[derive(Clone, Debug)]
pub(crate) struct Waiting {
    /// The number a caller names the thread by.
    pub(crate) number: u32,
    /// The thread's call stack.
    pub(crate) frames: Frames,
    /// Where the thread goes on.
    pub(crate) resume: Position,
    /// The variables that the fork has in the place of the thread's own, by their place.
    pub(crate) links: Vec<Link>,
}

/// The threads of a story that wait, each for the one after it, and the last for the one that runs. A caller outside the VM names a thread by its number, which tells it from every other there has been since the story was placed: 0 is the thread the story begins with, and each thread that is forked, and each that a choice goes on in, takes the next.
#[derive(Clone, Debug, Default)]
pub(crate) struct Threads {
    waiting: Vec<Waiting>,
    /// The number of the thread that runs.
    running: u32,
    /// The highest number that a thread was given.
    numbered: u32,
    /// How many frames the call stacks of the threads that wait hold together.
    frames: usize,
    /// How many scopes they hold together.
    scopes: usize,
}

impl Threads {
    /// The threads `waiting`, each of which waits for the one after it, and the last for the one that runs, numbered in that order. `None` where their call stacks hold more together than the threads that wait can.
    pub(crate) fn of(waiting: Vec<Waiting>) -> Option<Self> {
        let mut threads = Self::default();
        for thread in waiting {
            threads.push(Waiting {
                number: threads.running,
                ..thread
            });
            threads.begin_next();
        }
        (threads.frames <= MOST_FRAMES && threads.scopes <= MOST_SCOPES).then_some(threads)
    }

    /// Each thread that waits, the oldest first.
    pub(crate) fn each(&self) -> &[Waiting] {
        &self.waiting
    }

    /// The number of the thread that runs.
    pub(crate) const fn running(&self) -> u32 {
        self.running
    }

    /// Gives the thread that runs the next number, as another thread than the one that ran.
    pub(crate) const fn begin_next(&mut self) {
        self.numbered = self.numbered.saturating_add(1);
        self.running = self.numbered;
    }

    /// Begins the numbers anew, for a story that is placed somewhere with no thread that waits.
    pub(crate) const fn begin_first(&mut self) {
        self.running = 0;
        self.numbered = 0;
    }

    /// The call stack and the captured variables of the thread numbered `number` among those that wait, to change, or `None` where none that waits has the number.
    pub(crate) fn numbered_mut(&mut self, number: u32) -> Option<&mut Waiting> {
        let mut waiting = self.waiting.iter_mut();
        waiting.find(|thread| thread.number == number)
    }

    /// How many threads wait.
    pub(crate) const fn waiting(&self) -> usize {
        self.waiting.len()
    }

    /// How many bytes the threads that wait hold.
    pub(crate) fn bytes(&self) -> usize {
        let held = |thread: &Waiting| {
            size_of::<Waiting>() + thread.frames.bytes() + size_of_val(&*thread.links)
        };
        self.waiting.iter().map(held).sum()
    }

    /// Where the thread that waits for the one that runs goes on, or `None` where none waits.
    pub(crate) fn resume(&self) -> Option<Position> {
        self.waiting.last().map(|thread| thread.resume)
    }

    /// Whether `cell` is a variable of a thread that waits, which refers to the fork's for as long as the fork has it.
    pub(crate) fn lends(&self, cell: CellId) -> bool {
        let links = self.waiting.iter().flat_map(|thread| &thread.links);
        links.into_iter().any(|link| link.original == cell)
    }

    /// The call stack of the oldest thread, past the first `floor` that wait, whose captured variable at `place` among the locals led to that of `running`, the call stack of the thread that runs. It is `running` itself where the variable is no copy. The cell of each copy on the way that something but its call stack may refer to is added to `copies`.
    pub(crate) fn origin<'threads>(
        &'threads self,
        running: &'threads Frames,
        place: usize,
        floor: usize,
        copies: &mut Vec<CellId>,
    ) -> &'threads Frames {
        let mut frames = running;
        for thread in self.waiting.iter().skip(floor).rev() {
            let link = thread.links.binary_search_by_key(&place, |link| link.place);
            let link = link.ok().and_then(|at| thread.links.get(at));
            let Some(copy) = link.map(|link| link.copy) else {
                break;
            };
            if frames.captured(place) != Some(copy) {
                break;
            }
            if frames.is_given_out(place) {
                copies.push(copy);
            }
            frames = &thread.frames;
        }
        frames
    }

    /// Whether the call stack `frames` can be held twice beside those that wait, as a fork of it asks.
    fn has_room_for(&self, frames: &Frames) -> bool {
        let twice = |held: usize, own: usize| held.saturating_add(own.saturating_mul(2));
        twice(self.frames, frames.depth()) <= MOST_FRAMES
            && twice(self.scopes, frames.scopes()) <= MOST_SCOPES
    }

    /// Adds a thread that waits for the one that runs.
    fn push(&mut self, thread: Waiting) {
        self.frames = self.frames.saturating_add(thread.frames.depth());
        self.scopes = self.scopes.saturating_add(thread.frames.scopes());
        self.waiting.push(thread);
    }

    /// Takes the newest thread that waits.
    fn pop(&mut self) -> Option<Waiting> {
        let thread = self.waiting.pop()?;
        self.frames = self.frames.saturating_sub(thread.frames.depth());
        self.scopes = self.scopes.saturating_sub(thread.frames.scopes());
        self.running = thread.number;
        Some(thread)
    }

    /// Gives each symbol that a variable of the threads that wait names the number that `renumber` gives for it.
    pub(crate) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for thread in &mut self.waiting {
            thread.frames.renumber(renumber);
            for link in &mut thread.links {
                link.kept = link.kept.renumbered(renumber);
            }
        }
    }

    /// Gives the threads that wait the call stacks and the positions that `moved` makes of theirs, the oldest first, for as long as it makes any. `moved` is given what each captured variable of the thread holds that the fork's stands in the place of.
    pub(crate) fn moved(
        self,
        mut moved: impl FnMut(Frames, &dyn Fn(CellId) -> Option<Value>) -> Option<(Frames, Position)>,
    ) -> Self {
        let mut threads = Self {
            running: self.running,
            numbered: self.numbered,
            ..Self::default()
        };
        for thread in self.waiting {
            let links = thread.links;
            let kept = |cell: CellId| {
                let mut links = links.iter();
                let link = links.find(|link| link.original == cell);
                link.map(|link| link.kept)
            };
            let Some((frames, resume)) = moved(thread.frames, &kept) else {
                break;
            };
            threads.push(Waiting {
                number: thread.number,
                frames,
                resume,
                links,
            });
        }
        threads
    }

    /// Finds the variables that forks have in the place of those of the threads that wait, among the locals of call stacks that were changed, where `running` is that of the thread that runs. The answer is each variable that its fork no longer has, with what it holds, for its cell to be given back.
    pub(crate) fn find_links(&mut self, running: &Frames) -> Vec<(CellId, Value)> {
        let mut forks: Vec<Vec<(usize, CellId)>> = Vec::new();
        let waiting = self.waiting.iter().skip(1).map(|thread| &thread.frames);
        for frames in waiting.chain([running]) {
            forks.push(frames.captures().collect());
        }
        let mut dropped = Vec::new();
        for (thread, fork) in self.waiting.iter_mut().zip(forks) {
            thread.links.retain_mut(|link| {
                let held = fork.iter().find(|(_, cell)| *cell == link.copy);
                if let Some((place, _)) = held {
                    link.place = *place;
                } else {
                    dropped.push((link.original, link.kept));
                }
                held.is_some()
            });
            thread.links.sort_unstable_by_key(|link| link.place);
        }
        dropped
    }

    /// Notes that `count` pieces were taken off the line from the place `from` on, for the functions of the threads that wait, as [`Frames::drop_output`] does.
    pub(crate) fn drop_output(&mut self, from: usize, count: usize) {
        for thread in &mut self.waiting {
            thread.frames.drop_output(from, count);
        }
    }

    /// The call stack of each thread that waits and the position it goes on at, the oldest first.
    pub(crate) fn stacks(&self) -> impl Iterator<Item = (&Frames, Position)> {
        let waiting = self.waiting.iter();
        waiting.map(|thread| (&thread.frames, thread.resume))
    }
}

impl Digest for Threads {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        to.list(self.waiting.iter(), |to, thread| {
            thread.frames.digest(to);
            thread.resume.digest(to);
            to.list(thread.links.iter(), |to, link| {
                to.count(link.place);
                to.cell(link.original);
                to.cell(link.copy);
                to.value(link.kept);
            });
        });
    }
}

impl Trace for Threads {
    fn trace(&self, marker: &mut Marker<'_>) {
        for thread in &self.waiting {
            thread.frames.trace(marker);
            for link in &thread.links {
                marker.cell(link.original);
                marker.cell(link.copy);
                marker.value(link.kept);
            }
        }
    }
}

impl Story {
    /// `Thread`: forks the thread. The story goes on in the fork, and the thread goes on at the instruction `to` of the statement that is executing once the fork has ended.
    ///
    /// # Errors
    ///
    /// A stack overflow when the call stacks of the threads that wait and that of the fork would hold more frames or scopes together than one call stack can.
    pub(super) fn fork_thread(&mut self, to: u32) -> Result<(), Fault> {
        let at = self.executing.ok_or(VmAbort::Unlinked)?;
        if !self.threads.has_room_for(&self.frames) {
            return Err(Raised::StackOverflow.into());
        }
        let frames = self.frames.clone();
        let mut links = Vec::new();
        for (place, original) in frames.captures() {
            let kept = self.heap.cell(original).unwrap_or(Value::Nil);
            let copy = self.heap.new_cell(kept);
            self.heap.move_cell(original, Value::VarPtr(copy));
            self.frames.copy_capture(place, copy);
            links.push(Link {
                place,
                original,
                copy,
                kept,
            });
        }
        self.threads.push(Waiting {
            number: self.threads.running,
            frames,
            resume: at.at(to),
            links,
        });
        self.threads.begin_next();
        Ok(())
    }

    /// Ends the thread that runs and goes on with the one it was forked from, which the story is then as far in as when it forked. `false`, with nothing done, where no thread waits past the first `floor`.
    pub(super) fn end_thread(&mut self, floor: usize) -> bool {
        if self.threads.waiting() <= floor {
            return false;
        }
        let Some(thread) = self.threads.pop() else {
            return false;
        };
        for link in &thread.links {
            self.move_variable(link.original, link.kept);
        }
        self.frames = thread.frames;
        self.position = Some(thread.resume);
        self.last_sequence = Some(thread.resume.sequence());
        true
    }

    /// Ends every thread but the oldest where the story is about to go back to a snapshot, so that a closure the snapshot knows nothing of keeps what the thread that made it held. It is no write of the story's.
    pub(super) fn end_threads(&mut self) {
        while let Some(thread) = self.threads.pop() {
            for link in &thread.links {
                self.heap.move_cell(link.original, link.kept);
            }
        }
    }

    /// Gives the captured variables of each thread that waits past the first `floor` back to it, so that what runs next reads and writes those of the thread that ran when `floor` threads waited, until [`Story::lend_again`].
    pub(super) fn hand_back(&mut self, floor: usize) {
        let threads = self.threads.waiting.iter().skip(floor).rev();
        for link in threads.flat_map(|thread| &thread.links) {
            self.heap.move_cell(link.original, link.kept);
        }
    }

    /// Makes the variables that [`Story::hand_back`] gave back refer to the forks' again, and keeps what each of them holds by now for when its fork ends.
    pub(super) fn lend_again(&mut self, floor: usize) {
        let threads = self.threads.waiting.iter_mut().skip(floor);
        for link in threads.flat_map(|thread| &mut thread.links) {
            link.kept = self.heap.cell(link.original).unwrap_or(Value::Nil);
            self.heap.move_cell(link.original, Value::VarPtr(link.copy));
        }
    }

    /// Gives each captured variable back to the thread that waits where the fork no longer holds the local that stood in its place. It is called wherever the fork may have dropped a local, and costs a look at one length where no thread waits.
    pub(super) fn release_links(&mut self) {
        let Some(thread) = self.threads.waiting.last_mut() else {
            return;
        };
        if thread.links.is_empty() {
            return;
        }
        let frames = &self.frames;
        let holds = |link: &Link| frames.captured(link.place) == Some(link.copy);
        if thread.links.iter().all(holds) {
            return;
        }
        let (kept, dropped): (Vec<Link>, Vec<Link>) =
            mem::take(&mut thread.links).into_iter().partition(holds);
        thread.links = kept;
        for link in dropped {
            self.move_variable(link.original, link.kept);
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Scene, Statement};
    use spark_program::{Address, Instruction, IntrinsicOp};

    use crate::fixture::{address_where, library, local_function, number, run, vm, vm_with};
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::value::{SurfaceValue, Value};
    use crate::vm::{Ending, RunOptions, Status, Stop};

    /// The statement `<- <name>`.
    fn fork(name: &str) -> Statement {
        Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym(name)])
    }

    #[test]
    fn a_collection_while_a_fork_runs_keeps_what_the_waiting_thread_s_locals_hold() {
        let mut packed = Packed::new();
        packed.scene(&[
            Statement::new(&[
                Code::Int(1),
                Code::True,
                Code::MakeTable { pairs: 1 },
                Code::Dup,
                Code::call_std("watch", 1),
                Code::Pop,
                Code::local("held"),
            ]),
            fork("side"),
            Statement::new(&[
                Code::call_std("watched", 0),
                Code::global("kept"),
                Code::Nil,
                Code::set("held"),
                Code::call_std("churn", 0),
                Code::Pop,
                Code::call_std("watched", 0),
                Code::global("freed"),
                Code::Done,
            ]),
        ]);
        packed.add_scene(Scene::named(
            "side",
            &[Statement::new(&[Code::call_std("churn", 0), Code::Pop])],
        ));
        let mut vm = vm(&packed);

        run(&mut vm);

        assert_eq!(vm.global("kept"), Ok(SurfaceValue::Bool(true)));
        assert_eq!(vm.global("freed"), Ok(SurfaceValue::Bool(false)));
    }

    /// Pushes how many calls are running, itself among them.
    fn counts_calls(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let running = (0..9).take_while(|level| context.running(*level).is_some());
        let running = running.count();
        context.push(Value::Number(running as f64));
        Ok(1)
    }

    #[test]
    fn a_level_counts_the_calls_of_the_thread_that_runs() {
        let mut packed = Packed::new();
        packed.function(
            Function::named("asks").body(&[Code::call_std("counts_calls", 0), Code::Return]),
        );
        let counts_into =
            |name: &str| Statement::new(&[Code::call_std("counts_calls", 0), Code::global(name)]);
        packed.scene(&[
            counts_into("before"),
            fork("side"),
            counts_into("after"),
            Statement::new(&[Code::Done]),
        ]);
        let asks = Statement::new(&[Code::call("asks", 0), Code::global("inside")]);
        packed.add_scene(Scene::named("side", &[asks]));
        let mut library = library();
        library.define("counts_calls", Builtin::new(counts_calls));
        let mut vm = vm_with(&packed, library);

        run(&mut vm);

        assert_eq!(vm.global("before"), Ok(number(2.0)));
        assert_eq!(vm.global("inside"), Ok(number(3.0)));
        assert_eq!(vm.global("after"), Ok(number(2.0)));
    }

    #[test]
    fn a_handler_runs_inside_the_fork_that_raised_the_error_and_the_thread_then_goes_on() {
        let mut packed = Packed::new();
        packed.function(
            Function::named("forks")
                .statements(&[fork("side"), Statement::new(&[Code::Nil, Code::Return])]),
        );
        packed.scene(&[
            Statement::new(&[
                Code::get("forks"),
                Code::get("counts_calls"),
                Code::call_std("handles", 2),
                Code::global("handled"),
            ]),
            Statement::new(&[Code::call_std("counts_calls", 0), Code::global("after")]),
            Statement::new(&[Code::Done]),
        ]);
        packed.function(Function::named("raises").body(&[
            Code::str("no"),
            Code::call_std("error", 1),
            Code::Return,
        ]));
        let raises = Statement::new(&[Code::call("raises", 0), Code::Pop]);
        packed.add_scene(Scene::named("side", &[raises]));
        let mut library = library();
        library.define("counts_calls", Builtin::new(counts_calls));
        let mut vm = vm_with(&packed, library);

        run(&mut vm);

        assert_eq!(vm.global("handled"), Ok(number(6.0)));
        assert_eq!(vm.global("after"), Ok(number(2.0)));
        assert_eq!(vm.story.threads.waiting(), 0);
    }

    /// The code that calls the function `forks`, whose errors the local function `handler` handles.
    fn guarded() -> [Code; 4] {
        [
            Code::get("forks"),
            Code::get("handler"),
            Code::call_std("handles", 2),
            Code::Pop,
        ]
    }

    /// A story whose function `forks` forks the scene `deep`, which forks `deeper`, which raises an error. Its first scene declares the local `caught` as 1 and the local function `handler`, which adds 1 to it, and goes on with `statements`.
    fn catching(statements: &[Statement]) -> Packed {
        let mut packed = Packed::new();
        packed.function(
            Function::named("forks")
                .statements(&[fork("deep"), Statement::new(&[Code::Nil, Code::Return])]),
        );
        let adds = [
            Code::get("caught"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("caught"),
            Code::Nil,
            Code::Return,
        ];
        let mut scene = Vec::from([
            Statement::new(&[Code::Int(1), Code::local("caught")]),
            local_function("handler", "\0handler", &["raised"], &["caught"], &adds),
        ]);
        scene.extend_from_slice(statements);
        packed.scene(&scene);
        packed.add_scene(Scene::named("deep", &[fork("deeper")]));
        let raises = Statement::new(&[Code::str("no"), Code::call_std("error", 1), Code::Pop]);
        packed.add_scene(Scene::named("deeper", &[raises]));
        packed
    }

    #[test]
    fn what_a_handler_writes_to_its_thread_s_variable_outlives_the_forks_that_the_error_ends() {
        let mut vm = vm(&catching(&[
            Statement::new(&guarded()),
            Statement::new(&guarded()),
            Statement::new(&[Code::get("caught"), Code::global("kept"), Code::Done]),
        ]));

        run(&mut vm);

        assert_eq!(vm.global("kept"), Ok(number(3.0)));
    }

    #[test]
    fn a_handler_called_in_a_fork_writes_the_fork_s_variable_and_not_the_waiting_thread_s() {
        let mut inside = Vec::from([Code::Thread { to: 8 }]);
        inside.extend(guarded());
        inside.extend([Code::get("caught"), Code::global("inside"), Code::Done]);
        let mut vm = vm(&catching(&[
            Statement::new(&inside),
            Statement::new(&[Code::get("caught"), Code::global("after"), Code::Done]),
        ]));

        run(&mut vm);

        assert_eq!(vm.global("inside"), Ok(number(2.0)));
        assert_eq!(vm.global("after"), Ok(number(1.0)));
    }

    #[test]
    fn a_thread_that_forks_itself_without_end_raises_an_overflow() {
        let mut packed = Packed::new();
        packed.scene(&[fork("start")]);
        let mut vm = vm(&packed);

        let ran = vm.run(&RunOptions::default());

        assert!(matches!(
            ran.stop,
            Stop::Ended {
                ending: Some(Ending::Error),
                ..
            }
        ));
        assert_eq!(ran.diagnostics[0].message, "stack overflow");
        assert_eq!(vm.story.threads.waiting(), 0);
    }

    #[test]
    fn a_thread_that_runs_out_leaves_the_story_past_the_statement_that_forked_it() {
        let mut packed = Packed::new();
        packed.scene(&[fork("side"), Statement::new(&[Code::Done])]);
        let nothing = Statement::new(&[Code::Nil, Code::Pop]);
        packed.add_scene(Scene::named("side", &[nothing]));
        let mut vm = vm(&packed);
        let thread = address_where(&vm, |code| matches!(code, Instruction::Thread { .. }));
        let done = address_where(&vm, |code| matches!(code, Instruction::Done { .. }));

        let to_the_end_of_the_fork = RunOptions {
            steps: Some(5),
            ..RunOptions::default()
        };
        vm.run(&to_the_end_of_the_fork);

        let standing = vm.standing();
        assert_eq!(standing.at, Some(done));
        assert_eq!(standing.rests_after, Some(thread));
    }

    #[test]
    fn a_run_pauses_inside_a_fork_and_the_next_goes_on_there_and_then_with_the_thread() {
        let add = |amount: i32| {
            Statement::new(&[
                Code::get("sum"),
                Code::Int(10),
                Code::Intrinsic(IntrinsicOp::Multiply),
                Code::Int(amount),
                Code::Intrinsic(IntrinsicOp::Add),
                Code::set("sum"),
            ])
        };
        let mut packed = Packed::new();
        packed.declare(Statement::new(&[Code::Int(0), Code::global("sum")]));
        packed.scene(&[fork("side"), add(2), Statement::new(&[Code::Done])]);
        packed.add_scene(Scene::named("side", &[add(1)]));
        let mut vm = vm(&packed);
        let thread = address_where(&vm, |code| matches!(code, Instruction::Thread { .. }));
        let after_the_fork = Address::new(thread.chunk(), 4);
        let one = RunOptions {
            steps: Some(1),
            ..RunOptions::default()
        };

        let mut stacks = Vec::new();
        for _ in 0..4 {
            assert_eq!(vm.run(&one).stop, Stop::StepLimit);
            assert_eq!(vm.standing().status, Status::Paused);
            stacks.push(vm.stack());
        }
        run(&mut vm);

        for stack in stacks {
            assert_eq!((stack.len(), stack[0]), (2, after_the_fork));
        }
        assert_eq!(vm.global("sum"), Ok(number(12.0)));
        assert_eq!(vm.stack(), []);
    }
}
