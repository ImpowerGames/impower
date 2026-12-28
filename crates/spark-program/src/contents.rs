//! What a program's file holds, section by section.
//!
//! [`Contents`] is one version's sections as they were read, each held to its own shape and to the tables, and shared with the version before it where an update leaves it alone. [`Contents::updated`] makes the contents of a file on top of others: a program's file on top of none, and an update's on top of those of the program it applies to. Whether the sections fit each other is the `validate` module's to say.

use alloc::collections::BTreeSet;
use alloc::sync::Arc;
use alloc::vec::Vec;

use crate::address::ChunkId;
use crate::chunk::Chunk;
use crate::chunk_part::ChunkParts;
use crate::data::Data;
use crate::error::{Part, ProgramError};
use crate::file::{File, Root};
use crate::keyed::Keyed;
use crate::reader::{Changes, NO_ID, Reader, WORD};
use crate::sequence::{Sequence, SequenceId};
use crate::story_part;
use crate::struct_definition;
use crate::symbol::{SymbolId, SymbolKind, SymbolTable};
use crate::table::{self, NumberTable, StringTable, Tables};

/// The file that a `run` statement's wrapper stands for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunFile {
    uri: Arc<[u8]>,
    label: Arc<[u8]>,
}

impl RunFile {
    /// The file's uri.
    #[must_use]
    pub fn uri(&self) -> &[u8] {
        &self.uri
    }

    /// What a frame of the file shows as its name.
    #[must_use]
    pub fn label(&self) -> &[u8] {
        &self.label
    }
}

/// For each symbol of a generation, the id it has in the next, or -1 for one that the next does not hold.
type Remap = Arc<[i32]>;

/// The sections of one version of a program.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Contents {
    pub(crate) root: Root,
    pub(crate) since: Option<u32>,
    pub(crate) has_story_tables: bool,
    pub(crate) is_luau: bool,
    pub(crate) strings: StringTable,
    pub(crate) numbers: NumberTable,
    pub(crate) symbols: SymbolTable,
    pub(crate) remaps: Arc<[Remap]>,
    pub(crate) kinds: Keyed<SymbolKind>,
    pub(crate) labels: Keyed<Arc<[u8]>>,
    pub(crate) run_files: Keyed<RunFile>,
    pub(crate) sequences: Keyed<Arc<Sequence>>,
    pub(crate) chunks: Keyed<Arc<Chunk>>,
    pub(crate) flow_order: Arc<[SequenceId]>,
    pub(crate) initialization: Arc<[ChunkId]>,
    pub(crate) constant_names: Arc<[Arc<[u8]>]>,
    pub(crate) struct_definitions: Arc<Data>,
    pub(crate) chunk_parts: Keyed<Arc<ChunkParts>>,
    pub(crate) tags: Arc<[Data]>,
    pub(crate) directives: Arc<[Data]>,
}

impl Default for Contents {
    fn default() -> Self {
        Self {
            root: Root {
                id: 0,
                generation: 0,
            },
            since: None,
            has_story_tables: false,
            is_luau: false,
            strings: StringTable::default(),
            numbers: NumberTable::default(),
            symbols: SymbolTable::default(),
            remaps: Arc::new([]),
            kinds: Keyed::default(),
            labels: Keyed::default(),
            run_files: Keyed::default(),
            sequences: Keyed::default(),
            chunks: Keyed::default(),
            flow_order: Arc::new([]),
            initialization: Arc::new([]),
            constant_names: Arc::new([]),
            struct_definitions: Arc::new(struct_definition::none()),
            chunk_parts: Keyed::default(),
            tags: Arc::new([]),
            directives: Arc::new([]),
        }
    }
}

