//! Why a boundary made no VM of the bytes it was given, or gave a VM no other program.
//!
//! Making a VM can decline twice over: the reader refuses the bytes, or linking finds a function the library does not hold or something the VM does not run. A [`ProgramFailure`] is the one failure a caller across the boundary is told, whichever of the two it was, with the sentence that says what went wrong. An update can decline for the same reasons and for one more, which an [`UpdateFailure`] adds: it applies to another program.

use alloc::string::{String, ToString};

use spark_program::{ProgramError, UpdateError};
use spark_vm::{LinkError, SetProgramError};

/// Why no VM was made of a packed program.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProgramFailure {
    /// The bytes are not a packed program this VM reads and runs.
    Malformed {
        /// What the reader or linking refused.
        message: String,
    },
    /// The program calls a library function the VM does not have.
    UnknownFunction {
        /// The name the program calls the function by.
        name: String,
        /// What linking refused.
        message: String,
    },
}

impl ProgramFailure {
    /// The sentence that says what went wrong.
    #[must_use]
    pub fn message(&self) -> &str {
        match self {
            Self::Malformed { message } | Self::UnknownFunction { message, .. } => message,
        }
    }
}

/// Why a VM did not take an update of its program.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UpdateFailure {
    /// The update, or the program it makes, is refused as a program is.
    Program(ProgramFailure),
    /// The update was made of another program than the one the VM holds.
    WrongBase {
        /// What the reader refused.
        message: String,
    },
}

impl From<SetProgramError> for UpdateFailure {
    fn from(error: SetProgramError) -> Self {
        let message = error.to_string();
        match error {
            SetProgramError::Update(
                UpdateError::WrongBase { .. } | UpdateError::WrongEntries { .. },
            ) => Self::WrongBase { message },
            SetProgramError::Update(UpdateError::Malformed(_)) => {
                Self::Program(ProgramFailure::Malformed { message })
            }
            SetProgramError::Link(error) => Self::Program(error.into()),
        }
    }
}

impl From<ProgramError> for ProgramFailure {
    fn from(error: ProgramError) -> Self {
        Self::Malformed {
            message: error.to_string(),
        }
    }
}

impl From<LinkError> for ProgramFailure {
    fn from(error: LinkError) -> Self {
        let message = error.to_string();
        match error {
            LinkError::UnknownFunction { name } => Self::UnknownFunction { name, message },
            LinkError::Instruction { .. } => Self::Malformed { message },
        }
    }
}
