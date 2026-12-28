//! A whole program, read once from its packed bytes and never changed.
//!
//! A packed program is a header, a directory that places seventeen sections, and the sections. [`Program::from_bytes`] reads the sections that the instructions this reader knows need: the strings, the symbols, the sequences, the chunks and the initialization. It builds a [`Program`] whole or refuses the bytes, and a program it built keeps three promises to whatever runs it: every chunk is decoded, each chunk is held by the one sequence that lists it, and every string an instruction names is in the string table.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use crate::address::ChunkId;
use crate::chunk::Chunk;
use crate::error::{Part, ProgramError};
use crate::reader::{Reader, WORD};
use crate::sequence::{Row, Sequence, SequenceId};
use crate::table::{self, StringTable};
use crate::validate;

/// The version of the format that this reader reads.
pub(crate) const VERSION: u32 = 6;

/// The bytes every packed program and every update begins with.
const SIGNATURE: &[u8] = b"SPARKPGM";

/// How many sections the directory places.
const SECTIONS: usize = 17;

/// The flag of a root that holds story tables.
const FLAG_TABLES: u32 = 1;

/// The flag of a program whose entry script is a Luau file.
const FLAG_LUAU_ENTRY: u32 = 2;

/// What the header's `base` holds in a program, where an update names the root it applies to.
const NO_BASE: i32 = -1;

/// The name of the scene a story begins in.
const START: &[u8] = b"start";

/// A compiled story: its strings and its code, as [`Program::from_bytes`] read them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Program {
    strings: StringTable,
    sequences: Box<[Sequence]>,
    beginning: Option<SequenceId>,
}

impl Program {
    /// Reads a packed program.
    ///
    /// ```
    /// use spark_program::{Program, ProgramError};
    ///
    /// assert_eq!(Program::from_bytes(b"a story"), Err(ProgramError::NotAPackedProgram));
    /// ```
    ///
    /// # Errors
    ///
    /// The first rule of the format that `bytes` break, as [`ProgramError`] lists them. An instruction this reader does not know yet is [`ProgramError::UnknownInstruction`], and a program that runs declarations is [`ProgramError::Declarations`].
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, ProgramError> {
        let header = Header::read(bytes)?;
        let strings = StringTable::read(header.section(bytes, Part::Strings)?)?;
        let start = table::symbol_named(header.section(bytes, Part::Symbols)?, START)?;
        let rows = header.section(bytes, Part::Sequences)?.records()?;
        let rows = rows
            .into_iter()
            .map(|(id, row)| Row::read(id, row))
            .collect::<Result<Vec<_>, _>>()?;
        let chunks = header.section(bytes, Part::Chunks)?.records()?;
        let mut chunks = chunks
            .into_iter()
            .map(|(id, words)| {
                Chunk::read(ChunkId::new(id), words).map(|chunk| (chunk.id(), Some(chunk)))
            })
            .collect::<Result<BTreeMap<_, _>, _>>()?;
        let declarations = header.section(bytes, Part::Initialization)?.count(WORD)?;
        if declarations > 0 {
            return Err(ProgramError::Declarations {
                count: declarations,
            });
        }
        let scene = start.filter(|_| !header.luau_entry);
        let beginning = scene
            .and_then(|symbol| rows.iter().find(|row| row.is_scene(symbol)))
            .map(|row| row.id);
        let sequences = sequences(rows, &mut chunks)?;
        validate::operands(sequences.iter().flat_map(Sequence::chunks), &strings)?;
        Ok(Self {
            strings,
            sequences,
            beginning,
        })
    }

    /// The strings the program's instructions name.
    #[must_use]
    pub const fn strings(&self) -> &StringTable {
        &self.strings
    }

    /// The sequence with the id `id`, or `None` when the program holds no such sequence.
    #[must_use]
    pub fn sequence(&self, id: SequenceId) -> Option<&Sequence> {
        let found = self
            .sequences
            .binary_search_by_key(&id, Sequence::id)
            .ok()?;
        self.sequences.get(found)
    }

    /// Every chunk of the program, sequence by sequence.
    pub fn chunks(&self) -> impl Iterator<Item = &Chunk> {
        self.sequences.iter().flat_map(Sequence::chunks)
    }

    /// The sequence of the scene named `start`, at whose top a story stands when nothing has placed it.
    ///
    /// `None` when the program has no such scene, or is compiled from a Luau script, whatever scenes it holds.
    #[must_use]
    pub const fn beginning(&self) -> Option<SequenceId> {
        self.beginning
    }
}

