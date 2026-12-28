//! The parts of a statement, by which a save names what inside it an anonymous symbol or a body belongs to.
//!
//! A [`ChunkParts`] lists a statement's parts of each kind in the order the statement writes them. A statement with no part has none, so a record of parts names at least one.

use alloc::boxed::Box;

use crate::address::ChunkId;
use crate::error::{Part, ProgramError};
use crate::reader::{Reader, WORD};
use crate::symbol::SymbolId;

/// One part of a statement: a function written in it, an alternator, a choice, or what heads one of its bodies.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChunkPart {
    fingerprint: Box<[u8]>,
    symbol: Option<SymbolId>,
    block: Option<u32>,
}

impl ChunkPart {
    /// The hash of the part's source, as the text a save compares.
    #[must_use]
    pub fn fingerprint(&self) -> &[u8] {
        &self.fingerprint
    }

    /// The symbol that belongs to the part.
    #[must_use]
    pub const fn symbol(&self) -> Option<SymbolId> {
        self.symbol
    }

    /// The index of the chunk's block whose body belongs to the part.
    #[must_use]
    pub const fn block(&self) -> Option<u32> {
        self.block
    }
}

/// The parts of one statement.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChunkParts {
    /// The functions written in the statement.
    pub functions: Box<[ChunkPart]>,
    /// Its alternators.
    pub alternators: Box<[ChunkPart]>,
    /// Its choices.
    pub choices: Box<[ChunkPart]>,
    /// What heads each of its other bodies.
    pub heads: Box<[ChunkPart]>,
}

impl ChunkParts {
    /// Reads the parts that the record with the key `chunk` holds, in a program of `symbols` symbols.
    ///
    /// # Errors
    ///
    /// [`ProgramError::NoParts`] when the record names no part, [`ProgramError::UnknownSymbol`] for a part whose symbol the program does not hold, [`ProgramError::UnknownBlock`] for one whose block is below -1, and what [`Reader::text`] and [`Reader::count`] return for a record that is not in the format's shape.
    pub(crate) fn read(
        chunk: ChunkId,
        mut record: Reader<'_>,
        symbols: usize,
    ) -> Result<Self, ProgramError> {
        let mut list = || -> Result<Box<[ChunkPart]>, ProgramError> {
            let count = record.count(3 * WORD)?;
            (0..count)
                .map(|_| {
                    Ok(ChunkPart {
                        fingerprint: record.text()?.into(),
                        symbol: record.symbol_or_none(chunk.get(), symbols)?,
                        block: record.block(chunk.get(), u32::MAX)?,
                    })
                })
                .collect()
        };
        let parts = Self {
            functions: list()?,
            alternators: list()?,
            choices: list()?,
            heads: list()?,
        };
        record.finish()?;
        if parts.all().next().is_none() {
            return Err(ProgramError::NoParts { chunk });
        }
        Ok(parts)
    }

    /// Checks that each part's block is one of the `blocks` blocks of the statement's chunk, `chunk`.
    ///
    /// # Errors
    ///
    /// [`ProgramError::UnknownBlock`] for the first that is not.
    pub(crate) fn check_blocks(&self, chunk: ChunkId, blocks: usize) -> Result<(), ProgramError> {
        let mut named = self.all().filter_map(ChunkPart::block);
        match named.find(|block| *block as usize >= blocks) {
            None => Ok(()),
            Some(block) => Err(ProgramError::UnknownBlock {
                part: Part::ChunkParts,
                key: chunk.get(),
                block: block.cast_signed(),
            }),
        }
    }

    fn all(&self) -> impl Iterator<Item = &ChunkPart> {
        let kinds = [
            &self.functions,
            &self.alternators,
            &self.choices,
            &self.heads,
        ];
        kinds.into_iter().flatten()
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::ChunkParts;
    use crate::address::ChunkId;
    use crate::error::{Part, ProgramError};
    use crate::fixture::{text, words};
    use crate::reader::Reader;

    const CHUNK: ChunkId = ChunkId::new(7);

    /// A record of one choice with `symbol` and `block`.
    fn choice(symbol: i32, block: i32) -> Vec<u8> {
        let mut record = words(&[0, 0, 1]);
        record.extend(text(b"1f"));
        record.extend(words(&[symbol, block, 0]));
        record
    }

    fn read(record: &[u8]) -> Result<ChunkParts, ProgramError> {
        ChunkParts::read(CHUNK, Reader::new(record, Part::ChunkParts), 5)
    }

    #[test]
    fn a_part_is_listed_under_its_kind_with_what_belongs_to_it() {
        let parts = read(&choice(4, -1)).unwrap();

        assert!(parts.functions.is_empty() && parts.alternators.is_empty());
        assert_eq!(parts.choices.len(), 1);
        assert_eq!(parts.choices[0].fingerprint(), b"1f");
        assert_eq!(parts.choices[0].symbol().map(|id| id.get()), Some(4));
        assert_eq!(parts.choices[0].block(), None);
    }

    #[test]
    fn a_record_of_no_part_and_one_of_a_symbol_the_program_lacks_are_refused() {
        assert_eq!(
            read(&words(&[0, 0, 0, 0])),
            Err(ProgramError::NoParts { chunk: CHUNK })
        );
        for symbol in [5, -2] {
            assert_eq!(
                read(&choice(symbol, 0)),
                Err(ProgramError::UnknownSymbol {
                    part: Part::ChunkParts,
                    key: 7,
                    symbol
                })
            );
        }
    }

    #[test]
    fn a_part_s_block_is_one_of_its_chunk() {
        let unknown = |block| {
            Err(ProgramError::UnknownBlock {
                part: Part::ChunkParts,
                key: 7,
                block,
            })
        };
        let second = read(&choice(-1, 1)).unwrap();

        assert_eq!(second.check_blocks(CHUNK, 2), Ok(()));
        assert_eq!(second.check_blocks(CHUNK, 1), unknown(1));
        assert_eq!(read(&choice(-1, -2)), unknown(-2).map(|()| second));
    }
}
