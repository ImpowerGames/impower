//! A statement's compiled code, decoded once when the program is loaded.
//!
//! A chunk is written as 32-bit words: ten words of header, the code, and four tables the header counts. A [`Chunk`] holds each pair of words of the code decoded into one [`Instruction`], so the instruction at index `i` stands at word offset `2 * i` and an [`Address`] needs no table to find it. Beside the code it holds the lines it was compiled from, the symbols it exports and refers to, and its blocks. A chunk's words agree with its own header, its code is shorter than an address's offsets, and every offset into the code that a table gives is one of an instruction or the code's end, or the chunk is refused.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::address::{Address, ChunkId};
use crate::decode::{self, INSTRUCTION_WORDS, Site, Undecoded};
use crate::error::{Part, ProgramError};
use crate::instruction::Instruction;
use crate::reader::{NO_ID, Reader, WORD};
use crate::sequence::SequenceId;
use crate::symbol::SymbolId;
use crate::table::Tables;

/// How many words a chunk's header is.
const HEADER_WORDS: u32 = 10;

/// How many words one row of each of a chunk's four tables is, in the order the header counts them.
const ROW_WORDS: [u32; 4] = [6, 2, 5, 2];

/// The bits of a block's word of flags that hold them, below its scope count.
const BLOCK_FLAG_BITS: u32 = 8;

/// One statement's code.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Chunk {
    id: ChunkId,
    fingerprint: [i32; 2],
    layout_hash: [i32; 2],
    code: Box<[Instruction]>,
    lines: Box<[LineRow]>,
    exports: Box<[Export]>,
    blocks: Box<[Block]>,
    references: Box<[Reference]>,
}

/// The lines that a stretch of a chunk's code was compiled from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LineRow {
    /// The index of the first instruction of the stretch, which runs to the next row's.
    pub from: u32,
    /// The block after whose body the lines are counted, or `None` when they are counted from the statement's first line.
    pub anchor: Option<u32>,
    /// The first line, from the anchor.
    pub first_line: i32,
    /// The column the first line's part starts at.
    pub start_column: i32,
    /// The last line, from the anchor.
    pub last_line: i32,
    /// The column the last line's part ends at.
    pub end_column: i32,
}

/// A symbol that a chunk defines.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Export {
    /// The symbol.
    pub symbol: SymbolId,
    /// The index of the instruction the symbol names.
    pub at: u32,
}

/// A symbol that a chunk refers to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Reference {
    /// The symbol.
    pub symbol: SymbolId,
    /// A hash of the facts about the symbol that the chunk's code depends on.
    pub facts: i32,
}

/// What the body of a block is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BlockForm(u8);

impl BlockForm {
    const LOOP: u8 = 1;
    const PASS_SCOPE: u8 = 2;
    const FUNCTION: u8 = 4;
    const CHOICE: u8 = 8;
    const THEN: u8 = 16;

    /// Whether the body is a loop's.
    #[must_use]
    pub const fn is_loop(self) -> bool {
        self.0 & Self::LOOP != 0
    }

    /// Whether the body is a loop's that runs each pass in a scope of its own.
    #[must_use]
    pub const fn has_pass_scope(self) -> bool {
        self.0 & Self::PASS_SCOPE != 0
    }

    /// Whether the body is a function's.
    #[must_use]
    pub const fn is_function(self) -> bool {
        self.0 & Self::FUNCTION != 0
    }

    /// Whether the body is a choice's.
    #[must_use]
    pub const fn is_choice(self) -> bool {
        self.0 & Self::CHOICE != 0
    }

    /// Whether the body is a `then` clause's.
    #[must_use]
    pub const fn is_then(self) -> bool {
        self.0 & Self::THEN != 0
    }
}

