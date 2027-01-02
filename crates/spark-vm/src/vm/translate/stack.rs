//! The second half of step 5 of section 8 of `docs/engine/binary-program.md`: what becomes of a frame once the place of its position is found.
//!
//! [`steps`] goes through a call stack from the bottom and says of each frame where it goes on, by what a [`Stack`] answers of it. It knows nothing of where the call stack came from, so the frames of a snapshot and those of a save follow the same rules:
//!
//! - A frame that was inside a statement whose code is another now, or whose own statement is found inside a loop whose code is, goes on after it. What the statement had on the stack is dropped, and so is what a call it made returns.
//! - A frame of a function or a tunnel that binds its parameters by other code now is dropped with every frame above it, and the one beneath goes on after the statement that made the call.
//! - A frame in a scene or a branch whose parameters are other ones now begins that flow again past the code that binds them, with each of them bound by its name.
//! - A choice whose own frame could go on in none of these ways is no longer offered.
//!
//! A [`Translation`] is the answer for every call stack of a story. [`Translation::apply`] changes the story by it once its heap holds what it held then, and cannot fail.

use alloc::boxed::Box;
use alloc::vec::Vec;
use core::iter::repeat_n;

use spark_program::{Address, Instruction, Mark, Program, Sequence, SymbolId, SymbolKind};

use super::around::{Surroundings, flows_around, loop_variables};
use crate::heap::{CellId, Heap, StringId};
use crate::snapshot::Placement;
use crate::value::Value;
use crate::vm::capture::Place;
use crate::vm::flow::Position;
use crate::vm::frame::{Answer, FrameKind, FrameParts, Frames, LocalSlot};
use crate::vm::land::{blocks_around, depth_at, flow_symbol};
use crate::vm::output::{BegunAt, Left};
use crate::vm::place;
use crate::vm::placement::{Arrival, Placed, Print, next_after};

/// One parameter that a scene or a branch binds where it is entered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Parameter {
    /// The name its code binds it by, as the program writes it.
    pub(crate) name: Box<[u8]>,
    /// Whether it is the `...`.
    is_variadic: bool,
}

/// What binds the parameters of a frame's function or tunnel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Binding {
    /// Code with this layout.
    Code(Print),
    /// No code: the flow has no parameters.
    Nothing,
}

/// The body of the scene or the branch `flow`, where it begins with a statement that the compiler wrote to bind parameters, which stands on no line of the body.
pub(super) fn entry_of(program: &Program, flow: SymbolId) -> Option<&Sequence> {
    let body = program.sequence(program.definition(flow)?.sequence?)?;
    (body.line_starts().first() == Some(&-1)).then_some(body)
}

/// The parameters that the scene or the branch `flow` binds where it is entered, in the order its header writes them.
pub(crate) fn parameters_of(program: &Program, flow: SymbolId) -> Vec<Parameter> {
    let entry = entry_of(program, flow).and_then(|body| body.chunks().first());
    let code = entry.map_or(&[][..], |chunk| chunk.code()).iter();
    let bound = code.map_while(|instruction| {
        let Instruction::SetVar { name, assignment } = instruction else {
            return None;
        };
        Some(Parameter {
            name: program.strings().get(*name)?.into(),
            is_variadic: assignment.keeps_every_value(),
        })
    });
    let mut bound: Vec<Parameter> = bound.collect();
    bound.reverse();
    bound
}

/// The code that binds the parameters of a frame which was entered at `symbol`, or `None` for a symbol whose frame binds none, as a label's does.
pub(crate) fn binding_of(program: &Program, symbol: SymbolId) -> Option<Binding> {
    let definition = program.definition(symbol)?;
    match definition.kind? {
        SymbolKind::Function => {
            let chunk = program.chunk(definition.entry?.chunk())?;
            Some(Binding::Code(chunk.layout_hash()))
        }
        SymbolKind::Scene | SymbolKind::Branch => {
            let entry = entry_of(program, symbol).and_then(|body| body.chunks().first());
            Some(entry.map_or(Binding::Nothing, |chunk| Binding::Code(chunk.layout_hash())))
        }
        SymbolKind::Label | SymbolKind::Alternator | SymbolKind::Choice => None,
    }
}

