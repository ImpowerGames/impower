//! Where a story stands, what it executes next, and how it comes to an end.
//!
//! A story stands at a [`Position`], the instruction it executes next, or nowhere once it has stopped. A position names a sequence, an entry of it and an instruction of that entry's chunk. Past the last instruction of a statement stands the next statement of the same body. Past the last statement of a block's body the story goes on in the statement that entered the block, where the block's row says, and past the last statement of a flow's own body the flow has run out.
//!
//! While an instruction runs, the story stands right after it in the same statement, which is where a call or a tunnel returns to and where a forked thread's statement goes on. The story moves on to the next statement once the instruction is done. How it goes to a place elsewhere is the concern of `divert` and `land`.
//!
//! A flow ends at an instruction that says so, or where it runs out. The end of a forked thread's is the end of that thread alone. The end of one that the VM waits for, as it waits for a scene that a caller outside the VM called, ends the wait. Any other stops the story: it shows the choices that were raised as a menu where there are any, or goes on by itself with a fallback among them ([`super::choice`]), and otherwise that is its end, which an [`Ended`] describes.

use alloc::vec::Vec;

use spark_program::{Address, Block, Chunk, Instruction, Program, SequenceId};

use super::call::Caller;
use super::frame::{BlockEntry, FrameKind};
use super::{Story, Vm};
use crate::error::Fault;
use crate::heap::{Digest, Digester};
use crate::host::Host;
use crate::native::VmAbort;

/// A place in a program's code: an instruction of one statement of one body.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Position {
    sequence: SequenceId,
    entry: usize,
    instruction: u32,
}

impl Position {
    /// The instruction `instruction` of the statement at `entry` of `sequence`.
    pub(crate) const fn new(sequence: SequenceId, entry: usize, instruction: u32) -> Self {
        Self {
            sequence,
            entry,
            instruction,
        }
    }

    /// The sequence that holds the statement.
    pub(crate) const fn sequence(self) -> SequenceId {
        self.sequence
    }

    /// The statement's place in its sequence.
    pub(crate) const fn entry(self) -> usize {
        self.entry
    }

    /// The instruction's place in its statement.
    pub(crate) const fn instruction(self) -> u32 {
        self.instruction
    }

    /// The same statement's instruction `instruction`.
    pub(crate) const fn at(self, instruction: u32) -> Self {
        Self {
            instruction,
            ..self
        }
    }
}

impl Digest for Position {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        to.number(u64::from(self.sequence.get()));
        to.count(self.entry);
        to.number(u64::from(self.instruction));
    }
}

/// How a story came to its end.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ending {
    /// The story reached a statement that ends it.
    Fin,
    /// The story ran out of story.
    Out,
    /// The story raised an error.
    Error,
}

/// The end of a story.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Ended {
    /// How it came.
    pub(crate) ending: Ending,
    /// The instruction it came at, or `None` for an error, whose diagnostic says where it was raised, and for a story that ran out before it executed anything.
    pub(crate) address: Option<Address>,
    /// Whether it came at a tunnel's return that had no tunnel to return from.
    pub(crate) tunnel_return: bool,
}

/// What a story is doing, which decides what runs next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// The story stands nowhere, as when it has ended or its program has no beginning. Nothing runs until it is placed.
    Stopped,
    /// The story stands between two lines, and a run plays the next.
    Ready,
    /// The story stands inside a line, where a limit stopped a run, and a run goes on with the line.
    Paused,
    /// The story shows a menu, and nothing runs until one of its choices is taken.
    Choosing,
}

/// Where a story stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Standing {
    /// What the story is doing.
    pub status: Status,
    /// Whether the story is as its declarations left it: not started, run or called since.
    pub untouched: bool,
    /// The instruction the next run executes first, or `None` when the story is stopped, shows a menu or stands at the end of a body.
    pub at: Option<Address>,
    /// The instruction executed last, or `None` when the story has executed none since it was last placed.
    pub previous: Option<Address>,
    /// When the story stands at the start of a statement that follows another in the same body, that earlier statement.
    pub rests_after: Option<Address>,
    /// How many frames are on the call stack.
    pub call_depth: u32,
}

/// The instruction a story executes next.
#[derive(Clone, Copy, Debug)]
pub(super) struct Next {
    /// The instruction.
    pub(super) instruction: Instruction,
    /// Its address.
    pub(super) address: Address,
    /// Where it stands.
    pub(super) at: Position,
    /// Whether it is the last of its statement.
    pub(super) last: bool,
}

impl<H: Host> Vm<H> {
    /// Where the story stands.
    #[must_use]
    pub fn standing(&self) -> Standing {
        self.story.standing()
    }