/// A body that a chunk's code enters.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Block {
    /// The sequence that is the body.
    pub body: SequenceId,
    /// The index of the instruction the chunk goes on at when the body runs out.
    pub resume: u32,
    /// The index of the instruction a `break` in the body goes on at, or `None` when the body is no loop's.
    pub break_to: Option<u32>,
    /// How many scopes the chunk has open where it enters the body.
    pub scopes: u32,
    /// What the body is.
    pub form: BlockForm,
    /// How many lines of the statement's own stand between the body before this one, or the statement's first line, and this body.
    pub head_lines: i32,
}

/// The five counts of a chunk's header.
struct Counts {
    code: u32,
    lines: u32,
    exports: u32,
    blocks: u32,
    references: u32,
}

impl Chunk {
    /// Reads the chunk that the record with the key `id` holds, whose instructions index `tables`.
    ///
    /// # Errors
    ///
    /// [`ProgramError::ChunkHeader`] when the words disagree with the header's counts or its id, [`ProgramError::ChunkTooLong`] when the code has no address for each word, [`ProgramError::UnknownInstruction`] or [`ProgramError::Operand`] for a pair of words that is no instruction, [`ProgramError::Boundary`], [`ProgramError::LineRowOrder`] or [`ProgramError::UnknownBlock`] for a row that does not fit the chunk, and [`ProgramError::UnknownSymbol`] or [`ProgramError::UnknownSequence`] for a row that names what no program holds.
    pub(crate) fn read(
        id: ChunkId,
        mut words: Reader<'_>,
        tables: Tables<'_>,
    ) -> Result<Self, ProgramError> {
        let counts = Counts::read(id, &mut words)?;
        let fingerprint = [words.i32()?, words.i32()?];
        let layout_hash = [words.i32()?, words.i32()?];
        let instructions = counts.code / INSTRUCTION_WORDS;
        let mut code = Vec::with_capacity(instructions as usize);
        for index in 0..instructions {
            let site = Site {
                tables,
                instructions,
                blocks: counts.blocks,
                index,
            };
            let read = decode::instruction(words.i32()?, words.i32()?, site);
            code.push(read.map_err(|undecoded| refused(undecoded, id, index))?);
        }
        let mut rows = Rows {
            id,
            words,
            code_words: counts.code,
            symbols: tables.symbols,
        };
        let chunk = Self {
            id,
            fingerprint,
            layout_hash,
            code: code.into(),
            lines: rows.lines(counts.lines, counts.blocks)?,
            exports: rows.read(counts.exports, Rows::export)?,
            blocks: rows.read(counts.blocks, Rows::block)?,
            references: rows.read(counts.references, Rows::reference)?,
        };
        rows.words.finish()?;
        Ok(chunk)
    }

    /// The chunk's id.
    #[must_use]
    pub const fn id(&self) -> ChunkId {
        self.id
    }

    /// The hash of the statement's source, as its two words, by which a save finds the statement again.
    #[must_use]
    pub const fn fingerprint(&self) -> [i32; 2] {
        self.fingerprint
    }

    /// The hash of the chunk's code and exports, as its two words, by which a save knows whether a position inside the code still means what it did.
    #[must_use]
    pub const fn layout_hash(&self) -> [i32; 2] {
        self.layout_hash
    }

    /// The chunk's instructions, in the order they run.
    #[must_use]
    pub fn code(&self) -> &[Instruction] {
        &self.code
    }

    /// The lines the code was compiled from, in the order of the code they cover.
    #[must_use]
    pub fn lines(&self) -> &[LineRow] {
        &self.lines
    }

    /// The symbols the chunk defines.
    #[must_use]
    pub fn exports(&self) -> &[Export] {
        &self.exports
    }

    /// The bodies the chunk's code enters, by the index an [`Instruction::EnterBlock`] names.
    #[must_use]
    pub fn blocks(&self) -> &[Block] {
        &self.blocks
    }

    /// The symbols the chunk refers to.
    #[must_use]
    pub fn references(&self) -> &[Reference] {
        &self.references
    }