impl Contents {
    /// The contents that `file` makes of these.
    ///
    /// # Errors
    ///
    /// The first of the rules on a section's shape, and on what a section names in the tables and among the chunks, that `file` breaks, as the module documentation of `program` lists them.
    pub(crate) fn updated(&self, file: &File<'_>) -> Result<Self, ProgramError> {
        let grown = self.with_tables(file)?;
        let symbols = grown.symbols.len();
        let changed = file.changes(Part::Chunks)?;
        let chunks = grown.chunks_changed(&changed)?;
        let given = Given::of(&changed);
        Ok(Self {
            remaps: match file.section(Part::SymbolRemaps) {
                Some(section) => remaps(section, symbols)?,
                None => Arc::clone(&self.remaps),
            },
            kinds: self.kinds_changed(file, symbols)?,
            labels: self.labels_changed(file, &grown.symbols)?,
            run_files: self.run_files_changed(file, symbols)?,
            sequences: self.sequences_changed(file, symbols, &chunks, &given)?,
            flow_order: match file.section(Part::FlowOrder) {
                Some(section) => ids(section, SequenceId::new)?,
                None => Arc::clone(&self.flow_order),
            },
            initialization: match file.section(Part::Initialization) {
                Some(section) => ids(section, ChunkId::new)?,
                None => Arc::clone(&self.initialization),
            },
            constant_names: match file.section(Part::ConstantNames) {
                Some(section) => constant_names(section)?,
                None => Arc::clone(&self.constant_names),
            },
            struct_definitions: match file.section(Part::StructDefinitions) {
                Some(section) => Arc::new(struct_definition::read(section)?),
                None => Arc::clone(&self.struct_definitions),
            },
            chunk_parts: self.chunk_parts_changed(file, symbols, &chunks, &given)?,
            chunks,
            ..grown
        })
    }

    /// These contents with the header of `file` and the entries it adds to the tables.
    fn with_tables(&self, file: &File<'_>) -> Result<Self, ProgramError> {
        let mut grown = self.clone();
        grown.root = file.root;
        grown.since = file.since;
        grown.has_story_tables = file.has_story_tables;
        grown.is_luau = file.is_luau;
        if let Some(section) = file.section(Part::Strings) {
            grown.strings = self.strings.grown(section)?;
        }
        if let Some(section) = file.section(Part::Numbers) {
            grown.numbers = self.numbers.grown(section)?;
        }
        let names = file.section(Part::Symbols);
        let count_ids = file.section(Part::CountIds);
        grown.symbols = self.symbols.grown(names, count_ids, file.counted)?;
        if let Some(section) = file.section(Part::Tags) {
            grown.tags = table::pool(Part::Tags, &self.tags, section, story_part::tag)?;
        }
        if let Some(section) = file.section(Part::Directives) {
            let read = story_part::directive;
            grown.directives = table::pool(Part::Directives, &self.directives, section, read)?;
        }
        Ok(grown)
    }

