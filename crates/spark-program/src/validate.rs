//! The checks that hold a program's sections to each other.
//!
//! The sections of a file say each fact once, so what one says is only right beside the others: a chunk is listed by a sequence, a body is placed by the block that names it, an order of the flows is an order of the rows. [`index`] checks every such rule over the whole of a program's contents, those an update leaves alone among them, and gives what the checks find along the way as the [`Index`] that a program answers its lookups from.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::vec;
use alloc::vec::Vec;

use crate::address::ChunkId;
use crate::contents::Contents;
use crate::error::{Part, ProgramError};
use crate::sequence::{Place, Sequence, SequenceId};
use crate::symbol::{Definition, SymbolId, SymbolKind};

/// The name of the scene a story begins in.
const START: &[u8] = b"start";

/// Where a chunk stands: the position of its sequence among the program's, and its own in that sequence.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Held {
    pub(crate) sequence: usize,
    pub(crate) entry: usize,
}

/// What a program's sections say between them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Index {
    /// Where each chunk stands, in the order of the chunks.
    pub(crate) held: Box<[(ChunkId, Held)]>,
    /// What each symbol is defined as, in the order of the symbols.
    pub(crate) definitions: Box<[Definition]>,
    /// The sequence of the scene named `start`.
    pub(crate) beginning: Option<SequenceId>,
}

impl Index {
    /// Where the chunk `id` stands, or `None` when the program holds no such chunk.
    pub(crate) fn held(&self, id: ChunkId) -> Option<Held> {
        let found = self.held.binary_search_by_key(&id, |(id, _)| *id).ok()?;
        self.held.get(found).map(|(_, held)| *held)
    }
}

/// Checks that the sections of `contents` fit each other.
///
/// # Errors
///
/// The first of the rules on more than one section that `contents` break, as the module documentation of `program` lists them.
pub(crate) fn index(contents: &Contents) -> Result<Index, ProgramError> {
    story_tables(contents)?;
    let held = held(contents)?;
    bodies(contents)?;
    let mut definitions = vec![Definition::default(); contents.symbols.len()];
    flows(contents, &mut definitions)?;
    initialization(contents)?;
    exports(contents, &mut definitions)?;
    kinds(contents, &mut definitions)?;
    let scenes = parents(contents, &mut definitions);
    let beginning = scenes.get(START).and_then(|scene| {
        let scene = definitions.get(scene.index())?;
        scene.sequence
    });
    Ok(Index {
        held,
        definitions: definitions.into(),
        beginning,
    })
}

/// Checks that the header says the program has story tables where it holds something in one, and that it holds a remap for each generation before its own.
fn story_tables(contents: &Contents) -> Result<(), ProgramError> {
    let holds = [
        (Part::ConstantNames, !contents.constant_names.is_empty()),
        (
            Part::StructDefinitions,
            *contents.struct_definitions != crate::struct_definition::none(),
        ),
    ];
    if let Some((part, _)) = holds
        .into_iter()
        .find(|(_, holds)| *holds && !contents.has_story_tables)
    {
        return Err(ProgramError::NoStoryTables { part });
    }
    let generation = contents.root.generation;
    let remaps = contents.remaps.len();
    if generation as usize == remaps {
        Ok(())
    } else {
        Err(ProgramError::Remaps { generation, remaps })
    }
}

/// Checks that each chunk is listed once, and gives where each stands.
fn held(contents: &Contents) -> Result<Box<[(ChunkId, Held)]>, ProgramError> {
    let mut held = Vec::with_capacity(contents.chunks.len());
    for (sequence, (_, row)) in contents.sequences.iter().enumerate() {
        for (entry, chunk) in row.chunks().iter().enumerate() {
            held.push((chunk.id(), Held { sequence, entry }));
        }
    }
    held.sort_by_key(|(id, _)| *id);
    if let Some((chunk, _)) = held
        .iter()
        .zip(held.iter().skip(1))
        .find_map(|(one, next)| (one.0 == next.0).then_some(*next))
    {
        return Err(ProgramError::ChunkListedTwice { chunk });
    }
    let is_listed = |id: &ChunkId| held.binary_search_by_key(id, |(id, _)| *id).is_ok();
    let mut chunks = contents.chunks.iter().map(|(id, _)| ChunkId::new(id));
    match chunks.find(|id| !is_listed(id)) {
        Some(chunk) => Err(ProgramError::ChunkUnlisted { chunk }),
        None => Ok(held.into()),
    }
}