    /// The address of the instruction at `index` of [`Chunk::code`], or just past the last one when `index` is the number of instructions.
    #[must_use]
    pub const fn address(&self, index: u32) -> Address {
        Address::new(self.id, index.wrapping_mul(INSTRUCTION_WORDS))
    }
}

impl Counts {
    /// Reads the counts and the id of the header, and holds them to the record's length and its key.
    fn read(id: ChunkId, words: &mut Reader<'_>) -> Result<Self, ProgramError> {
        let header = ProgramError::ChunkHeader { chunk: id };
        let total = u32::try_from(words.left() / WORD)
            .ok()
            .filter(|_| words.left().is_multiple_of(WORD));
        let mut count = || u32::try_from(words.i32()?).map_err(|_| header.clone());
        let counts = Self {
            code: count()?,
            lines: count()?,
            exports: count()?,
            blocks: count()?,
            references: count()?,
        };
        let rows = [
            counts.lines,
            counts.exports,
            counts.blocks,
            counts.references,
        ];
        let expected = rows
            .iter()
            .zip(ROW_WORDS)
            .try_fold(HEADER_WORDS.checked_add(counts.code), |sum, (rows, of)| {
                Some(sum?.checked_add(rows.checked_mul(of)?))
            })
            .flatten();
        let written_id = words.i32()?;
        let whole = expected.is_some()
            && expected == total
            && counts.code.is_multiple_of(INSTRUCTION_WORDS);
        if !whole || u32::try_from(written_id) != Ok(id.get()) {
            return Err(header);
        }
        if counts.code >= Address::OFFSETS {
            return Err(ProgramError::ChunkTooLong {
                chunk: id,
                words: counts.code,
            });
        }
        Ok(counts)
    }
}

/// The error of the pair of words at `index` of the code of the chunk `chunk`.
const fn refused(undecoded: Undecoded, chunk: ChunkId, index: u32) -> ProgramError {
    let offset = index.saturating_mul(INSTRUCTION_WORDS);
    match undecoded {
        Undecoded::Unknown { opcode, flags } => ProgramError::UnknownInstruction {
            chunk,
            offset,
            opcode,
            flags,
        },
        Undecoded::Operand => ProgramError::Operand { chunk, offset },
    }
}

/// The rows of a chunk's four tables, read one after another.
struct Rows<'bytes> {
    id: ChunkId,
    words: Reader<'bytes>,
    code_words: u32,
    symbols: usize,
}

impl Rows<'_> {
    /// Reads `count` rows, each by `row`.
    fn read<T>(
        &mut self,
        count: u32,
        mut row: impl FnMut(&mut Self) -> Result<T, ProgramError>,
    ) -> Result<Box<[T]>, ProgramError> {
        (0..count).map(|_| row(self)).collect()
    }

    /// Reads the line table, whose rows are in the order of their offsets.
    fn lines(&mut self, count: u32, blocks: u32) -> Result<Box<[LineRow]>, ProgramError> {
        let mut after = 0;
        self.read(count, |rows| {
            let from = rows.instruction()?;
            if from < after {
                return Err(ProgramError::LineRowOrder {
                    chunk: rows.id,
                    offset: from.saturating_mul(INSTRUCTION_WORDS),
                    after: after.saturating_mul(INSTRUCTION_WORDS),
                });
            }
            after = from;
            Ok(LineRow {
                from,
                anchor: rows.anchor(blocks)?,
                first_line: rows.words.i32()?,
                start_column: rows.words.i32()?,
                last_line: rows.words.i32()?,
                end_column: rows.words.i32()?,
            })
        })
    }

    fn export(&mut self) -> Result<Export, ProgramError> {
        Ok(Export {
            symbol: self.words.symbol(self.id.get(), self.symbols)?,
            at: self.instruction()?,
        })
    }

    fn block(&mut self) -> Result<Block, ProgramError> {
        let body = self.words.i32()?;
        let body = u32::try_from(body).map_err(|_| ProgramError::UnknownSequence {
            part: Part::Chunks,
            sequence: body,
        })?;
        let resume = self.instruction()?;
        let break_to = match self.words.clone().i32()? {
            NO_ID => {
                self.words.i32()?;
                None
            }
            _ => Some(self.instruction()?),
        };
        let packed = self.words.u32()?;
        let [form, ..] = packed.to_le_bytes();
        Ok(Block {
            body: SequenceId::new(body),
            resume,
            break_to,
            scopes: packed >> BLOCK_FLAG_BITS,
            form: BlockForm(form),
            head_lines: self.words.i32()?,
        })
    }

    fn reference(&mut self) -> Result<Reference, ProgramError> {
        Ok(Reference {
            symbol: self.words.symbol(self.id.get(), self.symbols)?,
            facts: self.words.i32()?,
        })
    }

    /// Takes an offset into the code, as the index of the instruction there.
    fn instruction(&mut self) -> Result<u32, ProgramError> {
        let offset = self.words.i32()?;
        u32::try_from(offset)
            .ok()
            .filter(|at| *at <= self.code_words && at.is_multiple_of(INSTRUCTION_WORDS))
            .map(|at| at / INSTRUCTION_WORDS)
            .ok_or(ProgramError::Boundary {
                chunk: self.id,
                offset,
            })
    }

    /// Takes a line row's anchor, which is one of the chunk's `blocks` or none.
    fn anchor(&mut self, blocks: u32) -> Result<Option<u32>, ProgramError> {
        self.words.block(self.id.get(), blocks)
    }
}

