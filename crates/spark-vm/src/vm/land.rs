//! Where a position stands in the tree of a program's bodies, and how a story moves to one.
//!
//! A body is a flow's own or that of a block of a statement, whose statement stands in a body of its own, so a position is inside every block on the way up to its flow. What a frame holds follows from its position: it is inside those blocks, and it has open its own scope, a scope for the scene and one for the branch it stands in, the scopes that the statement of each block opens around the block's body, and those that the statement it stands in opened before the position. The way up ends at the body of a function that is written inside a statement: the frame of the function was entered at that body, so the frame is inside no block around it and holds no scope of the flow the function is written in.
//!
//! [`Story::land`] moves the newest frame to a position by making its blocks and its scopes what the position says. The scopes that the frame had open and that also stand around the position stay, with the locals they hold, and every other scope is closed and opened anew. So a jump inside a scene keeps the scene's locals, one inside a branch the branch's, and one inside a block those of the blocks around both places, while a jump that goes to a scene or a branch by its name begins that scene's or that branch's scope anew.

use alloc::vec::Vec;

use spark_program::{
    Chunk, Instruction, Place, Program, Sequence, SequenceId, SymbolId, SymbolKind,
};

use super::Story;
use super::flow::Position;
use super::frame::{BlockEntry, MOST_SCOPES};
use crate::error::{Fault, Raised};
use crate::native::VmAbort;

/// Whether a jump is the first thing a forked thread does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Forked {
    /// It is: the thread goes to a flow of its own, and begins that flow's scopes anew.
    Yes,
    /// It is not: the flow goes on elsewhere.
    No,
}

/// The flow whose symbol the program gives the body `sequence`: the scene, the branch or the function it is in, or `None` for a body in none.
pub(crate) fn flow_symbol(program: &Program, sequence: SequenceId) -> Option<SymbolId> {
    match program.sequence(sequence)?.place() {
        Place::Flow { symbol, .. } => Some(symbol),
        Place::Block { flow, .. } => flow,
        Place::Declarations { .. } => None,
    }
}

/// The statement whose block the body `sequence` is, or `None` for a body that is no block's.
fn owner_of(program: &Program, sequence: &Sequence) -> Option<BlockEntry> {
    let Place::Block { owner, block, .. } = sequence.place() else {
        return None;
    };
    let (holder, entry) = program.holder(owner)?;
    Some(BlockEntry {
        sequence: holder.id(),
        entry,
        block,
    })
}

/// The row of `entered` in the statement that holds the block.
pub(super) fn row_of(program: &Program, entered: BlockEntry) -> Option<&spark_program::Block> {
    let chunks = program.sequence(entered.sequence)?.chunks();
    let chunk = chunks.get(entered.entry)?;
    chunk.blocks().get(entered.block as usize)
}

/// The blocks that a frame which stands in the body `sequence` is inside, the outermost first. They end at the body of a function that is written inside a statement, whose own block is among them.
pub(crate) fn blocks_around(program: &Program, sequence: SequenceId) -> Vec<BlockEntry> {
    let mut blocks = Vec::new();
    let mut body = program.sequence(sequence);
    while let Some(entered) = body.and_then(|body| owner_of(program, body)) {
        blocks.push(entered);
        if row_of(program, entered).is_some_and(|row| row.form.is_function()) {
            break;
        }
        body = program.sequence(entered.sequence);
    }
    blocks.reverse();
    blocks
}

/// The body of the flow itself that holds the body `sequence`, or `None` for a body inside a function that is written in a statement.
fn flow_around(program: &Program, sequence: SequenceId) -> Option<&Sequence> {
    let mut body = program.sequence(sequence)?;
    while let Some(entered) = owner_of(program, body) {
        if row_of(program, entered)?.form.is_function() {
            return None;
        }
        body = program.sequence(entered.sequence)?;
    }
    Some(body)
}