    fn tables(&self) -> Tables<'_> {
        Tables {
            strings: &self.strings,
            numbers: self.numbers.len(),
            symbols: self.symbols.len(),
            tags: self.tags.len(),
            directives: self.directives.len(),
        }
    }

    /// The chunks as `changes` leave them, of which it decodes the ones it gives and no other.
    fn chunks_changed(&self, changes: &Changes<'_>) -> Result<Keyed<Arc<Chunk>>, ProgramError> {
        let records = changes.records.iter().map(|(id, words)| {
            let chunk = Chunk::read(ChunkId::new(*id), words.clone(), self.tables())?;
            Ok((*id, Arc::new(chunk)))
        });
        let records = records.collect::<Result<_, _>>()?;
        self.chunks.changed(Part::Chunks, &changes.removed, records)
    }

    fn kinds_changed(
        &self,
        file: &File<'_>,
        symbols: usize,
    ) -> Result<Keyed<SymbolKind>, ProgramError> {
        let part = Part::Kinds;
        changed(&self.kinds, part, file, |key, mut body| {
            symbol_key(part, key, symbols)?;
            let kind = body.i32()?;
            body.finish()?;
            match SymbolKind::read(kind) {
                Some(
                    read @ (SymbolKind::Function
                    | SymbolKind::Label
                    | SymbolKind::Alternator
                    | SymbolKind::Choice),
                ) => Ok(read),
                None | Some(SymbolKind::Scene | SymbolKind::Branch) => {
                    Err(ProgramError::Kind { part, key, kind })
                }
            }
        })
    }

    fn labels_changed(
        &self,
        file: &File<'_>,
        symbols: &SymbolTable,
    ) -> Result<Keyed<Arc<[u8]>>, ProgramError> {
        let part = Part::Labels;
        changed(&self.labels, part, file, |key, mut body| {
            let symbol = symbol_key(part, key, symbols.len())?;
            let label = body.text()?;
            body.finish()?;
            if symbols.name(symbol) == Some(label) {
                return Err(ProgramError::LabelIsName { symbol });
            }
            Ok(label.into())
        })
    }

    fn run_files_changed(
        &self,
        file: &File<'_>,
        symbols: usize,
    ) -> Result<Keyed<RunFile>, ProgramError> {
        let part = Part::RunFiles;
        changed(&self.run_files, part, file, |key, mut body| {
            symbol_key(part, key, symbols)?;
            let run_file = RunFile {
                uri: body.text()?.into(),
                label: body.text()?.into(),
            };
            body.finish()?;
            Ok(run_file)
        })
    }

    /// The sequences as `file` leaves them, each with its chunks as `chunks` holds them. A sequence whose row the file does not hold and whose chunks it neither gives nor removes is shared.
    fn sequences_changed(
        &self,
        file: &File<'_>,
        symbols: usize,
        chunks: &Keyed<Arc<Chunk>>,
        given: &Given,
    ) -> Result<Keyed<Arc<Sequence>>, ProgramError> {
        let part = Part::Sequences;
        let rows = file.changes(part)?;
        let mut records = Vec::with_capacity(rows.records.len());
        for (id, row) in rows.records {
            records.push((id, Arc::new(Sequence::read(id, row, symbols, chunks)?)));
        }
        if !given.is_empty() {
            let is_kept = |id: u32| {
                rows.removed.binary_search(&id).is_err()
                    && records.binary_search_by_key(&id, |(id, _)| *id).is_err()
            };
            let mut replaced = Vec::new();
            for (id, sequence) in self.sequences.iter().filter(|(id, _)| is_kept(*id)) {
                if sequence
                    .chunks()
                    .iter()
                    .any(|chunk| given.names(chunk.id()))
                {
                    replaced.push((id, Arc::new(sequence.with_chunks(chunks)?)));
                }
            }
            records.extend(replaced);
            records.sort_by_key(|(id, _)| *id);
        }
        self.sequences.changed(part, &rows.removed, records)
    }

    /// The parts of the chunks as `file` leaves them. A chunk's parts belong to it, so the file changes them only beside the chunk itself, and a chunk it gives without parts keeps the ones its id has.
    fn chunk_parts_changed(
        &self,
        file: &File<'_>,
        symbols: usize,
        chunks: &Keyed<Arc<Chunk>>,
        given: &Given,
    ) -> Result<Keyed<Arc<ChunkParts>>, ProgramError> {
        let part = Part::ChunkParts;
        let changes = file.changes(part)?;
        let mut records = Vec::with_capacity(changes.records.len());
        for (id, record) in changes.records {
            let chunk = ChunkId::new(id);
            if !given.records.contains(&id) {
                return Err(ProgramError::PartsWithoutChunk { chunk });
            }
            let parts = ChunkParts::read(chunk, record, symbols)?;
            records.push((id, Arc::new(parts)));
        }
        let parts = self.chunk_parts.changed(part, &changes.removed, records)?;
        let mut alone = changes.removed.iter().copied().map(ChunkId::new);
        if let Some(chunk) = alone.find(|chunk| !given.names(*chunk)) {
            return Err(ProgramError::PartsWithoutChunk { chunk });
        }
        let mut left = given.removed.iter().copied();
        if let Some(id) = left.find(|id| parts.get(*id).is_some()) {
            return Err(ProgramError::PartsLeft {
                chunk: ChunkId::new(id),
            });
        }
        for id in &given.records {
            if let (Some(parts), Some(chunk)) = (parts.get(*id), chunks.get(*id)) {
                parts.check_blocks(chunk.id(), chunk.blocks().len())?;
            }
        }
        Ok(parts)
    }
}

