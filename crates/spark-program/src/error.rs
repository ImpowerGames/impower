//! The reasons a packed program or an update is refused.
//!
//! Each variant of [`ProgramError`] is one rule of the format, with what the bytes held where they broke it, and its `Display` text is the sentence a caller is shown. A reader returns the first rule the bytes break and builds nothing from bytes it refused.

use core::fmt;

use crate::address::ChunkId;

/// A part of a packed program's bytes, which an error names to say where the bytes were refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    /// The signature, the version, the numbers that follow them and the directory that places every section.
    Header,
    /// The string table.
    Strings,
    /// The symbols' names.
    Symbols,
    /// The sequences' rows.
    Sequences,
    /// The chunks' words.
    Chunks,
    /// The declarations, in the order they run.
    Initialization,
}

impl fmt::Display for Part {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Header => "header",
            Self::Strings => "strings section",
            Self::Symbols => "symbols section",
            Self::Sequences => "sequences section",
            Self::Chunks => "chunks section",
            Self::Initialization => "initialization section",
        })
    }
}

/// Why [`Program::from_bytes`](crate::Program::from_bytes) refuses bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProgramError {
    /// The bytes do not begin with the packed program's signature.
    NotAPackedProgram,
    /// The program is written in a version of the format that this reader does not read.
    UnknownVersion {
        /// The version the bytes are written in.
        found: u32,
    },
    /// The bytes are an update, which changes a program and is not one.
    Update,
    /// The header holds flags that this version of the format does not define.
    UnknownFlags {
        /// The flags as the header writes them.
        flags: u32,
    },
    /// A part ends before something it says it holds.
    Truncated {
        /// The part that ends too soon.
        part: Part,
        /// The byte of the file at which the missing bytes would begin.
        at: usize,
        /// How many bytes are needed there.
        needed: usize,
        /// How many bytes the part has left there.
        left: usize,
    },
    /// The file leaves out a section, and a program holds every section.
    MissingSection {
        /// The section the file leaves out.
        part: Part,
    },
    /// A list starts at another entry than its first, as only a list of an update does.
    ListBase {
        /// The section that is the list.
        part: Part,
        /// The entry the list says it starts at.
        base: u32,
    },
    /// A section lists a key at or below the key before it, and its keys ascend.
    KeysOutOfOrder {
        /// The section that holds the keys.
        part: Part,
        /// The key that is out of order.
        key: u32,
        /// The key before it.
        after: u32,
    },
    /// A chunk's words disagree with the counts or the id in its own header.
    ChunkHeader {
        /// The chunk, by the key of its record.
        chunk: ChunkId,
    },
    /// A chunk holds more code than an address has offsets for.
    ChunkTooLong {
        /// The chunk.
        chunk: ChunkId,
        /// How many words of code it holds.
        words: u32,
    },
    /// A chunk holds an instruction, or a form of one, that this reader does not know yet.
    UnknownInstruction {
        /// The chunk that holds the instruction.
        chunk: ChunkId,
        /// The offset of the instruction in the chunk's code, in words.
        offset: u32,
        /// The instruction's opcode.
        opcode: u8,
        /// The instruction's flags.
        flags: u8,
    },
    /// An instruction's operand names nothing the program holds, or is no count.
    Operand {
        /// The chunk that holds the instruction.
        chunk: ChunkId,
        /// The offset of the instruction in the chunk's code, in words.
        offset: u32,
    },
    /// A section names a chunk the program does not hold.
    UnknownChunk {
        /// The section that names the chunk.
        part: Part,
        /// The chunk it names.
        chunk: ChunkId,
    },
    /// Two sequences list one chunk, or one sequence lists it twice.
    ChunkListedTwice {
        /// The chunk.
        chunk: ChunkId,
    },
    /// The program holds a chunk that no sequence lists.
    ChunkUnlisted {
        /// The chunk.
        chunk: ChunkId,
    },
    /// The program holds declarations, which this reader does not read yet.
    Declarations {
        /// How many declarations the program runs when a story is made of it.
        count: usize,
    },
}

impl fmt::Display for ProgramError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotAPackedProgram => {
                f.write_str("The bytes do not begin with the packed program's signature, SPARKPGM.")
            }
            Self::UnknownVersion { found } => write!(
                f,
                "The packed program is written in version {found} of the format, and this reader reads version {}.",
                crate::program::VERSION
            ),
            Self::Update => {
                f.write_str("The bytes are a program update, and a program is read here.")
            }
            Self::UnknownFlags { flags } => write!(
                f,
                "The packed program's header holds the flags {flags}, which this version does not define."
            ),
            Self::Truncated {
                part,
                at,
                needed,
                left,
            } => write!(
                f,
                "The packed program's {part} needs {needed} bytes at byte {at}, and {left} are left."
            ),
            Self::MissingSection { part } => write!(
                f,
                "The packed program holds no {part}, and a program holds every section."
            ),
            Self::ListBase { part, base } => write!(
                f,
                "The packed program's {part} starts at entry {base}, and a program's list starts at entry 0."
            ),
            Self::KeysOutOfOrder { part, key, after } => write!(
                f,
                "The packed program's {part} lists the key {key} after {after}, and its keys ascend."
            ),
            Self::ChunkHeader { chunk } => write!(
                f,
                "Chunk {chunk}'s words disagree with the counts or the id in its own header."
            ),
            Self::ChunkTooLong { chunk, words } => write!(
                f,
                "Chunk {chunk} holds {words} words of code, and an address reaches fewer than {}.",
                crate::address::Address::OFFSETS
            ),
            Self::UnknownInstruction {
                chunk,
                offset,
                opcode,
                flags,
            } => write!(
                f,
                "Chunk {chunk} holds, at offset {offset}, an instruction with the opcode {opcode} and the flags {flags}, which this reader does not know yet."
            ),
            Self::Operand { chunk, offset } => write!(
                f,
                "Chunk {chunk} holds, at offset {offset}, an instruction whose operand is no count, or names nothing the program holds."
            ),
            Self::UnknownChunk { part, chunk } => write!(
                f,
                "The packed program's {part} names chunk {chunk}, which the program does not hold."
            ),
            Self::ChunkListedTwice { chunk } => {
                write!(
                    f,
                    "Chunk {chunk} is listed twice, and one sequence holds a chunk once."
                )
            }
            Self::ChunkUnlisted { chunk } => {
                write!(
                    f,
                    "Chunk {chunk} is listed by no sequence, and a sequence holds every chunk."
                )
            }
            Self::Declarations { count } => write!(
                f,
                "The packed program holds {count} declarations, which this reader does not read yet."
            ),
        }
    }
}

impl core::error::Error for ProgramError {}
