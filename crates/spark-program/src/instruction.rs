//! The decoded instructions of a chunk.
//!
//! An [`Instruction`] is what one pair of a chunk's words says, with each operand held to the program, so whatever runs a program matches on it and never reads a word: an index is one its table holds, a block is one of the chunk's, and a jump lands on an instruction of the chunk or just past its last. The `decode` module reads the pairs.

use core::num::NonZeroU16;

use crate::intrinsic::IntrinsicOp;
use crate::symbol::SymbolId;
use crate::table::{NumberIndex, StringIndex};

/// What a [`Instruction::Str`] pushes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StrForm {
    /// The string itself.
    String,
    /// Story text whose one text part is the string, or with no part when the string is empty.
    StoryText,
}

/// What a [`Instruction::EndString`] pushes of the output it captured.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CaptureForm {
    /// The captured text, as a string.
    String,
    /// The captured parts, as story text.
    StoryText,
}

/// Whether a line begins a beat of its own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineStart {
    /// The line begins a beat.
    Begins,
    /// The line goes on with the beat before it after a click.
    Continues,
}

/// A value that needs no table.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Constant {
    /// Luau's nil.
    Nil,
    /// What a call that returned nothing gives.
    Void,
    /// True.
    True,
    /// False.
    False,
    /// What stands in the table of an `override` for a property that the block clears.
    Cleared,
}

/// The mark a [`Instruction::Run`] writes among a line's parts. An index is one of the program's pool of the mark's kind.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    /// A tag of [`Program::tags`](crate::Program::tags).
    Tag(u32),
    /// A directive of [`Program::directives`](crate::Program::directives).
    Directive(u32),
    /// Text that is shown as it is written.
    Raw(StringIndex),
    /// The edge where a printed value begins.
    ValueOpen,
    /// The edge where a printed value ends.
    ValueClose,
    /// A directive of [`Program::directives`](crate::Program::directives) whose text is the parts up to the [`Mark::DirectiveClose`] that matches.
    DirectiveOpen(u32),
    /// The end of the text of the nearest open directive.
    DirectiveClose,
}

/// Which variable of a name a pointer names.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PointerScope {
    /// The variable the name reads in the current frame.
    Nearest,
    /// The cell one declaration of the name holds in the root frame's own scope.
    RootSlot,
    /// The global of the name.
    Global,
}

/// How the last value of a table constructor is taken.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LastValue {
    /// As one value, as every value before it is.
    One,
    /// As all of its values, the first at its key and the others at the whole-number keys after it.
    Spread,
}

/// Where a table constructor stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TableForm {
    /// Anywhere a value does.
    Plain,
    /// As a property of a definition or inside the table given to `new`, so that the fields it leaves out are filled in.
    Written,
}

/// What a [`Instruction::SetVar`] writes to, and how.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Assignment(u8);

impl Assignment {
    const DECLARES: u8 = 1;
    const GLOBAL: u8 = 2;
    const VARARGS: u8 = 4;
    const INITIALIZES: u8 = 8;
    const ROOT_SLOTTED: u8 = 16;

    /// The flags the format defines.
    pub(crate) const DEFINED: u8 = 31;

    /// The assignment that `flags` write, which are among [`Assignment::DEFINED`].
    pub(crate) const fn new(flags: u8) -> Self {
        Self(flags)
    }

    /// Whether the write declares the variable.
    #[must_use]
    pub const fn declares(self) -> bool {
        self.0 & Self::DECLARES != 0
    }

    /// Whether the variable is a global.
    #[must_use]
    pub const fn is_global(self) -> bool {
        self.0 & Self::GLOBAL != 0
    }

    /// Whether the variable is the one a variadic function's `...` reads, which keeps every value of a multiple value.
    #[must_use]
    pub const fn keeps_every_value(self) -> bool {
        self.0 & Self::VARARGS != 0
    }

    /// Whether the write is part of the declaration before it, as that of a `local function` which calls itself is.
    #[must_use]
    pub const fn initializes(self) -> bool {
        self.0 & Self::INITIALIZES != 0
    }