/// Whether `position` is in the statement of `program` that the function `symbol` is written in, where a frame of the function stands while it binds its arguments and once its body has run out. The blocks and the flow around the statement are not that frame's.
pub(super) fn is_written_at(
    program: &Program,
    symbol: Option<SymbolId>,
    position: Position,
) -> bool {
    let definition = symbol.and_then(|symbol| program.definition(symbol));
    let function = definition
        .filter(|held| held.kind == Some(SymbolKind::Function) && held.sequence.is_none());
    let entry = function.and_then(|function| function.entry);
    let holder = entry.and_then(|entry| program.holder(entry.chunk()));
    holder
        .is_some_and(|(body, entry)| (body.id(), entry) == (position.sequence(), position.entry()))
}

/// Whether the body `sequence` is a function's own, or that of a block of one.
pub(super) fn in_function(program: &Program, sequence: SequenceId) -> bool {
    let mut body = program.sequence(sequence);
    while let Some(held) = body {
        if let Place::Flow { kind, .. } = held.place() {
            return kind == SymbolKind::Function;
        }
        let Some(entered) = owner_of(program, held) else {
            return false;
        };
        if row_of(program, entered).is_some_and(|row| row.form.is_function()) {
            return true;
        }
        body = program.sequence(entered.sequence);
    }
    false
}

/// The scene and the branch that the body `sequence` is in, each of which gives a frame that stands there a scope, the scene's first. A branch of no scene stands alone, and a body in neither has none.
pub(super) fn scopes_of_flows(program: &Program, sequence: SequenceId) -> [Option<SymbolId>; 2] {
    let place = flow_around(program, sequence).map(Sequence::place);
    match place {
        Some(Place::Flow {
            symbol,
            kind: SymbolKind::Scene,
            ..
        }) => [Some(symbol), None],
        Some(Place::Flow {
            symbol,
            kind: SymbolKind::Branch,
            ..
        }) => {
            let definition = program.definition(symbol);
            match definition.and_then(|definition| definition.parent) {
                Some(scene) => [Some(scene), Some(symbol)],
                None => [Some(symbol), None],
            }
        }
        Some(
            Place::Flow {
                kind:
                    SymbolKind::Function
                    | SymbolKind::Label
                    | SymbolKind::Alternator
                    | SymbolKind::Choice,
                ..
            }
            | Place::Declarations { .. }
            | Place::Block { .. },
        )
        | None => [None, None],
    }
}

/// How many scopes the statement `chunk` has open before its instruction `instruction`, of those its own code opens.
pub(super) fn opened_before(chunk: &Chunk, instruction: u32) -> usize {
    let code = chunk.code().get(..instruction as usize);
    let code = code.unwrap_or(chunk.code());
    let count = |of: Instruction| code.iter().filter(|held| **held == of).count();
    count(Instruction::BeginScope).saturating_sub(count(Instruction::EndScope))
}

/// How many scopes the statement at `position` has open there, of those its own code opens.
pub(crate) fn opened_at(program: &Program, position: Position) -> usize {
    let chunks = program.sequence(position.sequence()).map(Sequence::chunks);
    let chunk = chunks.and_then(|chunks| chunks.get(position.entry()));
    chunk.map_or(0, |chunk| opened_before(chunk, position.instruction()))
}

/// How many scopes a frame has open that stands at `position` inside `blocks`, the blocks around that place, whose flow gives it `of_flows`: its own, those, those that the statement of each block opens around the block's body, and those that the statement it stands in opened before the position.
pub(super) fn depth_at(
    program: &Program,
    position: Position,
    blocks: &[BlockEntry],
    of_flows: usize,
) -> usize {
    let around = blocks.iter().map(|entered| scopes_in(program, *entered));
    let around = around.fold(of_flows.saturating_add(1), usize::saturating_add);
    around.saturating_add(opened_at(program, position))
}

/// How many scopes the statement that entered a block has open around the block's body.
pub(super) fn scopes_in(program: &Program, entered: BlockEntry) -> usize {
    row_of(program, entered).map_or(0, |row| row.scopes as usize)
}

