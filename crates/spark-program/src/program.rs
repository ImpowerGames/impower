//! A whole program, read once from its packed bytes and never changed.
//!
//! A packed program is a header, a directory that places seventeen sections, and the sections. [`Program::from_bytes`] checks the layout of the whole file and reads the sections that the instructions this reader knows need: the strings, the symbols, the sequences, the chunks and the initialization. It builds a [`Program`] whole or refuses the bytes, and a program it built keeps three promises to whatever runs it: every chunk is decoded, each chunk is held by the one sequence that lists it, and every string an instruction names is in the string table.
//!
//! The reader holds the bytes to these rules of `docs/engine/binary-program.md`, and raises the error beside the rule the bytes break:
//!
//! | Rule | Error |
//! | --- | --- |
//! | The file begins with the signature, in the version this reader reads | [`ProgramError::NotAPackedProgram`], [`ProgramError::UnknownVersion`] |
//! | The header's ids are in range, its base says the file is no update, and its flags are ones the version defines | [`ProgramError::IdOutOfRange`], [`ProgramError::Update`], [`ProgramError::UnknownFlags`] |
//! | All seventeen sections are there, each at the first multiple of 8 bytes at or after the end of what precedes it, past bytes that are zero, and inside the file, which ends with the last of them | [`ProgramError::MissingSection`], [`ProgramError::Misplaced`], [`ProgramError::Padding`], [`ProgramError::Truncated`], [`ProgramError::AfterLastSection`] |
//! | A section, a record, a string and a count take exactly the bytes their sizes give them, and the padding after a string or a record is zero | [`ProgramError::Truncated`], [`ProgramError::TrailingBytes`], [`ProgramError::Padding`] |
//! | A text is UTF-8, a byte string holds a byte above `7f`, a symbol's name and a script's uri are texts, and a table holds a string or a symbol's name once | [`ProgramError::Text`], [`ProgramError::ByteString`], [`ProgramError::ByteStringForText`], [`ProgramError::EntryTwice`] |
//! | A list starts at its first entry, and a keyed section removes no key and lists its keys, each an id, in ascending order | [`ProgramError::ListBase`], [`ProgramError::Removed`], [`ProgramError::IdOutOfRange`], [`ProgramError::KeysOutOfOrder`] |
//! | A chunk's words agree with its header, its code has an address for each word, and each instruction is one this reader knows, whose operand is a count or a string the program holds | [`ProgramError::ChunkHeader`], [`ProgramError::ChunkTooLong`], [`ProgramError::UnknownInstruction`], [`ProgramError::Operand`] |
//! | Each chunk is listed once, by a sequence, and a sequence lists only chunks the program holds | [`ProgramError::ChunkListedTwice`], [`ProgramError::ChunkUnlisted`], [`ProgramError::UnknownChunk`] |
//! | The program runs no declarations | [`ProgramError::Declarations`] |
//!
//! The reader does not read what the other twelve sections hold, a chunk's fingerprint and layout hash, the tables after a chunk's code, or what a sequence's row says of its flow, its kind and its owner beyond finding the scene a story begins in.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use crate::address::ChunkId;
use crate::chunk::Chunk;
use crate::error::{Part, ProgramError};
use crate::reader::{NO_ID, Reader, WORD};
use crate::sequence::{Row, Sequence, SequenceId};
use crate::table::{self, StringTable};
use crate::validate;

/// The version of the format that this reader reads.
pub(crate) const VERSION: u32 = 6;

/// The bytes every packed program and every update begins with.
const SIGNATURE: &[u8] = b"SPARKPGM";

/// The bytes a section starts at a multiple of.
const SECTION_ALIGNMENT: usize = 8;

/// The flag of a root that holds story tables.
const FLAG_TABLES: u32 = 1;

/// The flag of a program whose entry script is a Luau file.
const FLAG_LUAU_ENTRY: u32 = 2;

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
    /// The first of the rules this module's documentation lists that `bytes` break. An instruction this reader does not know yet is [`ProgramError::UnknownInstruction`], and a program that runs declarations is [`ProgramError::Declarations`].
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
        let mut initialization = header.section(bytes, Part::Initialization)?;
        let declarations = initialization.count(WORD)?;
        if declarations > 0 {
            return Err(ProgramError::Declarations {
                count: declarations,
            });
        }
        initialization.finish()?;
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