/// Checks that each block of each chunk names a sequence that says it is the body of that block, and that each body is reached from a flow or a script's declarations.
fn bodies(contents: &Contents) -> Result<(), ProgramError> {
    let sequences = &contents.sequences;
    let mut reached: Vec<bool> = sequences
        .iter()
        .map(|(_, sequence)| match sequence.place() {
            Place::Flow { .. } | Place::Declarations { .. } => true,
            Place::Block { .. } => false,
        })
        .collect();
    let mut pending: Vec<&Sequence> = sequences
        .iter()
        .zip(&reached)
        .filter_map(|((_, sequence), reached)| reached.then_some(sequence.as_ref()))
        .collect();
    while let Some(sequence) = pending.pop() {
        for chunk in sequence.chunks() {
            for (block, row) in (0..).zip(chunk.blocks()) {
                let position = sequences.position(row.body.get());
                let body = position.and_then(|at| Some((at, sequences.at(at)?)));
                let (position, body) = body.ok_or(ProgramError::UnknownSequence {
                    part: Part::Chunks,
                    sequence: row.body.get().cast_signed(),
                })?;
                match body.place() {
                    Place::Block {
                        owner,
                        block: placed,
                        ..
                    } if owner == chunk.id() && placed == block => {}
                    Place::Flow { .. } | Place::Declarations { .. } | Place::Block { .. } => {
                        return Err(ProgramError::BodyElsewhere {
                            sequence: row.body,
                            chunk: chunk.id(),
                            block,
                        });
                    }
                }
                if let Some(reached) = reached.get_mut(position) {
                    *reached = true;
                }
                pending.push(body);
            }
        }
    }
    match sequences
        .iter()
        .zip(&reached)
        .find(|(_, reached)| !**reached)
    {
        None => Ok(()),
        Some(((_, sequence), _)) => Err(ProgramError::BodyUnreached {
            sequence: sequence.id(),
        }),
    }
}

/// Checks that the order of the flows lists the top-level sequence of each flow once and nothing else, and that a flow has one and a script has one sequence of declarations. Writes the sequence and the kind of each flow to `definitions`.
fn flows(contents: &Contents, definitions: &mut [Definition]) -> Result<(), ProgramError> {
    for id in contents.flow_order.iter().copied() {
        let sequence = contents
            .sequences
            .get(id.get())
            .ok_or(ProgramError::UnknownSequence {
                part: Part::FlowOrder,
                sequence: id.get().cast_signed(),
            })?;
        let (symbol, kind) = match sequence.place() {
            Place::Flow { symbol, kind, .. } => (symbol, kind),
            Place::Declarations { .. } | Place::Block { .. } => {
                return Err(ProgramError::NotAFlow { sequence: id });
            }
        };
        if let Some(definition) = definitions.get_mut(symbol.index()) {
            if definition.sequence.is_some() {
                return Err(ProgramError::FlowTwice { symbol });
            }
            definition.sequence = Some(id);
            definition.kind = Some(kind);
        }
    }
    let mut scripts = BTreeMap::new();
    for (_, sequence) in contents.sequences.iter() {
        match sequence.place() {
            Place::Flow { symbol, .. } => {
                let listed = definitions.get(symbol.index());
                let listed = listed.and_then(|definition| definition.sequence);
                match listed {
                    None => {
                        return Err(ProgramError::FlowUnlisted {
                            sequence: sequence.id(),
                        });
                    }
                    Some(listed) if listed != sequence.id() => {
                        return Err(ProgramError::FlowTwice { symbol });
                    }
                    Some(_) => {}
                }
            }
            Place::Declarations { .. } => {
                if scripts.insert(sequence.script(), sequence.id()).is_some() {
                    return Err(ProgramError::DeclarationsTwice {
                        sequence: sequence.id(),
                    });
                }
            }
            Place::Block { .. } => {}
        }
    }
    Ok(())
}

