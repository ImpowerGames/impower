//! A statement's compiled code, decoded once when the program is loaded.
//!
//! A chunk is written as 32-bit words: ten words of header, the code, and four tables the header counts. A [`Chunk`] holds the code alone, each pair of words decoded into one [`Instruction`], so the instruction at index `i` stands at word offset `2 * i` and an [`Address`] needs no table to find it. A chunk's words agree with its own header, and its code is shorter than an address's offsets, or the chunk is refused.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::address::{Address, ChunkId};
use crate::error::ProgramError;
use crate::instruction::{Instruction, Undecoded};
use crate::reader::{Reader, WORD};

/// How many words a chunk's header is.
const HEADER_WORDS: u32 = 10;

/// How many words one row of each of a chunk's four tables is, in the order the header counts them.
const ROW_WORDS: [u32; 4] = [6, 2, 5, 2];

/// One statement's code.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Chunk {
    id: ChunkId,
    code: Box<[Instruction]>,
}

impl Chunk {
    /// Reads the chunk that the record with the key `id` holds.
    ///
    /// # Errors
    ///
    /// [`ProgramError::ChunkHeader`] when the words disagree with the header's counts or its id, [`ProgramError::ChunkTooLong`] when the code has no address for each word, and [`ProgramError::UnknownInstruction`] or [`ProgramError::Operand`] for a pair of words that is no instruction this reader knows.
    pub(crate) fn read(id: ChunkId, mut words: Reader<'_>) -> Result<Self, ProgramError> {
        let header = ProgramError::ChunkHeader { chunk: id };
        let total = u32::try_from(words.left() / WORD)
            .ok()
            .filter(|_| words.left().is_multiple_of(WORD));
        let code_words = u32::try_from(words.i32()?).map_err(|_| header.clone())?;
        let mut expected = HEADER_WORDS.checked_add(code_words);
        for row_words in ROW_WORDS {
            let rows = u32::try_from(words.i32()?).map_err(|_| header.clone())?;
            expected = rows
                .checked_mul(row_words)
                .and_then(|table| expected?.checked_add(table));
        }
        let written_id = words.i32()?;
        let whole = expected.is_some() && expected == total && code_words.is_multiple_of(2);
        if !whole || u32::try_from(written_id) != Ok(id.get()) {
            return Err(header);
        }
        if code_words >= Address::OFFSETS {
            return Err(ProgramError::ChunkTooLong {
                chunk: id,
                words: code_words,
            });
        }
        words.bytes(4 * WORD)?;
        let mut code = Vec::with_capacity(code_words as usize / 2);
        for offset in (0..code_words).step_by(2) {
            let instruction = Instruction::decode(words.i32()?, words.i32()?).map_err(
                |undecoded| match undecoded {
                    Undecoded::Unknown { opcode, flags } => ProgramError::UnknownInstruction {
                        chunk: id,
                        offset,
                        opcode,
                        flags,
                    },
                    Undecoded::Operand => ProgramError::Operand { chunk: id, offset },
                },
            )?;
            code.push(instruction);
        }
        Ok(Self {
            id,
            code: code.into_boxed_slice(),
        })
    }

    /// The chunk's id.
    #[must_use]
    pub const fn id(&self) -> ChunkId {
        self.id
    }

    /// The chunk's instructions, in the order they run.
    #[must_use]
    pub fn code(&self) -> &[Instruction] {
        &self.code
    }

    /// The address of the instruction at `index` of [`Chunk::code`], or just past the last one when `index` is the number of instructions.
    #[must_use]
    pub const fn address(&self, index: u32) -> Address {
        Address::new(self.id, index.wrapping_mul(2))
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::Chunk;
    use crate::address::{Address, ChunkId};
    use crate::error::{Part, ProgramError};
    use crate::instruction::Instruction;
    use crate::reader::Reader;

    fn bytes(words: &[i32]) -> Vec<u8> {
        words.iter().flat_map(|word| word.to_le_bytes()).collect()
    }

    fn read(id: u32, words: &[i32]) -> Result<Chunk, ProgramError> {
        Chunk::read(ChunkId::new(id), Reader::new(&bytes(words), Part::Chunks))
    }

    const LINE_START: i32 = 1;
    const DONE: i32 = 13;

    #[test]
    fn the_code_is_decoded_and_the_tables_after_it_are_passed_over() {
        let chunk = read(
            4,
            &[
                4, 1, 0, 0, 1, 4, 0, 0, 0, 0, LINE_START, 0, DONE, 0, 0, -1, 0, 0, 0, 9, 0, 77,
            ],
        )
        .unwrap();

        assert_eq!(chunk.id(), ChunkId::new(4));
        assert_eq!(chunk.code(), [Instruction::LineStart, Instruction::Done]);
        assert_eq!(chunk.address(1), Address::new(ChunkId::new(4), 2));
    }

    #[test]
    fn words_that_disagree_with_the_header_are_refused() {
        let one_word_short = [2, 1, 0, 0, 0, 4, 0, 0, 0, 0, DONE, 0, 0, -1, 0, 0, 0];
        let half_an_instruction = [1, 0, 0, 0, 0, 4, 0, 0, 0, 0, DONE];
        let another_id = [0, 0, 0, 0, 0, 5, 0, 0, 0, 0];
        let a_negative_count = [0, -1, 0, 0, 0, 4, 0, 0, 0, 0];

        for words in [
            &one_word_short[..],
            &half_an_instruction,
            &another_id,
            &a_negative_count,
        ] {
            assert_eq!(
                read(4, words),
                Err(ProgramError::ChunkHeader {
                    chunk: ChunkId::new(4)
                })
            );
        }
    }

    #[test]
    fn an_instruction_the_reader_does_not_know_is_named_with_its_place() {
        let set_var = i32::from_le_bytes([23, 3, 0, 0]);

        assert_eq!(
            read(
                7,
                &[4, 0, 0, 0, 0, 7, 0, 0, 0, 0, LINE_START, 0, set_var, 6]
            ),
            Err(ProgramError::UnknownInstruction {
                chunk: ChunkId::new(7),
                offset: 2,
                opcode: 23,
                flags: 3
            })
        );
    }

    #[test]
    fn a_negative_operand_is_named_with_its_place() {
        assert_eq!(
            read(7, &[2, 0, 0, 0, 0, 7, 0, 0, 0, 0, 6, -1]),
            Err(ProgramError::Operand {
                chunk: ChunkId::new(7),
                offset: 0
            })
        );
    }
}