/// The ids of the chunks a file gives and of those it removes.
struct Given {
    records: BTreeSet<u32>,
    removed: BTreeSet<u32>,
}

impl Given {
    fn of(changes: &Changes<'_>) -> Self {
        Self {
            records: changes.records.iter().map(|(id, _)| *id).collect(),
            removed: changes.removed.iter().copied().collect(),
        }
    }

    fn is_empty(&self) -> bool {
        self.records.is_empty() && self.removed.is_empty()
    }

    fn names(&self, chunk: ChunkId) -> bool {
        self.records.contains(&chunk.get()) || self.removed.contains(&chunk.get())
    }
}

/// The records of the keyed section `part` as `file` leaves them, each of the ones it gives read by `read` from its key and its body.
fn changed<'bytes, T: Clone>(
    was: &Keyed<T>,
    part: Part,
    file: &File<'bytes>,
    mut read: impl FnMut(u32, Reader<'bytes>) -> Result<T, ProgramError>,
) -> Result<Keyed<T>, ProgramError> {
    let changes = file.changes(part)?;
    let records = changes.records.into_iter();
    let records = records.map(|(key, body)| Ok((key, read(key, body)?)));
    let records = records.collect::<Result<_, _>>()?;
    was.changed(part, &changes.removed, records)
}

/// The symbol that the key of a record names, in a program of `symbols` symbols.
fn symbol_key(part: Part, key: u32, symbols: usize) -> Result<SymbolId, ProgramError> {
    if (key as usize) < symbols {
        return Ok(SymbolId::new(key));
    }
    Err(ProgramError::UnknownSymbol {
        part,
        key,
        symbol: key.cast_signed(),
    })
}

/// Reads a section that is a count and that many ids.
fn ids<T>(mut section: Reader<'_>, id: fn(u32) -> T) -> Result<Arc<[T]>, ProgramError> {
    let count = section.count(WORD)?;
    let mut read = Vec::with_capacity(count);
    for _ in 0..count {
        read.push(id(section.id()?));
    }
    section.finish()?;
    Ok(read.into())
}

fn constant_names(mut section: Reader<'_>) -> Result<Arc<[Arc<[u8]>]>, ProgramError> {
    let count = section.count(WORD)?;
    let mut names = Vec::with_capacity(count);
    for _ in 0..count {
        names.push(Arc::from(section.text()?));
    }
    section.finish()?;
    table::appended(Part::ConstantNames, &Arc::default(), names)
}

/// Reads the ids that each generation's symbols have in the next, where the last of them is this program's own, of `symbols` symbols.
fn remaps(mut section: Reader<'_>, symbols: usize) -> Result<Arc<[Remap]>, ProgramError> {
    let count = section.count(WORD)?;
    let mut remaps: Vec<Remap> = Vec::with_capacity(count);
    for _ in 0..count {
        let entries = section.count(WORD)?;
        let mut remap = Vec::with_capacity(entries);
        for _ in 0..entries {
            remap.push(section.i32()?);
        }
        remaps.push(remap.into());
    }
    section.finish()?;
    let next = remaps.iter().skip(1).map(|remap| remap.len());
    for (generation, (remap, held)) in remaps.iter().zip(next.chain([symbols])).enumerate() {
        let fits = |id: &i32| *id == NO_ID || usize::try_from(*id).is_ok_and(|id| id < held);
        if let Some(symbol) = remap.iter().find(|id| !fits(id)) {
            return Err(ProgramError::Remap {
                generation,
                symbol: *symbol,
                held,
            });
        }
    }
    Ok(remaps.into())
}
