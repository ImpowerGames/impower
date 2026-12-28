//! The ordered chunks of one body: a flow's statements, a script's declarations, or a block's.
//!
//! A program is a tree of sequences. A [`Sequence`] holds its chunks, each of which is held by the one sequence that lists it, so the statement after a chunk is the next chunk of its sequence, and its [`Place`] says whose body it is. A version of a program shares every sequence whose row and chunks an update leaves alone.

use alloc::boxed::Box;
use alloc::sync::Arc;
use alloc::vec::Vec;
use core::fmt;

use crate::address::ChunkId;
use crate::chunk::Chunk;
use crate::error::{Part, ProgramError};
use crate::keyed::Keyed;
use crate::reader::{NO_ID, Reader, WORD};
use crate::symbol::{SymbolId, SymbolKind};

/// The id of a sequence, which stays with its body from one compile to the next.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SequenceId(u32);

impl SequenceId {
    pub(crate) const fn new(id: u32) -> Self {
        Self(id)
    }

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

/// Whose body a sequence is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    /// A flow's own.
    Flow {
        /// The flow's symbol.
        symbol: SymbolId,
        /// Whether it is a scene, a branch or a function.
        kind: SymbolKind,
        /// The line of the script the body starts on.
        first_line: i32,
    },
    /// A script's declarations.
    Declarations {
        /// The line of the script the body starts on.
        first_line: i32,
    },
    /// The body of a block of a statement.
    Block {
        /// The statement's chunk.
        owner: ChunkId,
        /// The index of the block among the chunk's.
        block: u32,
        /// The flow the statement is in, or `None` for one outside every flow.
        flow: Option<SymbolId>,
        /// The kind the row gives that flow.
        kind: Option<SymbolKind>,
    },
}

/// The chunks of one body, in the order they run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sequence {
    id: SequenceId,
    place: Place,
    script: Arc<[u8]>,
    span: i32,
    chunks: Box<[Arc<Chunk>]>,
    line_starts: Arc<[i32]>,
}

impl Sequence {
    /// Reads the row that the record with the key `id` holds, which is the whole of the record, in a program of `symbols` symbols that holds `chunks`.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Truncated`] when the record ends inside the row, [`ProgramError::TrailingBytes`] when it goes on after the row, [`ProgramError::IdOutOfRange`] for an id past the largest, [`ProgramError::UnknownSymbol`], [`ProgramError::UnknownChunk`] or [`ProgramError::UnknownBlock`] for a row that names what the program does not hold, [`ProgramError::Kind`] for a kind its place does not allow, [`ProgramError::BodyFirstLine`] for a body that says where it starts, and what [`Reader::text`] returns for a script's uri that is no text.
    pub(crate) fn read(
        id: u32,
        mut row: Reader<'_>,
        symbols: usize,
        chunks: &Keyed<Arc<Chunk>>,
    ) -> Result<Self, ProgramError> {
        let place = Place::read(id, &mut row, symbols)?;
        let span = row.i32()?;
        let script = row.text()?.into();
        let entries = row.count(2 * WORD)?;
        let mut held = Vec::with_capacity(entries);
        let mut line_starts = Vec::with_capacity(entries);
        for _ in 0..entries {
            held.push(chunk(ChunkId::new(row.id()?), chunks)?);
            line_starts.push(row.i32()?);
        }
        row.finish()?;
        Ok(Self {
            id: SequenceId(id),
            place,
            script,
            span,
            chunks: held.into(),
            line_starts: line_starts.into(),
        })
    }

    /// The sequence with each of its chunks as `chunks` holds it.
    ///
    /// # Errors
    ///
    /// [`ProgramError::UnknownChunk`] for a chunk that `chunks` does not hold.
    pub(crate) fn with_chunks(&self, chunks: &Keyed<Arc<Chunk>>) -> Result<Self, ProgramError> {
        let held = self.chunks.iter().map(|held| chunk(held.id(), chunks));
        Ok(Self {
            chunks: held.collect::<Result<_, _>>()?,
            ..self.clone()
        })
    }