    /// The address at which each frame of each thread goes on once the one above it has returned, thread by thread and the outermost frame first, each thread that waits followed by the address at which it goes on. The last is the instruction the next run executes first, where there is one. An address can be the one right after a statement's last instruction, where a call or a tunnel is what a statement ends with.
    #[must_use]
    pub fn stack(&self) -> Vec<Address> {
        self.story.stack_addresses()
    }
}

impl Story {
    /// Takes the story off its program: it stands nowhere, its stack holds nothing, no function is being called, no thread waits and no choice is raised, and nothing runs until it is placed. Every thread ends, so a closure that outlives the story's flow keeps what the thread that made it held.
    pub(super) fn stop(&mut self) {
        while self.end_thread(0) {}
        self.halt();
        self.last_sequence = None;
        self.choices.clear();
        self.frames.reset();
        self.threads.begin_first();
        self.watches.leave_frames();
    }

    /// Leaves the story standing nowhere, with nothing on its stack. The call stack stays as it is.
    fn halt(&mut self) {
        self.position = None;
        self.paused = false;
        self.stack.clear();
    }

    /// Ends the flow that is running, where `ended` is what that is for the story where the flow is the story's own and raised no choice. A forked thread ends alone, and the thread it was forked from goes on. A flow that the VM waits for ends the wait, unless it goes on with a fallback: a scene that a caller outside the VM called does so inside a tunnel of its own. The call stack of a story that ended this way, or that shows a menu, stays as the end found it, so a caller sees the tunnels the story is inside.
    pub(super) fn end_flow(&mut self, ended: Ended) -> Result<(), Fault> {
        if self.end_thread(self.thread_floor()) {
            self.settle();
            return Ok(());
        }
        let Some(waited) = self.waiting.last().copied() else {
            if !self.take_fallback() {
                if !self.open_menu() {
                    self.ended = Some(ended);
                }
                self.halt();
            }
            return Ok(());
        };
        let own = waited.depth.saturating_add(1);
        let in_tunnel = waited.caller == Caller::Outside && self.frames.depth() > own;
        if in_tunnel && self.take_fallback() {
            return Ok(());
        }
        self.finish_waited()
    }

    /// How many of the threads that wait do not belong to the code that is running: those that waited when the VM began to wait for that code.
    pub(super) fn thread_floor(&self) -> usize {
        self.waiting.last().map_or(0, |waited| waited.threads)
    }

    /// `Done`: ends the flow that is running, as running out of it does.
    pub(super) fn done(&mut self) -> Result<(), Fault> {
        self.end_flow(Ended {
            ending: Ending::Out,
            address: self.previous,
            tunnel_return: false,
        })
    }

    /// `End`: ends the story, with every thread and every tunnel that is open. Where the VM waits for the flow that is running, the end is that flow's alone.
    pub(super) fn end_story(&mut self) -> Result<(), Fault> {
        if !self.waiting.is_empty() {
            return self.finish_waited();
        }
        self.ended = Some(Ended {
            ending: Ending::Fin,
            address: self.running,
            tunnel_return: false,
        });
        self.stop();
        self.line.abandon_end();
        self.previous = None;
        Ok(())
    }

    /// Ends the flow that is running because its body holds nothing more. A function returns before its body ends, so the body of one that ran out ends the story with an error.
    pub(super) fn run_out(&mut self) -> Result<(), Fault> {
        match self.frames.top().map(|top| top.kind) {
            Some(FrameKind::Function) => Err(VmAbort::RanOut.into()),
            Some(FrameKind::Flow | FrameKind::Tunnel | FrameKind::Scene) | None => self.done(),
        }
    }

    /// Whether the story stands nowhere.
    pub(super) const fn has_stopped(&self) -> bool {
        self.position.is_none()
    }

    /// The instruction the story executes next in the body it stands in, or `None` when it has stopped or stands at the end of that body.
    pub(super) fn next(&self) -> Option<Next> {
        next(&self.program, self.position?)
    }

    /// The instruction the story executes next, once it has left every block whose body it stands at the end of. `None` when it has stopped, and when the body the newest frame runs has run out.
    pub(super) fn fetch(&mut self) -> Option<Next> {
        loop {
            if let Some(next) = self.next() {
                return Some(next);
            }
            self.position?;
            let left = self.frames.leave_block()?;
            let block = *self.block(left)?;
            if block.form.has_pass_scope() {
                self.frames.end_scope();
                self.release_links();
            }
            self.position = Some(Position::new(left.sequence, left.entry, block.resume));
        }
    }

    /// The chunk of the statement at `entry` of `sequence`.
    pub(super) fn chunk(&self, sequence: SequenceId, entry: usize) -> Option<&Chunk> {
        let chunks = self.program.sequence(sequence)?.chunks();
        chunks.get(entry).map(AsRef::as_ref)
    }

