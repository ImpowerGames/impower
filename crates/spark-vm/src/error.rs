//! The reasons the VM declines an operation, and the errors a script raises.
//!
//! An operation that can decline returns its own error enum, such as [`LinkError`] or [`CallError`], and changes nothing when it does unless its documentation says otherwise. What goes wrong while the script runs is never returned as an error: it is a [`Diagnostic`] in the result of the operation that ran the script, and an error among them ends the story. Inside the VM, an instruction that does not finish returns a [`Fault`]. A [`Raised`] is each error the VM itself raises for a script, worded as Luau words it, and it becomes a fault that a protected call catches.

use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

use spark_program::{Address, UpdateError};

use crate::heap::{GrowError, NoMemory, SetError, WriteError};
use crate::native::ScriptError;
use crate::vm::ConditionTaken;

pub(crate) use crate::native::NativeFault as Fault;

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
        }
    }
}

impl core::error::Error for LinkError {}

/// Why [`Vm::set_program`](crate::Vm::set_program) keeps the program it has.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SetProgramError {
    /// The update makes no program of the one the VM plays.
    Update(UpdateError),
    /// The program that the update makes cannot be played.
    Link(LinkError),
}

impl From<UpdateError> for SetProgramError {
    fn from(error: UpdateError) -> Self {
        Self::Update(error)
    }
}

impl From<LinkError> for SetProgramError {
    fn from(error: LinkError) -> Self {
        Self::Link(error)
    }
}

impl fmt::Display for SetProgramError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Update(error) => error.fmt(f),
            Self::Link(error) => error.fmt(f),
        }
    }
}

impl core::error::Error for SetProgramError {}

/// How much a diagnostic matters to the story that raised it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Severity {
    /// The story could not go on, and has stopped.
    Error,
    /// Something is not as the script says it is, and the story went on.
    Warning,
}

/// An error or a warning the story raised while an operation ran it.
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

/// Why [`Vm::call`](crate::Vm::call) returns no values.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CallError {
    /// The program defines no function of that name.
    UnknownFunction,
    /// The story stands inside a line, where a limit stopped a run, and a call runs between lines.
    Paused,
    /// The function raised an error, which has stopped the story.
    Raised {
        /// What the call raised, the error last.
        diagnostics: Vec<Diagnostic>,
        /// Each decision condition the call evaluated before the error, in order.
        conditions: Vec<ConditionTaken>,
        /// How many times the call drew from the story's random generator.
        draws: u32,
        /// How many times the call read something the story does not hold.
        ambient_reads: u32,
    },
}

impl fmt::Display for CallError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownFunction => f.write_str("The program defines no function of that name."),
            Self::Paused => {
                f.write_str("The story stands inside a line, and a call runs between lines.")
            }
            Self::Raised { diagnostics, .. } => match diagnostics.last() {
                Some(raised) => write!(f, "The function raised an error: {}", raised.message),
                None => f.write_str("The function raised an error."),
            },
        }
    }
}

impl core::error::Error for CallError {}

/// Why [`Vm::global`](crate::Vm::global) reads no value.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GlobalError {
    /// The story holds no global of that name.
    UnknownGlobal,
}

impl fmt::Display for GlobalError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownGlobal => f.write_str("The story holds no global of that name."),
        }
    }
}

impl core::error::Error for GlobalError {}

/// The key an index names, as an error says it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum KeyShown {
    /// A string short enough to quote, up to its first zero byte.
    Name(String),
    /// What `type` calls any other key.
    Kind(&'static str),
}

/// What a divert or a count was given in the place of a scene, a function or a label, as an error says it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Shown {
    /// A string.
    String(String),
    /// A whole number, as Luau writes it.
    Whole(String),
    /// Nil, a boolean or any other number, as Luau writes it.
    Text(String),
    /// What `type` calls any other value.
    Kind(&'static str),
}

/// How a stretch of a story ends.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FlowEnd {
    /// A function, which returns.
    Function,
    /// A tunnel, which returns to where it was entered.
    Tunnel,
    /// The story's own flow, which ends or waits for a choice.
    Flow,
}

impl fmt::Display for FlowEnd {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Function => "function return statement (return)",
            Self::Tunnel => "tunnel onwards statement (->->)",
            Self::Flow => "end of flow (-> END or choice)",
        })
    }
}