/// How many values the code at `position` of `program` still has to take off the stack to bind the parameters of the scene or the branch it enters, which is none anywhere but in that code.
fn awaited_at(program: &Program, position: Position) -> usize {
    let flow = flow_symbol(program, position.sequence());
    let entry = flow.and_then(|flow| Some((flow, entry_of(program, flow)?)));
    let entry = entry.filter(|(_, body)| body.id() == position.sequence());
    let Some((flow, _)) = entry.filter(|_| position.entry() == 0) else {
        return 0;
    };
    let bound = position.instruction() as usize;
    parameters_of(program, flow).len().saturating_sub(bound)
}

/// Whether `position` is in the statement of `program` that the function `symbol` is written in, where a frame of the function stands while it binds its arguments and once its body has run out. The blocks and the flow around the statement are not that frame's.
fn is_written_at(program: &Program, symbol: Option<SymbolId>, position: Position) -> bool {
    let definition = symbol.and_then(|symbol| program.definition(symbol));
    let function = definition
        .filter(|held| held.kind == Some(SymbolKind::Function) && held.sequence.is_none());
    let entry = function.and_then(|function| function.entry);
    let holder = entry.and_then(|entry| program.holder(entry.chunk()));
    holder
        .is_some_and(|(body, entry)| (body.id(), entry) == (position.sequence(), position.entry()))
}

/// How many captures, and how many tags, directives and printed values, are begun and not ended.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Open {
    pub(crate) captures: usize,
    pub(crate) marks: usize,
}

impl Open {
    /// Those that the statement at `position` has open there.
    fn at(program: &Program, position: Position) -> Self {
        let chunks = program.sequence(position.sequence()).map(Sequence::chunks);
        let chunk = chunks.and_then(|chunks| chunks.get(position.entry()));
        let code = chunk.map_or(&[][..], |chunk| chunk.code());
        let mut open = Self::default();
        for instruction in code.iter().take(position.instruction() as usize) {
            if matches!(instruction, Instruction::BeginString) {
                open.captures = open.captures.saturating_add(1);
            } else if matches!(instruction, Instruction::EndString(_)) {
                open.captures = open.captures.saturating_sub(1);
            } else if matches!(
                instruction,
                Instruction::BeginTag | Instruction::Run(Mark::ValueOpen | Mark::DirectiveOpen(_))
            ) {
                open.marks = open.marks.saturating_add(1);
            } else if matches!(
                instruction,
                Instruction::EndTag | Instruction::Run(Mark::ValueClose | Mark::DirectiveClose)
            ) {
                open.marks = open.marks.saturating_sub(1);
            }
        }
        open
    }

    const fn without(self, other: Self) -> Self {
        Self {
            captures: self.captures.saturating_sub(other.captures),
            marks: self.marks.saturating_sub(other.marks),
        }
    }
}

/// What the statement that a frame stood in had begun on the line.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Begun {
    /// Where the frame stood, by which two threads are in one statement.
    at: Position,
    open: Open,
}

impl Begun {
    /// What a frame had begun that stood at `at`, a place of `program`.
    pub(crate) fn at(program: &Program, at: Position) -> Self {
        Self {
            at,
            open: Open::at(program, at),
        }
    }

    /// Those that the thread the frame's was forked from, whose frame in its place had begun `around`, had not begun: that one ends the others.
    fn since(self, around: Option<Self>) -> Open {
        let around = around.filter(|around| around.at.at(0) == self.at.at(0));
        self.open
            .without(around.map_or_else(Open::default, |around| around.open))
    }
}

