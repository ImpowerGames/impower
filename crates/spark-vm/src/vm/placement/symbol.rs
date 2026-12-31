//! What a form says of a program's symbols: the name one is known by from one version of the program to the next, and the parameters that the flows around a position bound.
//!
//! A scene, a branch, a label and a function with a name keep that name. A choice, an alternator and a function without a name are known by the statement they are written in and their place among its parts of that kind.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use spark_program::{Chunk, ChunkId, Instruction, Place, Program, Sequence, SymbolId, SymbolKind};

use super::align::Print;
use super::form::Forms;
use super::{Level, PartKind, PartRef};

/// The kinds of parts that have a symbol.
const WITH_SYMBOLS: [PartKind; 3] = [PartKind::Function, PartKind::Alternator, PartKind::Choice];

/// A symbol as a place in the source.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum SymbolForm {
    /// One with this qualified name.
    Named(Box<[u8]>),
    /// One without a name.
    Part {
        /// The bodies that its statement is in, the flow's own first.
        levels: Vec<Level>,
        /// The part of the statement that it belongs to.
        part: PartRef,
    },
}

/// The names of the parameters that the entry of a scene or a branch bound, each list in the order the flow's header writes them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Bound {
    /// Those of the scene or the branch that the position is in.
    pub(crate) own: Vec<Box<[u8]>>,
    /// Those of the branch's scene.
    pub(crate) scene: Option<Vec<Box<[u8]>>>,
}

impl Bound {
    /// What the entries of the flows around the body `sequence` bind, or `None` for a body in no scene and no branch, and for one inside a function that is written in one.
    pub(crate) fn around(program: &Program, sequence: &Sequence) -> Option<Self> {
        let mut body = sequence;
        loop {
            match body.place() {
                Place::Flow { symbol, .. } => {
                    let scene = scene_of(program, symbol);
                    return Some(Self {
                        own: parameters_of(program, symbol)?,
                        scene: scene.and_then(|scene| parameters_of(program, scene)),
                    });
                }
                Place::Declarations { .. } => return None,
                Place::Block { owner, block, .. } => {
                    let (holder, entry) = program.holder(owner)?;
                    let row = holder.chunks().get(entry)?.blocks().get(block as usize)?;
                    if row.form.is_function() {
                        return None;
                    }
                    body = holder;
                }
            }
        }
    }
}

/// The names of the parameters that the entry of the scene or the branch `symbol` binds, or `None` for a symbol of another kind.
fn parameters_of(program: &Program, symbol: SymbolId) -> Option<Vec<Box<[u8]>>> {
    let definition = program.definition(symbol)?;
    if !matches!(definition.kind?, SymbolKind::Scene | SymbolKind::Branch) {
        return None;
    }
    let sequence = program.sequence(definition.sequence?)?;
    let code = entry_of(sequence).map(Chunk::code).unwrap_or_default();
    let names = code.iter().map_while(|instruction| {
        if let Instruction::SetVar { name, .. } = instruction {
            program.strings().get(*name).map(Box::from)
        } else {
            None
        }
    });
    let mut names: Vec<Box<[u8]>> = names.collect();
    names.reverse();
    Some(names)
}

/// The statement that binds the parameters of the flow whose own body `sequence` is, or `None` for a flow that binds none.
fn entry_of(sequence: &Sequence) -> Option<&Chunk> {
    let is_entry = sequence.line_starts().first() == Some(&-1);
    let entry = sequence.chunks().first();
    entry.filter(|_| is_entry).map(AsRef::as_ref)
}

/// The scene that the branch `symbol` is in, or `None` for a branch of none and for a symbol of another kind.
fn scene_of(program: &Program, symbol: SymbolId) -> Option<SymbolId> {
    let kind_of = |symbol: SymbolId| program.definition(symbol)?.kind;
    if kind_of(symbol) != Some(SymbolKind::Branch) {
        return None;
    }
    let parent = program.definition(symbol)?.parent?;
    (kind_of(parent) == Some(SymbolKind::Scene)).then_some(parent)
}

/// The code that binds the parameters of a symbol that a frame can be entered by.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Binding {
    /// There is none: the symbol is a scene or a branch without parameters.
    Nothing,
    /// The code of a statement with this layout.
    In(Print),
}

/// The code that binds the parameters of `symbol`, or `None` for a symbol that no frame is entered by.
pub(crate) fn binding_of(program: &Program, symbol: SymbolId) -> Option<Binding> {
    let definition = program.definition(symbol)?;
    match definition.kind? {
        SymbolKind::Function => {
            let chunk = program.chunk(definition.entry?.chunk())?;
            Some(Binding::In(chunk.layout_hash()))
        }
        SymbolKind::Scene | SymbolKind::Branch => {
            let entry = entry_of(program.sequence(definition.sequence?)?);
            let layout = entry.map(Chunk::layout_hash);
            Some(layout.map_or(Binding::Nothing, Binding::In))
        }
        SymbolKind::Label | SymbolKind::Alternator | SymbolKind::Choice => None,
    }
}

/// The part of a statement that each symbol of a program belongs to, found once for all of them.
#[derive(Debug)]
pub(crate) struct Owners {
    /// The statement, the kind of the part and that part's place, by the symbol. A symbol of two parts belongs to the first.
    parts: BTreeMap<SymbolId, (ChunkId, PartKind, usize)>,
}

impl Owners {
    /// The owners of the symbols of `program`.
    pub(crate) fn of(program: &Program) -> Self {
        let mut owners = BTreeMap::new();
        for chunk in program.chunks() {
            let Some(parts) = program.chunk_parts(chunk.id()) else {
                continue;
            };
            for kind in WITH_SYMBOLS {
                for (index, part) in kind.of(parts).iter().enumerate() {
                    if let Some(symbol) = part.symbol() {
                        owners.entry(symbol).or_insert((chunk.id(), kind, index));
                    }
                }
            }
        }
        Self { parts: owners }
    }
}

impl Forms<'_> {
    /// The form of `symbol`, whose part `owners` finds, or `None` for one that the program does not hold and for one without a name that belongs to no statement.
    pub(crate) fn symbol(&mut self, symbol: SymbolId, owners: &Owners) -> Option<SymbolForm> {
        let program = self.program;
        let name = program.symbol_name(symbol)?;
        if !name.starts_with(&[0]) {
            return Some(SymbolForm::Named(name.into()));
        }
        let (chunk, kind, index) = *owners.parts.get(&symbol)?;
        let (body, entry) = program.holder(chunk)?;
        Some(SymbolForm::Part {
            levels: self.levels(body, entry)?,
            part: self.part(chunk, kind, index),
        })
    }
}