#[cfg(test)]
mod tests {
    use super::{Block, Chunk, Export, LineRow, Reference};
    use crate::address::{Address, ChunkId};
    use crate::error::{Part, ProgramError};
    use crate::fixture;
    use crate::instruction::{DoneForm, Instruction, LineStart};
    use crate::reader::Reader;
    use crate::symbol::SymbolId;
    use crate::table::{StringTable, Tables};

    fn read(id: u32, words: &[i32]) -> Result<Chunk, ProgramError> {
        let bytes = fixture::words(words);
        let tables = Tables {
            strings: &StringTable::default(),
            numbers: 0,
            symbols: 3,
            tags: 0,
            directives: 0,
        };
        Chunk::read(ChunkId::new(id), Reader::new(&bytes, Part::Chunks), tables)
    }

    const LINE_START: i32 = 1;
    const DONE: i32 = 13;

    /// A chunk with the id 4 and two instructions, one row of each table, and `words` at `at` in place of its own.
    fn whole(at: usize, words: &[i32]) -> Result<Chunk, ProgramError> {
        let mut chunk = [
            4, 1, 1, 1, 1, 4, 61, 62, 71, 72, LINE_START, 0, DONE, 0, 2, 0, 3, 1, 4, 9, 2, 4, 8, 2,
            -1, 0x0205, 1, 1, 77,
        ];
        chunk[at..at + words.len()].copy_from_slice(words);
        read(4, &chunk)
    }

    const CHUNK: ChunkId = ChunkId::new(4);

    #[test]
    fn a_chunk_is_its_code_and_its_four_tables() {
        let chunk = whole(0, &[]).unwrap();

        assert_eq!(chunk.id(), CHUNK);
        assert_eq!(chunk.fingerprint(), [61, 62]);
        assert_eq!(chunk.layout_hash(), [71, 72]);
        assert_eq!(
            chunk.code(),
            [
                Instruction::LineStart(LineStart::Begins),
                Instruction::Done(DoneForm::Always)
            ]
        );
        assert_eq!(chunk.address(1), Address::new(CHUNK, 2));
        assert_eq!(
            chunk.lines(),
            [LineRow {
                from: 1,
                anchor: Some(0),
                first_line: 3,
                start_column: 1,
                last_line: 4,
                end_column: 9
            }]
        );
        assert_eq!(
            chunk.exports(),
            [Export {
                symbol: SymbolId::new(2),
                at: 2
            }]
        );
        assert_eq!(
            chunk.references(),
            [Reference {
                symbol: SymbolId::new(1),
                facts: 77
            }]
        );
        let [
            Block {
                body,
                resume: 1,
                break_to: None,
                scopes: 2,
                form,
                head_lines: 1,
            },
        ] = chunk.blocks()
        else {
            panic!("the chunk's block: {:?}", chunk.blocks())
        };
        assert_eq!(body.get(), 8);
        assert!(form.is_loop() && form.is_function() && !form.has_pass_scope());
    }

