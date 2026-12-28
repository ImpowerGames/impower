//! The reasons an update is refused.
//!
//! An update says what one compile changed, so it means something on top of one program only: the one its writer compiled before it. [`UpdateError`] tells an update of another program from one whose bytes are wrong, because a caller that kept an old program can answer the first by asking for the whole of the new one.

use core::fmt;

use crate::error::{Part, ProgramError};

/// Why [`Program::with_update`](crate::Program::with_update) refuses an update.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UpdateError {
    /// The update applies to another program than this one.
    WrongBase {
        /// The id of the root the update applies to.
        base: u32,
        /// The generation of that root.
        generation: u32,
        /// The id of this program's root.
        id: u32,
        /// The generation of this program's root.
        held_generation: u32,
    },
    /// The update appends to a table that held another number of entries than this program's.
    WrongEntries {
        /// The section that is the table.
        part: Part,
        /// How many entries the update appends after.
        base: u32,
        /// How many this program holds.
        held: usize,
    },
    /// The update breaks a rule of the format, or what it makes of this program does.
    Malformed(ProgramError),
}

impl From<ProgramError> for UpdateError {
    fn from(error: ProgramError) -> Self {
        Self::Malformed(error)
    }
}

impl fmt::Display for UpdateError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::WrongBase {
                base,
                generation,
                id,
                held_generation,
            } => write!(
                f,
                "The update applies to root {base} of generation {generation}, and the program is root {id} of generation {held_generation}."
            ),
            Self::WrongEntries { part, base, held } => write!(
                f,
                "The update appends to a {part} of {base} entries, and the program's holds {held}."
            ),
            Self::Malformed(error) => write!(f, "The program update is refused. {error}"),
        }
    }
}

impl core::error::Error for UpdateError {}
