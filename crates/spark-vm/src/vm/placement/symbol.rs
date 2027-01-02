//! What a form says of a program's symbols: the name one is known by from one version of the program to the next, and the parameters that the flows around a position bound.
//!
//! A scene, a branch, a label and a function with a name keep that name. A choice, an alternator and a function without a name are known by the statement they are written in and their place among its parts of that kind.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use spark_program::{ChunkId, Program, Sequence, SymbolId};

use super::form::Forms;
use super::{Level, PartKind, PartRef};
use crate::vm::land::scopes_of_flows;
use crate::vm::translate::parameters_of;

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
        let names = |flow| {
            let bound = parameters_of(program, flow).into_iter();
            bound.map(|parameter| parameter.name).collect()
        };
        let [outer, branch] = scopes_of_flows(program, sequence.id());
        let outer = outer?;
        Some(match branch {
            Some(branch) => Self {
                own: names(branch),
                scene: Some(names(outer)),
            },
            None => Self {
                own: names(outer),
                scene: None,
            },
        })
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