    /// The sequence's id.
    #[must_use]
    pub const fn id(&self) -> SequenceId {
        self.id
    }

    /// Whose body the sequence is.
    #[must_use]
    pub const fn place(&self) -> Place {
        self.place
    }

    /// The uri of the script the body is written in: UTF-8, in which a lone surrogate takes the three bytes of its code point.
    #[must_use]
    pub fn script(&self) -> &[u8] {
        &self.script
    }

    /// How many lines the body spans.
    #[must_use]
    pub const fn span(&self) -> i32 {
        self.span
    }

    /// The sequence's chunks, one for each statement of the body, in the order they run.
    #[must_use]
    pub fn chunks(&self) -> &[Arc<Chunk>] {
        &self.chunks
    }

    /// The first line of each statement, from the first line of the body.
    #[must_use]
    pub fn line_starts(&self) -> &[i32] {
        &self.line_starts
    }
}

fn chunk(id: ChunkId, chunks: &Keyed<Arc<Chunk>>) -> Result<Arc<Chunk>, ProgramError> {
    let unknown = ProgramError::UnknownChunk {
        part: Part::Sequences,
        chunk: id,
    };
    chunks.get(id.get()).cloned().ok_or(unknown)
}

impl Place {
    /// Reads the first five fields of the row of the sequence `id`.
    fn read(id: u32, row: &mut Reader<'_>, symbols: usize) -> Result<Self, ProgramError> {
        let flow = row.symbol_or_none(id, symbols)?;
        let written_kind = row.i32()?;
        let owner = row.id_or_none()?;
        let block = row.block(id, u32::MAX)?;
        let first_line = row.i32()?;
        let unfit = ProgramError::Kind {
            part: Part::Sequences,
            key: id,
            kind: written_kind,
        };
        let kind = SymbolKind::read(written_kind);
        if kind.is_none() && written_kind != NO_ID {
            return Err(unfit);
        }
        let unplaced = |block: i32| ProgramError::UnknownBlock {
            part: Part::Sequences,
            key: id,
            block,
        };
        if let Ok(owner) = u32::try_from(owner) {
            if first_line != NO_ID {
                return Err(ProgramError::BodyFirstLine {
                    sequence: SequenceId(id),
                    line: first_line,
                });
            }
            return Ok(Self::Block {
                owner: ChunkId::new(owner),
                block: block.ok_or_else(|| unplaced(NO_ID))?,
                flow,
                kind,
            });
        }
        if let Some(block) = block {
            return Err(unplaced(block.cast_signed()));
        }
        match (flow, kind) {
            (
                Some(symbol),
                Some(kind @ (SymbolKind::Scene | SymbolKind::Branch | SymbolKind::Function)),
            ) => Ok(Self::Flow {
                symbol,
                kind,
                first_line,
            }),
            (None, None) => Ok(Self::Declarations { first_line }),
            _ => Err(unfit),
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use alloc::vec::Vec;

    use super::{Place, Sequence};
    use crate::address::ChunkId;
    use crate::chunk::Chunk;
    use crate::error::{Part, ProgramError};
    use crate::fixture::{self, row};
    use crate::keyed::Keyed;
    use crate::reader::Reader;
    use crate::symbol::{SymbolId, SymbolKind};
    use crate::table::{StringTable, Tables};

    /// The empty chunks 1 and 2.
    fn chunks() -> Keyed<Arc<Chunk>> {
        let tables = Tables {
            strings: &StringTable::default(),
            numbers: 0,
            symbols: 0,
            tags: 0,
            directives: 0,
        };
        let chunks = [1_u32, 2].map(|id| {
            let words = fixture::chunk(id.cast_signed(), &[]);
            let words = Reader::new(&words, Part::Chunks);
            let chunk = Chunk::read(ChunkId::new(id), words, tables).unwrap();
            (id, Arc::new(chunk))
        });
        Keyed::default()
            .changed(Part::Chunks, &[], Vec::from(chunks))
            .unwrap()
    }

    fn read(row: &[u8]) -> Result<Sequence, ProgramError> {
        Sequence::read(0, Reader::new(row, Part::Sequences), 6, &chunks())
    }

    /// The place of a row with these first five fields.
    fn placed(fields: [i32; 5]) -> Result<Place, ProgramError> {
        let mut row = row(0, 1, -1, &[]);
        row.splice(..20, fixture::words(&fields));
        read(&row).map(|sequence| sequence.place())
    }

    #[test]
    fn a_row_lists_its_chunks_in_order_with_the_line_of_each() {
        let sequence = read(&row(0, 1, -1, &[2, 1])).unwrap();

        let ids: Vec<_> = sequence.chunks().iter().map(|chunk| chunk.id()).collect();
        assert_eq!(ids, [ChunkId::new(2), ChunkId::new(1)]);
        assert_eq!(sequence.line_starts(), [0, 1]);
        assert_eq!(sequence.script(), b"main");
        assert_eq!(sequence.span(), 3);
    }

    #[test]
    fn a_sequence_is_a_flow_s_a_script_s_or_a_block_s() {
        assert_eq!(
            placed([5, 2, -1, -1, 9]),
            Ok(Place::Flow {
                symbol: SymbolId::new(5),
                kind: SymbolKind::Branch,
                first_line: 9
            })
        );
        assert_eq!(
            placed([-1, -1, -1, -1, 0]),
            Ok(Place::Declarations { first_line: 0 })
        );
        assert_eq!(
            placed([5, 1, 7, 0, -1]),
            Ok(Place::Block {
                owner: ChunkId::new(7),
                block: 0,
                flow: Some(SymbolId::new(5)),
                kind: Some(SymbolKind::Scene)
            })
        );
    }

    #[test]
    fn a_kind_its_place_does_not_allow_is_refused() {
        for (flow, kind, owner) in [
            (5, 4, -1),
            (5, -1, -1),
            (5, 0, -1),
            (-1, 1, -1),
            (5, 7, 7),
            (5, -2, 7),
        ] {
            let block = if owner == -1 { -1 } else { 0 };
            assert_eq!(
                placed([flow, kind, owner, block, -1]),
                Err(ProgramError::Kind {
                    part: Part::Sequences,
                    key: 0,
                    kind
                })
            );
        }
    }

    #[test]
    fn a_block_goes_with_an_owner_and_a_first_line_with_none() {
        let unknown = |block| {
            Err(ProgramError::UnknownBlock {
                part: Part::Sequences,
                key: 0,
                block,
            })
        };

        assert_eq!(placed([5, 1, -1, 0, 0]), unknown(0));
        assert_eq!(placed([5, 1, 7, -1, -1]), unknown(-1));
        assert_eq!(placed([5, 1, 7, -2, -1]), unknown(-2));
        assert!(matches!(
            placed([5, 1, 7, 0, 3]),
            Err(ProgramError::BodyFirstLine { line: 3, .. })
        ));
        assert_eq!(
            placed([6, 1, -1, -1, 0]),
            Err(ProgramError::UnknownSymbol {
                part: Part::Sequences,
                key: 0,
                symbol: 6
            })
        );
    }

    #[test]
    fn a_row_that_ends_inside_its_entries_is_refused() {
        let mut bytes = row(0, 1, -1, &[1, 2]);
        bytes.truncate(bytes.len() - 4);

        assert_eq!(
            read(&bytes),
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
            read(&bytes),
            Err(ProgramError::TrailingBytes {
                part: Part::Sequences,
                at: 44,
                left: 4
            })
        );
    }

    #[test]
    fn a_chunk_the_program_does_not_hold_is_refused_and_so_is_an_id_past_the_largest() {
        assert_eq!(
            read(&row(0, 1, -1, &[3])),
            Err(ProgramError::UnknownChunk {
                part: Part::Sequences,
                chunk: ChunkId::new(3)
            })
        );
        assert_eq!(
            read(&row(0, 1, -1, &[0x8000_0000])),
            Err(ProgramError::IdOutOfRange {
                part: Part::Sequences,
                at: 36,
                id: 0x8000_0000
            })
        );
    }
}