    #[test]
    fn words_that_disagree_with_the_header_are_refused() {
        let one_word_short = [2, 1, 0, 0, 0, 4, 0, 0, 0, 0, DONE, 0, 0, -1, 0, 0, 0];
        let half_an_instruction = [1, 0, 0, 0, 0, 4, 0, 0, 0, 0, DONE];
        let another_id = [0, 0, 0, 0, 0, 5, 0, 0, 0, 0];
        let a_negative_count = [0, -1, 0, 0, 0, 4, 0, 0, 0, 0];
        let a_count_past_any_length = [0, 0, i32::MAX, i32::MAX, i32::MAX, 4, 0, 0, 0, 0];

        for words in [
            &one_word_short[..],
            &half_an_instruction,
            &another_id,
            &a_negative_count,
            &a_count_past_any_length,
        ] {
            assert_eq!(
                read(4, words),
                Err(ProgramError::ChunkHeader { chunk: CHUNK })
            );
        }
    }

    #[test]
    fn an_instruction_the_format_does_not_define_is_named_with_its_place() {
        let undefined = i32::from_le_bytes([54, 3, 0, 0]);

        assert_eq!(
            whole(12, &[undefined]),
            Err(ProgramError::UnknownInstruction {
                chunk: CHUNK,
                offset: 2,
                opcode: 54,
                flags: 3
            })
        );
    }

    #[test]
    fn an_operand_that_names_nothing_is_named_with_its_place() {
        assert_eq!(
            whole(12, &[6, 0]),
            Err(ProgramError::Operand {
                chunk: CHUNK,
                offset: 2
            })
        );
    }

    #[test]
    fn an_offset_that_a_table_gives_is_an_instruction_s_or_the_code_s_end() {
        for at in [14, 21, 23, 24] {
            for offset in [6, 1, -2] {
                assert_eq!(
                    whole(at, &[offset]),
                    Err(ProgramError::Boundary {
                        chunk: CHUNK,
                        offset
                    }),
                    "word {at}"
                );
            }
            assert!(whole(at, &[4]).is_ok());
        }
    }

    #[test]
    fn line_rows_are_in_the_order_of_their_offsets_and_anchored_to_a_block_or_none() {
        let two_rows = |first| {
            let row = |offset| [offset, -1, 0, 0, 0, 0];
            let mut words = [2, 2, 0, 0, 0, 4, 0, 0, 0, 0, DONE, 0].to_vec();
            words.extend(row(first));
            words.extend(row(0));
            read(4, &words)
        };

        assert!(two_rows(0).is_ok());
        assert_eq!(
            two_rows(2),
            Err(ProgramError::LineRowOrder {
                chunk: CHUNK,
                offset: 0,
                after: 2
            })
        );
        for block in [1, -2] {
            assert_eq!(
                whole(15, &[block]),
                Err(ProgramError::UnknownBlock {
                    part: Part::Chunks,
                    key: 4,
                    block
                })
            );
        }
    }

    #[test]
    fn an_export_and_a_reference_name_a_symbol_the_program_holds() {
        for at in [20, 27] {
            for symbol in [3, -1] {
                assert_eq!(
                    whole(at, &[symbol]),
                    Err(ProgramError::UnknownSymbol {
                        part: Part::Chunks,
                        key: 4,
                        symbol
                    })
                );
            }
        }
    }
}
