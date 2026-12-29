//! Call frames, and the local variables, scopes and blocks each one holds.
//!
//! A [`Frames`] is the call stack of a story. The frame at its bottom is the one the story's flow runs in, and each call of a function of the script pushes one above it, which the function's return pops. Every frame's locals stand in one list, its scopes in another and the blocks it is inside in a third, and a frame knows where its own begin in each, so a call and a scope allocate nothing of their own and a return gives everything a frame held back at once.
//!
//! A local is its name and its value, and a name is read by looking from the newest local back to the first of the frame, so a local declared in an inner scope hides one of the same name outside it. A local that a closure captured, or that names a variable passed by reference, holds a reference to the variable's cell in place of a value, and whoever reads or writes the local reads or writes the cell.

use alloc::vec::Vec;

use spark_program::SequenceId;

use super::flow::Position;
use crate::heap::{Marker, StringId, Trace};
use crate::value::Value;

/// The most frames a call stack holds, which is the most calls Luau lets a script be inside at once.
pub(crate) const MOST_FRAMES: usize = 20_000;

/// The most scopes a call stack holds open at once.
pub(crate) const MOST_SCOPES: usize = 1_000_000;

/// One local variable: its name, and its value or the reference to its cell.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LocalSlot {
    /// The variable's name.
    pub(crate) name: StringId,
    /// What the variable holds.
    pub(crate) value: Value,
}

/// A block a frame is inside: the statement whose code entered it, and which of the statement's blocks it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct BlockEntry {
    /// The sequence that holds the statement.
    pub(crate) sequence: SequenceId,
    /// The statement's place in that sequence.
    pub(crate) entry: usize,
    /// The block's index among the statement's blocks.
    pub(crate) block: u32,
}

/// What a frame runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FrameKind {
    /// The story's flow, at the bottom of the call stack.
    Flow,
    /// A function of the script, which returns to where it was called.
    Function,
}

/// One call: where it returns to, and where its own locals, scopes, blocks and values begin.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Frame {
    /// What the frame runs.
    pub(crate) kind: FrameKind,
    /// Where the story goes on when the frame returns, or `None` where it then stands nowhere.
    pub(crate) return_to: Option<Position>,
    /// How many values the stack held below the frame's own.
    pub(crate) stack: usize,
    locals: usize,
    scopes: usize,
    blocks: usize,
}

/// The call stack of a story.
#[derive(Clone, Debug)]
pub(crate) struct Frames {
    frames: Vec<Frame>,
    locals: Vec<LocalSlot>,
    scopes: Vec<usize>,
    blocks: Vec<BlockEntry>,
}

impl Default for Frames {
    fn default() -> Self {
        let mut frames = Self {
            frames: Vec::new(),
            locals: Vec::new(),
            scopes: Vec::new(),
            blocks: Vec::new(),
        };
        frames.reset();
        frames
    }
}

impl Frames {
    /// Drops every frame, and leaves the one the story's flow runs in, with no local, one scope and no block.
    pub(crate) fn reset(&mut self) {
        self.frames.clear();
        self.locals.clear();
        self.scopes.clear();
        self.blocks.clear();
        self.push(FrameKind::Flow, None, 0);
    }

    /// How many frames the call stack holds.
    pub(crate) const fn depth(&self) -> usize {
        self.frames.len()
    }

    /// The newest frame.
    pub(crate) fn top(&self) -> Option<&Frame> {
        self.frames.last()
    }

    /// How many values the stack held below the newest frame's own, which is as far down the stack as the code that frame runs reaches.
    pub(crate) fn bottom(&self) -> usize {
        self.frames.last().map_or(0, |frame| frame.stack)
    }

    /// Pushes a frame of `kind` that returns to `return_to`, above a stack of `stack` values. The frame has one scope, which is its own for as long as it lives.
    pub(crate) fn push(&mut self, kind: FrameKind, return_to: Option<Position>, stack: usize) {
        self.frames.push(Frame {
            kind,
            return_to,
            stack,
            locals: self.locals.len(),
            scopes: self.scopes.len(),
            blocks: self.blocks.len(),
        });
        self.scopes.push(self.locals.len());
    }