/// Where a frame's position stands now.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Stand {
    /// Nowhere, where it stood before.
    Nowhere,
    /// The program has no place for it.
    Lost,
    At(Placed),
}

/// A call stack that stood in one version of a program, as [`steps`] asks about it. A frame is named by its place, the one at the bottom being 0.
pub(crate) trait Stack {
    /// How many frames it has.
    fn depth(&self) -> usize;
    /// Whether the code that bound the parameters of `frame` is another now, or gone.
    fn is_dropped(&mut self, frame: usize) -> bool;
    /// Where the position of `frame` stands now. Asked of each frame once, from the bottom, and of none above one that is dropped.
    fn place(&mut self, frame: usize) -> Stand;
    /// Hears that a frame goes on after the loop at `statement`, which [`Stack::place`] had it go on in, because the frame has not got the variables that the loop runs by.
    fn leaves_loop(&mut self, statement: Position);
    /// What `frame` was inside of, whose position stands at `placed`.
    fn surroundings(&mut self, frame: usize, placed: Placed) -> Surroundings;
    /// Whether the scope `scope` of `frame` holds the variable that a program declares by the name `written`.
    fn holds(&self, frame: usize, scope: usize, written: &[u8]) -> bool;
    /// What `frame` was entered by, as the program has it now.
    fn symbol(&mut self, frame: usize) -> Option<SymbolId>;
    /// The instruction that pushed `frame`, where the one beneath it goes on at `return_to` in the statement that made the call.
    fn called_at(&self, frame: usize, return_to: Option<Position>) -> Option<Address>;
    /// What `frame` had begun on the line, or `None` where that is not known. Where a function began to write says it of every frame around then.
    fn begun(&self, frame: usize, step: Option<&Step>) -> Option<Begun>;
}

/// How a frame came to the position it goes on at.
#[derive(Clone, Debug)]
pub(crate) enum Came {
    /// It is where it was, and so is everything the frame holds.
    There,
    /// It is after a statement that the frame was inside.
    After,
    /// It is where the scene or the branch `flow` goes on once it has bound its parameters, which are now `now` and had the names `was`.
    Restarted {
        flow: SymbolId,
        was: Vec<Box<[u8]>>,
        now: Vec<Parameter>,
    },
}

/// Where one frame goes on.
#[derive(Clone, Debug)]
pub(crate) struct Step {
    /// What the frame was entered by.
    symbol: Option<SymbolId>,
    /// The instruction that pushed it, or `None` where that is no longer there.
    called_at: Option<Address>,
    /// What the frame was inside of, or `None` for one that stood nowhere.
    was: Option<Surroundings>,
    /// The position, or `None` for a frame that stands nowhere.
    pub(crate) position: Option<Position>,
    pub(crate) came: Came,
}

/// Where the frames of one call stack go on. A frame that the steps leave out is dropped.
#[derive(Clone, Debug)]
pub(crate) struct Walk {
    pub(crate) steps: Vec<Step>,
    /// What each frame had begun on the line, those that are dropped among them, or `None` where that is not known.
    begun: Vec<Option<Begun>>,
}

impl Walk {
    /// Where the newest frame that is left goes on.
    pub(crate) fn position(&self) -> Option<Position> {
        self.steps.last()?.position
    }

    /// Whether every frame is there and goes on where it was.
    pub(crate) fn is_exact(&self) -> bool {
        let mut steps = self.steps.iter();
        self.steps.len() == self.begun.len() && steps.all(|step| matches!(step.came, Came::There))
    }

    /// Whether the newest frame is there and goes on where it was. A choice whose call stack does not is no longer offered.
    pub(crate) fn goes_on_there(&self) -> bool {
        let newest = self.steps.last();
        self.steps.len() == self.begun.len()
            && newest.is_some_and(|step| matches!(step.came, Came::There))
    }
}

