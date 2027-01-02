//! Snapshots of a story, which of them are kept, and the history of the beats they stand for.
//!
//! A snapshot is named by a [`SnapshotId`]. [`Snapshots`] holds what each one captured, which it is given and never looks into, with the snapshot it builds on and the menu it was taken after, and keeps each for as long as something needs it: a caller that has not released it, a record of the [`BeatHistory`], the beat the story is in, or another snapshot that is kept. An id names one snapshot for good, and once that one is let go it names nothing.
//!
//! What a snapshot captures and how a story goes back to one is the concern of `vm::capture`.

mod history;
mod store;

use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

use spark_program::Address;

use crate::heap::Key;

pub(crate) use history::{BeatHistory, Still, ToSave};
pub(crate) use store::{Beat, Snapshots};

/// A snapshot of a VM's story. It names nothing in any other VM.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SnapshotId(Key);

impl SnapshotId {
    /// The id as one whole number that a 64-bit float holds exactly, which is how it crosses a boundary. It is never 0.
    #[must_use]
    pub const fn to_bits(self) -> u64 {
        self.0.to_bits()
    }

    /// The id that [`SnapshotId::to_bits`] wrote as `bits`, or `None` when no id is written so.
    ///
    /// ```
    /// use spark_vm::SnapshotId;
    ///
    /// assert_eq!(SnapshotId::from_bits(0), None);
    /// assert_eq!(SnapshotId::from_bits(7).map(SnapshotId::to_bits), Some(7));
    /// ```
    #[must_use]
    pub const fn from_bits(bits: u64) -> Option<Self> {
        match Key::from_bits(bits) {
            Some(key) => Some(Self(key)),
            None => None,
        }
    }
}

/// How much of a story a snapshot holds by itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SnapshotKind {
    /// The whole story. The snapshot needs no other.
    Keyframe,
    /// What changed since the snapshot that the story was last captured as or went back to, which the snapshot then needs. Where that one was let go, it is what changed since the newest one beneath it that is still kept. A keyframe is taken where there is none, and where a chain of them is as long as it gets.
    Delta,
}

/// Where a story goes on in a program that is another version of the one a snapshot was captured in.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Placement {
    /// At the place each position of the snapshot has in the program now.
    #[default]
    Translated,
    /// Only where the program holds every position as it was captured.
    Exact,
}

/// Whether a run keeps the beats it plays.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum History {
    /// It keeps the start of the beat it begins for as long as the story is inside that beat, and records on the beat history the points the story rests at.
    #[default]
    Record,
    /// It does neither.
    Skip,
}

/// How much of the beat history a save of a snapshot holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SaveHistory {
    /// The snapshot's beat alone, with the choices made at it until now.
    Beat,
    /// The beat history up to the snapshot's beat.
    History,
    /// The snapshot's beat alone, without the choices made from it after the snapshot was taken.
    Reached,
}

/// One point of the beat history that a story can go back to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BeatRecord {
    /// The snapshot of the story at that point.
    pub snapshot: SnapshotId,
    /// Whether the story rested there, at the end of a line, as against a point that a beat only began from.
    pub waited: bool,
    /// Whether no rewind goes past the point.
    pub rewind_floor: bool,
    /// Whether a rewind to the point leaves the choices made there as they were.
    pub decisions_fixed: bool,
    /// The instructions that raised the choices taken from the menu of the beat that began there, in the order they were taken.
    pub decisions: Vec<Address>,
}

/// Why a story did not go back to a snapshot. It then stands where it stood.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RestoreError {
    /// The id names no snapshot of the VM's, or one that was let go.
    StaleSnapshot,
    /// The program holds no place for one of the snapshot's positions.
    Unplaced {
        /// The scene, the branch or the function the snapshot stood in, where it has a name.
        flow: Option<String>,
    },
}

impl fmt::Display for RestoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::StaleSnapshot => f.write_str("The id names no snapshot of this story."),
            Self::Unplaced { flow: Some(flow) } => write!(
                f,
                "The program has no place for the snapshot, which stood in `{flow}`."
            ),
            Self::Unplaced { flow: None } => {
                f.write_str("The program has no place for the snapshot.")
            }
        }
    }
}

impl core::error::Error for RestoreError {}

/// Why a snapshot was not loaded. The story then stands where it stood, with the history it had.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LoadSnapshotError {
    /// The id names no snapshot of the VM's, or one that was let go.
    StaleSnapshot,
    /// The snapshot is one after a choice, or was captured in another version of the program.
    Unloadable,
}

impl fmt::Display for LoadSnapshotError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::StaleSnapshot => "The id names no snapshot of this story.",
            Self::Unloadable => {
                "The snapshot was taken after a choice or in another version of the program, so it cannot be loaded."
            }
        })
    }
}

impl core::error::Error for LoadSnapshotError {}
