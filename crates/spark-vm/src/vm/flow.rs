//! Where a story goes next: scenes, branches, jumps, tunnels and threads.
//!
//! A story stands at a [`Position`], the instruction it executes next, or nowhere once it has stopped. A position names a sequence, an entry of it and an instruction of that entry's chunk, and it moves forward only: past the last instruction of a statement stands the next statement of the same body, and past the last statement the story has run out.

use spark_program::{Address, Instruction, Program, SequenceId};

use super::{Story, Vm};
use crate::host::Host;

/// How many frames the call stack of a story holds: the one its flow runs in.
const FRAMES: u32 = 1;

/// A place in a program's code: an instruction of one statement of one body.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Position {
    sequence: SequenceId,
    entry: usize,
    instruction: u32,
}

/// What a story is doing, which decides what runs next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// The story stands nowhere, as when it has ended or its program has no beginning. Nothing runs until it is placed.
    Stopped,
    /// The story stands between two lines, and a run plays the next.
    Ready,
}

/// Where a story stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Standing {
    /// What the story is doing.
    pub status: Status,
    /// Whether the story is as its declarations left it: not started and not run since.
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
    /// Where the story stands once it has executed the instruction.
    pub(super) after: Position,
}

impl<H: Host> Vm<H> {
    /// Places the story at its beginning with nothing on its stack, and leaves it ready. A program that has no beginning leaves it stopped.
    ///
    /// A story that [`Vm::new`] left at its beginning needs no start: a run plays it from there. A start abandons whatever line the story was writing, and the story is no longer untouched.
    pub fn start(&mut self) {
        self.story.place_at_beginning();
        self.story.untouched = false;
    }

    /// Where the story stands.
    #[must_use]
    pub fn standing(&self) -> Standing {
        self.story.standing()
    }
}

impl Story {
    /// Puts the story at the top of its program's beginning, or nowhere when the program has none, having executed nothing and written nothing.
    pub(super) fn place_at_beginning(&mut self) {
        let beginning = self.program.beginning();
        self.position = beginning.map(|sequence| Position {
            sequence,
            entry: 0,
            instruction: 0,
        });
        self.previous = None;
        self.stack.clear();
        self.line.clear();
    }

    /// Takes the story off its program: it stands nowhere, its stack holds nothing, and nothing runs until it is placed.
    pub(super) fn stop(&mut self) {
        self.position = None;
        self.stack.clear();
    }

    /// Whether the story stands nowhere.
    pub(super) const fn has_stopped(&self) -> bool {
        self.position.is_none()
    }

    /// The instruction the story executes next, or `None` when it has stopped or run out of its body.
    pub(super) fn next(&self) -> Option<Next> {
        next(&self.program, self.position?)
    }

    /// Moves the story to `position`, having executed the instruction at `address`.
    pub(super) fn advance(&mut self, address: Address, position: Position) {
        self.previous = Some(address);
        self.position = Some(position);
    }

    pub(super) fn standing(&self) -> Standing {
        Standing {
            status: if self.has_stopped() {
                Status::Stopped
            } else {
                Status::Ready
            },
            untouched: self.untouched,
            at: self.next().map(|next| next.address),
            previous: self.previous,
            rests_after: self
                .position
                .and_then(|position| statement_before(&self.program, position)),
            call_depth: FRAMES,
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
                (entry, instruction.saturating_add(1))
            } else {
                (entry.saturating_add(1), 0)
            };
            let after = Position {
                sequence: position.sequence,
                entry: after.0,
                instruction: after.1,
            };
            return Some(Next {
                instruction: *found,
                address: chunk.address(instruction),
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

    use crate::heap::Table;
    use crate::host::{Host, LogLevel};
    use crate::native::{Library, NativeContext};
    use crate::vm::Vm;

    #[derive(Debug)]
    struct Silent;

    impl Host for Silent {
        fn log(&mut self, _level: LogLevel, _text: &str) {}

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

    fn shows_nothing(_context: &mut NativeContext<'_>) {}

    #[test]
    fn a_start_leaves_nothing_of_the_line_the_story_was_writing() {
        let plain_line = spark_corpus::program(
            "smoke",
            "scenes-without-explicit-done-auto-terminate-cleanly",
        )
        .unwrap();
        let mut library = Library::new();
        library.define("display", shows_nothing);
        let program = Arc::new(Program::from_bytes(&plain_line).unwrap());
        let mut vm = Vm::new(program, Arc::new(library), Silent).unwrap().0;
        let table = vm.story.heap.new_table(Table::new());
        vm.story.line.show(table, &vm.story.heap);
        vm.story.line.end();

        vm.start();

        assert!(!vm.story.line.has_ended());
        assert_eq!(vm.story.line.beat(&vm.story.heap), None);
    }
}