/// Where each frame of `stack` goes on in `program`, or `None` where one of them has no place. `placement` says whether a frame can go on elsewhere than where it was.
pub(crate) fn steps(
    program: &Program,
    stack: &mut impl Stack,
    placement: Placement,
) -> Option<Walk> {
    let depth = stack.depth();
    let translates = placement == Placement::Translated;
    let dropped = (1..depth).find(|frame| translates && stack.is_dropped(*frame));
    let mut steps: Vec<Step> = Vec::new();
    for frame in 0..dropped.unwrap_or(depth) {
        let beneath = steps.last().map(|step| (step.position, &step.came));
        let called_at = match beneath {
            Some((position, Came::There)) => stack.called_at(frame, position),
            Some((_, Came::After | Came::Restarted { .. })) | None => None,
        };
        let mut step = Step {
            symbol: stack.symbol(frame),
            called_at,
            was: None,
            position: None,
            came: Came::There,
        };
        let placed = match stack.place(frame) {
            Stand::Lost => return None,
            Stand::Nowhere => {
                steps.push(step);
                continue;
            }
            Stand::At(placed) => placed,
        };
        let was = if is_written_at(program, step.symbol, placed.position) {
            Surroundings::default()
        } else {
            stack.surroundings(frame, placed)
        };
        let placed = match lost_loop(program, placed, &was) {
            Some(statement) => {
                stack.leaves_loop(statement);
                Placed {
                    position: next_after(statement),
                    arrival: Arrival::After,
                    ..placed
                }
            }
            None => placed,
        };
        let restart = restart(program, placed.position, &was, |scope, name| {
            stack.holds(frame, scope, name)
        });
        if let Some((came, position)) = restart.filter(|_| translates) {
            step.position = Some(position);
            step.came = came;
            step.was = Some(was);
            steps.push(step);
            break;
        }
        let is_last = dropped == Some(frame.saturating_add(1));
        let (position, came) = match placed.arrival {
            Arrival::After => (placed.position, Came::After),
            Arrival::There if is_last => (next_after(placed.statement), Came::After),
            Arrival::There => (placed.position, Came::There),
        };
        step.position = Some(position);
        step.came = came;
        step.was = Some(was);
        steps.push(step);
    }
    let begun = (0..depth).map(|frame| stack.begun(frame, steps.get(frame)));
    let begun = begun.collect();
    Some(Walk { steps, begun })
}

/// The start of the loop that cannot go on with what a frame holds that was inside of `was` and stands at `placed`: one around the place, or the statement that the position is inside of.
fn lost_loop(program: &Program, placed: Placed, was: &Surroundings) -> Option<Position> {
    let position = placed.position;
    if let Some(left) = was.loop_left(program, position) {
        return Some(left);
    }
    let chunks = program.sequence(position.sequence()).map(Sequence::chunks);
    let chunk = chunks.and_then(|chunks| chunks.get(position.entry()));
    let reads = chunk.filter(|chunk| (position.instruction() as usize) < chunk.code().len());
    let reads = reads.map(|chunk| loop_variables(program, chunk, position.instruction()));
    let is_lost = reads.is_some_and(|reads| !reads.is_subset(&was.variables));
    is_lost.then_some(placed.statement)
}

