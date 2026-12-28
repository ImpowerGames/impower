//! The ordered chunks of one body: a flow's statements, or a block's.
//!
//! A program is a tree of sequences. A [`Sequence`] owns its chunks, each of which is held by the one sequence that lists it, so the statement after a chunk is the next chunk of its sequence. A sequence's row says whose body it is, which [`Row`] keeps for as long as the program is being put together.

use alloc::boxed::Box;
use alloc::vec::Vec;
use core::fmt;

use crate::address::ChunkId;
use crate::chunk::Chunk;
use crate::error::ProgramError;
use crate::reader::{Reader, WORD};

/// The kind a row gives the top-level sequence of a scene.
const SCENE: i32 = 1;

/// What a row writes where it names no symbol, chunk or block.
const NONE: i32 = -1;

/// The id of a sequence, which stays with its body from one compile to the next.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SequenceId(u32);

impl SequenceId {
    /// The id as a packed program writes it.
    #[must_use]
    pub const fn get(self) -> u32 {
        self.0
    }
}

impl fmt::Display for SequenceId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

/// The chunks of one body, in the order they run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sequence {
    id: SequenceId,
    chunks: Box<[Chunk]>,
}

impl Sequence {
    pub(crate) fn new(id: SequenceId, chunks: Vec<Chunk>) -> Self {
        Self {
            id,
            chunks: chunks.into_boxed_slice(),
        }
    }

    /// The sequence's id.
    #[must_use]
    pub const fn id(&self) -> SequenceId {
        self.id
    }

    /// The sequence's chunks, one for each statement of the body, in the order they run.
    #[must_use]
    pub fn chunks(&self) -> &[Chunk] {
        &self.chunks
    }
}

/// What a sequence's row says of it: whose body it is, and the chunks it lists.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Row {
    pub(crate) id: SequenceId,
    pub(crate) chunks: Vec<ChunkId>,
    flow: i32,
    kind: i32,
    owner: i32,
}

impl Row {
    /// Reads the row that the record with the key `id` holds, which is the whole of the record.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Truncated`] when the record ends inside the row, [`ProgramError::TrailingBytes`] when it goes on after the row, [`ProgramError::IdOutOfRange`] for a chunk id past the largest id, and what [`Reader::text`] returns for a script's uri that is no text.
    pub(crate) fn read(id: u32, mut row: Reader<'_>) -> Result<Self, ProgramError> {
        let flow = row.i32()?;
        let kind = row.i32()?;
        let owner = row.i32()?;
        row.bytes(3 * WORD)?;
        row.text()?;
        let entries = row.count(2 * WORD)?;
        let mut chunks = Vec::with_capacity(entries);
        for _ in 0..entries {
            chunks.push(ChunkId::new(row.id()?));
            row.i32()?;
        }
        row.finish()?;
        Ok(Self {
            id: SequenceId(id),
            chunks,
            flow,
            kind,
            owner,
        })
    }

    /// Whether the row is the top-level sequence of the scene whose symbol is `symbol`.
    pub(crate) fn is_scene(&self, symbol: usize) -> bool {
        self.owner == NONE && self.kind == SCENE && usize::try_from(self.flow) == Ok(symbol)
    }
}

#[cfg(test)]
mod tests {
    use super::Row;
    use crate::address::ChunkId;
    use crate::error::{Part, ProgramError};
    use crate::fixture::row;
    use crate::reader::Reader;

    #[test]
    fn a_row_lists_its_chunks_in_order() {
        let read = Row::read(0, Reader::new(&row(0, 1, -1, &[1, 2]), Part::Sequences)).unwrap();

        assert_eq!(read.chunks, [ChunkId::new(1), ChunkId::new(2)]);
    }

    #[test]
    fn only_a_scene_s_own_sequence_is_that_scene() {
        let read = |flow, kind, owner| {
            Row::read(
                0,
                Reader::new(&row(flow, kind, owner, &[]), Part::Sequences),
            )
            .unwrap()
        };

        assert!(read(5, 1, -1).is_scene(5));
        assert!(!read(5, 1, -1).is_scene(4), "another symbol's scene");
        assert!(!read(5, 2, -1).is_scene(5), "a branch");
        assert!(!read(5, 1, 9).is_scene(5), "a block's body");
        assert!(!read(-1, -1, -1).is_scene(0), "a script's declarations");
    }

    #[test]
    fn a_row_that_ends_inside_its_entries_is_refused() {
        let mut bytes = row(0, 1, -1, &[1, 2]);
        bytes.truncate(bytes.len() - 4);

        assert_eq!(
            Row::read(0, Reader::new(&bytes, Part::Sequences)).map(|read| read.chunks.len()),
            Err(ProgramError::Truncated {
                part: Part::Sequences,
                at: 36,
                needed: 16,
                left: 12
            })
        );
    }

    #[test]
    fn a_record_that_goes_on_after_its_row_is_refused() {
        let mut bytes = row(0, 1, -1, &[1]);
        bytes.extend([0; 4]);

        assert_eq!(
            Row::read(0, Reader::new(&bytes, Part::Sequences)).map(|read| read.chunks.len()),
            Err(ProgramError::TrailingBytes {
                part: Part::Sequences,
                at: 44,
                left: 4
            })
        );
    }

    #[test]
    fn a_chunk_id_past_the_largest_id_is_refused() {
        let bytes = row(0, 1, -1, &[0x8000_0000]);

        assert_eq!(
            Row::read(0, Reader::new(&bytes, Part::Sequences)).map(|read| read.chunks.len()),
            Err(ProgramError::IdOutOfRange {
                part: Part::Sequences,
                at: 36,
                id: 0x8000_0000
            })
        );
    }
}
