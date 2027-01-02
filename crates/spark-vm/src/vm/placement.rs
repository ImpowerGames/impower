//! Where a position in one version of a program stands in another.
//!
//! A compile gives each statement it writes again a new chunk, so a position inside such a statement names nothing in the next version of the program. A [`Form`] says where the position is in the source instead, as "The saved form" in section 8 of `docs/engine/binary-program.md` describes: the statement among those around it in each body from the flow down, each named by the hash of its source, and the place in the statement. [`Forms`] writes the forms of one program's positions, and a [`Placer`] finds the place each has in another program. A statement that reads as it did is found wherever it went, an edited one by its neighbours, and a place inside a statement's code only where that code is laid out as it was.
//!
//! - `align` lines up two versions of a list of sources.
//! - `form` writes the forms.
//! - `find` places them, by the first five of the seven steps of that section.
//! - `rename` says what a flow that was found under another name is called now.
//! - `symbol` writes what names a symbol from one version of the program to the next.

mod align;
mod find;
mod form;
mod rename;
mod symbol;

use alloc::boxed::Box;
use alloc::vec::Vec;

use spark_program::{Chunk, ChunkId, ChunkPart, ChunkParts, Instruction, LineStart, Mark, Program};

pub(crate) use align::Print;
pub(super) use find::{Arrival, next_after};
pub(crate) use find::{Passed, Placed, Placer, Why, raising};
pub(crate) use form::Forms;
pub(crate) use symbol::{Bound, Owners, SymbolForm};

/// One of the four lists of a statement's parts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PartKind {
    /// The functions written in the statement.
    Function,
    /// Its alternators.
    Alternator,
    /// Its choices.
    Choice,
    /// What heads each of its other bodies.
    Head,
}

impl PartKind {
    /// Every kind, in the order a statement's parts are looked through.
    pub(crate) const ALL: [Self; 4] = [Self::Function, Self::Alternator, Self::Choice, Self::Head];

    /// The parts of this kind among `parts`.
    pub(crate) fn of(self, parts: &ChunkParts) -> &[ChunkPart] {
        match self {
            Self::Function => &parts.functions,
            Self::Alternator => &parts.alternators,
            Self::Choice => &parts.choices,
            Self::Head => &parts.heads,
        }
    }
}

/// Which of a script's declarations a listing holds. The two are told apart because one line of source can be a statement of each.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Role {
    /// Those that declare a global.
    Globals,
    /// The others: the write of a member function and the call of a file that runs at the top level.
    Writes,
}

impl Role {
    /// The role of the declaration that `chunk` is.
    pub(crate) fn of(chunk: &Chunk) -> Self {
        let declares = chunk.code().iter().any(|instruction| {
            if let Instruction::SetVar { assignment, .. } = instruction {
                assignment.declares() && assignment.is_global()
            } else {
                matches!(instruction, Instruction::DeclareValue(_))
            }
        });
        if declares {
            Self::Globals
        } else {
            Self::Writes
        }
    }
}

/// The prints of the statements of one body, as they stood around the positions that were written.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Listing {
    /// How many statements the body held.
    pub(crate) length: usize,
    /// The stretches of the body that are listed, none of which touches another.
    pub(crate) windows: Vec<Window>,
}

/// One stretch of a body.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Window {
    /// The place of its first statement in the body.
    pub(crate) from: usize,
    /// The print of each statement.
    pub(crate) prints: Vec<Print>,
}

impl Listing {
    /// The window that holds the statement at `entry`, and the statement's place in it.
    pub(crate) fn window(&self, entry: usize) -> Option<(&Window, usize)> {
        self.windows.iter().find_map(|window| {
            let at = entry.checked_sub(window.from)?;
            (at < window.prints.len()).then_some((window, at))
        })
    }

    /// The print of the statement at `entry`, where a window holds it.
    pub(crate) fn print(&self, entry: usize) -> Option<Print> {
        let (window, at) = self.window(entry)?;
        window.prints.get(at).copied()
    }
}

/// What a set of forms refers to: each body they stand in and each list of parts they name one of.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Source {
    pub(crate) listings: Vec<Listing>,
    pub(crate) parts: Vec<PartList>,
}

/// The parts of one kind that a statement had.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PartList {
    /// Their kind.
    pub(crate) kind: PartKind,
    /// The print of each.
    pub(crate) prints: Vec<Print>,
}

/// A part of a statement.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct PartRef {
    /// The list of the statement's parts of that kind, among the lists of a [`Source`].
    pub(crate) list: usize,
    pub(crate) kind: PartKind,
    /// The part's place in the list.
    pub(crate) index: usize,
}

/// One body on the way from a flow down to a position, and where in it the way goes on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Level {
    /// The body's listing in a [`Source`].
    pub(crate) listing: usize,
    /// The place of the statement among those listed, or their number for the end of the body.
    pub(crate) entry: usize,
    /// Whose body it is.
    pub(crate) of: BodyOf,
}