    /// Pops the newest frame with its locals, scopes and blocks, and gives it back. The frame the flow runs in stays, and popping it gives `None`.
    pub(crate) fn pop(&mut self) -> Option<Frame> {
        if self.frames.len() <= 1 {
            return None;
        }
        let frame = self.frames.pop()?;
        self.locals.truncate(frame.locals);
        self.scopes.truncate(frame.scopes);
        self.blocks.truncate(frame.blocks);
        Some(frame)
    }

    /// Pops frames until `depth` are left, and gives back the last one popped: the frame that was called from the frame now on top.
    pub(crate) fn unwind(&mut self, depth: usize) -> Option<Frame> {
        let mut last = None;
        while self.frames.len() > depth.max(1) {
            last = self.pop();
        }
        last
    }

    /// Opens a scope in the newest frame. `false` when the call stack holds as many scopes as it can.
    pub(crate) fn begin_scope(&mut self) -> bool {
        if self.scopes.len() >= MOST_SCOPES {
            return false;
        }
        self.scopes.push(self.locals.len());
        true
    }

    /// Closes the innermost scope of the newest frame, and drops the locals declared in it. A frame's own scope stays: closing it does nothing.
    pub(crate) fn end_scope(&mut self) {
        let own = self.top().map_or(0, |frame| frame.scopes);
        if self.scopes.len() > own.saturating_add(1)
            && let Some(base) = self.scopes.pop()
        {
            self.locals.truncate(base);
        }
    }

    /// Closes every scope of the newest frame but its own.
    pub(crate) fn end_scopes(&mut self) {
        let own = self.top().map_or(0, |frame| frame.scopes);
        if let Some(base) = self.scopes.get(own.saturating_add(1)).copied() {
            self.locals.truncate(base);
            self.scopes.truncate(own.saturating_add(1));
        }
    }

    /// The local of the newest frame that the name `name` reads: the newest one declared under it.
    pub(crate) fn local(&self, name: StringId) -> Option<LocalSlot> {
        let from = self.top().map_or(0, |frame| frame.locals);
        let locals = self.locals.get(from..).unwrap_or_default();
        locals
            .iter()
            .rev()
            .find(|local| local.name == name)
            .copied()
    }

    /// Writes `value` to the local of the newest frame that `name` reads. `false` when the frame has no local of the name.
    pub(crate) fn set_local(&mut self, name: StringId, value: Value) -> bool {
        let from = self.top().map_or(0, |frame| frame.locals);
        let locals = self.locals.get_mut(from..).unwrap_or_default();
        let found = locals.iter_mut().rev().find(|local| local.name == name);
        found.is_some_and(|local| {
            local.value = value;
            true
        })
    }

    /// Declares the local `name` in the innermost scope of the newest frame, holding `value`. A local the scope already holds under the name is given the value in place.
    pub(crate) fn declare(&mut self, name: StringId, value: Value) {
        let from = self.scopes.last().copied().unwrap_or(0);
        let scope = self.locals.get_mut(from..).unwrap_or_default();
        match scope.iter_mut().rev().find(|local| local.name == name) {
            Some(local) => local.value = value,
            None => self.locals.push(LocalSlot { name, value }),
        }
    }

    /// Notes that the newest frame entered `block`.
    pub(crate) fn enter_block(&mut self, block: BlockEntry) {
        self.blocks.push(block);
    }

    /// Takes the innermost block the newest frame is inside off its blocks, or gives `None` when it is inside none.
    pub(crate) fn leave_block(&mut self) -> Option<BlockEntry> {
        let own = self.top().map_or(0, |frame| frame.blocks);
        if self.blocks.len() > own {
            self.blocks.pop()
        } else {
            None
        }
    }
}