/// How a frame begins its scene or its branch again that was inside of `was` and stands at `now`, where the parameters of that flow are other ones now and the frame holds them as it was entered, which `holds` says of a scope and a name. The scene of a branch comes first, since its body goes to the branch again.
fn restart(
    program: &Program,
    now: Position,
    was: &Surroundings,
    holds: impl Fn(usize, &[u8]) -> bool,
) -> Option<(Came, Position)> {
    let (was_scene, was_own) = match was.flows.as_slice() {
        [scene, branch] => (Some(scene), Some(branch)),
        [own] => (None, Some(own)),
        _ => (None, None),
    };
    let pairs = match flows_around(program, now.sequence()).as_slice() {
        [scene, branch] => [Some((*scene, was_scene, 1)), Some((*branch, was_own, 2))],
        [own] => [Some((*own, was_own, 1)), None],
        _ => [None, None],
    };
    pairs.into_iter().flatten().find_map(|(flow, was, scope)| {
        let was = was.map(|was| &was.bound).filter(|was| !was.is_empty())?;
        let parameters = parameters_of(program, flow);
        let names = parameters.iter().map(|parameter| &parameter.name);
        let is_held = |name: &[u8]| holds(0, name) || holds(scope, name);
        if names.eq(was) || !was.iter().all(|name| is_held(name)) {
            return None;
        }
        let body = program.sequence(program.definition(flow)?.sequence?)?;
        let position = past_binding(body, parameters.len());
        let came = Came::Restarted {
            flow,
            was: was.clone(),
            now: parameters,
        };
        Some((came, position))
    })
}

/// Where the flow whose body is `body` goes on once its first statement has bound `bound` parameters.
fn past_binding(body: &Sequence, bound: usize) -> Position {
    let length = body.chunks().first().map_or(0, |chunk| chunk.code().len());
    if bound > 0 && bound >= length {
        Position::new(body.id(), 1, 0)
    } else {
        let bound = u32::try_from(bound).unwrap_or(u32::MAX);
        Position::new(body.id(), 0, bound)
    }
}

/// Where each frame of a story that stood in one version of its program goes on in another.
#[derive(Debug)]
pub(crate) struct Translation {
    pub(crate) running: Walk,
    pub(crate) waiting: Vec<Walk>,
    /// For each choice, the instruction that raises it and where its frames go on, or `None` for one that is no longer offered.
    pub(crate) choices: Vec<Option<(Address, Walk)>>,
}

impl Translation {
    /// Whether the story goes on with every frame and every choice where it was.
    pub(crate) fn is_exact(&self) -> bool {
        let choices = self.choices.iter();
        let choices = choices.map(|choice| choice.as_ref().map(|(_, walk)| walk));
        let mut walks = choices.chain(self.waiting.iter().chain([&self.running]).map(Some));
        walks.all(|walk| walk.is_some_and(Walk::is_exact))
    }

    /// The place `place`, where a story stood in another version of `program`, with its frames going on as this says, once `heap` holds what it held then. `flow` says what a flow of that version is now.
    pub(crate) fn apply(
        self,
        place: Place,
        program: &Program,
        flow: impl Fn(SymbolId) -> Option<SymbolId>,
        heap: &mut Heap,
    ) -> Place {
        let mut line = place.line;
        let waiting = place.threads.each().iter().map(|thread| &thread.frames);
        let starts = waiting.chain([&place.frames]).map(|frames| {
            let starts = frames.list().iter().map(|frame| frame.output);
            starts.collect()
        });
        let left = self.left(&line.begun(), starts.collect());
        let position = self.running.position();
        let goes_on = self.running.goes_on_there();
        let mut frames = moved(program, place.frames, self.running, heap, &|_| None);
        let mut waiting = self.waiting.into_iter();
        let mut threads = place.threads.moved(|frames, kept| {
            let walk = waiting.next()?;
            let resume = walk.position()?;
            Some((moved(program, frames, walk, heap, kept), resume))
        });
        let mut offered = self.choices.into_iter();
        let mut choices = place.choices.moved(
            |frames| {
                let (address, walk) = offered.next().flatten()?;
                let target = walk.position()?;
                let frames = moved(program, frames, walk, heap, &|_| None);
                Some((address, frames, target))
            },
            flow,
        );
        for (cell, held) in threads.find_links(&frames) {
            heap.move_cell(cell, held);
        }
        let mut stack = place.stack;
        if !goes_on {
            stack.truncate(frames.bottom());
        }
        let awaited = position.map_or(0, |position| awaited_at(program, position));
        fill_beneath(&mut stack, frames.bottom(), awaited);
        for (from, count) in line.drop_begun(&left) {
            frames.drop_output(from, count);
            threads.drop_output(from, count);
            choices.drop_output(from, count);
        }
        Place {
            stack,
            line,
            frames,
            threads,
            choices,
            position,
            ..place
        }
    }

