//! A whole program, read once from its packed bytes and never changed.
//!
//! A packed program is a header, a directory that places seventeen sections, and the sections, and an update is the sections that one compile changed. [`Program::from_bytes`] reads the first and [`Program::with_update`] makes the next version from the second, sharing with this one every chunk, sequence and table that the update leaves alone. Either builds a [`Program`] whole or refuses the bytes, and either holds the whole program to every rule below, so a program that was updated is the one its packed bytes would give. A program keeps these promises to whatever runs it: every chunk is decoded, every index an instruction, a sequence or a symbol's definition holds finds what it names, every jump lands on an instruction of its chunk or just past the last, and the sequences are a tree whose roots are the flows and the scripts' declarations.
//!
//! The reader holds the bytes to these rules of `docs/engine/binary-program.md`, and raises the error beside the rule the bytes break:
//!
//! | Rule | Error |
//! | --- | --- |
//! | The file begins with the signature, in the version this reader reads | [`ProgramError::NotAPackedProgram`], [`ProgramError::UnknownVersion`] |
//! | The header's ids are in range, and its flags are ones the version defines | [`ProgramError::IdOutOfRange`], [`ProgramError::UnknownFlags`] |
//! | A program is read from a program's file, and an update applies to the program of the root and the generation it names, whose tables hold as many entries as it appends after | [`ProgramError::Update`], [`UpdateError::WrongBase`], [`UpdateError::WrongEntries`] |
//! | A program holds all seventeen sections, and a section an update leaves out is placed nowhere | [`ProgramError::MissingSection`], [`ProgramError::AbsentPlaced`] |
//! | Each section stands at the first multiple of 8 bytes at or after the end of what precedes it, past bytes that are zero, and inside the file, which ends with the last of them | [`ProgramError::Misplaced`], [`ProgramError::Padding`], [`ProgramError::Truncated`], [`ProgramError::AfterLastSection`] |
//! | A section, a record, a string and a count take exactly the bytes their sizes give them, and the padding after a string or a record is zero | [`ProgramError::Truncated`], [`ProgramError::TrailingBytes`], [`ProgramError::Padding`] |
//! | A text is UTF-8, a byte string holds a byte above `7f` and stands only in the string table, and a NaN is the quiet NaN | [`ProgramError::Text`], [`ProgramError::ByteString`], [`ProgramError::ByteStringForText`], [`ProgramError::Nan`] |
//! | A list of a program starts at its first entry, and a table holds a string, a number, a symbol's name, a constant's name, a tag or a directive once | [`ProgramError::ListBase`], [`ProgramError::EntryTwice`] |
//! | A tag and a directive are the JSON the compiler writes: its fields in its order, each of its type, and each number and string spelled as `JSON.stringify` spells it | [`ProgramError::NotCanonical`] |
//! | A keyed section lists its keys, each an id, in ascending order, and removes only keys that hold a record and that it gives none, of which a program has none | [`ProgramError::IdOutOfRange`], [`ProgramError::KeysOutOfOrder`], [`ProgramError::RemovedUnknown`], [`ProgramError::RemovedAndGiven`] |
//! | Each symbol has a count id, which is -1 or the next one, and the header counts them | [`ProgramError::CountIds`], [`ProgramError::CountId`], [`ProgramError::Counted`] |
//! | There is a remap for each generation before the program's own, to symbols that the generation after it holds | [`ProgramError::Remaps`], [`ProgramError::Remap`] |
//! | A symbol, a block, a chunk or a sequence that a section names is one the program holds | [`ProgramError::UnknownSymbol`], [`ProgramError::UnknownBlock`], [`ProgramError::UnknownChunk`], [`ProgramError::UnknownSequence`] |
//! | A symbol's label is not its name | [`ProgramError::LabelIsName`] |
//! | A chunk's words agree with its header, and its code has an address for each word | [`ProgramError::ChunkHeader`], [`ProgramError::ChunkTooLong`] |
//! | Each instruction and each flag on it is one the format defines, and each operand is in range: an index into a table or the chunk's blocks, a count, a jump of whole instructions that stays in the chunk's code, and nothing where the instruction takes none | [`ProgramError::UnknownInstruction`], [`ProgramError::Operand`] |
//! | Each offset a chunk's tables give is an instruction's or the code's end, and its line rows are in the order of theirs | [`ProgramError::Boundary`], [`ProgramError::LineRowOrder`] |
//! | Each chunk is listed once, by one sequence | [`ProgramError::ChunkListedTwice`], [`ProgramError::ChunkUnlisted`] |
//! | A flow's own sequence is a scene's, a branch's or a function's, a script's declarations have no kind, and a symbol that is no flow is a function, a label, an alternator or a choice | [`ProgramError::Kind`], [`ProgramError::FlowGivenKind`] |
//! | A body says it is placed in the block that names it, does not say which line it starts on, and is reached from a flow or a script's declarations | [`ProgramError::BodyElsewhere`], [`ProgramError::BodyFirstLine`], [`ProgramError::BodyUnreached`] |
//! | The order of the flows lists each flow's own sequence once and nothing else, and a flow has one | [`ProgramError::NotAFlow`], [`ProgramError::FlowUnlisted`], [`ProgramError::FlowTwice`] |
//! | A script has one sequence of declarations, and the initialization runs each declaration once and nothing else | [`ProgramError::DeclarationsTwice`], [`ProgramError::NotADeclaration`], [`ProgramError::InitializedTwice`], [`ProgramError::NotInitialized`] |
//! | One chunk exports a function or a label, and none exports any other symbol | [`ProgramError::ExportedTwice`], [`ProgramError::ExportKind`], [`ProgramError::Unexported`] |
//! | A value of a struct definition is of a kind the format defines, and a map's keys differ, its whole-number ones first and ascending | [`ProgramError::ValueKind`], [`ProgramError::MapKeyTwice`], [`ProgramError::MapKeyOrder`] |
//! | A program whose header says it has no story tables holds no constant's name and no struct definition | [`ProgramError::NoStoryTables`] |
//! | A record of a chunk's parts names at least one, and a file changes a chunk's parts only beside the chunk | [`ProgramError::NoParts`], [`ProgramError::PartsWithoutChunk`], [`ProgramError::PartsLeft`] |
//!
//! The rest of a chunk and of a sequence's row is taken as written: a fingerprint, a layout hash, lines and columns, a block's scope count, flags and lines, and a reference's hash.

use alloc::borrow::Cow;
use alloc::sync::Arc;
use alloc::vec::Vec;

use crate::address::{Address, ChunkId};
use crate::chunk::Chunk;
use crate::chunk_part::ChunkParts;
use crate::contents::{Contents, RunFile};
use crate::data::Data;
use crate::error::ProgramError;
use crate::file::File;
use crate::location::{self, SourceLocation};
use crate::sequence::{Place, Sequence, SequenceId};
use crate::symbol::{Definition, SymbolId};
use crate::table::{NumberTable, StringTable, begins_with};
use crate::update::UpdateError;
use crate::validate::{self, Index};

