//! Why a boundary made no VM of the bytes it was given, gave a VM no other program, or loaded no save of the text it was given.
//!
//! Making a VM can decline twice over: the reader refuses the bytes, or linking finds a function the library does not hold or something the VM does not run. A [`ProgramFailure`] is the one failure a caller across the boundary is told, whichever of the two it was, with the sentence that says what went wrong. An update can decline for the same reasons and for one more, which an [`UpdateFailure`] adds: it applies to another program. Loading a save declines twice over too, since a boundary is given the save's text: reading the text refuses it, or the story does. A [`SaveFailure`] is either.

use alloc::string::{String, ToString};

use spark_program::{ProgramError, UpdateError};
use spark_vm::{LinkError, LoadError, SaveReadError, SetProgramError};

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

/// Why the text of a save was not read, or the save not loaded.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SaveFailure {
    /// The text is no save this VM reads, or it says something that no save says.
    Unreadable {
        /// Why, as a sentence a player can be shown.
        message: String,
    },
    /// The save is of a format that a later version of the engine writes.
    NewerFormat {
        /// The version of the format.
        format: i64,
        /// The sentence that says so.
        message: String,
    },
    /// The program has a place for no beat of the save.
    Unplaced {
        /// The flow that the newest beat stood in.
        flow: String,
        /// The sentence that says so.
        message: String,
    },
}

impl From<SaveReadError> for SaveFailure {
    fn from(error: SaveReadError) -> Self {
        let message = error.to_string();
        match error {
            SaveReadError::Unreadable { .. } => Self::Unreadable { message },
            SaveReadError::NewerFormat { format } => Self::NewerFormat { format, message },
        }
    }
}

impl From<LoadError> for SaveFailure {
    fn from(error: LoadError) -> Self {
        let message = error.to_string();
        match error {
            LoadError::Unreadable { .. } => Self::Unreadable { message },
            LoadError::Unplaced { flow } => Self::Unplaced { flow, message },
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