    /// The row of a block that a frame is inside, in the statement that entered it.
    pub(super) fn block(&self, entered: BlockEntry) -> Option<&Block> {
        let chunk = self.chunk(entered.sequence, entered.entry)?;
        chunk.blocks().get(entered.block as usize)
    }

    /// Moves the story to the instruction `to` of the statement it is executing, or to just past the statement's last.
    pub(super) fn jump(&mut self, to: u32) {
        self.position = self.executing.map(|at| at.at(to));
    }

    /// Moves the story on to the next statement where it stands just past the last instruction of one.
    pub(super) fn settle(&mut self) {
        if let Some(at) = self.position
            && let Some(chunk) = self.chunk(at.sequence, at.entry)
            && at.instruction as usize >= chunk.code().len()
        {
            self.position = Some(Position::new(at.sequence, at.entry.saturating_add(1), 0));
        }
    }

    /// The addresses that [`Vm::stack`] gives.
    fn stack_addresses(&self) -> Vec<Address> {
        let address = |at: Position| {
            let chunk = self.chunk(at.sequence, at.entry)?;
            Some(chunk.address(at.instruction))
        };
        let mut addresses = Vec::new();
        for (frames, resume) in self.threads.stacks() {
            addresses.extend(frames.returns().filter_map(address));
            addresses.extend(address(resume));
        }
        addresses.extend(self.frames.returns().filter_map(address));
        addresses.extend(self.next().map(|next| next.address));
        addresses
    }

    pub(super) fn standing(&self) -> Standing {
        let status = if self.choices.is_menu() {
            Status::Choosing
        } else if self.has_stopped() {
            Status::Stopped
        } else if self.paused {
            Status::Paused
        } else {
            Status::Ready
        };
        Standing {
            status,
            untouched: self.untouched,
            at: self.next().map(|next| next.address),
            previous: self.previous,
            rests_after: self
                .position
                .and_then(|position| statement_before(&self.program, position)),
            call_depth: u32::try_from(self.frames.depth()).unwrap_or(u32::MAX),
        }
    }
}

/// Whether an instruction of the body that `position` stands in comes next there.
pub(super) fn executes(program: &Program, position: Position) -> bool {
    next(program, position).is_some()
}

/// The instruction at `position`, or the first one after it when the statements from there on hold no code.
fn next(program: &Program, position: Position) -> Option<Next> {
    let chunks = program.sequence(position.sequence)?.chunks();
    let mut instruction = position.instruction;
    for (entry, chunk) in chunks.iter().enumerate().skip(position.entry) {
        if let Some(found) = chunk.code().get(instruction as usize) {
            let after = (instruction as usize).saturating_add(1);
            return Some(Next {
                instruction: *found,
                address: chunk.address(instruction),
                at: Position::new(position.sequence, entry, instruction),
                last: after >= chunk.code().len(),
            });
        }
        instruction = 0;
    }
    None
}

/// The statement before the one `position` stands at the start of, in the same body.
fn statement_before(program: &Program, position: Position) -> Option<Address> {
    let before = position
        .entry
        .checked_sub(1)
        .filter(|_| position.instruction == 0)?;
    let chunk = program.sequence(position.sequence)?.chunks().get(before)?;
    Some(chunk.address(0))
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;

    use spark_program::{Address, Program};

    use crate::error::Diagnostic;
    use crate::heap::Table;
    use crate::host::{Host, LogLevel};
    use crate::native::{Builtin, Library, NativeContext, NativeFault};
    use crate::vm::{LineEnd, RunOptions, StartTarget, Stop, Vm, VmOptions};

    #[derive(Debug)]
    struct Silent;

    impl Host for Silent {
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

        fn toggle_console(&mut self, _: crate::Console) {}

        fn progress(&mut self, _at: Option<Address>) {}
    }

    fn shows_nothing(_context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        Ok(0)
    }

    #[test]
    fn a_start_leaves_nothing_of_the_line_the_story_was_writing() {
        let plain_line = spark_corpus::program(
            "smoke",
            "scenes-without-explicit-done-auto-terminate-cleanly",
        )
        .unwrap();
        let mut library = Library::new();
        library.define("display", Builtin::new(shows_nothing));
        let program = Arc::new(Program::from_bytes(&plain_line).unwrap());
        let options = VmOptions::default();
        let (mut vm, _) = Vm::new(program, Arc::new(library), Silent, options).unwrap();
        let table = vm.story.heap.new_table(Table::new());
        vm.story.show(table).unwrap();
        vm.story.end_line(LineEnd::Offered);
        assert_eq!(vm.story.line.length(), 1);

        vm.start(&StartTarget::Beginning, None).unwrap();

        assert_eq!(vm.story.line.length(), 0);
        assert!(!vm.story.line.join());
        let stop = vm.run(&RunOptions::default()).stop;
        assert!(matches!(stop, Stop::Ended { last: None, .. }));
    }
}
