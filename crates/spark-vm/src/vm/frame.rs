//! Call frames, and the local variables, scopes and blocks each one holds.
//!
//! A [`Frames`] is the call stack of one thread of a story. The frame at its bottom is the one the thread's flow runs in, and each call of a function of the script and each tunnel pushes one above it, which the function's or the tunnel's return pops. The bottom frame stays for as long as the thread lives, and no other frame is the flow's. Every frame's locals stand in one list, its scopes in another and the blocks it is inside in a third, and a frame knows where its own begin in each, so a call and a scope allocate nothing of their own and a return gives everything a frame held back at once.
//!
//! A frame's scopes stand in the order they were opened. The first is the frame's own. In a frame that runs a scene, or a branch of one, the scene's scope is the second and the branch's the third, and the scopes of the blocks the frame is inside follow them (`super::land` says how many a position has).
//!
//! A local is the declaration of a name: the name, which of the name's declarations in its frame it is, and its value. The compiler numbers the declarations of one name that a frame can hold at once, and the name an instruction reads or writes by says which of them it may mean ([`Mark`]). A name is read by asking each scope of the frame, the innermost first, for the declarations it may mean, so a local declared in an inner scope hides one outside it. A local that a closure captured, or that names a variable passed by reference, holds a reference to the variable's cell in place of a value, and whoever reads or writes the local reads or writes the cell. A local that is the captured variable itself is told from one that names another's, because a thread that forks gives its copy variables of its own and shares every other.

use alloc::collections::BTreeMap;
use alloc::vec::Vec;
use core::ops::Range;

use spark_program::{Address, SequenceId, SymbolId};

use super::flow::Position;
use super::place::Mark;
use crate::heap::{CellId, ClosureId, Digest, Digester, Marker, StringId, Trace};
use crate::value::{SymbolRef, Value};

/// The most frames a call stack holds, which is the most calls Luau lets a script be inside at once.
pub(crate) const MOST_FRAMES: usize = 20_000;

/// How many scopes a call stack holds at the most when a frame opens one more. The scope each frame has of its own comes with the frame.
pub(crate) const MOST_SCOPES: usize = 1_000_000;

/// Whether a local is a variable that a closure captured, which lives in a cell.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Captured {
    /// It is none: it holds its value, or refers to a variable that is declared elsewhere.
    No,
    /// It is one, and a closure or a tunnel may refer to its cell.
    Yes,
    /// It is a fork's copy of one. A closure made before the fork refers to the cell of the thread that waits, and none was given the copy's yet.
    Copied,
}

/// One local variable: the declaration it is, and its value or the reference to its cell.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LocalSlot {
    /// The variable's name, without the number of its declaration.
    pub(crate) name: StringId,
    /// Which declaration of the name it is among those its frame can hold at once: 0 for the one written with no number.
    pub(crate) number: u32,
    /// What the variable holds.
    pub(crate) value: Value,
    /// Whether the variable lives in a cell, which is then what `value` refers to.
    pub(crate) captured: Captured,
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
    /// The thread's flow, at the bottom of the call stack.
    Flow,
    /// A flow that a tunnel entered, which returns to where the tunnel was entered.
    Tunnel,
    /// A scene that a caller outside the VM called, which returns when its content ends.
    Scene,
    /// A function of the script, which returns to where it was called.
    Function,
}

/// What becomes of what a frame returns.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Answer {
    /// The code beneath the frame waits for it on the stack.
    Awaited,
    /// It is dropped, with everything else that code had on the stack, because the code goes on after the statement that made the call.
    Dropped,
}

/// One call: where it returns to, and where its own locals, scopes, blocks and values begin.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Frame {
    /// What the frame runs.
    pub(crate) kind: FrameKind,
    /// The function, the scene or the label that the frame was entered at, or `None` for the thread's flow and for a declaration.
    pub(crate) symbol: Option<SymbolId>,
    /// The closure that was called to push the frame, or `None` where none was.
    pub(crate) closure: Option<ClosureId>,
    /// Where the story goes on when the frame returns, or `None` where it then stands nowhere.
    pub(crate) return_to: Option<Position>,
    /// How many values the stack held below the frame's own.
    pub(crate) stack: usize,
    /// Where in the line a function began to write, until it shows something. `None` from then on, and for a frame whose line ends are the line's own.
    pub(crate) output: Option<usize>,
    /// The instruction that pushed the frame, which is what the code beneath it is executing. `None` where no instruction did.
    pub(crate) called_at: Option<Address>,
    /// What becomes of what it returns.
    pub(crate) answer: Answer,
    locals: usize,
    scopes: usize,
    blocks: usize,
}

