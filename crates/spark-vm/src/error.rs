//! The reasons the VM declines an operation, and the errors a script raises.
//!
//! An operation that can decline returns its own error enum, such as [`LinkError`], and changes nothing when it does. What goes wrong while the script runs is never returned as an error: it is a [`Diagnostic`] in the result of the operation that ran the script, and an error among them ends the story. A [`Fault`] is the one error the VM raises by itself, for a program whose instructions do not fit the story they run in.

use alloc::string::String;
use core::fmt;

use spark_program::Address;

use crate::heap::SetError;

/// Why [`Vm::new`](crate::Vm::new) makes no VM of a program.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LinkError {
    /// The program calls a library function that the library does not hold.
    UnknownFunction {
        /// The name the program calls the function by.
        name: String,
    },
    /// The program holds an instruction, or a form of one, that this VM does not run yet.
    Instruction {
        /// Where the first of them is.
        address: Address,
    },
    /// The program runs declarations when a story is made of it, which this VM does not do yet.
    Declarations {
        /// How many it runs.
        count: usize,
    },
}

impl fmt::Display for LinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownFunction { name } => {
                write!(
                    f,
                    "The program calls the library function `{name}`, which this VM does not have."
                )
            }
            Self::Instruction { address } => write!(
                f,
                "The program holds, at offset {} of chunk {}, an instruction that this VM does not run yet.",
                address.offset(),
                address.chunk()
            ),
            Self::Declarations { count } => write!(
                f,
                "The program runs {count} declarations, and this VM does not run a declaration yet."
            ),
        }
    }
}

impl core::error::Error for LinkError {}

/// How much a diagnostic matters to the story that raised it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Severity {
    /// The story could not go on, and has stopped.
    Error,
}

/// An error the story raised while an operation ran it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Diagnostic {
    /// Whether the story could go on.
    pub severity: Severity,
    /// What went wrong, as a sentence.
    pub message: String,
    /// The instruction the VM was executing when the diagnostic was raised, or `None` when it was executing none.
    pub address: Option<Address>,
}

/// A diagnostic that a declaration raised while it gave a global its first value.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeclarationDiagnostic {
    /// What was raised.
    pub diagnostic: Diagnostic,
    /// The instruction of the declaration that was running.
    pub declaration: Address,
    /// How many of that declaration's globals had been declared.
    pub global: u32,
}

/// Why the VM stops a story whose program does not fit it.
///
/// A program its reader accepted names only strings it holds, and linking resolves every function it calls and refuses every instruction the VM does not run. What no reader checks is what an instruction finds on the stack when it runs. A fault that a table raised is worded as Luau words it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Fault {
    /// An instruction takes more values off the stack than the stack holds.
    StackUnderflow {
        /// How many values the instruction takes.
        needed: usize,
        /// How many values the stack holds.
        held: usize,
    },
    /// An instruction is one that linking refuses, or names a string or a function that linking did not resolve.
    Unlinked,
    /// An instruction builds a table with a key that no table holds, or one too large to hold.
    Table(SetError),
}

impl fmt::Display for Fault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::StackUnderflow { needed, held } => write!(
                f,
                "The instruction takes {needed} values off the stack, and the stack holds {held}."
            ),
            Self::Unlinked => f.write_str(
                "The instruction is one that the VM did not link, or names a string or a library function that it did not.",
            ),
            Self::Table(error) => error.fmt(f),
        }
    }
}

impl core::error::Error for Fault {}