/// A section, with the byte of the file it starts at and the byte it ends before.
type Place = (Part, usize, usize);

/// What the header and the directory say of the file.
struct Header {
    luau_entry: bool,
    places: Vec<Place>,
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
        header.u32()?;
        header.id()?;
        header.id_or_none()?;
        if header.id_or_none()? != NO_ID {
            return Err(ProgramError::Update);
        }
        header.u32()?;
        let flags = header.u32()?;
        if flags & !(FLAG_TABLES | FLAG_LUAU_ENTRY) != 0 || flags == FLAG_LUAU_ENTRY {
            return Err(ProgramError::UnknownFlags { flags });
        }
        let mut directory = Vec::with_capacity(Part::SECTIONS.len());
        for part in Part::SECTIONS {
            directory.push((part, header.u32()? as usize, header.u32()? as usize));
        }
        Ok(Self {
            luau_entry: flags & FLAG_LUAU_ENTRY != 0,
            places: places(bytes, header.position(), directory)?,
        })
    }

    /// The reader of the section `part`, which the directory places.
    fn section<'bytes>(
        &self,
        bytes: &'bytes [u8],
        part: Part,
    ) -> Result<Reader<'bytes>, ProgramError> {
        let place = self.places.iter().find(|(placed, _, _)| *placed == part);
        let (_, start, end) = place.ok_or(ProgramError::MissingSection { part })?;
        Ok(Reader::over(bytes, part, *start, *end))
    }
}

