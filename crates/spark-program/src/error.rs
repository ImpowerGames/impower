//! The reasons a packed program or an update is refused.
//!
//! Each variant of [`ProgramError`] is one rule of the format, with what the bytes held where they broke it, and its `Display` text is the sentence a caller is shown. A reader returns the first rule the bytes break, among the rules it checks, and builds nothing from bytes it refused.

use core::fmt;

use crate::address::ChunkId;

/// A part of a packed program's bytes, which an error names to say where the bytes were refused: the header, or one of the seventeen sections.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    /// The signature, the version, the numbers that follow them and the directory that places every section.
    Header,
    /// The string table.
    Strings,
    /// The number table.
    Numbers,
    /// The symbols' names.
    Symbols,
    /// The symbols' count ids.
    CountIds,
    /// The ids each generation's symbols have in the next.
    SymbolRemaps,
    /// The kinds of the symbols that are no flow.
    Kinds,
    /// The labels a frame of a symbol shows.
    Labels,
    /// The files that `run` wrappers stand for.
    RunFiles,
    /// The sequences' rows.
    Sequences,
    /// The chunks' words.
    Chunks,
    /// The order of the flows.
    FlowOrder,
    /// The declarations, in the order they run.
    Initialization,
    /// The names of the story's constants.
    ConstantNames,
    /// The definitions of the story's structs.
    StructDefinitions,
    /// The parts of the chunks.
    ChunkParts,
    /// The tags.
    Tags,
    /// The directives.
    Directives,
}

impl Part {
    /// The seventeen sections, in the order the directory places them.
    pub const SECTIONS: [Self; 17] = [
        Self::Strings,
        Self::Numbers,
        Self::Symbols,
        Self::CountIds,
        Self::SymbolRemaps,
        Self::Kinds,
        Self::Labels,
        Self::RunFiles,
        Self::Sequences,
        Self::Chunks,
        Self::FlowOrder,
        Self::Initialization,
        Self::ConstantNames,
        Self::StructDefinitions,
        Self::ChunkParts,
        Self::Tags,
        Self::Directives,
    ];
}

impl fmt::Display for Part {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Header => "header",
            Self::Strings => "strings section",
            Self::Numbers => "numbers section",
            Self::Symbols => "symbols section",
            Self::CountIds => "countIds section",
            Self::SymbolRemaps => "symbolRemaps section",
            Self::Kinds => "kinds section",
            Self::Labels => "labels section",
            Self::RunFiles => "runFiles section",
            Self::Sequences => "sequences section",
            Self::Chunks => "chunks section",
            Self::FlowOrder => "flowOrder section",
            Self::Initialization => "initialization section",
            Self::ConstantNames => "constantNames section",
            Self::StructDefinitions => "structDefinitions section",
            Self::ChunkParts => "chunkParts section",
            Self::Tags => "tags section",
            Self::Directives => "directives section",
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
    /// An id is past the largest id, or a field that holds an id or -1 holds less than -1.
    IdOutOfRange {
        /// The part that holds the id.
        part: Part,
        /// The byte of the file at which the id is written.
        at: usize,
        /// The id as its four bytes write it, unsigned.
        id: u32,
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
    /// A section starts anywhere but at the first multiple of 8 bytes at or after the end of what precedes it.
    Misplaced {
        /// The section.
        part: Part,
        /// The byte at which the directory places it.
        offset: usize,
        /// The byte at which it belongs.
        place: usize,
    },
    /// A byte of padding is not zero: after a string or a record of a section, or before a section, which is then the part named.
    Padding {
        /// The section the padding is in, or the section it comes before.
        part: Part,
        /// The byte of the file that is not zero.
        at: usize,
    },
    /// A section or a record holds bytes after its last field.
    TrailingBytes {
        /// The part that holds the bytes.
        part: Part,
        /// The byte of the file at which they begin.
        at: usize,
        /// How many there are.
        left: usize,
    },
    /// The file goes on after the last byte of its last section.
    AfterLastSection {
        /// The byte of the file at which the last section ends.
        at: usize,
        /// How many bytes follow it.
        left: usize,
    },
    /// A text is not UTF-8, where a lone surrogate takes the three bytes of its code point.
    Text {
        /// The part that holds the text.
        part: Part,
        /// The byte of the file at which the text's bytes begin.
        at: usize,
    },
    /// A byte string holds no byte above `7f`, and such a string is written as a text.
    ByteString {
        /// The part that holds the byte string.
        part: Part,
        /// The byte of the file at which the string's bytes begin.
        at: usize,
    },
    /// A string that is read as a text, as a symbol's name is, carries the mark of a byte string in its length.
    ByteStringForText {
        /// The part that holds the string.
        part: Part,
        /// The byte of the file at which the string's length is written.
        at: usize,
    },
    /// A list holds an entry twice, and a table holds an entry once.
    EntryTwice {
        /// The section that is the list.
        part: Part,
        /// The place of the later of the two entries, counted from 0.
        entry: usize,
    },
    /// A list starts at another entry than its first, as only a list of an update does.
    ListBase {
        /// The section that is the list.
        part: Part,
        /// The entry the list says it starts at.
        base: u32,
    },
    /// A section removes keys, as only a section of an update does.
    Removed {
        /// The section.
        part: Part,
        /// How many keys it removes.
        count: usize,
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
    #[expect(
        clippy::too_many_lines,
        reason = "the match has one arm for each rule of the format, and each arm writes one sentence"
    )]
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
            Self::IdOutOfRange { part, at, id } => write!(
                f,
                "The packed program's {part} holds the id {id} at byte {at}, and an id is at most {}, or -1 where there may be none.",
                crate::reader::MAX_ID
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
            Self::Misplaced {
                part,
                offset,
                place,
            } => write!(
                f,
                "The packed program's {part} is placed at byte {offset}, and it belongs at byte {place}, the first multiple of 8 at or after the end of what precedes it."
            ),
            Self::Padding { part, at } => write!(
                f,
                "The packed program holds a byte that is not zero at byte {at}, in the padding inside or before its {part}."
            ),
            Self::TrailingBytes { part, at, left } => write!(
                f,
                "The packed program's {part} holds {left} bytes after its last field, at byte {at}."
            ),
            Self::AfterLastSection { at, left } => write!(
                f,
                "The packed program holds {left} bytes after its last section, which ends at byte {at}."
            ),
            Self::Text { part, at } => write!(
                f,
                "The packed program's {part} holds a string at byte {at} that is not UTF-8."
            ),
            Self::ByteString { part, at } => write!(
                f,
                "The packed program's {part} holds a byte string at byte {at} with no byte above 0x7F, and such a string is written as a text."
            ),
            Self::ByteStringForText { part, at } => write!(
                f,
                "The packed program's {part} holds a byte string at byte {at}, where a text is read."
            ),
            Self::EntryTwice { part, entry } => write!(
                f,
                "The packed program's {part} holds at entry {entry} what an earlier entry holds, and a table holds an entry once."
            ),
            Self::ListBase { part, base } => write!(
                f,
                "The packed program's {part} starts at entry {base}, and a program's list starts at entry 0."
            ),
            Self::Removed { part, count } => write!(
                f,
                "The packed program's {part} counts {count} removed keys, and in a program no key is removed."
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
                "The packed program's initialization section counts {count} declarations, and this reader does not read a declaration yet."
            ),
        }
    }
}

impl core::error::Error for ProgramError {}