/// Gives every chunk to the sequence that lists it.
fn sequences(
    rows: Vec<Row>,
    chunks: &mut BTreeMap<ChunkId, Option<Chunk>>,
) -> Result<Box<[Sequence]>, ProgramError> {
    let mut sequences = Vec::with_capacity(rows.len());
    for row in rows {
        let mut held = Vec::with_capacity(row.chunks.len());
        for id in row.chunks {
            let unknown = ProgramError::UnknownChunk {
                part: Part::Sequences,
                chunk: id,
            };
            let chunk = chunks.get_mut(&id).ok_or(unknown)?.take();
            held.push(chunk.ok_or(ProgramError::ChunkListedTwice { chunk: id })?);
        }
        sequences.push(Sequence::new(row.id, held));
    }
    match chunks.iter().find(|(_, chunk)| chunk.is_some()) {
        Some((id, _)) => Err(ProgramError::ChunkUnlisted { chunk: *id }),
        None => Ok(sequences.into_boxed_slice()),
    }
}

/// What the header and the directory say of the file.
struct Header {
    luau_entry: bool,
    places: Vec<(u32, u32)>,
}

impl Header {
    fn read(bytes: &[u8]) -> Result<Self, ProgramError> {
        let mut header = Reader::new(bytes, Part::Header);
        if header.bytes(SIGNATURE.len()).ok() != Some(SIGNATURE) {
            return Err(ProgramError::NotAPackedProgram);
        }
        let version = header.u32()?;
        if version != VERSION {
            return Err(ProgramError::UnknownVersion { found: version });
        }
        header.bytes(3 * WORD)?;
        if header.i32()? != NO_BASE {
            return Err(ProgramError::Update);
        }
        header.bytes(WORD)?;
        let flags = header.u32()?;
        if flags & !(FLAG_TABLES | FLAG_LUAU_ENTRY) != 0 || flags == FLAG_LUAU_ENTRY {
            return Err(ProgramError::UnknownFlags { flags });
        }
        let mut places = Vec::with_capacity(SECTIONS);
        for _ in 0..SECTIONS {
            places.push((header.u32()?, header.u32()?));
        }
        Ok(Self {
            luau_entry: flags & FLAG_LUAU_ENTRY != 0,
            places,
        })
    }

