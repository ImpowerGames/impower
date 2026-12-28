//! The layout that a packed program and an update share: a header, a directory and the sections it places.
//!
//! [`File::read`] checks the header and where every section stands before any section is read, so a [`Reader`] over a section reaches no byte outside it. A program's file holds every section, and an update's holds the ones that changed.

use alloc::vec::Vec;

use crate::error::{Part, ProgramError};
use crate::reader::{Changes, NO_ID, Reader};

/// The version of the format that this reader reads.
pub(crate) const VERSION: u32 = 7;

/// The bytes every packed program and every update begins with.
const SIGNATURE: &[u8] = b"SPARKPGM";

/// The bytes a section starts at a multiple of.
const SECTION_ALIGNMENT: usize = 8;

/// The flag of a root that holds story tables.
const FLAG_TABLES: u32 = 1;

/// The flag of a program whose entry script is a Luau file.
const FLAG_LUAU_ENTRY: u32 = 2;

/// What tells one version of a program from another: the root it was compiled as, within one compiler's history.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Root {
    pub(crate) id: u32,
    pub(crate) generation: u32,
}

/// A packed program or an update, with its sections placed and none of them read.
#[derive(Debug)]
pub(crate) struct File<'bytes> {
    /// The root whose program the file holds, or makes.
    pub(crate) root: Root,
    /// The root that one was compiled from, or `None` for a first one.
    pub(crate) since: Option<u32>,
    /// The id of the root an update applies to, or `None` for a program.
    pub(crate) base: Option<u32>,
    /// How many count ids the root's table has given out.
    pub(crate) counted: u32,
    /// Whether the root holds story tables: constant names and struct definitions.
    pub(crate) has_story_tables: bool,
    /// Whether the entry script is a Luau file.
    pub(crate) is_luau: bool,
    sections: Vec<(Part, Reader<'bytes>)>,
}

impl<'bytes> File<'bytes> {
    /// Reads the header of `bytes` and places the sections.
    ///
    /// # Errors
    ///
    /// The first of the rules on the header and the directory that `bytes` break, as the module documentation of `program` lists them.
    pub(crate) fn read(bytes: &'bytes [u8]) -> Result<Self, ProgramError> {
        let mut header = Reader::new(bytes, Part::Header);
        if header.bytes(SIGNATURE.len()).ok() != Some(SIGNATURE) {
            return Err(ProgramError::NotAPackedProgram);
        }
        let version = header.u32()?;
        if version != VERSION {
            return Err(ProgramError::UnknownVersion { found: version });
        }
        let generation = header.u32()?;
        let id = header.id()?;
        let since = u32::try_from(header.id_or_none()?).ok();
        let base = header.id_or_none()?;
        let counted = header.u32()?;
        let flags = header.u32()?;
        if flags & !(FLAG_TABLES | FLAG_LUAU_ENTRY) != 0 || flags == FLAG_LUAU_ENTRY {
            return Err(ProgramError::UnknownFlags { flags });
        }
        let mut directory = Vec::with_capacity(Part::SECTIONS.len());
        for part in Part::SECTIONS {
            let entry = Entry {
                part,
                offset: header.u32()? as usize,
                size: header.u32()? as usize,
            };
            if entry.size != 0 {
                directory.push(entry);
            } else if base == NO_ID {
                return Err(ProgramError::MissingSection { part });
            } else if entry.offset != 0 {
                return Err(ProgramError::AbsentPlaced {
                    part,
                    offset: entry.offset,
                });
            }
        }
        Ok(Self {
            root: Root { id, generation },
            since,
            base: u32::try_from(base).ok(),
            counted,
            has_story_tables: flags & FLAG_TABLES != 0,
            is_luau: flags & FLAG_LUAU_ENTRY != 0,
            sections: places(bytes, header.position(), directory)?,
        })
    }

    /// The reader of the section `part`, or `None` when the file does not hold it.
    pub(crate) fn section(&self, part: Part) -> Option<Reader<'bytes>> {
        let mut sections = self.sections.iter();
        sections.find_map(|(placed, reader)| (*placed == part).then(|| reader.clone()))
    }

    /// What the keyed section `part` changes, which is nothing when the file does not hold it.
    ///
    /// # Errors
    ///
    /// What [`Reader::changes`] returns.
    pub(crate) fn changes(&self, part: Part) -> Result<Changes<'bytes>, ProgramError> {
        self.section(part)
            .map_or_else(|| Ok(Changes::default()), Reader::changes)
    }
}

/// An entry of the directory: a section, and the byte and the size the directory gives it.
struct Entry {
    part: Part,
    offset: usize,
    size: usize,
}

