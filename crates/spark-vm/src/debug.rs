//! What a debugger is told of a story, and what it asks for.
//!
//! A [`Variable`] is one variable with what it holds, where a table and a function stay the ones they are and cross as their ids, so a caller can go on to read the table's entries. A [`VariableScope`] says whose variables are asked for, a [`CallFrame`] is one call that the story is inside, and a [`ThreadInfo`] one of its threads. A [`Watch`] names a variable whose assignments a run is to stop after, and a [`Break`] is what an instruction hit. Nothing here holds an object of the story's, so all of it outlives the story it was read from.

use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

use spark_program::Address;

use crate::refs::ValueRef;

/// Whose variables a caller asks for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VariableScope {
    /// The story's globals.
    Globals,
    /// The locals of one frame.
    Frame {
        /// The number of the frame's thread, as [`Vm::threads`](crate::Vm::threads) gives it.
        thread: u32,
        /// The place of the frame among those that [`Vm::frames`](crate::Vm::frames) gives.
        frame: usize,
    },
}

/// One variable of a story.
#[derive(Clone, Debug, PartialEq)]
pub struct Variable {
    /// The variable's name.
    pub name: Box<[u8]>,
    /// What it holds.
    pub value: ValueRef,
}

/// One thread of a story.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ThreadInfo {
    /// The number that names the thread.
    pub id: u32,
    /// Whether it is the thread that runs.
    pub current: bool,
}

/// What a frame runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CallKind {
    /// A function that the script called.
    Function,
    /// A flow: the thread's own at the bottom of its call stack, and above that one that a tunnel entered.
    Tunnel,
    /// A scene that [`Vm::call`](crate::Vm::call) runs.
    Call,
}

/// One call that a story is inside.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CallFrame {
    /// What the frame runs.
    pub kind: CallKind,
    /// The name a reader is shown for what it runs.
    pub name: String,
    /// The label that the scope of a [`Watch`] names the frame by.
    pub scope: String,
    /// Where the frame stands: the instruction executed last for the newest frame of the thread that runs, the call that an outer frame waits on, and the instruction that the newest frame of another thread goes on at. `None` where the frame has no such place.
    pub address: Option<Address>,
}

/// A variable whose assignments a run that checks watches stops after.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Watch {
    /// The scope label of the frame that declares the local, as [`CallFrame::scope`] gives it, or `None` for a global.
    pub scope: Option<String>,
    /// The variable's name.
    pub name: String,
}

/// Whether a run stops after an instruction that assigned a watched variable.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum WatchCheck {
    /// It goes on.
    #[default]
    Ignore,
    /// It stops with [`Stop::Breakpoint`](crate::Stop::Breakpoint).
    Check,
}

/// What an instruction hit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Break {
    /// A breakpoint: the instruction at this address ran.
    Address(Address),
    /// A watch, by its place among those that were set: its variable was assigned.
    Write {
        /// The watch's place.
        watch: usize,
    },
}

/// Where each instruction of the story's own code begins in what a run lists, one entry for each that it executed, in order. A step that executes no instruction has an entry as well: the one at which a flow runs out, and the one that finds a line over already because the output kept for it is a whole one.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct InstructionStarts {
    /// The place of the instruction's own address among the executed ones. The addresses from there up to the next entry are what a library function it called ran in the script.
    pub executed: Vec<usize>,
    /// How many of the run's diagnostics were raised before the instruction.
    pub diagnostics: Vec<usize>,
}

/// A watch whose variable a save holds though no frame does: a captured variable, which closures alone reach. Given to [`Vm::load_save`](crate::Vm::load_save) with that save, it has the watch go on following the variable that was loaded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WatchedCapture {
    /// The watch's place among those that were set.
    pub watch: usize,
    /// The number that the save gave the variable.
    pub saved_as: u64,
    /// The number that tells the variable from every other, in this VM and in any other. A variable that is loaded from a save has that of the one that was saved.
    pub lineage: u64,
}

/// Why [`Vm::set_variable`](crate::Vm::set_variable) assigns nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SetVariableError {
    /// The story has no such thread, or the thread no such frame.
    NoSuchFrame,
    /// The scope holds no variable of that name.
    UnknownVariable,
    /// The global is a constant of the program.
    Constant,
    /// The local is bound by reference to a variable that is declared in another frame, which is where to change it.
    BoundElsewhere,
}

impl fmt::Display for SetVariableError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NoSuchFrame => "The story has no such frame.",
            Self::UnknownVariable => "The scope holds no variable of that name.",
            Self::Constant => "The global is a constant, which takes no other value.",
            Self::BoundElsewhere => {
                "The local stands for a variable of another frame, and is changed there."
            }
        })
    }
}

impl core::error::Error for SetVariableError {}

/// Whether the compiler made `name` for a variable of its own, which no author wrote: a `$` stands in it after its first byte.
pub(crate) fn is_made_by_compiler(name: &[u8]) -> bool {
    name.iter().skip(1).any(|byte| *byte == b'$')
}