    /// Whether the name has a slot for each of its declarations in the root frame's own scope.
    #[must_use]
    pub const fn is_root_slotted(self) -> bool {
        self.0 & Self::ROOT_SLOTTED != 0
    }
}

/// What a [`Instruction::CountOf`] pushes of a flow or a label.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CountForm {
    /// How many times the story visited it.
    Visits,
    /// How many turns passed since the story visited it.
    TurnsSince,
    /// How many times the story visited it, as the count a condition asks whether there was any visit of.
    Visited,
}

/// How a [`Instruction::Native`] takes its arguments off the stack.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NativeForm {
    /// The values the function takes, which the code pushed to its arity.
    Fixed,
    /// The values the call wrote, however many the function takes.
    Call,
    /// The values the call wrote, the first of which was pushed after the others.
    ReceiverLast,
}

/// What becomes of the value a library function returns.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CallResult {
    /// It is pushed.
    Push,
    /// It is dropped.
    Discard,
}

/// Whether a divert wrote arguments for the flow it goes to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DivertArguments {
    /// It wrote none, so a variadic flow's extra arguments are still to be pushed.
    Omitted,
    /// It wrote them, and they are on the stack.
    Written,
}

/// Where a call's code pushed the value it calls.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CalleePlace {
    /// Beneath the arguments, before they ran.
    BelowArguments,
    /// On top of them, after they ran.
    AboveArguments,
}

/// Where a method call's code pushed the receiver, which is its first argument.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReceiverPlace {
    /// Before the other arguments.
    First,
    /// After them.
    Last,
}

/// What a condition counts as true.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Truth {
    /// What a story's own logic counts as true.
    Story,
    /// What Luau does: everything but nil and false.
    Luau,
}

/// Whether the route planner may pause at a condition and force its value.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    /// It passes over it.
    None,
    /// It may.
    Site,
}

/// Which value a short-circuit jump keeps.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Keep {
    /// A false one, as `and` does.
    And,
    /// A true one, as `or` does.
    Or,
}

/// Where the alternator that a condition tests an arm of is written, counted from the start of its statement.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AlternatorPlace(NonZeroU16);

impl AlternatorPlace {
    const COLUMNS: u16 = 1 << 11;

    /// The place that the operand `place` writes.
    pub(crate) const fn new(place: NonZeroU16) -> Self {
        Self(place)
    }

    /// The line, from the statement's first.
    #[must_use]
    pub const fn line(self) -> u16 {
        self.0.get().saturating_sub(1) / Self::COLUMNS
    }

    /// The column in that line.
    #[must_use]
    pub const fn column(self) -> u16 {
        self.0.get().saturating_sub(1) % Self::COLUMNS
    }
}

/// Which loop code a [`Instruction::Leave`] resumes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LeaveTo {
    /// What follows the loop, as `break` does.
    Break,
    /// The loop's next pass, as `continue` does.
    Continue,
}

/// How a choice is offered.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ChoiceForm(u8);

impl ChoiceForm {
    const START: u8 = 1;
    const CHOICE_ONLY: u8 = 2;
    const INVISIBLE_DEFAULT: u8 = 4;
    const ONCE_ONLY: u8 = 8;

    /// The flags the format defines.
    pub(crate) const DEFINED: u8 = 15;

    /// The form that `flags` write, which are among [`ChoiceForm::DEFINED`].
    pub(crate) const fn new(flags: u8) -> Self {
        Self(flags)
    }

    /// Whether the choice pops the text that its line shows once it is taken.
    #[must_use]
    pub const fn has_start_text(self) -> bool {
        self.0 & Self::START != 0
    }

    /// Whether the choice pops text that only the menu shows.
    #[must_use]
    pub const fn has_choice_only_text(self) -> bool {
        self.0 & Self::CHOICE_ONLY != 0
    }