impl Story {
    /// Moves the newest frame to `position`, and makes its blocks and its scopes what the position says. Of the scopes it has open, its own stays, and so do the first `flows` of those for the scene and the branch. Where those are all that the position's flow has, the scopes of the blocks that stand around both places stay as well.
    ///
    /// # Errors
    ///
    /// [`VmAbort::Unlinked`] when the program holds no such place, and a stack overflow when the call stack would hold more scopes than it can.
    pub(super) fn land(&mut self, position: Position, flows: usize) -> Result<(), Fault> {
        let program = &self.program;
        let sequence = position.sequence();
        if program.sequence(sequence).is_none() {
            return Err(VmAbort::Unlinked.into());
        }
        let blocks = blocks_around(program, sequence);
        let of_flows = scopes_of_flows(program, sequence).iter().flatten().count();
        let mut kept = flows.saturating_add(1);
        if flows == of_flows {
            let held = self.frames.blocks().iter();
            let shared = blocks.iter().zip(held).take_while(|(to, from)| to == from);
            kept = shared.fold(kept, |kept, (block, _)| {
                kept.saturating_add(scopes_in(program, *block))
            });
        }
        let depth = depth_at(program, position, &blocks, of_flows);
        self.frames.keep_scopes(kept);
        while self.frames.open_scopes() < depth {
            if !self.frames.begin_scope(self.most(MOST_SCOPES)) {
                return Err(Raised::StackOverflow.into());
            }
        }
        self.frames.set_blocks(&blocks);
        self.position = Some(position);
        Ok(())
    }

    /// How many of the scopes for a scene and a branch the newest frame keeps where it goes from where the story stands to `target`, a place of the symbol kind `kind`. A place in the same scene or branch that is not its top keeps all of them. Another place in the scene the story is in, a branch by its name or a label among them, keeps the scene's, except for a forked thread. Any other place keeps none.
    pub(super) fn kept_flows(&self, target: Position, kind: SymbolKind, forked: Forked) -> usize {
        let Some(at) = self.position else {
            return 0;
        };
        let program = &self.program;
        let flow = flow_around(program, target.sequence()).map(Sequence::id);
        let from = flow_around(program, at.sequence()).map(Sequence::id);
        let by_name = matches!(kind, SymbolKind::Scene | SymbolKind::Branch);
        let scopes = scopes_of_flows(program, target.sequence());
        if !by_name && flow.is_some() && flow == from {
            return scopes.iter().flatten().count();
        }
        usize::from(forked == Forked::No && self.stays_in_scene(target, kind))
    }

    /// Whether `target`, a place of the symbol kind `kind`, is in the scene that the story stands in, and is not that scene itself, which going to it enters anew.
    pub(super) fn stays_in_scene(&self, target: Position, kind: SymbolKind) -> bool {
        let program = &self.program;
        let place = flow_around(program, target.sequence()).map(Sequence::place);
        let scene = match place {
            Some(Place::Flow {
                symbol,
                kind: SymbolKind::Branch,
                ..
            }) => program
                .definition(symbol)
                .and_then(|definition| definition.parent),
            Some(Place::Flow {
                symbol,
                kind: SymbolKind::Scene,
                ..
            }) if kind != SymbolKind::Scene => Some(symbol),
            Some(Place::Flow { .. } | Place::Declarations { .. } | Place::Block { .. }) | None => {
                None
            }
        };
        let at = self.position.map(Position::sequence);
        let at = at.and_then(|at| scopes_of_flows(program, at)[0]);
        scene.is_some() && scene == at
    }

    /// The symbol of the label that stands at `position`, whose statement is that label alone: one instruction that counts the symbol the statement exports. `None` for any other statement.
    pub(super) fn label_at(&self, position: Position) -> Option<SymbolId> {
        let chunk = self.chunk(position.sequence(), position.entry())?;
        match (chunk.code(), chunk.exports()) {
            ([Instruction::Visit(counted)], [export]) if *counted == export.symbol => {
                Some(*counted)
            }
            _ => None,
        }
    }
}