/// Checks where `directory` places each section, in the order of the sections: at the first multiple of 8 bytes after what precedes it, past bytes that are zero, and inside the file, which ends with the last of them. What precedes the first section ends at `end`.
fn places(
    bytes: &[u8],
    mut end: usize,
    directory: Vec<Entry>,
) -> Result<Vec<(Part, Reader<'_>)>, ProgramError> {
    let left = |at: usize| bytes.len().saturating_sub(at);
    let mut sections = Vec::with_capacity(directory.len());
    for Entry { part, offset, size } in directory {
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
        sections.push((part, Reader::over(bytes, part, start, end)));
    }
    match left(end) {
        0 => Ok(sections),
        left => Err(ProgramError::AfterLastSection { at: end, left }),
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::ToString;
    use alloc::vec::Vec;

    use crate::error::{Part, ProgramError};
    use crate::fixture::{self, DIRECTORY};

    fn refused(bytes: &[u8]) -> ProgramError {
        super::File::read(bytes).unwrap_err()
    }

    fn refused_file(file: &fixture::File) -> ProgramError {
        refused(&file.bytes())
    }

    fn story() -> fixture::File {
        fixture::File::story()
    }

    #[test]
    fn bytes_that_are_no_packed_program_are_refused_by_their_signature() {
        let mut bytes = story().bytes();
        bytes[0] = b'X';

        assert_eq!(refused(&bytes), ProgramError::NotAPackedProgram);
        assert_eq!(refused(b"SPARK"), ProgramError::NotAPackedProgram);
    }

    #[test]
    fn another_version_of_the_format_is_refused_by_its_number() {
        let file = fixture::File {
            version: 6,
            ..story()
        };

        assert_eq!(
            refused_file(&file),
            ProgramError::UnknownVersion { found: 6 }
        );
    }

    #[test]
    fn flags_the_format_does_not_define_are_refused() {
        for flags in [2, 4, 9] {
            let file = fixture::File { flags, ..story() };

            assert_eq!(refused_file(&file), ProgramError::UnknownFlags { flags });
        }
    }

    #[test]
    fn a_file_that_ends_inside_its_directory_or_a_section_is_refused() {
        let bytes = story().bytes();

        assert_eq!(
            refused(&bytes[..100]),
            ProgramError::Truncated {
                part: Part::Header,
                at: 100,
                needed: 4,
                left: 0
            }
        );
        assert_eq!(
            refused(&bytes[..bytes.len() - 3]),
            ProgramError::Truncated {
                part: Part::Directives,
                at: bytes.len() - 8,
                needed: 8,
                left: 5
            }
        );
    }

    #[test]
    fn a_program_holds_every_section_and_an_update_places_an_absent_one_nowhere() {
        let without_numbers = fixture::File {
            numbers: Vec::new(),
            ..story()
        };
        assert_eq!(
            refused_file(&without_numbers),
            ProgramError::MissingSection {
                part: Part::Numbers
            }
        );

        let update = fixture::File {
            base: 0,
            ..without_numbers
        };
        let mut bytes = update.bytes();
        let file = super::File::read(&bytes).unwrap();
        assert_eq!(file.base, Some(0));
        assert!(file.section(Part::Numbers).is_none());
        assert!(file.section(Part::Strings).is_some());
        bytes[DIRECTORY + 8] = 8;
        assert_eq!(
            refused(&bytes),
            ProgramError::AbsentPlaced {
                part: Part::Numbers,
                offset: 8
            }
        );
    }

    #[test]
    fn a_section_starts_where_the_one_before_it_ends_and_nowhere_else() {
        let bytes = story().bytes();
        let moved = |index: usize, to: usize| {
            let mut bytes = bytes.clone();
            let entry = DIRECTORY + index * 8;
            let to = u32::try_from(to).unwrap();
            bytes[entry..entry + 4].copy_from_slice(&to.to_le_bytes());
            refused(&bytes)
        };
        let numbers = fixture::File::offset_of(&bytes, 1);
        let initialization = fixture::File::offset_of(&bytes, 11);

        assert_eq!(
            moved(1, numbers + 8),
            ProgramError::Misplaced {
                part: Part::Numbers,
                offset: numbers + 8,
                place: numbers
            }
        );
        assert_eq!(
            moved(11, 12),
            ProgramError::Misplaced {
                part: Part::Initialization,
                offset: 12,
                place: initialization
            }
        );
        assert_eq!(
            moved(0, 172).to_string(),
            "The packed program's strings section is placed at byte 172, and it belongs at byte 176, the first multiple of 8 at or after the end of what precedes it."
        );
    }

    #[test]
    fn the_bytes_skipped_before_a_section_are_zero() {
        let mut bytes = story().bytes();
        let constant_names = fixture::File::offset_of(&bytes, 12);
        bytes[constant_names - 2] = 1;

        assert_eq!(
            refused(&bytes),
            ProgramError::Padding {
                part: Part::ConstantNames,
                at: constant_names - 2
            }
        );
    }

    #[test]
    fn a_file_ends_with_the_last_byte_of_its_last_section() {
        let mut bytes = story().bytes();
        let end = bytes.len();
        bytes.extend([0; 3]);

        assert_eq!(
            refused(&bytes),
            ProgramError::AfterLastSection { at: end, left: 3 }
        );
    }

    #[test]
    fn an_id_of_the_header_that_is_out_of_range_is_refused_where_it_is_written() {
        for (at, id) in [(16, 0x8000_0000_u32), (20, 0xffff_fffe), (24, 0xffff_fffe)] {
            let mut bytes = story().bytes();
            bytes[at..at + 4].copy_from_slice(&id.to_le_bytes());

            assert_eq!(
                refused(&bytes),
                ProgramError::IdOutOfRange {
                    part: Part::Header,
                    at,
                    id
                }
            );
        }
    }
}