    /// What the line holds of statements that the story left, where `line` is what is begun on it and `starts` is where each frame of each thread began to write, for those that say it.
    fn left(&self, line: &BegunAt, starts: Vec<Vec<Option<usize>>>) -> Left {
        let mut writers: Vec<Writer> = Vec::new();
        let mut around: &[Option<Begun>] = &[];
        let walks = self.waiting.iter().chain([&self.running]);
        for (thread, (walk, starts)) in walks.zip(starts).enumerate() {
            let newest = starts.iter().copied().flatten().max();
            for (frame, begun) in walk.begun.iter().enumerate() {
                let step = walk.steps.get(frame);
                let around = around.get(frame).copied().flatten();
                writers.push(Writer {
                    thread,
                    is_left: step.is_none_or(|step| !matches!(step.came, Came::There)),
                    start: starts.get(frame).copied().flatten(),
                    newest,
                    begun: begun.map(|begun| begun.since(around)),
                });
            }
            around = &walk.begun;
        }
        Left {
            captures: left_of(&writers, &line.captures, |open| open.captures),
            marks: left_of(&writers, &line.marks, |open| open.marks),
        }
    }
}

/// A frame as one of those that wrote to the line, one after another.
#[derive(Clone, Copy, Debug)]
struct Writer {
    /// The thread that the frame is of, the oldest being 0.
    thread: usize,
    /// Whether the story left the statement that the frame stood in.
    is_left: bool,
    /// Where in the line the frame began to write, or `None` where that is not known.
    start: Option<usize>,
    /// The newest of the places where a frame of its thread began to write.
    newest: Option<usize>,
    /// What it had begun, or `None` where that is not known, as a save does not say it of a statement that is another now.
    begun: Option<Open>,
}

impl Writer {
    /// Whether nothing of the frame's stands past the place where `later`, a frame after it, began to write. The frames of another thread that began before the fork are there again in this one.
    fn is_bound_by(&self, later: &Self) -> bool {
        later.start.is_some() && (later.thread == self.thread || later.start > self.newest)
    }
}

/// For each of the parts that are begun on the line at `places`, whether one of `writers` began it that the story left. `count` gives how many such parts a writer had begun.
///
/// Where a count is not known, the place where a function began to write says it: what is begun before it is of the frames beneath, and what is begun from there on is the function's or of a later frame. Among the frames between two such places, the first whose count is not known has all that the others had not. A thread that was forked holds the frames around the fork again, and they began to write before it.
fn left_of(writers: &[Writer], places: &[usize], count: impl Fn(Open) -> usize) -> Vec<bool> {
    let before = |start: usize| places.partition_point(|place| *place < start);
    let mut left = Vec::new();
    let mut shared_out = 0;
    for (number, writer) in writers.iter().enumerate() {
        let from = writer.start.map_or(0, before);
        left.resize(from.max(left.len()), false);
        let open = if let Some(begun) = writer.begun {
            count(begun)
        } else if number < shared_out {
            0
        } else {
            let later = writers.get(number.saturating_add(1)..).unwrap_or_default();
            let next = later.iter().position(|held| writer.is_bound_by(held));
            let beside = later.get(..next.unwrap_or(later.len())).unwrap_or_default();
            shared_out = number.saturating_add(beside.len());
            let next = next.and_then(|next| later.get(next)?.start);
            let theirs = beside.iter().filter_map(|held| held.begun).map(&count);
            let theirs = theirs.fold(left.len(), usize::saturating_add);
            next.map_or(places.len(), before).saturating_sub(theirs)
        };
        left.extend(repeat_n(writer.is_left, open));
    }
    left
}