/// Checks that the initialization runs each chunk of each script's declarations once and no other.
fn initialization(contents: &Contents) -> Result<(), ProgramError> {
    let mut runs = BTreeMap::new();
    for (_, sequence) in contents.sequences.iter() {
        if matches!(sequence.place(), Place::Declarations { .. }) {
            runs.extend(sequence.chunks().iter().map(|chunk| (chunk.id(), false)));
        }
    }
    for chunk in contents.initialization.iter().copied() {
        match runs.insert(chunk, true) {
            Some(false) => {}
            Some(true) => return Err(ProgramError::InitializedTwice { chunk }),
            None => return Err(ProgramError::NotADeclaration { chunk }),
        }
    }
    match runs.iter().find(|(_, runs)| !**runs) {
        None => Ok(()),
        Some((chunk, _)) => Err(ProgramError::NotInitialized { chunk: *chunk }),
    }
}

/// Checks that one chunk at most exports a symbol, and writes where each is to `definitions`: the last of the places a chunk gives it.
fn exports(contents: &Contents, definitions: &mut [Definition]) -> Result<(), ProgramError> {
    for (_, chunk) in contents.chunks.iter() {
        for export in chunk.exports() {
            if let Some(definition) = definitions.get_mut(export.symbol.index()) {
                if definition
                    .entry
                    .is_some_and(|entry| entry.chunk() != chunk.id())
                {
                    return Err(ProgramError::ExportedTwice {
                        symbol: export.symbol,
                        chunk: chunk.id(),
                    });
                }
                definition.entry = Some(chunk.address(export.at));
            }
        }
    }
    Ok(())
}

/// Checks that a flow has no kind but its sequence's, and that what a chunk exports is a function or a label and nothing else is. Writes the kind of each symbol that is no flow to `definitions`.
fn kinds(contents: &Contents, definitions: &mut [Definition]) -> Result<(), ProgramError> {
    for (key, kind) in contents.kinds.iter() {
        let symbol = SymbolId::new(key);
        if let Some(definition) = definitions.get_mut(symbol.index()) {
            if definition.sequence.is_some() {
                return Err(ProgramError::FlowGivenKind { symbol });
            }
            definition.kind = Some(*kind);
        }
    }
    for (symbol, definition) in (0..).map(SymbolId::new).zip(definitions) {
        let is_exported = match definition.kind {
            Some(SymbolKind::Function | SymbolKind::Label) => true,
            None
            | Some(
                SymbolKind::Scene
                | SymbolKind::Branch
                | SymbolKind::Alternator
                | SymbolKind::Choice,
            ) => false,
        };
        match definition.entry {
            Some(entry) if !is_exported => {
                return Err(ProgramError::ExportKind {
                    symbol,
                    chunk: entry.chunk(),
                });
            }
            None if is_exported => return Err(ProgramError::Unexported { symbol }),
            _ => {}
        }
    }
    Ok(())
}

/// Writes the scene each branch belongs to, which is the one named by what stands before the last dot of the branch's name, to `definitions`, and gives the scenes by name.
fn parents<'contents>(
    contents: &'contents Contents,
    definitions: &mut [Definition],
) -> BTreeMap<&'contents [u8], SymbolId> {
    let named =
        |kind: SymbolKind, definitions: &[Definition]| -> Vec<(&'contents [u8], SymbolId)> {
            (0..)
                .map(SymbolId::new)
                .zip(definitions)
                .filter(|(_, definition)| definition.kind == Some(kind))
                .filter_map(|(symbol, _)| Some((contents.symbols.name(symbol)?, symbol)))
                .collect()
        };
    let scenes: BTreeMap<_, _> = named(SymbolKind::Scene, definitions).into_iter().collect();
    for (name, branch) in named(SymbolKind::Branch, definitions) {
        let dot = name.iter().rposition(|byte| *byte == b'.');
        let scene = dot.and_then(|dot| scenes.get(name.get(..dot)?));
        if let Some(definition) = definitions.get_mut(branch.index()) {
            definition.parent = scene.copied();
        }
    }
    scenes
}