/// What a part of a label that the compiler made up is shown as.
const ANONYMOUS: &[u8] = b"<anonymous>";

/// Whether the compiler made `part` of a label up: it is two underscores, a letter, and more letters, digits and underscores up to a dollar sign.
fn is_generated(part: &[u8]) -> bool {
    let Some([first, rest @ ..]) = part.strip_prefix(b"__") else {
        return false;
    };
    let is_word = |byte: &&u8| byte.is_ascii_alphanumeric() || **byte == b'_';
    let after = rest.iter().find(|byte| !is_word(byte));
    first.is_ascii_alphabetic() && after == Some(&b'$')
}

/// A part of a label that the compiler made up for a function written as a table's field, split into the made-up name and the field's name, which stands after its `=`. `None` for any other part.
fn field_named(part: &[u8]) -> Option<(&[u8], &[u8])> {
    let is_word = |byte: &u8| byte.is_ascii_alphanumeric() || *byte == b'_';
    let at = part.iter().position(|byte| *byte == b'=')?;
    let (made_up, rest) = part.split_at_checked(at)?;
    let field = rest.strip_prefix(b"=")?;
    let named = is_generated(made_up)
        && made_up.iter().all(|byte| is_word(byte) || *byte == b'$')
        && !field.is_empty()
        && field.iter().all(is_word);
    named.then_some((made_up, field))
}