/// Makes the part of `stack` above its first `bottom` values hold at least `count`, with nil beneath those it holds for each one missing.
pub(crate) fn fill_beneath(stack: &mut Vec<Value>, bottom: usize, count: usize) {
    let bottom = bottom.min(stack.len());
    let missing = count.saturating_sub(stack.len().saturating_sub(bottom));
    if missing > 0 {
        stack.splice(bottom..bottom, repeat_n(Value::Nil, missing));
    }
}

/// The call stack `frames` with its frames going on where `walk` says, each inside the blocks and with the scopes that its position has in `program`. `kept` gives what a captured variable of the call stack holds where its own cell says otherwise.
fn moved(
    program: &Program,
    frames: Frames,
    walk: Walk,
    heap: &mut Heap,
    kept: &dyn Fn(CellId) -> Option<Value>,
) -> Frames {
    let mut parts = frames.into_parts();
    parts.truncate(walk.steps.len());
    let mut beneath: Option<Step> = None;
    for (part, step) in parts.iter_mut().zip(walk.steps) {
        let frame = &mut part.frame;
        frame.symbol = step.symbol;
        if let Some(beneath) = beneath {
            frame.called_at = step.called_at;
            frame.return_to = beneath.position;
            if !matches!(beneath.came, Came::There) {
                frame.answer = Answer::Dropped;
            }
        }
        match step.position {
            Some(position) => settle(program, part, position, &step, heap, kept),
            None => part.blocks.clear(),
        }
        beneath = Some(step);
    }
    Frames::of_parts(parts)
}

/// Makes the blocks and the scopes of the frame `part` those of `position`, which it came to by `step`.
fn settle(
    program: &Program,
    part: &mut FrameParts,
    position: Position,
    step: &Step,
    heap: &mut Heap,
    kept: &dyn Fn(CellId) -> Option<Value>,
) {
    let is_function = part.frame.kind == FrameKind::Function;
    if is_function && is_written_at(program, step.symbol, position) {
        part.blocks.clear();
        return;
    }
    let blocks = blocks_around(program, position.sequence());
    let of_flows = flows_around(program, position.sequence());
    let flows = of_flows.len();
    let depth = depth_at(program, position, &blocks, flows);
    if let Came::Restarted { was, now, .. } = &step.came {
        part.scopes.truncate(depth.min(flows.saturating_add(1)));
        part.scopes.resize_with(depth, Vec::new);
        bind_again(&mut part.scopes, flows, (was, now), heap, kept);
    } else {
        if let Some(was) = &step.was {
            was.rearrange(program, &mut part.scopes, (&blocks, &of_flows), depth);
        }
        part.scopes.resize_with(depth, Vec::new);
    }
    part.blocks = blocks;
}