    /// Whether the choice is taken by itself when no other is left, and is not shown.
    #[must_use]
    pub const fn is_invisible_default(self) -> bool {
        self.0 & Self::INVISIBLE_DEFAULT != 0
    }

    /// Whether the choice is offered until it is taken.
    #[must_use]
    pub const fn is_once_only(self) -> bool {
        self.0 & Self::ONCE_ONLY != 0
    }
}

/// When a [`Instruction::Done`] stops the flow.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DoneForm {
    /// Whenever it runs.
    Always,
    /// When a choice that its chunk raised waits to be taken, as at the end of a `choose` block's menu.
    WhenChoicesWait,
}

/// One instruction of a chunk's code.
///
/// A jump's target, `to`, is the index in [`Chunk::code`](crate::Chunk::code) of the instruction it lands on, or the number of the chunk's instructions where it lands just past the last.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Instruction {
    /// Marks where a line starts. Running it does nothing.
    LineStart(LineStart),
    /// Writes a string to the output.
    Text(StringIndex),
    /// Writes a line end, under the rules of one.
    Newline,
    /// Pops a value and writes its text.
    Out,
    /// Opens a tag.
    BeginTag,
    /// Closes the open tag.
    EndTag,
    /// Writes a whole tag that holds a string.
    Tag(StringIndex),
    /// Opens a capture, which takes the output until it is closed.
    BeginString,
    /// Closes the open capture and pushes what it took.
    EndString(CaptureForm),
    /// Writes a mark among the parts of a line.
    Run(Mark),
    /// Pushes a string of the string table.
    Str {
        /// The string.
        string: StringIndex,
        /// Whether the string is pushed as a string or as story text.
        form: StrForm,
    },
    /// Pushes a whole number.
    Int(i32),
    /// Pushes a number of the number table.
    Num(NumberIndex),
    /// Pushes a value that needs no table.
    Const(Constant),
    /// Pushes the value that names a symbol.
    Sym(SymbolId),
    /// Pushes a pointer to a variable.
    VarPtr {
        /// The string that names the variable.
        name: StringIndex,
        /// Which variable of the name the pointer names.
        scope: PointerScope,
    },
    /// Pops `pairs` keys with their values, and pushes a table that holds them.
    MakeTable {
        /// How many pairs of a key and a value the table is made of.
        pairs: u32,
        /// How the last value is taken.
        last: LastValue,
        /// Where the constructor stands.
        form: TableForm,
    },
    /// Pops the pointers a function captures and the symbol of its code beneath them, and pushes the closure they make.
    MakeClosure {
        /// How many pointers the function captures.
        captures: u32,
        /// How many parameters the function has beside a `...`.
        arity: u16,
    },
    /// Pushes the value on top of the stack again.
    Dup,
    /// Drops the value on top of the stack.
    Pop,
    /// Pops this many values and pushes the one multiple value they make.
    Pack(u32),
    /// Pops a value and pushes this many, as an assignment to as many targets takes them.
    Unpack(u32),
    /// Names, in a declaration, the global whose first value the code after it computes.
    DeclareValue(u32),
    /// Guards, in a declaration, the code up to `to`: an error in it leaves nil for each of the values it computes, and the declaration goes on at `to`.
    GuardValue {
        /// Where the guarded code ends.
        to: u32,
        /// How many values it computes.
        values: u16,
    },
    /// Pops a key and a base beneath it, and pushes the base's value at the key.
    Index,
    /// Pops a value, a key and a base beneath them, and writes the value at the key.
    StoreIndex,
    /// Pushes the value of the variable a string names.
    GetVar(StringIndex),
    /// Pops a value and writes it to a variable.
    SetVar {
        /// The string that names the variable.
        name: StringIndex,
        /// What the write is to, and how.
        assignment: Assignment,
    },
    /// Pushes how many times the story visited a symbol.
    GetCount(SymbolId),
    /// Pops the value that names a symbol and pushes a count of it.
    CountOf(CountForm),
    /// Pushes how many times the story visited a symbol before this visit.
    VisitIndex(SymbolId),
    /// Pops a number of elements and pushes the next index of the shuffle that belongs to a symbol.
    ShuffleIndex(SymbolId),
    /// Counts a visit to a symbol.
    Visit(SymbolId),
    /// Opens a scope of temporaries.
    BeginScope,
    /// Closes the innermost scope of temporaries.
    EndScope,
    /// Pops the operands of an operator and pushes what it gives.
    Intrinsic(IntrinsicOp),
    /// Calls a library function that reads nothing of the story, and pushes what it returns.
    Native {
        /// The string that names the function.
        name: StringIndex,
        /// How many arguments the call wrote.
        arguments: u16,
        /// How they are taken off the stack.
        form: NativeForm,
    },
    /// Calls a library function with the values on top of the stack.
    CallStd {
        /// The string that names the function.
        name: StringIndex,
        /// How many values the call takes off the stack as its arguments.
        arity: u16,
        /// What becomes of the value the function returns.
        result: CallResult,
    },
    /// Goes on at another instruction of the chunk.
    Jump {
        /// Where.
        to: u32,
    },
    /// Pops a value, and jumps when it is not true.
    JumpIfFalse {
        /// Where to.
        to: u32,
        /// What counts as true.
        truth: Truth,
        /// Whether the route planner may force it.
        decision: Decision,
        /// Where the alternator is written, for the test of one's arm whose place the word can hold.
        alternator: Option<AlternatorPlace>,
    },
    /// Jumps and keeps the value on top of the stack when that decides the result, and otherwise pops it.
    JumpIfKeep {
        /// Where to.
        to: u32,
        /// Which value decides the result.
        keep: Keep,
        /// Whether the route planner may force it.
        decision: Decision,
    },
    /// Goes to a flow or a label.
    JumpSym {
        /// Its symbol.
        symbol: SymbolId,
        /// Whether the divert wrote arguments.
        arguments: DivertArguments,
    },
    /// Goes to what the variable a string names holds.
    JumpVar(StringIndex),
    /// Calls a function by its symbol.
    Call {
        /// The function's symbol.
        symbol: SymbolId,
        /// How many arguments the call wrote.
        arguments: u16,
    },
    /// Calls what the variable a string names held before the arguments ran.
    CallVar {
        /// The string that names the variable.
        name: StringIndex,
        /// How many arguments the call wrote.
        arguments: u16,
    },
    /// Goes to a flow as a tunnel, which returns after this instruction.
    Tunnel {
        /// The flow's symbol.
        symbol: SymbolId,
        /// Whether the divert wrote arguments.
        arguments: DivertArguments,
    },
    /// Goes as a tunnel to what the variable a string names holds.
    TunnelVar(StringIndex),
    /// Calls a value.
    CallValue {
        /// How many arguments the call wrote.
        arguments: u16,
        /// Where the value stands beside them.
        callee: CalleePlace,
    },
    /// Calls the value on top of the stack as a method of the call's first argument.
    CallMethod {
        /// The string that names the method.
        name: StringIndex,
        /// How many arguments the call wrote, the receiver among them.
        arguments: u16,
        /// Where the receiver stands among them.
        receiver: ReceiverPlace,
    },
    /// Returns from a function, leaving its result.
    Return,
    /// Pops a symbol's value or nothing, and returns from a tunnel, to the symbol where there is one.
    TunnelReturn,
    /// Forks the thread. The fork goes on here, and when it ends the thread goes on at `to`.
    Thread {
        /// Where the thread goes on.
        to: u32,
    },
    /// Enters the body of one of the chunk's blocks.
    EnterBlock(u32),
    /// Leaves the body of the nearest loop.
    Leave(LeaveTo),
    /// Pops the texts of a choice and offers it.
    Choice {
        /// Where the story goes on when the choice is taken.
        to: u32,
        /// How the choice is offered.
        form: ChoiceForm,
    },
    /// Stops the flow.
    Done(DoneForm),
    /// Ends the story.
    End,
}