/// A compiled story, as [`Program::from_bytes`] and [`Program::with_update`] read it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Program {
    contents: Contents,
    index: Index,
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
    /// The first of the rules this module's documentation lists that `bytes` break.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, ProgramError> {
        let file = File::read(bytes)?;
        if file.base.is_some() {
            return Err(ProgramError::Update);
        }
        Self::of(&Contents::default(), &file)
    }

    /// Makes the next version of the program from an update, sharing with this one every chunk, sequence and table the update leaves alone. This one is as it was, whether or not the update is refused.
    ///
    /// The writer of an update writes the whole program where the two versions share no table, and `update` may be that: it is then read as [`Program::from_bytes`] reads it.
    ///
    /// # Errors
    ///
    /// [`UpdateError::WrongBase`] or [`UpdateError::WrongEntries`] when the update applies to another program, and [`UpdateError::Malformed`] with the first of the rules this module's documentation lists that the update breaks, or that the program it makes does.
    pub fn with_update(&self, update: &[u8]) -> Result<Self, UpdateError> {
        let file = File::read(update)?;
        let Some(base) = file.base else {
            return Ok(Self::of(&Contents::default(), &file)?);
        };
        let held = self.contents.root;
        if base != held.id || file.root.generation != held.generation {
            return Err(UpdateError::WrongBase {
                base,
                generation: file.root.generation,
                id: held.id,
                held_generation: held.generation,
            });
        }
        Self::of(&self.contents, &file).map_err(|error| {
            if let ProgramError::ListBase { part, base, held } = error {
                UpdateError::WrongEntries { part, base, held }
            } else {
                UpdateError::Malformed(error)
            }
        })
    }

    /// The program that `file` makes of `was`.
    fn of(was: &Contents, file: &File<'_>) -> Result<Self, ProgramError> {
        let contents = was.updated(file)?;
        let index = validate::index(&contents)?;
        Ok(Self { contents, index })
    }

    /// The id of the root the program was compiled as, which with [`Program::generation`] tells it from the other programs of its compiler.
    #[must_use]
    pub const fn id(&self) -> u32 {
        self.contents.root.id
    }

    /// The id of the root that one was compiled from, or `None` for a first one.
    #[must_use]
    pub const fn since(&self) -> Option<u32> {
        self.contents.since
    }

    /// The generation of the program's tables. An index or a symbol's id means the same in two versions of a program exactly when their generations are the same.
    #[must_use]
    pub const fn generation(&self) -> u32 {
        self.contents.root.generation
    }

    /// Whether the program is compiled from a Luau script.
    #[must_use]
    pub const fn is_luau(&self) -> bool {
        self.contents.is_luau
    }

    /// The strings the program's instructions name.
    #[must_use]
    pub const fn strings(&self) -> &StringTable {
        &self.contents.strings
    }

    /// The numbers the program's instructions name.
    #[must_use]
    pub const fn numbers(&self) -> &NumberTable {
        &self.contents.numbers
    }

    /// The tags the program's instructions name, by index.
    ///
    /// Each is a map with the text `name`, and either `closes`, which is true, or any of the text `argument`, the numbers `level` and `value`, the text `className` and the map of texts `look`.
    #[must_use]
    pub fn tags(&self) -> &[Data] {
        &self.contents.tags
    }

    /// The directives the program's instructions name, by index.
    ///
    /// Each is a map with the text `kind`, any of the texts `control` and `target` and the list of texts `to`, the list of texts `assets`, the map `clauses` of texts, numbers and trues, and any of the list `with` of maps of a text `name` and a map `clauses`, the list `text` of a line's parts, and `inline`, which is true.
    #[must_use]
    pub fn directives(&self) -> &[Data] {
        &self.contents.directives
    }

    /// How many symbols the program's tables hold, those it defines nowhere among them.
    #[must_use]
    pub fn symbol_count(&self) -> usize {
        self.contents.symbols.len()
    }

    /// The symbol that the tables of this generation number `number`, or `None` when they hold no such symbol.
    ///
    /// A value that names a symbol holds the number, and this is how it finds the symbol again.
    #[must_use]
    pub fn symbol(&self, number: u32) -> Option<SymbolId> {
        ((number as usize) < self.symbol_count()).then_some(SymbolId::new(number))
    }

    /// How many symbols are counted, which is one more than the largest count id.
    #[must_use]
    pub const fn counted(&self) -> u32 {
        self.contents.symbols.counted()
    }

    /// The qualified name of a symbol, that of an anonymous one beginning with a NUL, or `None` when the program holds no such symbol.
    #[must_use]
    pub fn symbol_name(&self, symbol: SymbolId) -> Option<&[u8]> {
        self.contents.symbols.name(symbol)
    }

    /// The label a symbol is identified by, which is its qualified name where the compiler gave it no other, or `None` when the program holds no such symbol. It leaves out the name of the field that a function is written as, so renaming the field keeps it. [`Program::shown_label`] is the one a reader is shown.
    #[must_use]
    pub fn symbol_label(&self, symbol: SymbolId) -> Option<Cow<'_, [u8]>> {
        let label = self.recorded_label(symbol)?;
        if !label.contains(&b'=') {
            return Some(Cow::Borrowed(label));
        }
        let parts = label.split(|byte| *byte == b'.');
        let parts = parts.map(|part| field_named(part).map_or(part, |(made_up, _)| made_up));
        Some(Cow::Owned(parts.collect::<Vec<_>>().join(&b'.')))
    }

    /// The label of a symbol as the program holds it, with the names of the fields that functions are written as.
    fn recorded_label(&self, symbol: SymbolId) -> Option<&[u8]> {
        let label = self.contents.labels.get(symbol.get());
        label
            .map(AsRef::as_ref)
            .or_else(|| self.symbol_name(symbol))
    }

    /// The name that a symbol is shown by, or `None` when the program holds no such symbol: its label, in which each part that the compiler made up reads `<anonymous>`, or the name of the field where it stands for a function written as one. The wrapper of a `run` statement is shown by the name of the file it runs, and so is the part of a label that names such a wrapper.
    #[must_use]
    pub fn shown_label(&self, symbol: SymbolId) -> Option<Vec<u8>> {
        if let Some(file) = self.run_file(symbol) {
            return Some(file.label().to_vec());
        }
        let parts = self.recorded_label(symbol)?.split(|byte| *byte == b'.');
        let parts = parts.map(|part| match field_named(part) {
            Some((_, field)) => field,
            None if is_generated(part) => ANONYMOUS,
            None => part,
        });
        let label = parts.collect::<Vec<_>>().join(&b'.');
        let wrapped = self.flow_around(symbol).and_then(|flow| {
            let file = self.run_file(flow)?;
            let inside = label.strip_prefix(self.symbol_name(flow)?)?;
            inside
                .starts_with(b".")
                .then(|| [file.label(), inside].concat())
        });
        Some(wrapped.unwrap_or(label))
    }

    /// Whether the compiler named a symbol, or one that it stands inside, because the script gave it no name: a part of its label is one the compiler made up. An author writes no reference to such a symbol.
    #[must_use]
    pub fn is_unnamed(&self, symbol: SymbolId) -> bool {
        let label = self.recorded_label(symbol).unwrap_or_default();
        let mut parts = label.split(|byte| *byte == b'.');
        parts.any(|part| part == ANONYMOUS || is_generated(part))
    }

    /// The last part of a symbol's label, which is the name a script wrote for what the symbol is. `None` when the program holds no such symbol, and for one that the script gave no name.
    #[must_use]
    pub fn written_name(&self, symbol: SymbolId) -> Option<&[u8]> {
        let name = self.recorded_label(symbol)?.rsplit(|byte| *byte == b'.');
        let name = name
            .take(1)
            .map(|name| field_named(name).map_or(name, |(_, field)| field));
        name.into_iter().find(|name| !is_generated(name))
    }

    /// The flow whose body a symbol is defined in, or `None` for one the program defines in none.
    fn flow_around(&self, symbol: SymbolId) -> Option<SymbolId> {
        let entry = self.definition(symbol)?.entry?;
        match self.holder(entry.chunk())?.0.place() {
            Place::Flow { symbol, .. } => Some(symbol),
            Place::Block { flow, .. } => flow,
            Place::Declarations { .. } => None,
        }
    }

    /// The id a symbol's visits are counted under, or `None` for a symbol that is not counted.
    #[must_use]
    pub fn count_id(&self, symbol: SymbolId) -> Option<u32> {
        self.contents.symbols.count_id(symbol)
    }

    /// What this version of the program defines a symbol as, or `None` when it holds no such symbol.
    #[must_use]
    pub fn definition(&self, symbol: SymbolId) -> Option<&Definition> {
        self.index.definitions.get(symbol.index())
    }

    /// The `.sdm` file that a symbol, the wrapper of a `run` statement, stands for, or `None` for any other symbol.
    #[must_use]
    pub fn run_file(&self, symbol: SymbolId) -> Option<&RunFile> {
        self.contents.run_files.get(symbol.get())
    }

    /// The id that a symbol of an earlier generation has in the one after it, or `None` when that one does not hold it or there is no such generation before the program's own.
    #[must_use]
    pub fn remapped(&self, generation: u32, symbol: SymbolId) -> Option<SymbolId> {
        let remap = self.contents.remaps.get(generation as usize)?;
        let id = u32::try_from(*remap.get(symbol.index())?).ok()?;
        Some(SymbolId::new(id))
    }

    /// The id that a symbol of the generation `generation` has in this program, taken through each generation after it, or `None` when a generation on the way dropped the symbol, and for a generation past the program's own. A symbol of the program's own generation keeps its id.
    #[must_use]
    pub fn symbol_from(&self, generation: u32, symbol: SymbolId) -> Option<SymbolId> {
        let own = self.generation();
        if generation > own {
            return None;
        }
        (generation..own).try_fold(symbol, |symbol, before| self.remapped(before, symbol))
    }

    /// Whether the tables of this program are those of `was` with nothing taken away, so that an index and a symbol's id of `was` mean here what they meant there, and an id of a chunk or a sequence names the one it named or none. Every program that an update made of `was` continues it. A program that was read whole does where one compiler wrote both and reseeded its tables between them no more than an update may.
    #[must_use]
    pub fn continues(&self, was: &Self) -> bool {
        let (own, was) = (&self.contents, &was.contents);
        own.root.generation == was.root.generation
            && own.strings.begins_with(&was.strings)
            && own.numbers.begins_with(&was.numbers)
            && own.symbols.begins_with(&was.symbols)
            && begins_with(&own.tags, &was.tags)
            && begins_with(&own.directives, &was.directives)
    }

    /// The sequence with the id `id`, or `None` when the program holds no such sequence.
    #[must_use]
    pub fn sequence(&self, id: SequenceId) -> Option<&Sequence> {
        self.contents.sequences.get(id.get()).map(AsRef::as_ref)
    }

    /// Every sequence of the program, in the order of their ids.
    pub fn sequences(&self) -> impl Iterator<Item = &Sequence> {
        self.contents
            .sequences
            .iter()
            .map(|(_, sequence)| sequence.as_ref())
    }

    /// The flows' own sequences, in the order of the flows.
    #[must_use]
    pub fn flows(&self) -> &[SequenceId] {
        &self.contents.flow_order
    }

    /// The scripts' declarations, one sequence for each script that has any.
    pub fn declarations(&self) -> impl Iterator<Item = &Sequence> {
        self.sequences()
            .filter(|sequence| matches!(sequence.place(), Place::Declarations { .. }))
    }

    /// The chunks of the scripts' declarations, in the order they run when a story is made.
    #[must_use]
    pub fn initialization(&self) -> &[ChunkId] {
        &self.contents.initialization
    }

    /// The chunk with the id `id`, or `None` when the program holds no such chunk.
    #[must_use]
    pub fn chunk(&self, id: ChunkId) -> Option<&Arc<Chunk>> {
        self.contents.chunks.get(id.get())
    }

    /// Every chunk of the program, in the order of their ids.
    pub fn chunks(&self) -> impl Iterator<Item = &Arc<Chunk>> {
        self.contents.chunks.iter().map(|(_, chunk)| chunk)
    }

    /// The parts of the statement of a chunk, or `None` for one that has none.
    #[must_use]
    pub fn chunk_parts(&self, id: ChunkId) -> Option<&ChunkParts> {
        self.contents.chunk_parts.get(id.get()).map(AsRef::as_ref)
    }

    /// The sequence that holds a chunk and the chunk's place in it, or `None` when the program holds no such chunk.
    #[must_use]
    pub fn holder(&self, id: ChunkId) -> Option<(&Sequence, usize)> {
        let held = self.index.held(id)?;
        let sequence = self.contents.sequences.at(held.sequence)?;
        Some((sequence, held.entry))
    }

    /// The names of the story's constants, in the order the compiler gives them.
    pub fn constant_names(&self) -> impl ExactSizeIterator<Item = &[u8]> {
        self.contents.constant_names.iter().map(AsRef::as_ref)
    }

    /// The struct definitions of the story: a map from each type to a map from each of its definitions to a value.
    #[must_use]
    pub fn struct_definitions(&self) -> &Data {
        &self.contents.struct_definitions
    }

    /// The sequence of the scene named `start`, at whose top a story stands when nothing has placed it.
    ///
    /// `None` when the program has no such scene, or is compiled from a Luau script, whatever scenes it holds.
    #[must_use]
    pub const fn beginning(&self) -> Option<SequenceId> {
        if self.contents.is_luau {
            None
        } else {
            self.index.beginning
        }
    }

    /// The stretch of a script that the instruction at `address` was compiled from, or the first line of its statement where the program says no more. The address just past a chunk's last instruction has one too.
    ///
    /// `None` when `address` names no instruction of the program.
    #[must_use]
    pub fn location_of(&self, address: Address) -> Option<SourceLocation<'_>> {
        location::locate(&self.contents, &self.index, address)
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::{String, ToString};
    use alloc::sync::Arc;
    use alloc::vec::Vec;

    use super::Program;
    use crate::address::{Address, ChunkId};
    use crate::data::Datum;
    use crate::error::{Part, ProgramError};
    use crate::fixture::{
        File, appending, changing, chunk, chunk_with, done, entries, ids, instruction, keyed, list,
        row, text, words,
    };
    use crate::instruction::{DoneForm, Instruction};
    use crate::location::SourceLocation;
    use crate::sequence::SequenceId;
    use crate::symbol::{Definition, SymbolId, SymbolKind};
    use crate::update::UpdateError;

    fn read(file: &File) -> Result<Program, ProgramError> {
        Program::from_bytes(&file.bytes())
    }

    fn whole() -> Program {
        read(&File::whole()).unwrap()
    }

    fn updated(update: &File) -> Result<Program, UpdateError> {
        whole().with_update(&update.bytes())
    }

    /// The error of [`File::whole`] with a change made to it.
    fn refused(change: impl FnOnce(&mut File)) -> ProgramError {
        let mut file = File::whole();
        change(&mut file);
        read(&file).unwrap_err()
    }

    const fn chunk_id(id: u32) -> ChunkId {
        ChunkId::new(id)
    }

    const fn sequence(id: u32) -> SequenceId {
        SequenceId::new(id)
    }

    const fn symbol(id: u32) -> SymbolId {
        SymbolId::new(id)
    }

    /// The rows of [`File::whole`], with those of `given` in place of their own.
    fn rows(given: &[(u32, Vec<u8>)]) -> Vec<u8> {
        let own = [
            (0, row(0, 1, -1, &[1, 2])),
            (1, row(1, 2, -1, &[3])),
            (2, row(2, 3, -1, &[4])),
            (3, row(0, 1, 2, &[5])),
            (4, row(-1, -1, -1, &[6])),
        ];
        let kept = own
            .into_iter()
            .filter(|(id, _)| given.iter().all(|(given, _)| given != id));
        let mut rows: Vec<_> = kept.chain(given.iter().cloned()).collect();
        rows.sort_by_key(|(id, _)| *id);
        keyed(&rows)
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
        assert_eq!(
            start.chunks()[1].code(),
            [Instruction::Done(DoneForm::Always)]
        );
        assert_eq!(
            program.strings().iter().collect::<Vec<_>>(),
            [&b"display"[..], b"text", b"Hi."]
        );
        assert_eq!(program.chunks().count(), 2);
    }

    #[test]
    fn the_header_and_the_tables_are_read() {
        let program = whole();

        assert_eq!((program.id(), program.since()), (0, None));
        assert_eq!(program.generation(), 1);
        assert_eq!(program.numbers().iter().collect::<Vec<_>>(), [1.5]);
        assert_eq!(program.symbol_count(), 5);
        assert_eq!(program.counted(), 4);
        assert_eq!(program.symbol_name(symbol(1)), Some(&b"start.inner"[..]));
        assert_eq!(program.count_id(symbol(3)), Some(2));
        assert_eq!(program.count_id(symbol(2)), None);
        assert_eq!(program.symbol_label(symbol(2)).unwrap(), &b"shown"[..]);
        assert_eq!(program.symbol_label(symbol(0)).unwrap(), &b"start"[..]);
        assert_eq!(program.remapped(0, symbol(0)), Some(symbol(0)));
        assert_eq!(program.remapped(0, symbol(1)), None);
        assert_eq!(program.remapped(1, symbol(0)), None);
        assert_eq!((program.tags().len(), program.directives().len()), (1, 1));
    }

    #[test]
    fn a_symbol_is_shown_by_the_name_of_the_file_it_runs_and_without_the_names_the_compiler_made_up()
     {
        let shown = |program: &Program, id: u32| {
            let label = program.shown_label(symbol(id)).unwrap();
            String::from_utf8(label).unwrap()
        };
        let mut file = File::whole();
        let mut run_file = text(b"scenes/main.sdm");
        run_file.extend(text(b"main"));
        file.run_files = keyed(&[(0, run_file)]);
        file.labels = keyed(&[(2, text(b"f.__synth$f$0.__$.__a.__b_1$"))]);
        let program = read(&file).unwrap();

        assert_eq!(shown(&whole(), 2), "main");
        assert_eq!(shown(&whole(), 3), "start.knock");
        assert_eq!(shown(&program, 0), "main");
        assert_eq!(shown(&program, 1), "start.inner");
        assert_eq!(shown(&program, 3), "main.knock");
        assert_eq!(shown(&program, 2), "f.<anonymous>.__$.__a.<anonymous>");
    }

    #[test]
    fn a_function_written_as_a_field_is_shown_by_the_field_and_identified_without_it() {
        let labelled = |label: &[u8]| {
            let mut file = File::whole();
            file.run_files = keyed(&[]);
            file.labels = keyed(&[(2, text(label))]);
            let program = read(&file).unwrap();
            let read = |bytes: &[u8]| String::from_utf8(bytes.to_vec()).unwrap();
            (
                read(&program.shown_label(symbol(2)).unwrap()),
                read(&program.symbol_label(symbol(2)).unwrap()),
                program.written_name(symbol(2)).map(read),
            )
        };
        let named =
            |shown: &str, label: &str, name: &str| (shown.into(), label.into(), Some(name.into()));

        assert_eq!(
            labelled(b"f.__synth$f$0=foo"),
            named("f.foo", "f.__synth$f$0", "foo")
        );
        assert_eq!(
            labelled(b"f.__synth$f$0=foo.__synth$f$1=bar"),
            named("f.foo.bar", "f.__synth$f$0.__synth$f$1", "bar")
        );
        assert_eq!(
            labelled(b"f.__synth$f$0=foo.named"),
            named("f.foo.named", "f.__synth$f$0.named", "named")
        );
        assert_eq!(
            labelled(b"f.__synth$f$0=foo.__synth$f$1"),
            (
                "f.foo.<anonymous>".into(),
                "f.__synth$f$0.__synth$f$1".into(),
                None
            )
        );
        assert_eq!(
            labelled(b"f:cycle|n = 1"),
            named("f:cycle|n = 1", "f:cycle|n = 1", "f:cycle|n = 1")
        );
    }

    #[test]
    fn the_records_and_the_orders_are_read() {
        let program = whole();

        let run_file = program.run_file(symbol(2)).unwrap();
        assert_eq!(
            (run_file.uri(), run_file.label()),
            (&b"main.sdm"[..], &b"main"[..])
        );
        assert_eq!(program.flows(), [0, 1, 2].map(sequence));
        assert_eq!(program.initialization(), [chunk_id(6)]);
        assert_eq!(
            program
                .declarations()
                .map(|row| row.id())
                .collect::<Vec<_>>(),
            [sequence(4)]
        );
        assert_eq!(
            program.constant_names().collect::<Vec<_>>(),
            [&b"LIMIT"[..], b"NAME"]
        );
        assert!(
            matches!(program.struct_definitions().get(), Datum::Map(types) if types.get(b"character").is_some())
        );
        assert_eq!(
            program.chunk_parts(chunk_id(2)).unwrap().choices[0].symbol(),
            Some(symbol(4))
        );
        assert!(program.chunk_parts(chunk_id(1)).is_none());
        let (holder, entry) = program.holder(chunk_id(2)).unwrap();
        assert_eq!((holder.id(), entry), (sequence(0), 1));
    }

    #[test]
    fn a_symbol_is_defined_by_the_row_the_kind_and_the_export_that_name_it() {
        let program = whole();
        let definition = |id| *program.definition(symbol(id)).unwrap();

        assert_eq!(
            definition(1),
            Definition {
                kind: Some(SymbolKind::Branch),
                sequence: Some(sequence(1)),
                entry: None,
                parent: Some(symbol(0))
            }
        );
        assert_eq!(
            definition(2),
            Definition {
                kind: Some(SymbolKind::Function),
                sequence: Some(sequence(2)),
                entry: Some(Address::new(chunk_id(4), 0)),
                parent: None
            }
        );
        assert_eq!(definition(3).kind, Some(SymbolKind::Label));
        assert_eq!(definition(3).entry, Some(Address::new(chunk_id(5), 0)));
        assert_eq!(definition(4).kind, Some(SymbolKind::Choice));
        assert_eq!(program.definition(symbol(5)), None);
    }

    #[test]
    fn a_symbol_a_chunk_exports_twice_is_at_the_last_of_the_places() {
        let twice = chunk_with(4, &[done(), done()], [&[], &[2, 0, 2, 2], &[], &[]]);

        let program = updated(&File {
            chunks: keyed(&[(4, twice)]),
            ..File::update()
        })
        .unwrap();

        assert_eq!(
            program.definition(symbol(2)).unwrap().entry,
            Some(Address::new(chunk_id(4), 2))
        );
    }

    #[test]
    fn a_branch_whose_name_leads_to_no_scene_has_no_parent() {
        let named = |name: &[u8]| {
            let mut file = File::whole();
            file.symbols = list(&[b"start", name, b"f", b"start.knock", b"\x004"]);
            read(&file).unwrap().definition(symbol(1)).unwrap().parent
        };

        assert_eq!(named(b"start.inner"), Some(symbol(0)));
        assert_eq!(named(b"inner"), None);
        assert_eq!(named(b"other.inner"), None);
        assert_eq!(named(b"f.inner"), None);
        assert_eq!(named(b"start.a.inner"), None);
    }

    #[test]
    fn an_update_is_no_program() {
        assert_eq!(read(&File::update()), Err(ProgramError::Update));
    }

    #[test]
    fn no_file_that_stops_short_of_its_end_is_a_program_or_an_update() {
        let whole = File::whole().bytes();
        let update = File {
            strings: appending(3, &[text(b"new")]),
            ..File::update()
        }
        .bytes();

        for length in 0..whole.len() {
            assert!(Program::from_bytes(&whole[..length]).is_err(), "{length}");
        }
        let program = Program::from_bytes(&whole).unwrap();
        assert!(program.with_update(&update).is_ok());
        for length in 0..update.len() {
            assert!(program.with_update(&update[..length]).is_err(), "{length}");
        }
    }

    #[test]
    fn a_file_with_any_one_bit_changed_is_read_or_refused_and_a_changed_signature_or_version_is_refused()
     {
        let bytes = File::whole().bytes();

        for at in 0..bytes.len() {
            for bit in 0..8 {
                let mut changed = bytes.clone();
                changed[at] ^= 1 << bit;
                let read = Program::from_bytes(&changed);
                assert!(at >= 12 || read.is_err(), "bit {bit} of byte {at}");
            }
        }
    }

    #[test]
    fn a_story_begins_in_the_scene_named_start_and_nowhere_else() {
        let scene = |symbols: &[&[u8]], kind| {
            let chunks = if kind == 3 {
                keyed(&[
                    (1, chunk_with(1, &[], [&[], &[0, 0], &[], &[]])),
                    (2, chunk(2, &[])),
                ])
            } else {
                File::story().chunks
            };
            read(&File {
                symbols: list(symbols),
                sequences: keyed(&[(4, row(0, kind, -1, &[1, 2]))]),
                flow_order: ids(&[4]),
                chunks,
                ..File::story()
            })
            .unwrap()
            .beginning()
        };

        assert_eq!(scene(&[b"start"], 1), Some(sequence(4)));
        assert_eq!(scene(&[b"intro"], 1), None, "no scene named start");
        assert_eq!(scene(&[b"start"], 3), None, "a function named start");
    }

    #[test]
    fn a_program_compiled_from_a_luau_script_has_no_beginning() {
        let program = read(&File {
            flags: 3,
            ..File::story()
        })
        .unwrap();

        assert!(program.is_luau());
        assert_eq!(program.beginning(), None);
    }

    #[test]
    fn a_table_s_section_is_held_to_its_shape() {
        assert_eq!(
            refused(|file| file.tags = list(&[br#"{"name": "b"}"#])),
            ProgramError::NotCanonical {
                part: Part::Tags,
                entry: 0
            }
        );
        assert_eq!(
            refused(|file| file.directives = list(&[br#"{"name":"b"}"#])),
            ProgramError::NotCanonical {
                part: Part::Directives,
                entry: 0
            }
        );
        assert_eq!(
            refused(|file| {
                file.constant_names = words(&[2]);
                file.constant_names
                    .extend([text(b"A"), text(b"A")].concat());
            }),
            ProgramError::EntryTwice {
                part: Part::ConstantNames,
                entry: 1
            }
        );
        assert_eq!(
            refused(|file| file.strings = appending(1, &[])),
            ProgramError::ListBase {
                part: Part::Strings,
                base: 1,
                held: 0
            }
        );
    }

    #[test]
    fn each_generation_before_the_program_s_own_has_a_remap_to_symbols_of_the_next() {
        assert_eq!(
            refused(|file| file.generation = 2),
            ProgramError::Remaps {
                generation: 2,
                remaps: 1
            }
        );
        assert_eq!(
            refused(|file| file.remaps = words(&[1, 1, 5])),
            ProgramError::Remap {
                generation: 0,
                symbol: 5,
                held: 5
            }
        );
        assert_eq!(
            refused(|file| {
                file.generation = 2;
                file.remaps = words(&[2, 1, 1, 1, 0]);
            }),
            ProgramError::Remap {
                generation: 0,
                symbol: 1,
                held: 1
            }
        );
    }

    #[test]
    fn a_symbol_of_an_earlier_generation_is_followed_through_each_one_after_it() {
        let program = read(&File {
            generation: 3,
            remaps: words(&[3, 3, 1, -1, 2, 3, 0, 3, 1, 4, 4, 2, -1, 0]),
            ..File::whole()
        })
        .unwrap();
        let from = |generation| {
            let symbols = [0, 1, 2].map(|id| program.symbol_from(generation, symbol(id)));
            symbols.map(|symbol| symbol.map(SymbolId::get))
        };

        assert_eq!(from(0), [Some(0), None, Some(2)]);
        assert_eq!(from(1), [Some(4), Some(0), Some(2)]);
        assert_eq!(from(2), [Some(4), Some(2), None]);
        assert_eq!(from(3), [Some(0), Some(1), Some(2)]);
        assert_eq!(from(4), [None; 3]);
    }

    #[test]
    fn a_program_continues_the_ones_whose_tables_its_own_began_as() {
        let was = whole();
        let grown = updated(&File {
            strings: appending(3, &[text(b"new")]),
            ..File::update()
        })
        .unwrap();
        let changed = |change: fn(&mut File)| {
            let mut file = File::whole();
            change(&mut file);
            read(&file).unwrap()
        };

        assert!(grown.continues(&was) && was.continues(&was));
        assert!(whole().continues(&was), "read whole from the same tables");
        assert!(!was.continues(&grown));
        let renamed = changed(|file| {
            file.symbols = list(&[b"start", b"start.outer", b"f", b"start.knock", b"\x004"]);
        });
        assert!(!renamed.continues(&was));
        let reseeded = changed(|file| {
            file.generation = 2;
            file.remaps = words(&[2, 1, 0, 1, 0]);
        });
        assert!(!reseeded.continues(&was));
    }

    #[test]
    fn a_record_by_symbol_is_of_a_symbol_the_program_holds() {
        let past = |part| ProgramError::UnknownSymbol {
            part,
            key: 5,
            symbol: 5,
        };
        let run_file = [text(b"a"), text(b"b")].concat();

        assert_eq!(
            refused(|file| file.kinds = keyed(&[(5, words(&[6]))])),
            past(Part::Kinds)
        );
        assert_eq!(
            refused(|file| file.labels = keyed(&[(5, text(b"shown"))])),
            past(Part::Labels)
        );
        assert_eq!(
            refused(|file| file.run_files = keyed(&[(5, run_file)])),
            past(Part::RunFiles)
        );
        assert_eq!(
            refused(|file| file.labels = keyed(&[(2, text(b"f"))])),
            ProgramError::LabelIsName { symbol: symbol(2) }
        );
    }

    #[test]
    fn a_kind_is_given_to_what_has_one_and_is_no_flow() {
        for kind in [0, 1, 2, 7, -1] {
            assert_eq!(
                refused(|file| file.kinds = keyed(&[(4, words(&[kind]))])),
                ProgramError::Kind {
                    part: Part::Kinds,
                    key: 4,
                    kind
                }
            );
        }
        assert_eq!(
            refused(|file| file.kinds = keyed(&[(0, words(&[5])), (3, words(&[4]))])),
            ProgramError::FlowGivenKind { symbol: symbol(0) }
        );
    }

    #[test]
    fn a_function_and_a_label_are_exported_by_one_chunk_and_nothing_else_is() {
        assert_eq!(
            refused(|file| file.kinds = keyed(&[(3, words(&[4])), (4, words(&[4]))])),
            ProgramError::Unexported { symbol: symbol(4) }
        );
        assert_eq!(
            refused(|file| file.kinds = keyed(&[(3, words(&[5])), (4, words(&[6]))])),
            ProgramError::ExportKind {
                symbol: symbol(3),
                chunk: chunk_id(5)
            }
        );
        assert_eq!(
            refused(|file| file.kinds = keyed(&[(4, words(&[6]))])),
            ProgramError::ExportKind {
                symbol: symbol(3),
                chunk: chunk_id(5)
            }
        );
        assert_eq!(
            refused(|file| file.sequences = rows(&[(2, row(2, 1, -1, &[4]))])),
            ProgramError::ExportKind {
                symbol: symbol(2),
                chunk: chunk_id(4)
            }
        );
        let exports_knock = chunk_with(6, &[done()], [&[], &[3, 0], &[], &[]]);
        let twice = updated(&File {
            chunks: keyed(&[(6, exports_knock)]),
            ..File::update()
        });
        assert_eq!(
            twice,
            Err(UpdateError::Malformed(ProgramError::ExportedTwice {
                symbol: symbol(3),
                chunk: chunk_id(6)
            }))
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
                chunk: chunk_id(3)
            })
        );
        assert_eq!(
            read(&listing(&[1, 2, 1])),
            Err(ProgramError::ChunkListedTwice { chunk: chunk_id(1) })
        );
        assert_eq!(
            read(&listing(&[1])),
            Err(ProgramError::ChunkUnlisted { chunk: chunk_id(2) })
        );
    }

    #[test]
    fn a_block_and_its_body_name_each_other() {
        let block_of = |body| {
            let blocks = [body, 2, -1, 0, 1];
            let entry = [instruction(31, 0, 0, 0)];
            chunk_with(2, &entry, [&[], &[], &blocks, &[]])
        };
        let with_body = |body| {
            updated(&File {
                chunks: keyed(&[(2, block_of(body))]),
                ..File::update()
            })
        };

        assert_eq!(
            with_body(9),
            Err(UpdateError::Malformed(ProgramError::UnknownSequence {
                part: Part::Chunks,
                sequence: 9
            }))
        );
        assert_eq!(
            with_body(1),
            Err(UpdateError::Malformed(ProgramError::BodyElsewhere {
                sequence: sequence(1),
                chunk: chunk_id(2),
                block: 0
            }))
        );
        assert_eq!(
            refused(|file| file.sequences = rows(&[(3, row(0, 1, 1, &[5]))])),
            ProgramError::BodyElsewhere {
                sequence: sequence(3),
                chunk: chunk_id(2),
                block: 0
            }
        );
        let without_the_block = updated(&File {
            chunks: keyed(&[(2, chunk(2, &[done()]))]),
            chunk_parts: changing(&[2], &[]),
            ..File::update()
        });
        assert_eq!(
            without_the_block,
            Err(UpdateError::Malformed(ProgramError::BodyUnreached {
                sequence: sequence(3)
            }))
        );
    }

    #[test]
    fn a_body_that_holds_its_own_owner_is_reached_from_nowhere() {
        let blocks = [3, 2, -1, 0, 1];
        let owner = chunk_with(2, &[done()], [&[], &[], &blocks, &[]]);
        let file = File {
            sequences: keyed(&[(0, row(0, 1, -1, &[1])), (3, row(0, 1, 2, &[2]))]),
            chunks: keyed(&[(1, chunk(1, &[done()])), (2, owner)]),
            ..File::story()
        };

        assert_eq!(
            read(&file),
            Err(ProgramError::BodyUnreached {
                sequence: sequence(3)
            })
        );
    }

    #[test]
    fn the_order_of_the_flows_lists_each_once_and_nothing_else() {
        let order = |order: &[i32]| refused(|file| file.flow_order = ids(order));

        assert_eq!(
            order(&[0, 1]),
            ProgramError::FlowUnlisted {
                sequence: sequence(2)
            }
        );
        assert_eq!(
            order(&[0, 1, 2, 0]),
            ProgramError::FlowTwice { symbol: symbol(0) }
        );
        for other in [3, 4] {
            assert_eq!(
                order(&[0, 1, 2, other]),
                ProgramError::NotAFlow {
                    sequence: sequence(other.cast_unsigned())
                }
            );
        }
        assert_eq!(
            order(&[0, 1, 2, 9]),
            ProgramError::UnknownSequence {
                part: Part::FlowOrder,
                sequence: 9
            }
        );
        assert_eq!(
            refused(|file| file.sequences = rows(&[(9, row(0, 1, -1, &[]))])),
            ProgramError::FlowTwice { symbol: symbol(0) }
        );
    }

    #[test]
    fn a_script_has_one_sequence_of_declarations_and_each_runs_once() {
        assert_eq!(
            refused(|file| file.sequences = rows(&[(9, row(-1, -1, -1, &[]))])),
            ProgramError::DeclarationsTwice {
                sequence: sequence(9)
            }
        );
        let run = |chunks: &[i32]| refused(|file| file.initialization = ids(chunks));
        assert_eq!(
            run(&[]),
            ProgramError::NotInitialized { chunk: chunk_id(6) }
        );
        assert_eq!(
            run(&[6, 6]),
            ProgramError::InitializedTwice { chunk: chunk_id(6) }
        );
        for other in [1, 9] {
            assert_eq!(
                run(&[6, other]),
                ProgramError::NotADeclaration {
                    chunk: chunk_id(other.cast_unsigned())
                }
            );
        }
    }

    #[test]
    fn a_program_with_no_story_tables_holds_nothing_in_them() {
        assert_eq!(
            refused(|file| file.flags = 0),
            ProgramError::NoStoryTables {
                part: Part::ConstantNames
            }
        );
        assert_eq!(
            refused(|file| {
                file.flags = 0;
                file.constant_names = ids(&[]);
            }),
            ProgramError::NoStoryTables {
                part: Part::StructDefinitions
            }
        );
    }

    #[test]
    fn an_update_gives_the_program_its_packed_bytes_would_and_shares_what_it_leaves_alone() {
        let line = chunk(7, &[instruction(2, 0, 0, 3), done()]);
        let update = File {
            strings: appending(3, &[text(b"new")]),
            sequences: keyed(&[(1, row(1, 2, -1, &[3, 7]))]),
            chunks: keyed(&[
                (5, chunk_with(5, &[], [&[], &[3, 0], &[], &[]])),
                (7, line.clone()),
            ]),
            ..File::update()
        };
        let mut fresh = File::whole();
        fresh.id = 1;
        fresh.since = 0;
        fresh.strings = list(&[b"display", b"text", b"Hi.", b"new"]);
        fresh.sequences = rows(&[(1, row(1, 2, -1, &[3, 7]))]);
        fresh.chunks = keyed(&[
            (1, chunk(1, &[done()])),
            (
                2,
                chunk_with(
                    2,
                    &[instruction(31, 0, 0, 0)],
                    [&[], &[], &[3, 2, -1, 0, 1], &[]],
                ),
            ),
            (3, chunk(3, &[done()])),
            (4, chunk_with(4, &[done()], [&[], &[2, 0], &[], &[]])),
            (5, chunk_with(5, &[], [&[], &[3, 0], &[], &[]])),
            (6, chunk(6, &[done()])),
            (7, line),
        ]);
        let before = whole();

        let after = before.with_update(&update.bytes()).unwrap();

        assert_eq!(after, read(&fresh).unwrap());
        for id in [1, 2, 3, 4, 6].map(chunk_id) {
            assert!(Arc::ptr_eq(
                before.chunk(id).unwrap(),
                after.chunk(id).unwrap()
            ));
        }
        let listed = |program: &Program, id: u32| {
            let sequence = program.contents.sequences.get(id).unwrap();
            Arc::clone(sequence)
        };
        for id in [0, 2, 4] {
            assert!(Arc::ptr_eq(&listed(&before, id), &listed(&after, id)));
        }
        assert!(listed(&after, 3).chunks()[0].code().is_empty());
        assert!(Arc::ptr_eq(
            &before.contents.struct_definitions,
            &after.contents.struct_definitions
        ));
    }

    #[test]
    fn an_update_renames_the_field_a_function_is_shown_by() {
        let labelled = |field: &[u8]| {
            let label = [b"f.__synth$f$0=", field].concat();
            keyed(&[(2, text(&label))])
        };
        let mut before = File::whole();
        before.run_files = keyed(&[]);
        before.labels = labelled(b"foo");
        let mut fresh = File::whole();
        fresh.id = 1;
        fresh.since = 0;
        fresh.run_files = keyed(&[]);
        fresh.labels = labelled(b"renamed");
        let update = File {
            labels: labelled(b"renamed"),
            ..File::update()
        };
        let before = read(&before).unwrap();

        let after = before.with_update(&update.bytes()).unwrap();

        assert_eq!(after, read(&fresh).unwrap());
        assert_eq!(before.written_name(symbol(2)), Some(&b"foo"[..]));
        assert_eq!(after.written_name(symbol(2)), Some(&b"renamed"[..]));
        assert_eq!(
            after.symbol_label(symbol(2)),
            before.symbol_label(symbol(2))
        );
    }

    #[test]
    fn an_update_removes_a_body_with_its_owner_s_block() {
        let update = File {
            kinds: changing(&[3, 4], &[]),
            sequences: changing(&[3], &[]),
            chunks: changing(&[5], &[(2, chunk(2, &[done()]))]),
            chunk_parts: changing(&[2], &[]),
            ..File::update()
        };

        let program = updated(&update).unwrap();

        assert!(program.sequence(sequence(3)).is_none());
        assert!(program.chunk(chunk_id(5)).is_none());
        assert_eq!(
            *program.definition(symbol(3)).unwrap(),
            Definition::default()
        );
    }

    #[test]
    fn a_whole_program_is_an_update_of_any_other() {
        let story = File::story();

        assert_eq!(
            whole().with_update(&story.bytes()),
            Ok(read(&story).unwrap())
        );
    }

    #[test]
    fn an_update_of_another_program_is_told_from_a_malformed_one() {
        let of = |base, generation| {
            updated(&File {
                base,
                generation,
                ..File::update()
            })
        };

        assert_eq!(
            of(3, 1).unwrap_err().to_string(),
            "The update applies to root 3 of generation 1, and the program is root 0 of generation 1."
        );
        assert!(matches!(
            of(0, 0),
            Err(UpdateError::WrongBase { generation: 0, .. })
        ));
        assert_eq!(
            updated(&File {
                strings: appending(2, &[]),
                ..File::update()
            }),
            Err(UpdateError::WrongEntries {
                part: Part::Strings,
                base: 2,
                held: 3
            })
        );
        assert_eq!(
            whole().with_update(b"an update"),
            Err(UpdateError::Malformed(ProgramError::NotAPackedProgram))
        );
    }

    #[test]
    fn an_update_accounts_for_each_chunk_it_drops() {
        let drops = |chunks: Vec<u8>| {
            updated(&File {
                sequences: keyed(&[(0, row(0, 1, -1, &[2]))]),
                chunks,
                ..File::update()
            })
        };

        assert!(drops(changing(&[1], &[])).is_ok());
        assert_eq!(
            drops(Vec::new()),
            Err(UpdateError::Malformed(ProgramError::ChunkUnlisted {
                chunk: chunk_id(1)
            }))
        );
        assert_eq!(
            drops(changing(&[1, 3], &[])),
            Err(UpdateError::Malformed(ProgramError::UnknownChunk {
                part: Part::Sequences,
                chunk: chunk_id(3)
            }))
        );
        assert_eq!(
            drops(changing(&[1, 9], &[])),
            Err(UpdateError::Malformed(ProgramError::RemovedUnknown {
                part: Part::Chunks,
                key: 9
            }))
        );
    }

    #[test]
    fn a_chunk_s_parts_change_only_beside_the_chunk() {
        let of = |chunks: Vec<u8>, chunk_parts: Vec<u8>| {
            updated(&File {
                chunks,
                chunk_parts,
                ..File::update()
            })
        };
        let malformed = |error| Err(UpdateError::Malformed(error));
        let mut head = words(&[0, 0, 0, 1]);
        head.extend(text(b"2a"));
        head.extend(words(&[-1, -1]));

        assert_eq!(
            of(Vec::new(), changing(&[2], &[])),
            malformed(ProgramError::PartsWithoutChunk { chunk: chunk_id(2) })
        );
        assert_eq!(
            of(Vec::new(), keyed(&[(1, head)])),
            malformed(ProgramError::PartsWithoutChunk { chunk: chunk_id(1) })
        );
        assert_eq!(
            of(changing(&[2], &[]), Vec::new()),
            malformed(ProgramError::UnknownChunk {
                part: Part::Sequences,
                chunk: chunk_id(2)
            })
        );
        assert_eq!(
            of(keyed(&[(2, chunk(2, &[done()]))]), Vec::new()),
            malformed(ProgramError::UnknownBlock {
                part: Part::ChunkParts,
                key: 2,
                block: 0
            }),
            "the parts a replaced chunk keeps are held to its new blocks"
        );
        let leaves_parts = updated(&File {
            kinds: changing(&[3], &[]),
            sequences: changing(&[3], &[(0, row(0, 1, -1, &[1]))]),
            chunks: changing(&[2, 5], &[]),
            ..File::update()
        });
        assert_eq!(
            leaves_parts,
            malformed(ProgramError::PartsLeft { chunk: chunk_id(2) })
        );
    }

    #[test]
    fn an_instruction_is_found_on_the_line_it_was_compiled_from() {
        let lines = [0, -1, 0, 2, 0, 9, 2, 0, 1, 4, 2, 5];
        let blocks = [3, 4, -1, 0, 1];
        let code = [instruction(31, 0, 0, 0), done(), done()];
        let owner = chunk_with(2, &code, [&lines, &[], &blocks, &[]]);
        let program = updated(&File {
            chunks: keyed(&[(2, owner)]),
            ..File::update()
        })
        .unwrap();
        let at = |chunk, offset| program.location_of(Address::new(chunk_id(chunk), offset));
        let on = |start_line, start_column, end_line, end_column| {
            Some(SourceLocation {
                script: b"main",
                start_line,
                start_column,
                end_line,
                end_column,
            })
        };

        assert_eq!(at(1, 0), on(1, 0, 1, 0), "a statement with no row");
        assert_eq!(at(2, 0), on(2, 2, 2, 9));
        assert_eq!(
            at(2, 2),
            on(7, 4, 8, 5),
            "below a body of three lines, which stands below a line of its owner's"
        );
        assert_eq!(at(2, 6), on(7, 4, 8, 5), "just past the last instruction");
        assert_eq!(at(5, 0), on(3, 0, 3, 0), "in the body");
        assert_eq!(at(2, 8), None, "past the code");
        assert_eq!(at(2, 1), None, "inside an instruction");
        assert_eq!(at(9, 0), None, "a chunk the program does not hold");
    }

    #[test]
    fn a_changed_number_is_another_program() {
        let mut changed = File::whole();
        changed.numbers = entries(&[2.5_f64.to_le_bytes().to_vec()]);

        assert_ne!(read(&changed).unwrap(), whole());
    }
}