/// Checks where `directory` places each section by its offset and its size, in the order of the sections: at the first multiple of 8 bytes after what precedes it, past bytes that are zero, and inside the file, which ends with the last of them. What precedes the first section ends at `end`.
fn places(bytes: &[u8], mut end: usize, directory: Vec<Place>) -> Result<Vec<Place>, ProgramError> {
    let left = |at: usize| bytes.len().saturating_sub(at);
    let mut places = Vec::with_capacity(directory.len());
    for (part, offset, size) in directory {
        if size == 0 {
            return Err(ProgramError::MissingSection { part });
        }
        let start = end.next_multiple_of(SECTION_ALIGNMENT);
        let padding = bytes.get(end..start).ok_or(ProgramError::Truncated {
            part,
            at: end,
            needed: start.saturating_sub(end),
            left: left(end),
        })?;
        if let Some(byte) = padding.iter().position(|byte| *byte != 0) {
            return Err(ProgramError::Padding {
                part,
                at: end.saturating_add(byte),
            });
        }
        if offset != start {
            return Err(ProgramError::Misplaced {
                part,
                offset,
                place: start,
            });
        }
        let stop = start.checked_add(size).filter(|stop| *stop <= bytes.len());
        end = stop.ok_or(ProgramError::Truncated {
            part,
            at: start,
            needed: size,
            left: left(start),
        })?;
        places.push((part, start, end));
    }
    match left(end) {
        0 => Ok(places),
        left => Err(ProgramError::AfterLastSection { at: end, left }),
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::ToString;
    use alloc::vec::Vec;

    use super::Program;
    use crate::address::ChunkId;
    use crate::error::{Part, ProgramError};
    use crate::fixture::{DIRECTORY, File, chunk, instruction, keyed, list, row, words};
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

        assert_eq!(
            Program::from_bytes(&bytes[..bytes.len() - 3]),
            Err(ProgramError::Truncated {
                part: Part::Directives,
                at: bytes.len() - 8,
                needed: 8,
                left: 5
            })
        );
    }

    #[test]
    fn a_section_the_file_leaves_out_is_named_whether_or_not_the_reader_reads_it() {
        let without_chunks = File {
            chunks: Vec::new(),
            ..File::story()
        };
        let without_the_rest = File {
            unread: Vec::new(),
            ..File::story()
        };

        assert_eq!(
            read(&without_chunks),
            Err(ProgramError::MissingSection { part: Part::Chunks })
        );
        assert_eq!(
            read(&without_the_rest),
            Err(ProgramError::MissingSection {
                part: Part::Numbers
            })
        );
    }

    #[test]
    fn a_section_starts_where_the_one_before_it_ends_and_nowhere_else() {
        let mut bytes = File::story().bytes();
        let numbers = File::offset_of(&bytes, 1);
        let entry = DIRECTORY + 8;
        let moved = u32::try_from(numbers + 8).unwrap();
        bytes[entry..entry + 4].copy_from_slice(&moved.to_le_bytes());

        assert_eq!(
            Program::from_bytes(&bytes),
            Err(ProgramError::Misplaced {
                part: Part::Numbers,
                offset: numbers + 8,
                place: numbers
            })
        );
    }

    #[test]
    fn a_section_that_starts_off_a_multiple_of_8_is_told_where_it_belongs() {
        let mut bytes = File::story().bytes();
        let unaligned = u32::try_from(DIRECTORY + 17 * 8).unwrap();
        bytes[DIRECTORY..DIRECTORY + 4].copy_from_slice(&unaligned.to_le_bytes());

        let refused = Program::from_bytes(&bytes).unwrap_err();

        assert_eq!(
            refused,
            ProgramError::Misplaced {
                part: Part::Strings,
                offset: 172,
                place: 176
            }
        );
        assert_eq!(
            refused.to_string(),
            "The packed program's strings section is placed at byte 172, and it belongs at byte 176, the first multiple of 8 at or after the end of what precedes it."
        );
    }

    #[test]
    fn a_section_that_lies_over_the_header_is_misplaced() {
        let mut bytes = File::story().bytes();
        let initialization = File::offset_of(&bytes, 11);
        let entry = DIRECTORY + 11 * 8;
        bytes[entry..entry + 4].copy_from_slice(&12_u32.to_le_bytes());

        assert_eq!(
            Program::from_bytes(&bytes),
            Err(ProgramError::Misplaced {
                part: Part::Initialization,
                offset: 12,
                place: initialization
            })
        );
    }

    #[test]
    fn the_bytes_skipped_before_a_section_are_zero() {
        let mut bytes = File::story().bytes();
        let constant_names = File::offset_of(&bytes, 12);
        bytes[constant_names - 2] = 1;

        assert_eq!(
            Program::from_bytes(&bytes),
            Err(ProgramError::Padding {
                part: Part::ConstantNames,
                at: constant_names - 2
            })
        );
    }

    #[test]
    fn no_file_that_stops_short_of_its_end_is_a_program() {
        let bytes = File::story().bytes();

        for length in 0..bytes.len() {
            assert!(
                Program::from_bytes(&bytes[..length]).is_err(),
                "the first {length} bytes of {} read as a program",
                bytes.len()
            );
        }
    }

    #[test]
    fn a_file_with_one_byte_changed_is_read_or_refused_and_a_changed_signature_or_version_is_refused()
     {
        let bytes = File::story().bytes();

        for at in 0..bytes.len() {
            for change in [0x01, 0x80, 0xff] {
                let mut changed = bytes.clone();
                changed[at] ^= change;
                let read = Program::from_bytes(&changed);
                assert!(at >= 12 || read.is_err(), "byte {at} changed by {change}");
            }
        }
    }

    #[test]
    fn a_file_ends_with_the_last_byte_of_its_last_section() {
        let mut bytes = File::story().bytes();
        let end = bytes.len();
        bytes.extend([0; 3]);

        assert_eq!(
            Program::from_bytes(&bytes),
            Err(ProgramError::AfterLastSection { at: end, left: 3 })
        );
    }

    #[test]
    fn an_initialization_that_goes_on_after_its_count_is_refused() {
        let file = File {
            initialization: words(&[0, 0]),
            ..File::story()
        };

        assert!(matches!(
            read(&file),
            Err(ProgramError::TrailingBytes {
                part: Part::Initialization,
                left: 4,
                ..
            })
        ));
    }

    #[test]
    fn an_id_of_the_header_that_is_out_of_range_is_refused_where_it_is_written() {
        let out_of_range = |file: File, at, id| {
            assert_eq!(
                read(&file),
                Err(ProgramError::IdOutOfRange {
                    part: Part::Header,
                    at,
                    id
                })
            );
        };

        out_of_range(
            File {
                id: 0x8000_0000,
                ..File::story()
            },
            16,
            0x8000_0000,
        );
        out_of_range(
            File {
                since: -2,
                ..File::story()
            },
            20,
            0xffff_fffe,
        );
        out_of_range(
            File {
                base: -2,
                ..File::story()
            },
            24,
            0xffff_fffe,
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