/// An error the VM raises for a script. Its `Display` is the message Luau raises for the same operation, or the TypeScript VM's for an operator that Luau does not have.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Raised {
    /// An arithmetic operator was given a value that is no number and that no metamethod takes.
    Arithmetic {
        /// The operator, as its metamethod names it without the underscores.
        operator: &'static str,
        /// What `type` calls the left operand.
        left: &'static str,
        /// What `type` calls the right operand, which is the left one again for an operator of one operand.
        right: &'static str,
    },
    /// An ordering was asked of two values that are not both numbers or both strings and that no metamethod orders.
    Compare {
        /// What `type` calls the left operand.
        left: &'static str,
        /// `<` or `<=`.
        operator: &'static str,
        /// What `type` calls the right operand.
        right: &'static str,
    },
    /// `..` was given a value that is neither a string nor a number and that no metamethod joins.
    Concatenate {
        /// What `type` calls the left operand.
        left: &'static str,
        /// What `type` calls the right operand.
        right: &'static str,
    },
    /// `#` was given a value that has no length.
    Length {
        /// What `type` calls the value.
        of: &'static str,
    },
    /// A value that holds no entries was indexed.
    Index {
        /// What `type` calls the value.
        base: &'static str,
        /// The key.
        key: KeyShown,
    },
    /// A value that is no function, and has no `__call`, was called.
    Call {
        /// What `type` calls the value.
        of: &'static str,
    },
    /// A method was called that its receiver does not have.
    MissingMethod {
        /// The method's name.
        name: String,
        /// What `type` calls the receiver.
        of: &'static str,
    },
    /// A frozen table was written.
    Readonly,
    /// A table was given a key that no table holds, or grew past what a table can hold.
    Table(SetError),
    /// An index went through more `__index` tables than Luau follows.
    IndexChain,
    /// A write went through more `__newindex` tables than Luau follows.
    NewIndexChain,
    /// A `__len` metamethod returned a value that is no number.
    LengthResult,
    /// An operator that only a story has was given nil.
    StoryOperator {
        /// The operator's name in a program.
        name: &'static str,
    },
    /// An operator that only a story has was given a value it has no meaning for.
    StoryOperand {
        /// The operator's name in a program.
        name: &'static str,
        /// What the TypeScript VM calls the operand's kind.
        kind: &'static str,
    },
    /// A `__tostring` metamethod returned a value that is neither a string nor a number.
    TextResult,
    /// More functions were being called at once, or more values held, than the VM has room for.
    StackOverflow,
    /// A call or a divert names what the program does not define.
    NoTarget,
    /// A divert names a variable the story does not hold.
    NoDivertVariable {
        /// The variable's name.
        name: String,
    },
    /// A divert names a variable that holds nothing a divert goes to.
    DivertVariable {
        /// The variable's name.
        name: String,
        /// What it holds.
        held: Shown,
    },
    /// A tunnel's return was given a value that is nothing a divert goes to.
    TunnelTarget,
    /// A function's return, or a tunnel's, stands where the story ends another way.
    WrongEnd {
        /// The return.
        found: FlowEnd,
        /// How the story ends there.
        expected: FlowEnd,
    },
    /// The function that gives a count was given a value that names no scene, branch or label.
    CountTarget {
        /// The function, as a script calls it.
        call: &'static str,
        /// What it was given.
        shown: Shown,
    },
    /// A condition of a story was given a reference to a scene, a function or a label.
    ConditionTarget {
        /// The label the reference shows.
        label: String,
    },
}

