//! The reasons a file of the corpus is not read.

use core::fmt;
use std::io;
use std::path::PathBuf;

/// The command that writes the build folder, as it is run from the repository's root.
const PACK_STEP: &str = "node packages/sparkdown/scripts/packCorpus.mjs";

/// Why the corpus, or a case of it, could not be read.
#[derive(Debug)]
pub enum CorpusError {
    /// A file could not be read.
    Read {
        /// The file.
        path: PathBuf,
        /// What reading it raised.
        error: io::Error,
    },
    /// The build folder does not hold a file that the pack step writes.
    NotPacked {
        /// The file.
        path: PathBuf,
    },
    /// A file does not hold what the corpus's format gives it.
    Format {
        /// The file.
        path: PathBuf,
        /// What it holds instead.
        problem: String,
    },
    /// An area holds no case of a name.
    NoSuchCase {
        /// The area.
        area: String,
        /// The name.
        name: String,
    },
}

impl fmt::Display for CorpusError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Read { path, error } => {
                write!(f, "{} could not be read: {error}.", path.display())
            }
            Self::NotPacked { path } => write!(
                f,
                "{} is missing. The pack step writes it: run `{PACK_STEP}` from the repository's root.",
                path.display()
            ),
            Self::Format { path, problem } => write!(f, "{} {problem}.", path.display()),
            Self::NoSuchCase { area, name } => {
                write!(f, "The area {area} holds no case named {name}.")
            }
        }
    }
}

impl core::error::Error for CorpusError {
    fn source(&self) -> Option<&(dyn core::error::Error + 'static)> {
        match self {
            Self::Read { error, .. } => Some(error),
            Self::NotPacked { .. } | Self::Format { .. } | Self::NoSuchCase { .. } => None,
        }
    }
}