impl Frame {
    /// The call of the kind `kind` that was entered at `symbol` and returns to `return_to`, off any call stack, above a stack of `stack` values. A function that has shown nothing began to write at `output`, and `called_at` is the instruction that made the call.
    pub(crate) const fn new(
        kind: FrameKind,
        symbol: Option<SymbolId>,
        return_to: Option<Position>,
        stack: usize,
        output: Option<usize>,
        called_at: Option<Address>,
    ) -> Self {
        Self {
            kind,
            symbol,
            closure: None,
            return_to,
            stack,
            output,
            called_at,
            answer: Answer::Awaited,
            locals: 0,
            scopes: 0,
            blocks: 0,
        }
    }
}

/// One frame with everything it holds, off its call stack.
#[derive(Clone, Debug)]
pub(crate) struct FrameParts {
    /// The call.
    pub(crate) frame: Frame,
    /// The locals of each of its scopes, the frame's own scope first.
    pub(crate) scopes: Vec<Vec<LocalSlot>>,
    /// The blocks it is inside, the outermost first.
    pub(crate) blocks: Vec<BlockEntry>,
}

/// The call stack of one thread of a story.
#[derive(Clone, Debug)]
pub(crate) struct Frames {
    frames: Vec<Frame>,
    locals: Vec<LocalSlot>,
    scopes: Vec<usize>,
    blocks: Vec<BlockEntry>,
}

impl Digest for Frames {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        to.list(self.frames.iter(), |to, frame| {
            let Frame {
                kind,
                symbol,
                return_to,
                stack,
                output,
                called_at,
                closure,
                answer,
                locals,
                scopes,
                blocks,
            } = *frame;
            to.number(kind as u64);
            to.option(symbol, |to, symbol| to.number(u64::from(symbol.get())));
            to.option(return_to, |to, position| position.digest(to));
            to.option(output, Digester::count);
            to.option(called_at, Digester::address);
            to.flag(answer == Answer::Dropped);
            to.option(closure, |to, closure| to.value(Value::Closure(closure)));
            for count in [stack, locals, scopes, blocks] {
                to.count(count);
            }
        });
        to.list(self.locals.iter(), |to, local| {
            let LocalSlot {
                name,
                number,
                value,
                captured,
            } = *local;
            to.string(name);
            to.number(u64::from(number));
            to.flag(captured == Captured::Copied);
            to.variable(value, captured != Captured::No);
        });
        to.list(self.scopes.iter(), |to, scope| to.count(*scope));
        to.list(self.blocks.iter(), |to, entered| {
            to.number(u64::from(entered.sequence.get()));
            to.count(entered.entry);
            to.number(u64::from(entered.block));
        });
    }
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

impl LocalSlot {
    /// A variable that nothing captured: the declaration `number` of `name`, which holds `value`.
    pub(crate) const fn new(name: StringId, number: u32, value: Value) -> Self {
        Self {
            name,
            number,
            value,
            captured: Captured::No,
        }
    }

    /// The cell the variable lives in, where a closure captured it.
    pub(crate) fn captured(&self) -> Option<CellId> {
        match (self.captured, self.value) {
            (Captured::Yes | Captured::Copied, Value::VarPtr(cell)) => Some(cell),
            _ => None,
        }
    }
}

impl Frames {
    /// Drops every frame, and leaves the one the story's flow runs in, with no local, one scope and no block.
    pub(crate) fn reset(&mut self) {
        self.frames.clear();
        self.locals.clear();
        self.scopes.clear();
        self.blocks.clear();
        self.push(FrameKind::Flow, None, None, 0, None, None);
    }

