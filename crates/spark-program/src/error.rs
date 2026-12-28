//! The rules of the format that a packed program or an update can break.
//!
//! Each variant of [`ProgramError`] is one rule of the format, with what the bytes held where they broke it, and its `Display` text is the sentence a caller is shown. A reader returns the first rule the bytes break, and builds nothing from bytes it refused.

use core::fmt;

use crate::address::ChunkId;
use crate::sequence::SequenceId;
use crate::symbol::SymbolId;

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

/// Why [`Program::from_bytes`](crate::Program::from_bytes) refuses bytes, or [`Program::with_update`](crate::Program::with_update) refuses an update of the right program.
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
    /// An update leaves out a section and still places it.
    AbsentPlaced {
        /// The section.
        part: Part,
        /// The byte at which the directory places it.
        offset: usize,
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
    /// A NaN is written in another form than the quiet NaN.
    Nan {
        /// The part that holds the NaN.
        part: Part,
        /// The byte of the file at which it is written.
        at: usize,
    },
    /// A tag or a directive is not the JSON text the compiler writes for one.
    NotCanonical {
        /// The section that holds it.
        part: Part,
        /// The place of its entry, counted from 0.
        entry: usize,
    },
    /// A table holds an entry twice, and it holds an entry once.
    EntryTwice {
        /// The section that is the table.
        part: Part,
        /// The place of the later of the two entries, counted from 0.
        entry: usize,
    },
    /// A list starts at another entry than the one after those its table holds, which are none in a program.
    ListBase {
        /// The section that is the list.
        part: Part,
        /// The entry the list says it starts at.
        base: u32,
        /// How many entries the table holds.
        held: usize,
    },
    /// A section removes a key that has no record, as no key has in a program.
    RemovedUnknown {
        /// The section.
        part: Part,
        /// The key.
        key: u32,
    },
    /// A section removes a key and gives a record of it.
    RemovedAndGiven {
        /// The section.
        part: Part,
        /// The key.
        key: u32,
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
    /// A chunk holds an instruction, or flags on one, that the format does not define.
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
    /// An instruction's operand names nothing the program holds, jumps outside its chunk's code or into the middle of an instruction, is no count, or stands where the instruction takes none.
    Operand {
        /// The chunk that holds the instruction.
        chunk: ChunkId,
        /// The offset of the instruction in the chunk's code, in words.
        offset: u32,
    },
    /// A chunk's table gives an offset into the code at which no instruction starts and the code does not end.
    Boundary {
        /// The chunk.
        chunk: ChunkId,
        /// The offset, in words.
        offset: i32,
    },
    /// A chunk's line rows are not in the order of their offsets.
    LineRowOrder {
        /// The chunk.
        chunk: ChunkId,
        /// The offset of the row that is out of order, in words.
        offset: u32,
        /// The offset of the row before it.
        after: u32,
    },
    /// A section names a symbol past the program's last, or below -1.
    UnknownSymbol {
        /// The section that names the symbol.
        part: Part,
        /// The key of the record that names it.
        key: u32,
        /// The symbol, as it is written.
        symbol: i32,
    },
    /// A section names a block that a chunk does not have, or none where a body is placed, or one where a sequence is no body.
    UnknownBlock {
        /// The section that names the block.
        part: Part,
        /// The key of the record that names it.
        key: u32,
        /// The block, as it is written.
        block: i32,
    },
    /// A section names a sequence the program does not hold.
    UnknownSequence {
        /// The section that names the sequence.
        part: Part,
        /// The sequence, as it is written.
        sequence: i32,
    },
    /// A section names a chunk the program does not hold.
    UnknownChunk {
        /// The section that names the chunk.
        part: Part,
        /// The chunk it names.
        chunk: ChunkId,
    },
    /// A section gives a kind that its place does not allow.
    Kind {
        /// The section.
        part: Part,
        /// The key of the record that gives it.
        key: u32,
        /// The kind, as it is written.
        kind: i32,
    },
    /// The program holds another number of count ids than of symbols.
    CountIds {
        /// How many symbols it holds.
        symbols: usize,
        /// How many count ids it holds.
        count_ids: usize,
    },
    /// A symbol's count id is not the next one.
    CountId {
        /// The symbol.
        symbol: usize,
        /// The count id, as it is written.
        count_id: i32,
        /// The next one.
        next: u32,
    },
    /// The header counts another number of count ids than the symbols have.
    Counted {
        /// How many the header counts.
        counted: u32,
        /// How many the symbols have.
        held: u32,
    },
    /// The program holds another number of symbol remaps than there are generations before its own.
    Remaps {
        /// The program's generation.
        generation: u32,
        /// How many remaps it holds.
        remaps: usize,
    },
    /// A remap gives a symbol an id that the generation after it does not hold.
    Remap {
        /// The generation the remap is of.
        generation: usize,
        /// The id, as it is written.
        symbol: i32,
        /// How many symbols the generation after it holds.
        held: usize,
    },
    /// A label is its symbol's name, and a label is written where it differs.
    LabelIsName {
        /// The symbol.
        symbol: SymbolId,
    },
    /// A struct definition holds a value of a kind the format does not define.
    ValueKind {
        /// The byte of the file at which the kind is written.
        at: usize,
        /// The kind.
        kind: u32,
    },
    /// A map names a key twice.
    MapKeyTwice {
        /// The section that holds the map.
        part: Part,
        /// The byte of the file at which the later key is written.
        at: usize,
    },
    /// A map's whole-number keys do not come first, in ascending order.
    MapKeyOrder {
        /// The section that holds the map.
        part: Part,
        /// The byte of the file at which the key that is out of order is written.
        at: usize,
    },
    /// The program holds constant names or struct definitions, and its header says it has no story tables.
    NoStoryTables {
        /// The section that holds them.
        part: Part,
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
    /// The body of a block says which line it starts on, which its owner says.
    BodyFirstLine {
        /// The body.
        sequence: SequenceId,
        /// The line.
        line: i32,
    },
    /// A block names as its body a sequence that is placed elsewhere.
    BodyElsewhere {
        /// The sequence.
        sequence: SequenceId,
        /// The chunk whose block names it.
        chunk: ChunkId,
        /// The block.
        block: u32,
    },
    /// No block that a flow or a script's declarations reach names a body.
    BodyUnreached {
        /// The body.
        sequence: SequenceId,
    },
    /// The order of the flows lists a sequence that is no flow's own.
    NotAFlow {
        /// The sequence.
        sequence: SequenceId,
    },
    /// The order of the flows leaves out the sequence of a flow.
    FlowUnlisted {
        /// The sequence.
        sequence: SequenceId,
    },
    /// Two sequences are one flow's own, or the order of the flows lists its sequence twice.
    FlowTwice {
        /// The flow.
        symbol: SymbolId,
    },
    /// Two sequences are the declarations of one script.
    DeclarationsTwice {
        /// The later of them.
        sequence: SequenceId,
    },
    /// The initialization runs a chunk that is no declaration.
    NotADeclaration {
        /// The chunk.
        chunk: ChunkId,
    },
    /// The initialization runs a declaration twice.
    InitializedTwice {
        /// The declaration's chunk.
        chunk: ChunkId,
    },
    /// The initialization leaves out a declaration.
    NotInitialized {
        /// The declaration's chunk.
        chunk: ChunkId,
    },
    /// Two chunks export one symbol.
    ExportedTwice {
        /// The symbol.
        symbol: SymbolId,
        /// The later of the two chunks.
        chunk: ChunkId,
    },
    /// The program gives a flow a kind beside the one its sequence gives it.
    FlowGivenKind {
        /// The flow.
        symbol: SymbolId,
    },
    /// A chunk exports a symbol that is neither a function nor a label.
    ExportKind {
        /// The symbol.
        symbol: SymbolId,
        /// The chunk.
        chunk: ChunkId,
    },
    /// No chunk exports a symbol that is a function or a label.
    Unexported {
        /// The symbol.
        symbol: SymbolId,
    },
    /// The file changes the parts of a chunk and not the chunk.
    PartsWithoutChunk {
        /// The chunk.
        chunk: ChunkId,
    },
    /// An update removes a chunk and leaves its parts.
    PartsLeft {
        /// The chunk.
        chunk: ChunkId,
    },
    /// A record of a chunk's parts names none.
    NoParts {
        /// The chunk.
        chunk: ChunkId,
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
                crate::file::VERSION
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
            Self::AbsentPlaced { part, offset } => write!(
                f,
                "The program update holds no {part} and places it at byte {offset}, and an absent section is placed at byte 0."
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
            Self::Nan { part, at } => write!(
                f,
                "The packed program's {part} holds, at byte {at}, a NaN in another form than the quiet NaN."
            ),
            Self::NotCanonical { part, entry } => write!(
                f,
                "The packed program's {part} holds at entry {entry} a text that is not the JSON the compiler writes."
            ),
            Self::EntryTwice { part, entry } => write!(
                f,
                "The packed program's {part} holds at entry {entry} what an earlier entry holds, and a table holds an entry once."
            ),
            Self::ListBase { part, base, held } => write!(
                f,
                "The packed program's {part} starts at entry {base}, and its table holds {held} entries before it."
            ),
            Self::RemovedUnknown { part, key } => write!(
                f,
                "The packed program's {part} removes the key {key}, which has no record."
            ),
            Self::RemovedAndGiven { part, key } => write!(
                f,
                "The packed program's {part} removes the key {key} and holds a record of it."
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
                "Chunk {chunk} holds, at offset {offset}, an instruction with the opcode {opcode} and the flags {flags}, which the format does not define."
            ),
            Self::Operand { chunk, offset } => write!(
                f,
                "Chunk {chunk} holds, at offset {offset}, an instruction whose operand is out of range or is one it does not take."
            ),
            Self::Boundary { chunk, offset } => write!(
                f,
                "A table of chunk {chunk} gives the offset {offset} of its code, where no instruction starts."
            ),
            Self::LineRowOrder {
                chunk,
                offset,
                after,
            } => write!(
                f,
                "Chunk {chunk} holds a line row of offset {offset} after one of offset {after}, and its line rows ascend."
            ),
            Self::UnknownSymbol { part, key, symbol } => write!(
                f,
                "The record {key} of the packed program's {part} names symbol {symbol}, which the program does not hold."
            ),
            Self::UnknownBlock { part, key, block } => write!(
                f,
                "The record {key} of the packed program's {part} names block {block}, which its chunk does not have or a sequence placed there cannot."
            ),
            Self::UnknownSequence { part, sequence } => write!(
                f,
                "The packed program's {part} names sequence {sequence}, which the program does not hold."
            ),
            Self::UnknownChunk { part, chunk } => write!(
                f,
                "The packed program's {part} names chunk {chunk}, which the program does not hold."
            ),
            Self::Kind { part, key, kind } => write!(
                f,
                "The record {key} of the packed program's {part} gives the kind {kind}, which its place does not allow."
            ),
            Self::CountIds { symbols, count_ids } => write!(
                f,
                "The packed program holds {symbols} symbols and {count_ids} count ids, and each symbol has one."
            ),
            Self::CountId {
                symbol,
                count_id,
                next,
            } => write!(
                f,
                "The packed program gives symbol {symbol} the count id {count_id}, and the next one is {next}."
            ),
            Self::Counted { counted, held } => write!(
                f,
                "The packed program's header counts {counted} count ids, and its symbols have {held}."
            ),
            Self::Remaps { generation, remaps } => write!(
                f,
                "The packed program is of generation {generation} and holds {remaps} symbol remaps, and it holds one for each generation before its own."
            ),
            Self::Remap {
                generation,
                symbol,
                held,
            } => write!(
                f,
                "The packed program maps a symbol of generation {generation} to {symbol}, and the generation after it holds {held} symbols."
            ),
            Self::LabelIsName { symbol } => write!(
                f,
                "The packed program gives symbol {symbol} its own name as its label, and a label is written where it differs."
            ),
            Self::ValueKind { at, kind } => write!(
                f,
                "The packed program's structDefinitions section holds a value of kind {kind} at byte {at}, and the kinds are 0 to 6."
            ),
            Self::MapKeyTwice { part, at } => write!(
                f,
                "The packed program's {part} names at byte {at} a key that its map already names."
            ),
            Self::MapKeyOrder { part, at } => write!(
                f,
                "The packed program's {part} names at byte {at} a whole-number key out of order, and a map's whole-number keys come first, ascending."
            ),
            Self::NoStoryTables { part } => write!(
                f,
                "The packed program holds entries in its {part}, and its header says it has no story tables."
            ),
            Self::ChunkListedTwice { chunk } => write!(
                f,
                "Chunk {chunk} is listed twice, and one sequence holds a chunk once."
            ),
            Self::ChunkUnlisted { chunk } => write!(
                f,
                "Chunk {chunk} is listed by no sequence, and a sequence holds every chunk."
            ),
            Self::BodyFirstLine { sequence, line } => write!(
                f,
                "Sequence {sequence} is the body of a block and starts on line {line}, and its owner says where a body starts."
            ),
            Self::BodyElsewhere {
                sequence,
                chunk,
                block,
            } => write!(
                f,
                "Block {block} of chunk {chunk} names sequence {sequence} as its body, and that sequence is placed elsewhere."
            ),
            Self::BodyUnreached { sequence } => write!(
                f,
                "Sequence {sequence} is the body of a block, and no block that a flow or a script's declarations reach names it."
            ),
            Self::NotAFlow { sequence } => write!(
                f,
                "The packed program lists sequence {sequence} among its flows, and it is no flow's own sequence."
            ),
            Self::FlowUnlisted { sequence } => write!(
                f,
                "Sequence {sequence} is a flow's own, and the packed program does not list it among its flows."
            ),
            Self::FlowTwice { symbol } => write!(
                f,
                "The packed program holds two sequences of flow {symbol} or lists its sequence twice, and a flow has one."
            ),
            Self::DeclarationsTwice { sequence } => write!(
                f,
                "Sequence {sequence} holds the declarations of a script that another sequence holds, and a script has one."
            ),
            Self::NotADeclaration { chunk } => write!(
                f,
                "The packed program initializes with chunk {chunk}, which no script's declarations hold."
            ),
            Self::InitializedTwice { chunk } => write!(
                f,
                "The packed program initializes with chunk {chunk} twice."
            ),
            Self::NotInitialized { chunk } => write!(
                f,
                "Chunk {chunk} is a declaration, and the packed program does not initialize with it."
            ),
            Self::ExportedTwice { symbol, chunk } => write!(
                f,
                "Chunk {chunk} exports symbol {symbol}, which another chunk exports, and one chunk defines a symbol."
            ),
            Self::FlowGivenKind { symbol } => write!(
                f,
                "The packed program gives symbol {symbol} a kind, and it is a flow, whose sequence gives its kind."
            ),
            Self::ExportKind { symbol, chunk } => write!(
                f,
                "Chunk {chunk} exports symbol {symbol}, which is neither a function nor a label."
            ),
            Self::Unexported { symbol } => write!(
                f,
                "Symbol {symbol} is a function or a label, and no chunk exports it."
            ),
            Self::PartsWithoutChunk { chunk } => write!(
                f,
                "The file changes the parts of chunk {chunk} and does not hold the chunk, and a chunk's parts travel with it."
            ),
            Self::PartsLeft { chunk } => {
                write!(f, "The update removes chunk {chunk} and leaves its parts.")
            }
            Self::NoParts { chunk } => write!(
                f,
                "The record of the parts of chunk {chunk} names none, and a chunk with no part has no record."
            ),
        }
    }
}

impl core::error::Error for ProgramError {}