/// Binds the parameters `now` of a flow in the scope at `own` of `scopes`, where the frame holds its parameters under the names `was`: each to what the parameter of its name held, as a variable of its own, and to nil, or to no value for the `...`, where there was none of its name.
fn bind_again(
    scopes: &mut [Vec<LocalSlot>],
    own: usize,
    (was, now): (&[Box<[u8]>], &[Parameter]),
    heap: &mut Heap,
    kept: &dyn Fn(CellId) -> Option<Value>,
) {
    let mut variable = |name: &[u8]| {
        let (name, number) = place::declaration(name);
        (heap.intern(name), number)
    };
    let is_it = |local: &LocalSlot, (name, number): (StringId, u32)| {
        local.name == name && local.number == number
    };
    let was: Vec<_> = was.iter().map(|name| variable(name)).collect();
    let now = now.iter();
    let now = now.map(|parameter| (variable(&parameter.name), parameter.is_variadic));
    let now: Vec<_> = now.collect();
    let held = scopes.iter().take(own.saturating_add(1)).rev().flatten();
    let held: Vec<LocalSlot> = held.copied().collect();
    let value_of = |variable, heap: &Heap| {
        let mut held = held.iter();
        let local = held.find(|local| was.contains(&variable) && is_it(local, variable))?;
        let Some(cell) = local.captured() else {
            return Some(local.value);
        };
        Some(kept(cell).or_else(|| heap.cell(cell)).unwrap_or(Value::Nil))
    };
    let Some(scope) = scopes.get_mut(own) else {
        return;
    };
    let bound = |local: &LocalSlot| {
        was.iter().any(|variable| is_it(local, *variable))
            || now.iter().any(|(variable, _)| is_it(local, *variable))
    };
    scope.retain(|local| !bound(local));
    for (variable, is_variadic) in now {
        let value = value_of(variable, heap).unwrap_or_else(|| {
            if is_variadic {
                Value::Tuple(heap.new_tuple(Vec::new()))
            } else {
                Value::Nil
            }
        });
        let (name, number) = variable;
        scope.push(LocalSlot::new(name, number, value));
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Open, Writer, left_of};

    /// A frame, by whether the story left it, where it began to write and how many parts it had begun, as far as either is known.
    type Held = (bool, Option<usize>, Option<usize>);

    /// Of the parts that begin at `places`, which ones were begun by frames that the story left, for the frames of each of `threads`.
    fn left(threads: &[&[Held]], places: &[usize]) -> Vec<bool> {
        let frames = threads.iter().enumerate();
        let frames =
            frames.flat_map(|(thread, frames)| frames.iter().map(move |held| (thread, held)));
        let newest = |thread: usize| threads[thread].iter().filter_map(|held| held.1).max();
        let writers = frames.map(|(thread, (is_left, start, captures))| Writer {
            thread,
            is_left: *is_left,
            start: *start,
            newest: newest(thread),
            begun: captures.map(|captures| Open { captures, marks: 0 }),
        });
        left_of(&writers.collect::<Vec<_>>(), places, |open| open.captures)
    }

    #[test]
    fn a_part_is_of_the_frame_that_was_writing_where_it_begins() {
        let flow = (true, None, None);
        assert_eq!(left(&[&[flow]], &[0, 2]), [true, true]);
        let known = [(false, None, Some(1)), (true, None, Some(1))];
        assert_eq!(left(&[&known], &[0, 2]), [false, true]);

        let (kept, gone) = ((false, Some(0), Some(1)), (true, Some(2), None));
        assert_eq!(left(&[&[flow, kept, gone]], &[0, 2]), [false, true]);
        assert_eq!(left(&[&[flow, kept, flow]], &[0, 2]), [false, true]);
        let (kept, gone) = ((false, Some(1), Some(1)), (true, Some(3), None));
        assert_eq!(
            left(&[&[flow, kept, gone]], &[1, 3, 5]),
            [false, true, true]
        );
        assert_eq!(
            left(&[&[flow, kept, gone]], &[0, 1, 3]),
            [true, false, true]
        );
        assert_eq!(left(&[&[gone]], &[1, 3]), [false, true]);
    }

    #[test]
    fn a_fork_s_copy_of_a_frame_began_nothing_that_the_frame_did() {
        let flow = (false, None, Some(0));
        let function = (true, Some(1), None);
        let of_fork = (false, Some(4), Some(1));
        let waiting = [flow, function];
        let fork = [flow, (false, Some(1), Some(0)), of_fork];
        assert_eq!(left(&[&waiting, &fork], &[1, 4]), [true, false]);
        let edited = [flow, function, of_fork];
        assert_eq!(left(&[&waiting, &edited], &[1, 4]), [true, false]);

        let live = (false, Some(7), Some(1));
        let copy = (false, Some(7), Some(0));
        let waiting = [flow, (true, Some(3), None), live];
        let fork = [flow, (true, Some(3), None), copy, (true, None, None)];
        assert_eq!(left(&[&waiting, &fork], &[3, 7, 9]), [true, false, true]);
    }
}