    /// How many bytes the call stack holds.
    pub(crate) fn bytes(&self) -> usize {
        size_of_val(&*self.frames)
            + size_of_val(&*self.locals)
            + size_of_val(&*self.scopes)
            + size_of_val(&*self.blocks)
    }

    /// Gives each symbol that a local names the number that `renumber` gives for it.
    pub(crate) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for local in &mut self.locals {
            local.value = local.value.renumbered(renumber);
        }
    }

    /// Every frame, the oldest first.
    pub(crate) fn list(&self) -> &[Frame] {
        &self.frames
    }

    /// The locals that the scope `scope` of the frame at `place` among them holds, where 0 is the frame's own scope. It is empty where the frame has no such scope.
    pub(crate) fn locals_in(&self, place: usize, scope: usize) -> &[LocalSlot] {
        let range = self.range_in(place, scope);
        self.locals.get(range).unwrap_or_default()
    }

    /// The places, among the call stack's locals, of those that [`Frames::locals_in`] gives.
    pub(crate) fn range_in(&self, place: usize, scope: usize) -> Range<usize> {
        let at = self.scopes_of(place).nth(scope);
        at.map_or(0..0, |at| self.places_at(at))
    }

    /// How many scopes the frame at `place` among them has open.
    pub(crate) fn scopes_in(&self, place: usize) -> usize {
        self.scopes_of(place).len()
    }

    /// The places in the list of scopes of those that the frame at `place` among them has, its own first.
    fn scopes_of(&self, place: usize) -> Range<usize> {
        let first = |place: usize| self.frames.get(place).map(|frame| frame.scopes);
        let above = first(place.saturating_add(1)).unwrap_or(self.scopes.len());
        first(place).map_or(0..0, |own| own..above)
    }

    /// The places, among the call stack's locals, of those that the scope at `at` in the list of scopes holds.
    fn places_at(&self, at: usize) -> Range<usize> {
        let end = self.scopes.get(at.saturating_add(1)).copied();
        let end = end.unwrap_or(self.locals.len());
        self.scopes.get(at).map_or(0..0, |start| *start..end)
    }

    /// The place, among the call stack's locals, of the local `name` of the frame at `frame` among them that hides every other of the name: the newest declaration in the innermost scope that holds one.
    pub(crate) fn newest(&self, frame: usize, name: StringId) -> Option<usize> {
        let mut scopes = self.scopes_of(frame).rev();
        scopes.find_map(|scope| self.newest_of(self.places_at(scope), name))
    }

    /// The place, among the call stack's locals, of the newest declaration of the name of the local at `place` in the scope that holds it.
    pub(crate) fn newest_beside(&self, place: usize) -> Option<usize> {
        let name = self.at(place)?.name;
        let scopes = self.scopes.partition_point(|start| *start <= place);
        let places = self.places_at(scopes.checked_sub(1)?);
        self.newest_of(places, name)
    }

    /// The place, among the call stack's locals, of the newest declaration of `name` among those at `places`.
    fn newest_of(&self, places: Range<usize>, name: StringId) -> Option<usize> {
        let named = places.filter_map(|place| Some((self.at(place)?, place)));
        let named = named.filter(|(local, _)| local.name == name);
        let newest = named.max_by_key(|(local, _)| local.number);
        newest.map(|(_, place)| place)
    }

    /// The place, among the call stack's locals, of the newest declaration of each name that the frame at `frame` among them holds, in the innermost scope that holds one. The innermost scope's come first, and each scope's in the order in which the names were first declared in it.
    pub(crate) fn unhidden(&self, frame: usize) -> Vec<usize> {
        let mut unhidden: Vec<(u32, usize)> = Vec::new();
        let mut listed: BTreeMap<StringId, usize> = BTreeMap::new();
        for scope in self.scopes_of(frame).rev() {
            let outer = unhidden.len();
            for place in self.places_at(scope) {
                let Some(local) = self.at(place) else {
                    continue;
                };
                let at = *listed.entry(local.name).or_insert(unhidden.len());
                match unhidden.get_mut(at) {
                    Some(held) if at >= outer && held.0 < local.number => {
                        *held = (local.number, place);
                    }
                    Some(_) => {}
                    None => unhidden.push((local.number, place)),
                }
            }
        }
        unhidden.into_iter().map(|(_, place)| place).collect()
    }

    /// Takes the call stack apart into its frames, the oldest first.
    pub(crate) fn into_parts(mut self) -> Vec<FrameParts> {
        let mut parts = Vec::with_capacity(self.frames.len());
        while let Some(frame) = self.frames.pop() {
            let from = |start: usize, length: usize| start.min(length);
            let bases = self.scopes.split_off(from(frame.scopes, self.scopes.len()));
            let mut scopes = Vec::with_capacity(bases.len());
            for base in bases.into_iter().rev() {
                scopes.push(self.locals.split_off(from(base, self.locals.len())));
            }
            scopes.reverse();
            let blocks = self.blocks.split_off(from(frame.blocks, self.blocks.len()));
            parts.push(FrameParts {
                frame,
                scopes,
                blocks,
            });
        }
        parts.reverse();
        parts
    }

    /// The call stack of the frames `parts`, the oldest first.
    pub(crate) fn of_parts(parts: Vec<FrameParts>) -> Self {
        let mut frames = Self {
            frames: Vec::with_capacity(parts.len()),
            locals: Vec::new(),
            scopes: Vec::new(),
            blocks: Vec::new(),
        };
        for part in parts {
            frames.frames.push(Frame {
                locals: frames.locals.len(),
                scopes: frames.scopes.len(),
                blocks: frames.blocks.len(),
                ..part.frame
            });
            for scope in part.scopes {
                frames.scopes.push(frames.locals.len());
                frames.locals.extend(scope);
            }
            frames.blocks.extend(part.blocks);
        }
        frames
    }

    /// How many frames the call stack holds.
    pub(crate) const fn depth(&self) -> usize {
        self.frames.len()
    }

    /// The instruction that pushed the frame numbered `depth`, counted from 1 at the bottom of the call stack.
    pub(crate) fn called_at(&self, depth: usize) -> Option<Address> {
        self.numbered(depth)?.called_at
    }

    /// How many scopes the call stack holds, those of every frame.
    pub(crate) const fn scopes(&self) -> usize {
        self.scopes.len()
    }

    /// The newest frame.
    pub(crate) fn top(&self) -> Option<&Frame> {
        self.frames.last()
    }

    /// How many values the stack held below the newest frame's own, which is as far down the stack as the code that frame runs reaches.
    pub(crate) fn bottom(&self) -> usize {
        self.frames.last().map_or(0, |frame| frame.stack)
    }

    /// Where in the line the function that the newest frame runs began to write, or `None` once it has shown something and where the frame's line ends are the line's own.
    pub(crate) fn output_start(&self) -> Option<usize> {
        self.top()?.output
    }

    /// Notes that the running function shows something, and with it each function that is waiting for it to return: none of them drops a line end from then on.
    pub(crate) fn mark_shown(&mut self) {
        for frame in self.frames.iter_mut().rev() {
            if frame.output.take().is_none() {
                break;
            }
        }
    }

    /// Where each function that has shown nothing yet began to write, from the running one down to the first that has, for [`Frames::unshow`].
    pub(crate) fn output_starts(&self) -> Vec<usize> {
        let starts = self.frames.iter().rev().map(|frame| frame.output);
        starts.map_while(|start| start).collect()
    }

    /// Has each of the functions that `starts` was taken of show nothing yet, as [`Frames::output_starts`] found them.
    pub(crate) fn unshow(&mut self, starts: Vec<usize>) {
        for (frame, start) in self.frames.iter_mut().rev().zip(starts) {
            frame.output = Some(start);
        }
    }

    /// Notes that the first `cut` pieces of the line are the line's before, so that a function which began to write after them did so that much nearer to the start of the line.
    pub(crate) fn move_output(&mut self, cut: usize) {
        for frame in &mut self.frames {
            frame.output = frame.output.map(|start| start.saturating_sub(cut));
        }
    }

    /// Notes that `count` pieces were taken off the line from the place `from` on, so that a function which began to write after them did so that much nearer to the start of the line.
    pub(crate) fn drop_output(&mut self, from: usize, count: usize) {
        for frame in &mut self.frames {
            let moved = |start: usize| start.min(start.saturating_sub(count).max(from));
            frame.output = frame.output.map(moved);
        }
    }

    /// Pushes a frame of `kind`, entered at `symbol`, that returns to `return_to`, above a stack of `stack` values, and that began to write at `output` where it is a function whose output the line trims. `called_at` is the instruction that pushes it. The frame has one scope, which is its own for as long as it lives.
    pub(crate) fn push(
        &mut self,
        kind: FrameKind,
        symbol: Option<SymbolId>,
        return_to: Option<Position>,
        stack: usize,
        output: Option<usize>,
        called_at: Option<Address>,
    ) {
        self.frames.push(Frame {
            kind,
            symbol,
            closure: None,
            return_to,
            stack,
            output,
            called_at,
            answer: Answer::Awaited,
            locals: self.locals.len(),
            scopes: self.scopes.len(),
            blocks: self.blocks.len(),
        });
        self.scopes.push(self.locals.len());
    }

    /// Notes that the newest frame runs `closure`.
    pub(crate) fn note_closure(&mut self, closure: Option<ClosureId>) {
        if let Some(frame) = self.frames.last_mut() {
            frame.closure = closure;
        }
    }

    /// The frame numbered `depth`, counted from 1 at the bottom of the call stack.
    pub(crate) fn numbered(&self, depth: usize) -> Option<&Frame> {
        self.frames.get(depth.checked_sub(1)?)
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

    /// Opens a scope in the newest frame. `false` when the call stack holds `most` scopes, which is as many as it can.
    pub(crate) fn begin_scope(&mut self, most: usize) -> bool {
        if self.scopes.len() >= most {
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

    /// How many scopes of the newest frame are open, its own included.
    pub(crate) fn open_scopes(&self) -> usize {
        let own = self.top().map_or(0, |frame| frame.scopes);
        self.scopes.len().saturating_sub(own)
    }

    /// Closes every scope of the newest frame past its first `count`, and drops the locals declared in them. The frame's own scope stays, whatever `count` is.
    pub(crate) fn keep_scopes(&mut self, count: usize) {
        let own = self.top().map_or(0, |frame| frame.scopes);
        let kept = own.saturating_add(count.max(1));
        if let Some(base) = self.scopes.get(kept).copied() {
            self.locals.truncate(base);
            self.scopes.truncate(kept);
        }
    }

    /// The places, among the call stack's locals, of those that the scope `scope` of the newest frame holds, where 0 is the frame's own scope. It is empty where the frame has no such scope.
    pub(crate) fn places_in(&self, scope: usize) -> Range<usize> {
        let own = self.top().map_or(0, |frame| frame.scopes);
        self.places_at(own.saturating_add(scope))
    }

    /// The place, among the call stack's locals, of the local of the newest frame that the name `name` means where its mark is `mark`. Each scope of the frame is asked in turn, the innermost first, for the declarations the mark lists, in the mark's order, and the first one a scope holds answers. `None` where the frame holds none of them.
    pub(crate) fn find(&self, name: StringId, mark: &Mark) -> Option<usize> {
        let frame = self.top()?;
        let starts = self.scopes.get(frame.scopes..).unwrap_or_default();
        let mut end = self.locals.len();
        for start in starts.iter().rev() {
            let scope = self.locals.get(*start..end).unwrap_or_default();
            if let Some(found) = meant(scope, name, mark) {
                return Some(start.saturating_add(found));
            }
            end = *start;
        }
        None
    }

    /// Whether a local of the newest frame holds `value` itself, as the local that a variadic function's `...` reads holds the multiple value of the function's extra arguments.
    pub(crate) fn holds(&self, value: Value) -> bool {
        let from = self.top().map_or(0, |frame| frame.locals);
        let locals = self.locals.get(from..).unwrap_or_default();
        locals.iter().any(|local| local.value == value)
    }

    /// The local at `place` among the call stack's locals.
    pub(crate) fn at(&self, place: usize) -> Option<LocalSlot> {
        self.locals.get(place).copied()
    }

    /// Writes `value` to the local at `place` among the call stack's locals.
    pub(crate) fn set_at(&mut self, place: usize, value: Value) {
        if let Some(local) = self.locals.get_mut(place) {
            local.value = value;
        }
    }

    /// Moves the local at `place` among the call stack's locals to `cell`, which holds its value from then on. The local is a captured variable.
    pub(crate) fn capture(&mut self, place: usize, cell: CellId) {
        if let Some(local) = self.locals.get_mut(place) {
            local.value = Value::VarPtr(cell);
            local.captured = Captured::Yes;
        }
    }

    /// Gives the captured variable at `place` among the locals of a fork's call stack the cell `copy`, which nothing else refers to.
    pub(crate) fn copy_capture(&mut self, place: usize, copy: CellId) {
        if let Some(local) = self.locals.get_mut(place) {
            local.value = Value::VarPtr(copy);
            local.captured = Captured::Copied;
        }
    }

    /// Notes that the cell of the local at `place` among the call stack's locals was given out, so that something else may refer to it from now on.
    pub(crate) fn give_out(&mut self, place: usize) {
        if let Some(local) = self.locals.get_mut(place)
            && local.captured == Captured::Copied
        {
            local.captured = Captured::Yes;
        }
    }

    /// Whether anything but this call stack may refer to the cell of the captured variable at `place` among its locals.
    pub(crate) fn is_given_out(&self, place: usize) -> bool {
        let local = self.locals.get(place);
        local.is_some_and(|local| local.captured == Captured::Yes)
    }

    /// Makes the local at `place` among the call stack's locals the one that `of`, a call stack this one is a copy of, has there.
    pub(crate) fn take_back(&mut self, place: usize, of: &Self) {
        if let (Some(local), Some(taken)) = (self.locals.get_mut(place), of.locals.get(place)) {
            *local = *taken;
        }
    }

    /// The cell of the local at `place` among the call stack's locals, or `None` where the call stack holds no local there and where the local is no captured variable.
    pub(crate) fn captured(&self, place: usize) -> Option<CellId> {
        self.locals.get(place)?.captured()
    }

    /// The place among the call stack's locals, and the cell, of each local that is a captured variable.
    pub(crate) fn captures(&self) -> impl Iterator<Item = (usize, CellId)> {
        (0..self.locals.len()).filter_map(|place| Some((place, self.captured(place)?)))
    }

    /// Declares the declaration `number` of the local `name` in the innermost scope of the newest frame, holding `value`, where 0 is the declaration written with no number. A declaration the scope already holds is given the value in place, and is a variable of its own again where a closure had captured the one before it.
    pub(crate) fn declare(&mut self, name: StringId, number: u32, value: Value) {
        let from = self.scopes.last().copied().unwrap_or(0);
        let scope = self.locals.get_mut(from..).unwrap_or_default();
        let held = |local: &&mut LocalSlot| local.name == name && local.number == number;
        match scope.iter_mut().rev().find(held) {
            Some(local) => {
                local.value = value;
                local.captured = Captured::No;
            }
            None => self.locals.push(LocalSlot::new(name, number, value)),
        }
    }

    /// The blocks the newest frame is inside, the outermost first.
    pub(crate) fn blocks(&self) -> &[BlockEntry] {
        let own = self.top().map_or(0, |frame| frame.blocks);
        self.blocks.get(own..).unwrap_or_default()
    }

    /// Puts the newest frame inside `blocks`, the outermost first, and no other.
    pub(crate) fn set_blocks(&mut self, blocks: &[BlockEntry]) {
        let own = self.top().map_or(0, |frame| frame.blocks);
        self.blocks.truncate(own);
        self.blocks.extend_from_slice(blocks);
    }

    /// The position each frame returns to, the oldest first, for each that returns to one.
    pub(crate) fn returns(&self) -> impl Iterator<Item = Position> {
        self.frames.iter().filter_map(|frame| frame.return_to)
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

/// The place in `scope` of the declaration of `name` that `mark` means there, or `None` where the scope holds none the mark lists.
fn meant(scope: &[LocalSlot], name: StringId, mark: &Mark) -> Option<usize> {
    let numbered = |number: u32| {
        let held = |local: &LocalSlot| local.name == name && local.number == number;
        scope.iter().rposition(held)
    };
    match mark {
        Mark::Unmarked => numbered(0),
        Mark::Global => None,
        Mark::Deepest(deepest) => {
            let own =
                |(_, local): &(usize, &LocalSlot)| local.name == name && local.number <= *deepest;
            let newest = scope.iter().enumerate().filter(own);
            let newest = newest.max_by_key(|(_, local)| local.number);
            newest.map(|(place, _)| place)
        }
        Mark::Listed(numbers) => numbers.iter().find_map(|number| numbered(*number)),
    }
}

impl Trace for Frames {
    fn trace(&self, marker: &mut Marker<'_>) {
        for local in &self.locals {
            marker.string(local.name);
            marker.value(local.value);
        }
        for closure in self.frames.iter().filter_map(|frame| frame.closure) {
            marker.closure(closure);
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::boxed::Box;
    use alloc::vec::Vec;

    use super::{BlockEntry, FrameKind, Frames, MOST_SCOPES};
    use crate::heap::{Heap, StringId};
    use crate::value::Value;
    use crate::vm::place::Mark;

    fn names(heap: &mut Heap) -> [StringId; 2] {
        [heap.intern(b"x"), heap.intern(b"y")]
    }

    fn held(frames: &Frames, name: StringId) -> Option<Value> {
        let place = frames.find(name, &Mark::Unmarked)?;
        frames.at(place).map(|local| local.value)
    }

    fn set(frames: &mut Frames, name: StringId, value: Value) -> bool {
        let place = frames.find(name, &Mark::Unmarked);
        place.is_some_and(|place| {
            frames.set_at(place, value);
            true
        })
    }

    #[test]
    fn a_name_reads_the_newest_local_declared_under_it_and_a_scope_s_end_drops_its_locals() {
        let mut heap = Heap::new();
        let [x, y] = names(&mut heap);
        let mut frames = Frames::default();

        frames.declare(x, 0, Value::Number(1.0));
        assert!(frames.begin_scope(MOST_SCOPES));
        frames.declare(x, 0, Value::Number(2.0));
        frames.declare(y, 0, Value::Bool(true));
        assert_eq!(held(&frames, x), Some(Value::Number(2.0)));

        frames.end_scope();
        assert_eq!(held(&frames, x), Some(Value::Number(1.0)));
        assert_eq!(held(&frames, y), None);
    }

    #[test]
    fn a_value_is_held_by_the_newest_frame_where_one_of_that_frame_s_locals_holds_it() {
        let mut heap = Heap::new();
        let [x, y] = names(&mut heap);
        let mut frames = Frames::default();
        let extras = Value::Tuple(heap.new_tuple(Vec::new()));
        let returned = Value::Tuple(heap.new_tuple(Vec::new()));

        frames.declare(x, 0, extras);
        assert!(frames.begin_scope(MOST_SCOPES));
        frames.declare(y, 0, Value::Nil);
        assert!(frames.holds(extras));
        assert!(!frames.holds(returned), "another value that holds none");

        frames.push(FrameKind::Function, None, None, 0, None, None);
        assert!(!frames.holds(extras), "a local of the frame beneath");
        frames.declare(x, 0, returned);
        assert!(frames.holds(returned));

        frames.pop();
        assert!(frames.holds(extras) && !frames.holds(returned));
    }

    #[test]
    fn a_marked_name_reads_the_first_declaration_its_mark_lists_that_the_innermost_scope_holds() {
        let mut heap = Heap::new();
        let [x, y] = names(&mut heap);
        let mut frames = Frames::default();
        let number = |value: f64| Value::Number(value);
        let read = |frames: &Frames, mark: &Mark| {
            let place = frames.find(x, mark);
            place
                .and_then(|place| frames.at(place))
                .map(|local| local.value)
        };
        let listed = |numbers: &[u32]| Mark::Listed(Box::from(numbers));
        frames.declare(x, 0, number(10.0));
        frames.declare(x, 2, number(12.0));
        frames.declare(y, 1, number(99.0));

        assert_eq!(read(&frames, &Mark::Unmarked), Some(number(10.0)));
        assert_eq!(read(&frames, &Mark::Deepest(1)), Some(number(10.0)));
        assert_eq!(read(&frames, &Mark::Deepest(2)), Some(number(12.0)));
        assert_eq!(read(&frames, &Mark::Deepest(7)), Some(number(12.0)));
        assert_eq!(read(&frames, &listed(&[1])), None);
        assert_eq!(read(&frames, &listed(&[1, 0])), Some(number(10.0)));
        assert_eq!(read(&frames, &listed(&[2, 0])), Some(number(12.0)));
        assert_eq!(read(&frames, &Mark::Global), None);

        assert!(frames.begin_scope(MOST_SCOPES));
        frames.declare(x, 1, number(21.0));
        assert_eq!(read(&frames, &Mark::Deepest(2)), Some(number(21.0)));
        assert_eq!(read(&frames, &Mark::Deepest(1)), Some(number(21.0)));
        assert_eq!(read(&frames, &Mark::Unmarked), Some(number(10.0)));
        assert_eq!(read(&frames, &listed(&[2, 0])), Some(number(12.0)));

        let place = frames.find(x, &Mark::Deepest(2)).unwrap();
        frames.set_at(place, number(22.0));
        frames.declare(x, 1, number(23.0));
        assert_eq!(read(&frames, &listed(&[1])), Some(number(23.0)));
        frames.end_scope();
        assert_eq!(read(&frames, &Mark::Deepest(2)), Some(number(12.0)));

        frames.push(FrameKind::Function, None, None, 0, None, None);
        assert_eq!(read(&frames, &Mark::Deepest(2)), None);
    }

    #[test]
    fn a_local_declared_again_in_its_scope_is_one_local() {
        let mut heap = Heap::new();
        let [x, _] = names(&mut heap);
        let mut frames = Frames::default();

        frames.declare(x, 0, Value::Number(1.0));
        frames.declare(x, 0, Value::Number(2.0));
        frames.end_scope();

        assert_eq!(held(&frames, x), Some(Value::Number(2.0)));
        assert!(set(&mut frames, x, Value::Nil));
        assert_eq!(held(&frames, x), Some(Value::Nil));
    }

    #[test]
    fn a_frame_reads_its_own_locals_and_gives_them_back_when_it_returns() {
        let mut heap = Heap::new();
        let [x, y] = names(&mut heap);
        let mut frames = Frames::default();
        frames.declare(x, 0, Value::Number(1.0));

        frames.push(FrameKind::Function, None, None, 3, None, None);
        frames.declare(y, 0, Value::Number(2.0));
        assert_eq!(held(&frames, x), None);
        assert!(!set(&mut frames, x, Value::Nil));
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
        frames.push(FrameKind::Function, None, None, 0, None, None);

        assert_eq!(frames.leave_block(), None);
        frames.pop();
        assert_eq!(frames.leave_block(), Some(block));
        assert_eq!(frames.leave_block(), None);
    }

    #[test]
    fn unwinding_gives_back_the_frame_called_from_the_one_left_on_top() {
        let mut frames = Frames::default();
        frames.push(FrameKind::Function, None, None, 1, None, None);
        frames.push(FrameKind::Function, None, None, 2, None, None);
        frames.push(FrameKind::Function, None, None, 3, None, None);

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
        frames.declare(x, 0, Value::Bool(true));

        frames.end_scope();
        frames.keep_scopes(0);
        assert_eq!(held(&frames, x), Some(Value::Bool(true)));

        frames.begin_scope(MOST_SCOPES);
        frames.begin_scope(MOST_SCOPES);
        frames.declare(y, 0, Value::Bool(false));
        frames.keep_scopes(1);

        assert_eq!(held(&frames, x), Some(Value::Bool(true)));
        assert_eq!(held(&frames, y), None);
    }
}