    /// The reader of the section `part`, which the directory places.
    fn section<'bytes>(
        &self,
        bytes: &'bytes [u8],
        part: Part,
    ) -> Result<Reader<'bytes>, ProgramError> {
        let place = match part {
            Part::Header => None,
            Part::Strings => self.places.first(),
            Part::Symbols => self.places.get(2),
            Part::Sequences => self.places.get(8),
            Part::Chunks => self.places.get(9),
            Part::Initialization => self.places.get(11),
        };
        let (offset, size) = place
            .copied()
            .ok_or(ProgramError::MissingSection { part })?;
        Reader::section(bytes, part, offset, size)
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::Program;
    use crate::address::ChunkId;
    use crate::error::{Part, ProgramError};
    use crate::fixture::{File, chunk, instruction, keyed, list, row, words};
    use crate::instruction::Instruction;

    fn read(file: &File) -> Result<Program, ProgramError> {
        Program::from_bytes(&file.bytes())
    }

    #[test]
    fn a_story_is_read_into_its_strings_and_the_chunks_of_its_sequences() {
        let program = read(&File::story()).unwrap();

        let start = program.sequence(program.beginning().unwrap()).unwrap();
        assert_eq!(
            start
                .chunks()
                .iter()
                .map(|chunk| chunk.id().get())
                .collect::<Vec<_>>(),
            [1, 2]
        );
        assert_eq!(start.chunks()[1].code(), [Instruction::Done]);
        assert_eq!(
            program.strings().iter().collect::<Vec<_>>(),
            [&b"display"[..], b"text", b"Hi."]
        );
        assert_eq!(program.chunks().count(), 2);
    }

    #[test]
    fn bytes_that_are_no_packed_program_are_refused_by_their_signature() {
        let mut bytes = File::story().bytes();
        bytes[0] = b'X';

        assert_eq!(
            Program::from_bytes(&bytes),
            Err(ProgramError::NotAPackedProgram)
        );
        assert_eq!(
            Program::from_bytes(b"SPARK"),
            Err(ProgramError::NotAPackedProgram)
        );
    }

    #[test]
    fn another_version_of_the_format_is_refused_by_its_number() {
        let file = File {
            version: 7,
            ..File::story()
        };

        assert_eq!(read(&file), Err(ProgramError::UnknownVersion { found: 7 }));
    }

    #[test]
    fn an_update_is_no_program() {
        let file = File {
            base: 0,
            ..File::story()
        };

        assert_eq!(read(&file), Err(ProgramError::Update));
    }

    #[test]
    fn flags_the_format_does_not_define_are_refused() {
        for flags in [2, 4, 9] {
            let file = File {
                flags,
                ..File::story()
            };

            assert_eq!(read(&file), Err(ProgramError::UnknownFlags { flags }));
        }
    }

    #[test]
    fn a_file_that_ends_inside_its_directory_is_refused() {
        let bytes = File::story().bytes();

        assert_eq!(
            Program::from_bytes(&bytes[..100]),
            Err(ProgramError::Truncated {
                part: Part::Header,
                at: 100,
                needed: 4,
                left: 0
            })
        );
    }

    #[test]
    fn a_file_that_ends_inside_a_section_is_refused() {
        let bytes = File::story().bytes();

        assert!(matches!(
            Program::from_bytes(&bytes[..bytes.len() - 8]),
            Err(ProgramError::Truncated {
                part: Part::Chunks | Part::Initialization,
                ..
            })
        ));
    }

    #[test]
    fn a_section_the_file_leaves_out_is_named() {
        let file = File {
            chunks: Vec::new(),
            ..File::story()
        };

        assert_eq!(
            read(&file),
            Err(ProgramError::MissingSection { part: Part::Chunks })
        );
    }

    #[test]
    fn a_program_that_runs_declarations_is_refused_until_they_are_read() {
        let file = File {
            initialization: words(&[1, 2]),
            ..File::story()
        };

        assert_eq!(read(&file), Err(ProgramError::Declarations { count: 1 }));
    }

    #[test]
    fn an_instruction_the_reader_does_not_know_refuses_the_whole_program() {
        let set_var = chunk(2, &[instruction(23, 3, 0, 1)]);
        let file = File {
            chunks: keyed(&[(1, chunk(1, &[])), (2, set_var)]),
            ..File::story()
        };

        assert_eq!(
            read(&file),
            Err(ProgramError::UnknownInstruction {
                chunk: ChunkId::new(2),
                offset: 0,
                opcode: 23,
                flags: 3
            })
        );
    }

    #[test]
    fn a_string_the_table_does_not_hold_is_no_operand() {
        let file = File {
            strings: list(&[b"display", b"text"]),
            ..File::story()
        };

        assert_eq!(
            read(&file),
            Err(ProgramError::Operand {
                chunk: ChunkId::new(1),
                offset: 4
            })
        );
    }

    #[test]
    fn every_chunk_is_listed_once_by_a_sequence_that_the_program_holds_it_for() {
        let listing = |chunks: &[u32]| File {
            sequences: keyed(&[(0, row(0, 1, -1, chunks))]),
            ..File::story()
        };

        assert_eq!(
            read(&listing(&[1, 2, 3])),
            Err(ProgramError::UnknownChunk {
                part: Part::Sequences,
                chunk: ChunkId::new(3)
            })
        );
        assert_eq!(
            read(&listing(&[1, 2, 1])),
            Err(ProgramError::ChunkListedTwice {
                chunk: ChunkId::new(1)
            })
        );
        assert_eq!(
            read(&listing(&[1])),
            Err(ProgramError::ChunkUnlisted {
                chunk: ChunkId::new(2)
            })
        );
    }

    #[test]
    fn a_story_begins_in_the_scene_named_start_and_nowhere_else() {
        let scene_of = |symbols: &[&[u8]], kind| File {
            symbols: list(symbols),
            sequences: keyed(&[(4, row(0, kind, -1, &[1, 2]))]),
            ..File::story()
        };

        assert_eq!(
            read(&scene_of(&[b"start"], 1))
                .unwrap()
                .beginning()
                .map(|id| id.get()),
            Some(4)
        );
        assert_eq!(
            read(&scene_of(&[b"intro"], 1)).unwrap().beginning(),
            None,
            "no scene named start"
        );
        assert_eq!(
            read(&scene_of(&[b"start"], 3)).unwrap().beginning(),
            None,
            "a function named start"
        );
    }

    #[test]
    fn a_program_compiled_from_a_luau_script_has_no_beginning() {
        let file = File {
            flags: 3,
            ..File::story()
        };

        assert_eq!(read(&file).unwrap().beginning(), None);
    }
}
