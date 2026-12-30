//! Where a story goes next: scenes, branches, jumps, tunnels and threads.
//!
//! A story stands at a [`Position`], the instruction it executes next, or nowhere once it has stopped. A position names a sequence, an entry of it and an instruction of that entry's chunk. Past the last instruction of a statement stands the next statement of the same body. Past the last statement of a block's body the story goes on in the statement that entered the block, where the block's row says, and past the last statement of a flow's own body the story has run out.

use spark_program::{Address, Block, Chunk, Instruction, Program, SequenceId};

use super::frame::BlockEntry;
use super::{Story, Vm};
use crate::host::Host;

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

/// What a story is doing, which decides what runs next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// The story stands nowhere, as when it has ended or its program has no beginning. Nothing runs until it is placed.
    Stopped,
    /// The story stands between two lines, and a run plays the next.
    Ready,
    /// The story stands inside a line, where a limit stopped a run, and a run goes on with the line.
    Paused,
}

/// Where a story stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Standing {
    /// What the story is doing.
    pub status: Status,
    /// Whether the story is as its declarations left it: not started, run or called since.
    pub untouched: bool,
    /// The instruction the next run executes first, or `None` when the story is stopped or stands at the end of a body.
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
    /// Where the story stands once it has executed the instruction.
    pub(super) after: Position,
}

impl<H: Host> Vm<H> {
    /// Places the story at its beginning with nothing on its stack and no function called, and leaves it ready. A program that has no beginning leaves it stopped.
    ///
    /// A story that [`Vm::new`] left at its beginning needs no start: a run plays it from there. A start abandons whatever line the story was writing, and the story is no longer untouched.
    pub fn start(&mut self) {
        self.story.place_at_beginning();
        self.story.line.clear();
        self.story.untouched = false;
    }

    /// Where the story stands.
    #[must_use]
    pub fn standing(&self) -> Standing {
        self.story.standing()
    }
}

impl Story {
    /// Puts the story at the top of its program's beginning, or nowhere when the program has none, having executed nothing and called nothing.
    pub(super) fn place_at_beginning(&mut self) {
        let beginning = self.program.beginning();
        self.position = beginning.map(|sequence| Position::new(sequence, 0, 0));
        self.previous = None;
        self.paused = false;
        self.stack.clear();
        self.callees.clear();
        self.frames.reset();
    }

    /// Takes the story off its program: it stands nowhere, its stack holds nothing, no function is being called, and nothing runs until it is placed.
    pub(super) fn stop(&mut self) {
        self.position = None;
        self.paused = false;
        self.stack.clear();
        self.callees.clear();
        self.frames.reset();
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

    /// Moves the story to `position`, having executed the instruction at `address`.
    pub(super) const fn advance(&mut self, address: Address, position: Position) {
        self.previous = Some(address);
        self.position = Some(position);
    }

    /// Moves the story to the instruction `to` of the statement it is executing, or to the next statement when `to` is just past the statement's last instruction.
    pub(super) fn jump(&mut self, to: u32) {
        let Some(at) = self.executing else {
            return;
        };
        let length = self
            .chunk(at.sequence, at.entry)
            .map(|chunk| chunk.code().len());
        let within = length.is_some_and(|length| (to as usize) < length);
        self.position = Some(if within {
            at.at(to)
        } else {
            Position::new(at.sequence, at.entry.saturating_add(1), 0)
        });
    }

    pub(super) fn standing(&self) -> Standing {
        let status = if self.has_stopped() {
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

/// The instruction at `position`, or the first one after it when the statements from there on hold no code.
fn next(program: &Program, position: Position) -> Option<Next> {
    let chunks = program.sequence(position.sequence)?.chunks();
    let mut instruction = position.instruction;
    for (entry, chunk) in chunks.iter().enumerate().skip(position.entry) {
        if let Some(found) = chunk.code().get(instruction as usize) {
            let within = (instruction as usize) < chunk.code().len().saturating_sub(1);
            let after = if within {
                Position::new(position.sequence, entry, instruction.saturating_add(1))
            } else {
                Position::new(position.sequence, entry.saturating_add(1), 0)
            };
            return Some(Next {
                instruction: *found,
                address: chunk.address(instruction),
                at: Position::new(position.sequence, entry, instruction),
                after,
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
    use crate::vm::{LineEnd, RunOptions, Stop, Vm, VmOptions};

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
        vm.story.show(table);
        vm.story.end_line(LineEnd::Offered);
        assert_eq!(vm.story.line.length(), 1);

        vm.start();

        assert_eq!(vm.story.line.length(), 0);
        assert!(!vm.story.line.join());
        let stop = vm.run(&RunOptions::default()).stop;
        assert!(matches!(stop, Stop::Ended { last: None, .. }));
    }
}