/// Whose body a level is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum BodyOf {
    /// That of the flow with this qualified name.
    Flow(Box<[u8]>),
    /// The declarations with one role of the script with this uri.
    Script(Box<[u8]>, Role),
    /// That of a block of the statement one level up.
    Block {
        /// What heads the block.
        head: Head,
        /// The layout of the statement's code where the block is a loop's, whose variables a frame inside it holds.
        looped: Option<Print>,
        /// How many scopes the statement has open around the block's body, or `None` where that is not known, as in a save of the TypeScript VM's.
        scopes: Option<usize>,
    },
}

/// What a block is found again by.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Head {
    /// The part of the statement that the block's body belongs to.
    Part(PartRef),
    /// The block's place among the statement's, for one that belongs to no part.
    Index(u32),
}

/// A position as a place in the source.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Form {
    /// The bodies the position is in, the flow's own first.
    pub(crate) levels: Vec<Level>,
    /// Where in its statement the position is.
    pub(crate) anchor: Anchor,
    /// What the entries of the flows around the position bound, where a frame that stands there holds it. A choice has none.
    pub(crate) bound: Option<Bound>,
}

/// Where in its statement a position is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Anchor {
    /// At its start.
    Start,
    /// Past the last statement of the body.
    End,
    /// Past the last instruction of its code.
    Done,
    /// Where the statement goes on after the body that belongs to a part.
    After(PartRef),
    /// Where a `break` in the body that belongs to a part goes on.
    Break(PartRef),
    /// Where a choice goes on once it is taken.
    Choice(PartRef),
    /// Inside its code, which has this layout.
    Inside(Offset, Print),
}

/// A place in a statement's code, counted in what the layout of the code is the hash of. An edge of a printed value and the start of a line that goes on are no part of that, so the same layout can hold them at other places.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Offset {
    /// How many words of the layout stand before the place.
    pub(crate) written: u32,
    /// How many instructions that are no part of the layout stand between the last of those words and the place.
    pub(crate) unwritten: u32,
}

/// How many words of a statement's layout an instruction is.
fn words_of(instruction: &Instruction) -> u32 {
    let is_unwritten = matches!(
        instruction,
        Instruction::Run(Mark::ValueOpen | Mark::ValueClose)
            | Instruction::LineStart(LineStart::Continues)
    );
    if is_unwritten {
        0
    } else if let Instruction::MakeClosure { captures, .. } = instruction {
        captures.saturating_add(6).saturating_mul(2)
    } else {
        2
    }
}

impl Offset {
    /// The place of the instruction `instruction` of `chunk`, or the end of its code.
    fn of(chunk: &Chunk, instruction: u32) -> Self {
        let before = chunk.code().iter().take(instruction as usize);
        before.fold(Self::default(), |offset, instruction| {
            match words_of(instruction) {
                0 => Self {
                    unwritten: offset.unwritten.saturating_add(1),
                    ..offset
                },
                words => Self {
                    written: offset.written.saturating_add(words),
                    unwritten: 0,
                },
            }
        })
    }

    /// The instruction of `chunk` that stands at the place, or `None` where the code ends before it.
    pub(crate) fn instruction(self, chunk: &Chunk) -> Option<u32> {
        let mut at = Self::default();
        let mut instruction: u32 = 0;
        let mut code = chunk.code().iter().map(words_of).peekable();
        while at.written < self.written {
            at.written = at.written.saturating_add(code.next()?);
            instruction = instruction.saturating_add(1);
        }
        while at.unwritten < self.unwritten && code.next_if_eq(&0).is_some() {
            at.unwritten = at.unwritten.saturating_add(1);
            instruction = instruction.saturating_add(1);
        }
        Some(instruction)
    }
}

/// The instruction of `now` that stands where the instruction `instruction` of `was` does, where the two statements have one layout.
pub(super) fn same_place(was: &Chunk, instruction: u32, now: &Chunk) -> Option<u32> {
    if was.layout_hash() == now.layout_hash() {
        Offset::of(was, instruction).instruction(now)
    } else {
        None
    }
}

/// The instruction that raises a choice, and the one the choice goes on at.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ChoiceCode {
    /// The instruction that raises it.
    pub(crate) at: u32,
    /// The one it goes on at.
    pub(crate) to: u32,
}

/// The instructions that raise the choices of the statement `chunk`, in the order of its parts, or `None` where the program lists another number of choices among its parts.
pub(crate) fn choices_of(program: &Program, chunk: &Chunk) -> Option<Vec<ChoiceCode>> {
    let code = (0..).zip(chunk.code());
    let raised = code.filter_map(|(at, instruction)| {
        if let Instruction::Choice { to, .. } = instruction {
            Some(ChoiceCode { at, to: *to })
        } else {
            None
        }
    });
    let raised: Vec<ChoiceCode> = raised.collect();
    let parts = program.chunk_parts(chunk.id())?;
    (parts.choices.len() == raised.len()).then_some(raised)
}

/// The prints of the parts of one kind that the statement `chunk` has.
pub(crate) fn prints_of(program: &Program, chunk: ChunkId, kind: PartKind) -> Vec<Print> {
    let parts = program.chunk_parts(chunk).map(|parts| kind.of(parts));
    let parts = parts.unwrap_or_default().iter();
    parts
        .map(|part| align::print_of(part.fingerprint()))
        .collect()
}
