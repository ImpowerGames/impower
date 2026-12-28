//! Why a boundary made no VM of the bytes it was given.
//!
//! Making a VM can decline twice over: the reader refuses the bytes, or linking finds a function the library does not hold or something the VM does not run. A [`ProgramFailure`] is the one failure a caller across the boundary is told, whichever of the two it was, with the sentence that says what went wrong.

use alloc::string::{String, ToString};

use spark_program::ProgramError;
use spark_vm::LinkError;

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
            LinkError::Instruction { .. } | LinkError::Declarations { .. } => {
                Self::Malformed { message }
            }
        }
    }
}