impl Trace for Frames {
    fn trace(&self, marker: &mut Marker<'_>) {
        for local in &self.locals {
            marker.string(local.name);
            marker.value(local.value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{BlockEntry, FrameKind, Frames};
    use crate::heap::{Heap, StringId};
    use crate::value::Value;

    fn names(heap: &mut Heap) -> [StringId; 2] {
        [heap.intern(b"x"), heap.intern(b"y")]
    }

    fn held(frames: &Frames, name: StringId) -> Option<Value> {
        frames.local(name).map(|local| local.value)
    }

    #[test]
    fn a_name_reads_the_newest_local_declared_under_it_and_a_scope_s_end_drops_its_locals() {
        let mut heap = Heap::new();
        let [x, y] = names(&mut heap);
        let mut frames = Frames::default();

        frames.declare(x, Value::Number(1.0));
        assert!(frames.begin_scope());
        frames.declare(x, Value::Number(2.0));
        frames.declare(y, Value::Bool(true));
        assert_eq!(held(&frames, x), Some(Value::Number(2.0)));

        frames.end_scope();
        assert_eq!(held(&frames, x), Some(Value::Number(1.0)));
        assert_eq!(held(&frames, y), None);
    }

    #[test]
    fn a_local_declared_again_in_its_scope_is_one_local() {
        let mut heap = Heap::new();
        let [x, _] = names(&mut heap);
        let mut frames = Frames::default();

        frames.declare(x, Value::Number(1.0));
        frames.declare(x, Value::Number(2.0));
        frames.end_scope();

        assert_eq!(held(&frames, x), Some(Value::Number(2.0)));
        assert!(frames.set_local(x, Value::Nil));
        assert_eq!(held(&frames, x), Some(Value::Nil));
    }

    #[test]
    fn a_frame_reads_its_own_locals_and_gives_them_back_when_it_returns() {
        let mut heap = Heap::new();
        let [x, y] = names(&mut heap);
        let mut frames = Frames::default();
        frames.declare(x, Value::Number(1.0));

        frames.push(FrameKind::Function, None, 3);
        frames.declare(y, Value::Number(2.0));
        assert_eq!(held(&frames, x), None);
        assert!(!frames.set_local(x, Value::Nil));
        assert_eq!(frames.depth(), 2);

        let returned = frames.pop().unwrap();
        assert_eq!((returned.kind, returned.stack), (FrameKind::Function, 3));
        assert_eq!(held(&frames, x), Some(Value::Number(1.0)));
        assert_eq!(held(&frames, y), None);
        assert_eq!(frames.pop(), None);
    }

    #[test]
    fn a_frame_leaves_only_the_blocks_it_entered() {
        let mut frames = Frames::default();
        let sequence = spark_corpus::program(
            "smoke",
            "scenes-without-explicit-done-auto-terminate-cleanly",
        )
        .ok()
        .and_then(|bytes| spark_program::Program::from_bytes(&bytes).ok())
        .and_then(|program| program.beginning())
        .unwrap();
        let block = BlockEntry {
            sequence,
            entry: 0,
            block: 0,
        };
        frames.enter_block(block);
        frames.push(FrameKind::Function, None, 0);

        assert_eq!(frames.leave_block(), None);
        frames.pop();
        assert_eq!(frames.leave_block(), Some(block));
        assert_eq!(frames.leave_block(), None);
    }

    #[test]
    fn unwinding_gives_back_the_frame_called_from_the_one_left_on_top() {
        let mut frames = Frames::default();
        frames.push(FrameKind::Function, None, 1);
        frames.push(FrameKind::Function, None, 2);
        frames.push(FrameKind::Function, None, 3);

        let last = frames.unwind(2).unwrap();

        assert_eq!((frames.depth(), last.stack), (2, 2));
        assert_eq!(frames.unwind(2), None);
    }

    #[test]
    fn the_flow_s_frame_keeps_its_own_scope() {
        let mut heap = Heap::new();
        let [x, _] = names(&mut heap);
        let mut frames = Frames::default();
        let [x, y] = [x, heap.intern(b"y")];
        frames.declare(x, Value::Bool(true));

        frames.end_scope();
        frames.end_scopes();
        assert_eq!(held(&frames, x), Some(Value::Bool(true)));

        frames.begin_scope();
        frames.begin_scope();
        frames.declare(y, Value::Bool(false));
        frames.end_scopes();

        assert_eq!(held(&frames, x), Some(Value::Bool(true)));
        assert_eq!(held(&frames, y), None);
    }
}