impl fmt::Display for Raised {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Arithmetic {
                operator,
                left,
                right,
            } if left == right => write!(f, "attempt to perform arithmetic ({operator}) on {left}"),
            Self::Arithmetic {
                operator,
                left,
                right,
            } => write!(
                f,
                "attempt to perform arithmetic ({operator}) on {left} and {right}"
            ),
            Self::Compare {
                left,
                operator,
                right,
            } => write!(f, "attempt to compare {left} {operator} {right}"),
            Self::Concatenate { left, right } => {
                write!(f, "attempt to concatenate {left} with {right}")
            }
            Self::Length { of } => write!(f, "attempt to get length of a {of} value"),
            Self::Index {
                base,
                key: KeyShown::Name(name),
            } => write!(f, "attempt to index {base} with '{name}'"),
            Self::Index {
                base,
                key: KeyShown::Kind(kind),
            } => write!(f, "attempt to index {base} with {kind}"),
            Self::Call { of } => write!(f, "attempt to call a {of} value"),
            Self::MissingMethod { name, of } => {
                write!(f, "attempt to call missing method '{name}' of {of}")
            }
            Self::Readonly => WriteError::Frozen.fmt(f),
            Self::Table(error) => error.fmt(f),
            Self::IndexChain => f.write_str("'__index' chain too long; possible loop"),
            Self::NewIndexChain => f.write_str("'__newindex' chain too long; possible loop"),
            Self::LengthResult => f.write_str("'__len' must return a number"),
            Self::StoryOperator { name } => {
                write!(f, "Attempting to perform {name} on a nil value.")
            }
            Self::StoryOperand { name, kind } => {
                write!(f, "Cannot perform operation {name} on {kind}")
            }
            Self::TextResult => f.write_str("'__tostring' must return a string"),
            Self::StackOverflow => f.write_str("stack overflow"),
            Self::NoTarget => f.write_str("Divert target not found."),
            Self::NoDivertVariable { name } => write!(
                f,
                "Tried to divert using a target from a variable that could not be found ({name})"
            ),
            Self::DivertVariable { name, held } => {
                write!(
                    f,
                    "Tried to divert to a target from a variable, but the variable ({name}) didn't contain a divert target, it "
                )?;
                match held {
                    Shown::Whole(number) if number == "0" => {
                        f.write_str("was empty/null (the value 0).")
                    }
                    Shown::String(text) | Shown::Whole(text) | Shown::Text(text) => {
                        write!(f, "contained '{text}'.")
                    }
                    Shown::Kind(kind) => write!(f, "contained a {kind} value."),
                }
            }
            Self::TunnelTarget => f.write_str("Expected void if ->-> doesn't override target"),
            Self::WrongEnd { found, expected } => {
                write!(f, "Found {found}, when expected {expected}")
            }
            Self::CountTarget { call, shown } => {
                write!(f, "'{call}' expected a scene, branch or label, but saw ")?;
                match shown {
                    Shown::String(text) => write!(f, "the string '{text}'."),
                    Shown::Whole(number) => write!(
                        f,
                        "{number}. Did you pass a visit count ('my_scene') instead of the scene itself ('-> my_scene')?"
                    ),
                    Shown::Text(text) => write!(f, "{text}."),
                    Shown::Kind(kind) => write!(f, "a {kind} value."),
                }
            }
            Self::ConditionTarget { label } => write!(
                f,
                "Shouldn't use a divert target (to {label}) as a conditional value. Did you intend a function call 'likeThis()' or a read count check 'likeThis'? (no arrows)"
            ),
        }
    }
}

impl core::error::Error for Raised {}

impl From<Raised> for Fault {
    fn from(raised: Raised) -> Self {
        if raised == Raised::Table(SetError::OutOfMemory) {
            return NoMemory.into();
        }
        Self::ScriptError(ScriptError::saying(raised))
    }
}

impl From<SetError> for Fault {
    fn from(error: SetError) -> Self {
        Raised::Table(error).into()
    }
}

impl From<GrowError> for Fault {
    fn from(error: GrowError) -> Self {
        Raised::Table(error.into()).into()
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::ToString;

    use super::{KeyShown, Raised};
    use crate::heap::SetError;

    #[test]
    fn an_arithmetic_error_names_one_type_when_both_operands_have_it() {
        let mixed = Raised::Arithmetic {
            operator: "add",
            left: "nil",
            right: "number",
        };
        let same = Raised::Arithmetic {
            operator: "unm",
            left: "table",
            right: "table",
        };

        assert_eq!(
            mixed.to_string(),
            "attempt to perform arithmetic (add) on nil and number"
        );
        assert_eq!(
            same.to_string(),
            "attempt to perform arithmetic (unm) on table"
        );
    }

    #[test]
    fn an_index_error_quotes_a_name_and_names_the_kind_of_any_other_key() {
        let named = Raised::Index {
            base: "nil",
            key: KeyShown::Name("x".to_string()),
        };
        let other = Raised::Index {
            base: "number",
            key: KeyShown::Kind("boolean"),
        };

        assert_eq!(named.to_string(), "attempt to index nil with 'x'");
        assert_eq!(other.to_string(), "attempt to index number with boolean");
    }

    #[test]
    fn a_table_s_refusal_and_a_frozen_table_read_as_luau_words_them() {
        assert_eq!(
            Raised::Readonly.to_string(),
            "attempt to modify a readonly table"
        );
        assert_eq!(
            Raised::Table(SetError::NanKey).to_string(),
            "table index is NaN"
        );
        assert_eq!(
            Raised::Call { of: "nil" }.to_string(),
            "attempt to call a nil value"
        );
    }
}
