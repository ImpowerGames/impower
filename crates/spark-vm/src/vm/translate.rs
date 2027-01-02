//! Taking where a story stood in one version of its program to where that is in another.
//!
//! A story stands in the frames of its threads and of the choices it raised, each of which goes on at a position. A [`Translation`] finds a place for every one of them before anything moves, and gives none where one has no place, so a story either goes back whole or stays. It keeps a position whose statement the program still holds, and finds any other by its form ([`super::placement`]).
//!
//! Where the program still holds every one of those positions, the story goes on with everything it held: a call in a function whose parameters changed ends with the arguments it was given. Otherwise a frame goes on only as far as the code it stands in still fits what it holds, by the rules of the fifth step of loading a position in section 8 of `docs/engine/binary-program.md`:
//!
//! - A frame that was inside a statement whose code is another now, or whose own statement is found inside a loop whose code is, goes on after it. What the statement had on the stack is dropped, and so is what a call it made returns.
//! - A frame of a function or a tunnel that binds its parameters by other code now is dropped with every frame above it, and the one beneath goes on after the statement that made the call.
//! - A frame in a scene or a branch whose parameters are other ones now begins that flow again past the code that binds them, with each of them bound by its name.
//! - A choice whose own frame could go on in none of these ways, or whose content is no longer there, is no longer offered.
//!
//! A position is not held where a loop around it runs by variables that the frame has not got, as one that was a `while` and is a `for` now does: the frame then goes on after that loop.
//!
//! A frame keeps the variables of each block around it that is still there. A block that an edit wrote around its position opens a scope of its own, and the scopes of one that an edit took away are closed.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec;
use alloc::vec::Vec;
use core::iter::repeat_n;
use core::mem;

use spark_program::{
    Address, Instruction, Mark, Program, Sequence, SequenceId, SymbolId, SymbolKind,
};

use super::choice::Choices;
use super::flow::Position;
use super::frame::{Answer, BlockEntry, FrameParts, Frames, LocalSlot};
use super::land::{blocks_around, depth_at, flow_symbol, row_of, scopes_in, scopes_of_flows};
use super::output::Left;
use super::place;
use super::placement::{Arrival, Form, Forms, Placed, Placer, Print, raising, same_place};
use super::thread::Threads;
use crate::heap::{CellId, Heap, StringId};
use crate::snapshot::Placement;
use crate::value::Value;

/// Two versions of a program: the one something was captured in, and the one it is taken to.
#[derive(Clone, Copy, Debug)]
pub(super) struct Crossing<'program> {
    from: &'program Program,
    to: &'program Program,
    /// Whether the tables of the second are those of the first, grown, so that a symbol, a count and a string have the ids they had.
    keeps_tables: bool,
    /// Whether an id of a statement or of a body names the same one in the second, or none. The compiler never gives one out twice, whatever becomes of its tables.
    keeps_statements: bool,
}

/// One parameter that a scene or a branch binds where it is entered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Parameter {
    /// The name its code binds it by, as the program writes it.
    pub(super) name: Box<[u8]>,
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

impl<'program> Crossing<'program> {
    /// The way from `from` to `to`.
    pub(super) fn new(from: &'program Program, to: &'program Program) -> Self {
        let keeps_tables = to.continues(from);
        Self {
            from,
            to,
            keeps_tables,
            keeps_statements: keeps_tables || from.generation() < to.generation(),
        }
    }

    /// Whether a symbol, a count and a string have in the second program the ids they had in the first.
    pub(super) const fn keeps_tables(&self) -> bool {
        self.keeps_tables
    }

    /// The generation of the second program's tables.
    pub(super) const fn generation(&self) -> u32 {
        self.to.generation()
    }

    /// The count id that the symbol with a count id of the first program has in the second.
    pub(super) fn count_ids(&self) -> impl Fn(u32) -> Option<u32> {
        let symbols = u32::try_from(self.from.symbol_count()).unwrap_or(u32::MAX);
        let symbols = (0..symbols).filter_map(|number| self.from.symbol(number));
        let ids: BTreeMap<u32, u32> = symbols
            .filter_map(|symbol| {
                let id = self.from.count_id(symbol)?;
                let now = self.symbol(symbol)?;
                Some((id, self.to.count_id(now)?))
            })
            .collect();
        move |id| ids.get(&id).copied()
    }

    /// The symbol that `symbol` is now, or `None` for one that the program no longer has.
    pub(super) fn symbol(&self, symbol: SymbolId) -> Option<SymbolId> {
        let from = self.from.generation();
        if self.keeps_tables {
            Some(symbol)
        } else if from < self.to.generation() {
            self.to.symbol_from(from, symbol)
        } else {
            None
        }
    }

    /// The symbol that has the name of `symbol`, or `None` for an anonymous one and for a name that the program does not have. The compiler drops a symbol that no version it made needed any longer, and gives its name another one where a version has it again.
    pub(super) fn symbol_named_as(&self, symbol: SymbolId) -> Option<SymbolId> {
        let name = self.from.symbol_name(symbol);
        let name = name.filter(|name| !name.starts_with(&[0]))?;
        let count = u32::try_from(self.to.symbol_count()).unwrap_or(u32::MAX);
        let mut symbols = (0..count).filter_map(|number| self.to.symbol(number));
        symbols.find(|symbol| self.to.symbol_name(*symbol) == Some(name))
    }

    /// The body that stands for `body`, the last one a story executed anything in: the body itself, or that of the flow it was in.
    pub(super) fn body(&self, body: SequenceId) -> Option<SequenceId> {
        let flow = flow_symbol(self.from, body);
        let now = flow.and_then(|flow| self.symbol(flow));
        if self.keeps_statements
            && flow_symbol(self.to, body) == now
            && self.to.sequence(body).is_some()
        {
            return Some(body);
        }
        self.to.definition(now?)?.sequence
    }

    /// How many values the code at `position` still has to take off the stack to bind the parameters of the scene or the branch it enters, which is none anywhere but in that code.
    pub(super) fn awaited_at(&self, position: Position) -> usize {
        let flow = flow_symbol(self.to, position.sequence());
        let entry = flow.and_then(|flow| Some((flow, entry_of(self.to, flow)?)));
        let entry = entry.filter(|(_, body)| body.id() == position.sequence());
        let Some((flow, _)) = entry.filter(|_| position.entry() == 0) else {
            return 0;
        };
        let bound = position.instruction() as usize;
        parameters_of(self.to, flow).len().saturating_sub(bound)
    }

    /// The instruction that raises the choice which the one at `choice` raised, or `None` where the program no longer has the choice.
    pub(super) fn choice(&self, choice: Address) -> Option<Address> {
        if self.keeps_statements && self.to.chunk(choice.chunk()).is_some() {
            return Some(choice);
        }
        let mut forms = Forms::new(self.from);
        let form = forms.choice(choice)?;
        Placer::new(self.to, &forms).choice(&form)
    }

    /// Where `position` stands, where the program still holds the statement it is in, or the body it is at the end of, and the loops around that go on with what the frame holds. The start of a statement is right after the one before it for as long as both are held, so a statement that was written between the two runs.
    fn kept(&self, position: Position) -> Option<Position> {
        if !self.keeps_statements {
            return None;
        }
        let was = self.from.sequence(position.sequence())?.chunks();
        let now = if position.entry() < was.len() {
            let there = self.held(position, position.entry())?;
            self.after_the_one_before(position).unwrap_or(there)
        } else {
            let body = self.to.sequence(position.sequence())?;
            Position::new(body.id(), body.chunks().len(), 0)
        };
        self.loop_left(position, now).is_none().then_some(now)
    }

    /// The outermost loop around `now` that cannot go on with what a frame holds that stood at `was`, as the start of its statement, or `None` where every one can. A loop goes on with the variables of the loop that it was, which are in the scopes that [`Crossing::rearrange`] gives it, and one that reads none needs none.
    fn loop_left(&self, was: Position, now: Position) -> Option<Position> {
        let blocks = blocks_around(self.to, now.sequence());
        let blocks_were = blocks_around(self.from, was.sequence());
        let same = self.same_blocks(&blocks, &blocks_were);
        let mut around = blocks.iter().zip(same);
        let (left, _) = around.find(|(entered, was)| {
            let is_loop = row_of(self.to, **entered).is_some_and(|row| row.form.is_loop());
            let reads = loop_variables(self.to, entered.sequence, entered.entry);
            let was = was.and_then(|was| blocks_were.get(was));
            let goes_on = was.is_some_and(|was| {
                reads.is_subset(&loop_variables(self.from, was.sequence, was.entry))
                    && scopes_in(self.to, **entered) == scopes_in(self.from, *was)
            });
            is_loop && !reads.is_empty() && !goes_on
        })?;
        Some(Position::new(left.sequence, left.entry, 0))
    }

    /// For each of `blocks`, the place in `blocks_were` of the block it was, or `None` for one that is new, as [`same_as`] finds it.
    fn same_blocks(&self, blocks: &[BlockEntry], blocks_were: &[BlockEntry]) -> Vec<Option<usize>> {
        let now = around_of(self.to, blocks);
        let were = around_of(self.from, blocks_were);
        same_as(&now, &were)
    }

    /// Whether the statement at `now` goes on with what a frame holds that was inside the statement at `was`. A loop does not whose variables the frame has not got, unless the frame is at the statement's start or its end.
    fn keeps_own_loop(&self, was: Position, now: Position) -> bool {
        let made = loop_variables(self.from, was.sequence(), was.entry());
        let reads = loop_variables(self.to, now.sequence(), now.entry());
        let chunks = self.to.sequence(now.sequence()).map(Sequence::chunks);
        let chunk = chunks.and_then(|chunks| chunks.get(now.entry()));
        let end = chunk.map_or(0, |chunk| chunk.code().len());
        let is_inside = (1..end).contains(&(now.instruction() as usize));
        !is_inside || reads.is_subset(&made)
    }

    /// The instruction of `position` in the statement that was at `entry` of its body, where the program still holds that statement.
    fn held(&self, position: Position, entry: usize) -> Option<Position> {
        let was = self.from.sequence(position.sequence())?.chunks();
        let (body, entry) = self.to.holder(was.get(entry)?.id())?;
        Some(Position::new(body.id(), entry, position.instruction()))
    }

    /// The place right after the statement before `position`, where that is the start of a statement or the end of a body, and the program still holds the one before.
    fn after_the_one_before(&self, position: Position) -> Option<Position> {
        let before = position.entry().checked_sub(1);
        let before = before.filter(|_| position.instruction() == 0)?;
        self.held(position, before).map(after)
    }

    /// Where `position` stands, where the program still holds it as it was: its statement, and the code that enters the scene or the branch it is in and the scene of that branch. The end of a body is right after its last statement, so a statement that was written there runs.
    fn kept_exactly(&self, position: Position) -> Option<Position> {
        let was = self.from.sequence(position.sequence())?.chunks();
        let is_end = self.keeps_statements && position.entry() >= was.len();
        let last = is_end.then_some(position);
        let last = last.and_then(|position| self.after_the_one_before(position));
        let last = last.filter(|now| self.loop_left(position, *now).is_none());
        let now = last.or_else(|| self.kept(position))?;
        let entries = |program: &Program, position: Position| {
            let flow = flow_symbol(program, position.sequence());
            let kind = flow.and_then(|flow| program.definition(flow)?.kind);
            let scene = flow.filter(|_| kind == Some(SymbolKind::Branch));
            let scene = scene.and_then(|flow| program.definition(flow)?.parent);
            [flow, scene].map(|flow| {
                let chunks = entry_of(program, flow?)?.chunks();
                chunks.first().map(|chunk| chunk.id())
            })
        };
        (entries(self.from, position) == entries(self.to, now)).then_some(now)
    }

    /// The instruction that pushed a frame, where it was the one at `call`, whose frame below went on at `was` and goes on at `now`. `None` where the call is no longer there.
    fn call(&self, call: Address, was: Position, now: Option<Position>) -> Option<Address> {
        if self.keeps_statements && self.to.chunk(call.chunk()).is_some() {
            return Some(call);
        }
        let chunk = |program: &'program Program, position: Position| {
            let chunks = program.sequence(position.sequence())?.chunks();
            chunks.get(position.entry())
        };
        let (was, now) = (chunk(self.from, was)?, chunk(self.to, now?)?);
        let to = same_place(was, call.offset() / 2, now)?;
        (was.id() == call.chunk()).then(|| now.address(to))
    }
}

/// What the compiler begins the name of a variable with that a `for` loop declares once, where it begins, and reads at each pass.
const LOOP_VARIABLE: &[u8] = b"__for";

/// The names of the variables that the compiler made up for the statement at `entry` of the body `sequence` to run as a loop by, which is none for any other statement.
fn loop_variables(program: &Program, sequence: SequenceId, entry: usize) -> BTreeSet<&[u8]> {
    let chunks = program.sequence(sequence).map(Sequence::chunks);
    let chunk = chunks.and_then(|chunks| chunks.get(entry));
    let code = chunk.map_or(&[][..], |chunk| chunk.code()).iter();
    let declared = code.filter_map(|instruction| {
        let Instruction::SetVar { name, assignment } = instruction else {
            return None;
        };
        let name = program.strings().get(*name)?;
        assignment.declares().then_some(name)
    });
    declared
        .filter(|name| name.starts_with(LOOP_VARIABLE))
        .collect()
}

/// How many captures, and how many tags, directives and printed values, a statement has begun and not ended.
#[derive(Clone, Copy, Debug, Default)]
struct Open {
    captures: usize,
    marks: usize,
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

    /// Those of a thread that stands at `position` which the thread it was forked from, standing at `around` in the same frame, had not begun: that one ends the others.
    fn begun_since(program: &Program, position: Position, around: Option<Position>) -> Self {
        let own = Self::at(program, position);
        let around = around.filter(|around| around.at(0) == position.at(0));
        let shared = around.map_or_else(Self::default, |around| Self::at(program, around));
        Self {
            captures: own.captures.saturating_sub(shared.captures),
            marks: own.marks.saturating_sub(shared.marks),
        }
    }
}

/// Where each frame of the call stack `frames` goes on, whose newest one goes on at `top`.
fn stood_at(frames: &Frames, top: Option<Position>) -> Vec<Option<Position>> {
    let returns = frames.list().iter().skip(1).map(|frame| frame.return_to);
    returns.chain([top]).collect()
}

/// The start of the statement after the one that `position` is in.
const fn after(position: Position) -> Position {
    Position::new(position.sequence(), position.entry().saturating_add(1), 0)
}

/// The body of the scene or the branch `flow`, where it begins with a statement that the compiler wrote to bind parameters, which stands on no line of the body.
fn entry_of(program: &Program, flow: SymbolId) -> Option<&Sequence> {
    let body = program.sequence(program.definition(flow)?.sequence?)?;
    (body.line_starts().first() == Some(&-1)).then_some(body)
}

/// The parameters that the scene or the branch `flow` binds where it is entered, in the order its header writes them.
pub(super) fn parameters_of(program: &Program, flow: SymbolId) -> Vec<Parameter> {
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

/// The scene and the branch whose parameters a frame that stands in `body` holds: those that `body` is in, unless it is inside a function that is written in one of them.
fn flows_of(program: &Program, body: SequenceId) -> [Option<SymbolId>; 2] {
    scopes_of_flows(program, body)
}

/// How a frame came to the position it goes on at.
#[derive(Clone, Debug)]
enum Came {
    /// It is where it was, and so is everything the frame holds.
    There,
    /// It is after a statement that the frame was inside.
    After,
    /// It is where the scene or the branch goes on once it has bound its parameters, which are now `now` and were `was`.
    Restarted {
        was: Vec<Parameter>,
        now: Vec<Parameter>,
    },
}

/// Where one frame goes on.
#[derive(Clone, Debug)]
struct Step {
    /// Where the frame went on before, or `None` for one that stood nowhere.
    was: Option<Position>,
    /// The position, or `None` for a frame that stands nowhere.
    position: Option<Position>,
    came: Came,
}

/// Where a story stands, whatever holds it.
#[derive(Clone, Copy, Debug)]
pub(super) struct Whereabouts<'story> {
    /// The call stack of the thread that runs.
    pub(super) frames: &'story Frames,
    /// Where that thread goes on.
    pub(super) position: Option<Position>,
    /// The threads that wait.
    pub(super) threads: &'story Threads,
    /// The choices that were raised.
    pub(super) choices: &'story Choices,
}

/// Where each frame of a story that stood in one version of its program goes on in another. A frame that a list leaves out is dropped.
#[derive(Debug)]
pub(super) struct Translation {
    running: Vec<Step>,
    waiting: Vec<Vec<Step>>,
    /// For each choice, the instruction that raises it and where its frames go on, or `None` for one that is no longer offered.
    choices: Vec<Option<(Address, Vec<Step>)>>,
}

/// Whether a story goes on in the statement it was in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum GoesOn {
    /// It does, with what the statement had on the stack.
    There,
    /// It is after that statement, or in another flow.
    Elsewhere,
}

/// What a translation gives a story in the place of what it held.
#[derive(Debug)]
pub(super) struct Moved {
    pub(super) frames: Frames,
    pub(super) position: Option<Position>,
    pub(super) threads: Threads,
    pub(super) choices: Choices,
    /// Whether the running thread goes on in the statement it was in.
    pub(super) goes_on: GoesOn,
    /// What the line holds of statements that the story left.
    pub(super) left: Left,
}

impl Translation {
    /// Where a story that stood at `stood` goes on in the second program of `crossing`, or `None` where the program has no place for it. `heap` is the story's.
    pub(super) fn of(
        crossing: Crossing<'_>,
        stood: Whereabouts<'_>,
        heap: &Heap,
        placement: Placement,
    ) -> Option<Self> {
        let kept = Finder {
            crossing,
            heap,
            placed: None,
        };
        let translated = kept.translation(stood);
        match placement {
            Placement::Exact => translated,
            Placement::Translated => translated.or_else(|| {
                let mut forms = Forms::new(crossing.from);
                let positions =
                    positions_of(stood).filter(|position| crossing.kept(*position).is_none());
                let mut written: Vec<(Position, Option<Form>)> = Vec::new();
                for position in positions {
                    if written.iter().all(|(held, _)| *held != position) {
                        written.push((position, forms.position(position)));
                    }
                }
                let mut placer = Placer::new(crossing.to, &forms);
                let written = written.into_iter();
                let placed = written.map(|(position, form)| {
                    let placed = form.and_then(|form| placer.position(&form));
                    (position, placed)
                });
                let found = Finder {
                    crossing,
                    heap,
                    placed: Some(placed.collect()),
                };
                found.translation(stood)
            }),
        }
    }

    /// What the frames, the threads and the choices of the story become, whose running thread stood at `stood`, once its heap holds what it held then.
    pub(super) fn apply(
        self,
        crossing: Crossing<'_>,
        stood: Option<Position>,
        (frames, threads, choices): (Frames, Threads, Choices),
        heap: &mut Heap,
    ) -> Moved {
        let mut left = Left::default();
        let mut around: Vec<Option<Position>> = Vec::new();
        let waiting = threads
            .stacks()
            .map(|(frames, resume)| (frames, Some(resume)));
        let steps = self.waiting.iter().chain([&self.running]);
        for ((frames, top), steps) in waiting.chain([(&frames, stood)]).zip(steps) {
            let stood = stood_at(frames, top);
            for (place, was) in stood.iter().enumerate() {
                let step = steps.get(place);
                let is_left = step.is_none_or(|step| !matches!(step.came, Came::There));
                let around = around.get(place).copied().flatten();
                let open = was.map_or_else(Open::default, |was| {
                    Open::begun_since(crossing.from, was, around)
                });
                left.captures.extend(repeat_n(is_left, open.captures));
                left.marks.extend(repeat_n(is_left, open.marks));
            }
            around = stood;
        }
        let position = self.running.last().and_then(|step| step.position);
        let came = self.running.last().map(|step| &step.came);
        let goes_on = match came {
            Some(Came::There) => GoesOn::There,
            Some(Came::After | Came::Restarted { .. }) | None => GoesOn::Elsewhere,
        };
        let running = crossing.moved(frames, self.running, heap, &|_| None);
        let mut waiting = self.waiting.into_iter();
        let threads = threads.moved(|frames, kept| {
            let steps = waiting.next()?;
            let resume = steps.last()?.position?;
            Some((crossing.moved(frames, steps, heap, kept), resume))
        });
        let mut offered = self.choices.into_iter();
        let choices = choices.moved(
            |frames| {
                let (address, steps) = offered.next().flatten()?;
                let target = steps.last()?.position?;
                let frames = crossing.moved(frames, steps, heap, &|_| None);
                Some((address, frames, target))
            },
            |flow| crossing.symbol(flow),
        );
        Moved {
            frames: running,
            position,
            threads,
            choices,
            goes_on,
            left,
        }
    }
}

/// Every position that the story goes on at where it stood at `stood`.
fn positions_of(stood: Whereabouts<'_>) -> impl Iterator<Item = Position> {
    let waiting = stood.threads.stacks();
    let waiting = waiting.flat_map(|(frames, resume)| frames.returns().chain([resume]));
    let choices = stood.choices.offers();
    let choices = choices.flat_map(|(_, frames, target)| frames.returns().chain([target]));
    let running = stood.frames.returns().chain(stood.position);
    running.chain(waiting).chain(choices)
}

/// Finds where the frames of a story go on.
#[derive(Debug)]
struct Finder<'find> {
    crossing: Crossing<'find>,
    heap: &'find Heap,
    /// Where the positions stand that the program does not hold as they were, or `None` where every position has to be held exactly.
    placed: Option<Vec<(Position, Option<Placed>)>>,
}

impl Finder<'_> {
    fn translation(&self, stood: Whereabouts<'_>) -> Option<Translation> {
        let running = self.steps(stood.frames, stood.position)?;
        let waiting = stood.threads.stacks().map(|(frames, resume)| {
            let steps = self.steps(frames, Some(resume))?;
            steps.last()?.position?;
            Some(steps)
        });
        let waiting = waiting.collect::<Option<_>>()?;
        let choices = stood.choices.offers().map(|(address, frames, target)| {
            let offered = self.choice(address, frames, target);
            let is_lost = offered.is_none() && self.placed.is_none();
            (!is_lost).then_some(offered)
        });
        let choices = choices.collect::<Option<_>>()?;
        Some(Translation {
            running,
            waiting,
            choices,
        })
    }

    /// The instruction that raises a choice, which was the one at `address`, and where its frames go on, whose newest goes on at `target` once it is taken. `None` where the frame that offers it is dropped or its flow begins again, and where the code that the choice goes on at is no longer there.
    fn choice(
        &self,
        address: Address,
        frames: &Frames,
        target: Position,
    ) -> Option<(Address, Vec<Step>)> {
        let steps = self.steps(frames, Some(target))?;
        let last = steps.last()?;
        let is_whole = steps.len() == frames.depth();
        if !is_whole || !matches!(last.came, Came::There) {
            return None;
        }
        let raising = raising(self.crossing.to, last.position?).or_else(|| {
            let program = self.crossing.to;
            let is_held = self.crossing.keeps_statements;
            program
                .chunk(address.chunk())
                .filter(|_| is_held)
                .map(|_| address)
        });
        Some((raising?, steps))
    }

    /// Where `position` stands now.
    fn place(&self, position: Position) -> Option<Placed> {
        let there = |position: Position| Placed {
            position,
            arrival: Arrival::There,
            statement: position.at(0),
        };
        let Some(placed) = &self.placed else {
            return self.crossing.kept_exactly(position).map(there);
        };
        let kept = self.crossing.kept(position).map(there);
        kept.or_else(|| {
            let mut found = placed.iter().filter(|(held, _)| *held == position);
            let placed = found.next()?.1?;
            if let Some(left) = self.crossing.loop_left(position, placed.position) {
                return Some(Placed {
                    position: after(left),
                    arrival: Arrival::After,
                    ..placed
                });
            }
            let goes_on = self.crossing.keeps_own_loop(position, placed.position);
            Some(if goes_on {
                placed
            } else {
                Placed {
                    position: after(placed.statement),
                    arrival: Arrival::After,
                    ..placed
                }
            })
        })
    }

    /// Where each frame of the call stack `frames` goes on, whose newest frame goes on at `top`. `None` where one of them has no place.
    fn steps(&self, frames: &Frames, top: Option<Position>) -> Option<Vec<Step>> {
        let list = frames.list();
        let translates = self.placed.is_some();
        let mut above = list.iter().skip(1);
        let dropped = above.position(|frame| translates && self.is_dropped(frame.symbol));
        let kept = dropped.map_or(list.len(), |place| place.saturating_add(1));
        let returns = list.iter().skip(1).map(|frame| frame.return_to);
        let mut steps = Vec::with_capacity(kept);
        for (place, was) in returns.chain([top]).take(kept).enumerate() {
            let Some(was) = was else {
                steps.push(Step {
                    was,
                    position: None,
                    came: Came::There,
                });
                continue;
            };
            let placed = self.place(was)?;
            if translates && let Some(step) = self.restart(was, placed.position, frames, place) {
                steps.push(step);
                return Some(steps);
            }
            let is_last = dropped.is_some() && place.saturating_add(1) == kept;
            let (position, came) = match placed.arrival {
                Arrival::After => (placed.position, Came::After),
                Arrival::There if is_last => (after(placed.statement), Came::After),
                Arrival::There => (placed.position, Came::There),
            };
            steps.push(Step {
                was: Some(was),
                position: Some(position),
                came,
            });
        }
        Some(steps)
    }

    /// Whether a frame that was entered at `symbol` is dropped, because other code binds its parameters now, or none.
    fn is_dropped(&self, symbol: Option<SymbolId>) -> bool {
        let Crossing { from, to, .. } = self.crossing;
        let was = symbol.and_then(|symbol| Some((symbol, binding_of(from, symbol)?)));
        was.is_some_and(|(symbol, was)| {
            let now = self.crossing.symbol(symbol);
            now.and_then(|symbol| binding_of(to, symbol)) != Some(was)
        })
    }

    /// The step that begins a scene or a branch again, where the frame at `place` of `frames` stood at `was_at` and stands at `now`, in a flow whose parameters are other ones now and which the frame holds as it was entered. The scene of a branch comes first, since its body goes to the branch again.
    fn restart(
        &self,
        was_at: Position,
        now: Position,
        frames: &Frames,
        place: usize,
    ) -> Option<Step> {
        let Crossing { from, to, .. } = self.crossing;
        let was_in = flows_of(from, was_at.sequence());
        let now_in = flows_of(to, now.sequence());
        let (was_scene, was_own) = match was_in {
            [Some(scene), Some(branch)] => (Some(scene), Some(branch)),
            [own, _] => (None, own),
        };
        let was_own = was_own.map(|flow| parameters_of(from, flow));
        let was_scene = was_scene.map(|flow| parameters_of(from, flow));
        let pairs = match now_in {
            [Some(scene), Some(branch)] => {
                [Some((scene, was_scene, 1)), Some((branch, was_own, 2))]
            }
            [Some(own), None] => [Some((own, was_own, 1)), None],
            [None, _] => [None, None],
        };
        pairs.into_iter().flatten().find_map(|(flow, was, scope)| {
            let was = was.filter(|was| !was.is_empty())?;
            let holds = |parameter: &Parameter| {
                let mut held = [0, scope].into_iter();
                held.any(|scope| self.holds(frames.locals_in(place, scope), &parameter.name))
            };
            let parameters = parameters_of(to, flow);
            let names = |parameters: &[Parameter]| {
                let names = parameters.iter().map(|parameter| parameter.name.clone());
                names.collect::<Vec<_>>()
            };
            if !was.iter().all(holds) || names(&was) == names(&parameters) {
                return None;
            }
            let body = to.sequence(to.definition(flow)?.sequence?)?;
            Some(Step {
                was: Some(was_at),
                position: Some(past_binding(body, parameters.len())),
                came: Came::Restarted {
                    was,
                    now: parameters,
                },
            })
        })
    }

    /// Whether one of `locals` is the variable that the code of a program declares by the name `written`.
    fn holds(&self, locals: &[LocalSlot], written: &[u8]) -> bool {
        let (name, number) = place::declaration(written);
        let name = self.heap.find(name);
        let is_it = |local: &LocalSlot| Some(local.name) == name && local.number == number;
        locals.iter().any(is_it)
    }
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

impl Crossing<'_> {
    /// The call stack `frames` with its frames going on where `steps` say, each inside the blocks and with the scopes that its position has. `kept` gives what a captured variable of the call stack holds where its own cell says otherwise.
    fn moved(
        &self,
        frames: Frames,
        steps: Vec<Step>,
        heap: &mut Heap,
        kept: &dyn Fn(CellId) -> Option<Value>,
    ) -> Frames {
        let mut parts = frames.into_parts();
        parts.truncate(steps.len());
        let mut beneath: Option<Step> = None;
        for (part, step) in parts.iter_mut().zip(steps) {
            let frame = &mut part.frame;
            frame.symbol = frame.symbol.and_then(|symbol| self.symbol(symbol));
            if let Some(beneath) = beneath {
                let calls = frame.called_at.zip(frame.return_to);
                let calls = calls.filter(|_| matches!(beneath.came, Came::There));
                frame.called_at =
                    calls.and_then(|(call, was)| self.call(call, was, beneath.position));
                frame.return_to = beneath.position;
                if !matches!(beneath.came, Came::There) {
                    frame.answer = Answer::Dropped;
                }
            }
            match step.position {
                Some(position) => self.settle(part, position, &step, heap, kept),
                None => part.blocks.clear(),
            }
            beneath = Some(step);
        }
        Frames::of_parts(parts)
    }

    /// Makes the blocks and the scopes of the frame `part` those of `position`, which it came to by `step`.
    fn settle(
        &self,
        part: &mut FrameParts,
        position: Position,
        step: &Step,
        heap: &mut Heap,
        kept: &dyn Fn(CellId) -> Option<Value>,
    ) {
        let blocks = blocks_around(self.to, position.sequence());
        let of_flows = flows_around(self.to, position.sequence());
        let flows = of_flows.len();
        let depth = depth_at(self.to, position, &blocks, flows);
        if let Came::Restarted { was, now } = &step.came {
            part.scopes.truncate(depth.min(flows.saturating_add(1)));
            part.scopes.resize_with(depth, Vec::new);
            bind_again(&mut part.scopes, flows, (was, now), heap, kept);
        } else {
            if let Some(was) = step.was {
                self.rearrange(&mut part.scopes, was, &blocks, &of_flows);
            }
            part.scopes.resize_with(depth, Vec::new);
        }
        part.blocks = blocks;
    }

    /// Makes `scopes`, those of a frame that stood at `was`, the ones of a place inside `blocks` and in `flows`, its scene and its branch. The scope of a flow stays with that flow, or with the one that has the place now where its own is not around it. The scopes that a block opened stay with the block that is the same one now, whose statement reads the same or is the edited one in its place: one that an edit wrote around the place opens scopes of its own, and those of one that is no longer around it are closed. The scopes that the statement at `was` had opened come after them.
    fn rearrange(
        &self,
        scopes: &mut Vec<Vec<LocalSlot>>,
        was: Position,
        blocks: &[BlockEntry],
        flows: &[SymbolId],
    ) {
        let blocks_were = blocks_around(self.from, was.sequence());
        let flows_were = flows_around(self.from, was.sequence());
        if scopes.len() != depth_at(self.from, was, &blocks_were, flows_were.len()) {
            return;
        }
        let mut held = mem::take(scopes).into_iter();
        scopes.extend(held.next());
        let mut of_flows: Vec<(Option<SymbolId>, Vec<LocalSlot>)> = flows_were
            .iter()
            .map(|flow| self.symbol(*flow))
            .zip(held.by_ref())
            .collect();
        let mut own: Vec<Option<Vec<LocalSlot>>> = Vec::new();
        for flow in flows {
            let same = of_flows.iter().position(|(held, _)| *held == Some(*flow));
            own.push(same.map(|same| of_flows.remove(same).1));
        }
        for own in own.iter_mut().rev().filter(|own| own.is_none()) {
            *own = of_flows.pop().map(|(_, locals)| locals);
        }
        scopes.extend(own.into_iter().map(Option::unwrap_or_default));
        let of_blocks = blocks_were.iter().map(|entered| {
            let count = scopes_in(self.from, *entered);
            held.by_ref().take(count).collect()
        });
        let mut of_blocks: Vec<Vec<Vec<LocalSlot>>> = of_blocks.collect();
        let same = self.same_blocks(blocks, &blocks_were);
        for (entered, was) in blocks.iter().zip(same) {
            let own = was.and_then(|was| of_blocks.get_mut(was)).map(mem::take);
            let mut own = own.unwrap_or_default();
            let count = scopes_in(self.to, *entered);
            let mut opened = vec![Vec::new(); count.saturating_sub(own.len())];
            opened.extend(own.split_off(own.len().saturating_sub(count)));
            scopes.extend(opened);
        }
        scopes.extend(held);
    }
}

/// One of the blocks around a place.
#[derive(Clone, Copy, Debug)]
struct Around {
    /// Its place among them, from the outermost.
    place: usize,
    /// How many they are.
    depth: usize,
    is_loop: bool,
    /// Its place among those of them that are loops, or among those that are none.
    number: usize,
    /// How many those are.
    fellows: usize,
    /// The source of its statement.
    source: Print,
    /// The code of its statement, which statements that read otherwise can have in common, as `for i = 1, 3` and `for i = 1, 3, 1` do.
    layout: Print,
}

impl Around {
    /// Whether it is as far out as `was`, around a place with as many blocks around.
    const fn is_as_far_out_as(&self, was: &Self) -> bool {
        self.depth == was.depth && self.place == was.place
    }

    /// Whether it has the number of `was`, among as many loops, or as many blocks that are none.
    const fn is_numbered_as(&self, was: &Self) -> bool {
        self.fellows == was.fellows && self.number == was.number
    }

    /// How well it stands for `was`, or `None` where it reads otherwise and has other code: whether it reads the same comes first, then that it has the same code, and then where it stands.
    fn likeness(&self, was: &Self) -> Option<[usize; 3]> {
        let is_source = self.source == was.source;
        let is_alike = self.is_loop == was.is_loop && (is_source || self.layout == was.layout);
        let place = usize::from(self.is_as_far_out_as(was));
        let number = usize::from(self.is_numbered_as(was));
        is_alike.then(|| [is_source.into(), 1, place.saturating_add(number)])
    }
}

/// Each of `blocks`, which are those around a place of `program`.
fn around_of(program: &Program, blocks: &[BlockEntry]) -> Vec<Around> {
    let is_loop = |entered: &BlockEntry| {
        let row = row_of(program, *entered);
        row.is_some_and(|row| row.form.is_loop())
    };
    let loops = blocks.iter().filter(|entered| is_loop(entered)).count();
    let mut numbers = [0_usize; 2];
    let around = blocks.iter().enumerate().map(|(place, entered)| {
        let chunks = program.sequence(entered.sequence).map(Sequence::chunks);
        let chunk = chunks.and_then(|chunks| chunks.get(entered.entry));
        let is_loop = is_loop(entered);
        let [of_loops, of_others] = &mut numbers;
        let next = if is_loop { of_loops } else { of_others };
        let number = *next;
        *next = next.saturating_add(1);
        Around {
            place,
            depth: blocks.len(),
            is_loop,
            number,
            fellows: if is_loop {
                loops
            } else {
                blocks.len().saturating_sub(loops)
            },
            source: chunk.map_or([0; 2], |chunk| chunk.fingerprint()),
            layout: chunk.map_or([0; 2], |chunk| chunk.layout_hash()),
        }
    });
    around.collect()
}

/// For each of `now`, the blocks around a place, the place in `were` of the block it was before an edit, or `None` for one that is new. A loop was a loop, and any other block was none.
///
/// The blocks that stand inside one another as they did are found first ([`in_order`]). The others changed places or were edited. Each is the block that is left whose statement reads the same, with the same number among the loops or the others where as many of those are around as were, then one of the same code, then the one that was as far out where as many blocks are around as were, and then the next that is left. That last holds for a loop only where as many loops are around as were: where an edit also put a loop around the others or took one away, nothing says which of them an edited loop was, and it counts as new.
fn same_as(now: &[Around], were: &[Around]) -> Vec<Option<usize>> {
    let mut same = vec![None; now.len()];
    for (block, was) in in_order(now, were) {
        if let Some(same) = same.get_mut(block) {
            *same = Some(was);
        }
    }
    let rules: [fn(&Around, &Around) -> bool; 5] = [
        |block, was| block.source == was.source && block.is_numbered_as(was),
        |block, was| block.source == was.source,
        |block, was| block.layout == was.layout,
        Around::is_as_far_out_as,
        |block, was| !block.is_loop || block.fellows == was.fellows,
    ];
    for is_it in rules {
        for block in now {
            let is_left =
                |was: &&Around| was.is_loop == block.is_loop && !same.contains(&Some(was.place));
            let mut left = were.iter().filter(is_left);
            let found = left.find(|was| is_it(block, was)).map(|was| was.place);
            if let Some(same) = same.get_mut(block.place).filter(|same| same.is_none()) {
                *same = found;
            }
        }
    }
    same
}

/// The blocks of `now` that are blocks of `were` and stand inside one another in the same order, each by its place with the place it had: as many as there can be that read the same, then as many as there can be of the same code, then those that stand where they stood, and the outermost ones where that leaves a choice.
fn in_order(now: &[Around], were: &[Around]) -> Vec<(usize, usize)> {
    let mut best = vec![([0_usize; 3], Vec::new()); were.len().saturating_add(1)];
    for block in now {
        let mut row = vec![([0; 3], Vec::new())];
        for (was, (without, above)) in were.iter().zip(best.iter().zip(best.iter().skip(1))) {
            let mut most = row.last().cloned().unwrap_or_default();
            if above.0 > most.0 {
                most.clone_from(above);
            }
            if let Some([source, code, place]) = block.likeness(was) {
                let [sources, codes, places] = without.0;
                let likeness = [
                    sources.saturating_add(source),
                    codes.saturating_add(code),
                    places.saturating_add(place),
                ];
                if likeness > most.0 {
                    let mut pairs: Vec<(usize, usize)> = without.1.clone();
                    pairs.push((block.place, was.place));
                    most = (likeness, pairs);
                }
            }
            row.push(most);
        }
        best = row;
    }
    best.pop().map(|(_, pairs)| pairs).unwrap_or_default()
}

/// The scene and the branch that give a frame which stands in the body `sequence` a scope each, the scene first.
fn flows_around(program: &Program, sequence: SequenceId) -> Vec<SymbolId> {
    let flows = scopes_of_flows(program, sequence);
    flows.into_iter().flatten().collect()
}

/// Binds the parameters `now` of a flow in the scope at `own` of `scopes`, where the frame holds its parameters as `was` bound them: each to what the parameter of its name held, as a variable of its own, and to nil, or to no value for the `...`, where there was none of its name.
fn bind_again(
    scopes: &mut [Vec<LocalSlot>],
    own: usize,
    (was, now): (&[Parameter], &[Parameter]),
    heap: &mut Heap,
    kept: &dyn Fn(CellId) -> Option<Value>,
) {
    let mut variable = |parameter: &Parameter| {
        let (name, number) = place::declaration(&parameter.name);
        (heap.intern(name), number)
    };
    let is_it = |local: &LocalSlot, (name, number): (StringId, u32)| {
        local.name == name && local.number == number
    };
    let was: Vec<_> = was.iter().map(&mut variable).collect();
    let now = now.iter();
    let now = now.map(|parameter| (variable(parameter), parameter.is_variadic));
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
    use alloc::string::String;
    use alloc::sync::Arc;
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_corpus::{
        Body, BodyKind, ChoiceMark, Code, Function, Packed, Scene, Statement, Write,
    };
    use spark_program::{CaptureForm, IntrinsicOp, LeaveTo};

    use super::{Around, same_as};
    use crate::fixture::{Silent, run, vm};
    use crate::snapshot::{Placement, RestoreError, SnapshotKind};
    use crate::story_part::StoryPart;
    use crate::vm::{RunOptions, Status, Stop, Vm};

    /// The code that writes `words` as a line.
    fn line(words: &str) -> Statement {
        Statement::new(&[Code::text(words), Code::Newline])
    }

    /// A story of a loop whose body shows two lines and a line after it. The loop runs one pass by the variable `hidden`, which it gives `value`.
    fn looping(hidden: &str, value: i32) -> Packed {
        let code = [
            Code::BeginScope,
            Code::Int(value),
            Code::SetVar {
                name: hidden.into(),
                write: Write::Local,
            },
            Code::EnterBlock(0),
            Code::EndScope,
        ];
        let body = Body::new(BodyKind::Loop, &[], 4).of(&[line("One."), line("Two.")]);
        let names = ["__forIdx$", "__forIn_iter$"].map(|name| [Code::str(name), Code::Pop]);
        let names = Statement::new(names.as_flattened());
        let mut story = Packed::new();
        story.scene(&[names, Statement::new(&code).block(body), line("After.")]);
        story
    }

    /// What the story of `vm` shows next.
    fn shown(vm: &mut Vm<Silent>) -> Vec<StoryPart> {
        match run(vm) {
            Stop::Beat { beat } => beat.parts,
            Stop::Ended { last, .. } => last.map(|beat| beat.parts).unwrap_or_default(),
            other @ (Stop::Choices { .. }
            | Stop::Chose { .. }
            | Stop::Decision { .. }
            | Stop::Left { .. }
            | Stop::StepLimit
            | Stop::DepthLimit
            | Stop::Breakpoint) => panic!("{other:?}"),
        }
    }

    fn text(words: &str) -> Vec<StoryPart> {
        let text = [words, "\n"].concat().into_bytes().into();
        vec![StoryPart::Text { text }]
    }

    #[test]
    fn a_story_inside_a_loop_goes_on_in_it_only_where_it_runs_by_the_variables_the_frame_holds() {
        for (hidden, goes_on_with) in [("__forIdx$", "Two."), ("__forIn_iter$", "After.")] {
            let mut vm = vm(&looping("__forIdx$", 1));
            assert_eq!(shown(&mut vm), text("One."));
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            let was = Arc::clone(vm.program());
            vm.set_program(&looping(hidden, 2).pack()).unwrap();
            assert!(vm.program().continues(&was));
            let exact = vm.restore(snapshot, Placement::Exact);
            vm.restore(snapshot, Placement::Translated).unwrap();

            let flow = Some("start".into());
            let refused = Err(RestoreError::Unplaced { flow });
            let is_kept = goes_on_with == "Two.";
            assert_eq!(exact, if is_kept { Ok(()) } else { refused });
            assert_eq!(shown(&mut vm), text(goes_on_with));
        }
    }

    /// A story of blocks inside one another, the outermost first, whose innermost body shows a line and then the variable `a`, and a line after them. Each block is a loop of the name of a variable and a number, or a condition where the name is empty. A loop adds its number to `n` and gives the variable what that comes to. Other statements come first, as many as there are blocks less than three, so that the lines are the same statements whatever is around them.
    fn nested(blocks: &[(&str, i32)]) -> Packed {
        let names = ["__forIdx$", "a", "b", "n"].map(|name| [Code::str(name), Code::Pop]);
        let names = Statement::new(names.as_flattened());
        let show = [Code::get("a"), Code::Out, Code::Newline];
        let mut inside = vec![line("One."), Statement::new(&show)];
        for (name, number) in blocks.iter().rev() {
            let (kind, begin) = if name.is_empty() {
                (BodyKind::Plain, vec![Code::Int(*number), Code::Pop])
            } else {
                let begin = [
                    Code::get("n"),
                    Code::Int(*number),
                    Code::Intrinsic(IntrinsicOp::Add),
                    Code::global("n"),
                    Code::get("n"),
                    Code::local("__forIdx$"),
                    Code::get("n"),
                    Code::local(name),
                ];
                (BodyKind::Loop, begin.to_vec())
            };
            let resume = u32::try_from(begin.len()).unwrap() + 2;
            let around = [Code::EnterBlock(0), Code::EndScope];
            let code = [vec![Code::BeginScope], begin, around.to_vec()].concat();
            let mut body = Body::new(kind, &[], resume).of(&inside);
            body.scopes = 1;
            inside = vec![Statement::new(&code).block(body)];
        }
        let mut story = Packed::new();
        let before = vec![Statement::new(&[Code::Int(0), Code::Pop]); 3 - blocks.len()];
        story.scene(&[vec![names], before, inside, vec![line("After.")]].concat());
        story.declare(Statement::new(&[Code::Int(0), Code::global("n")]));
        story
    }

    #[test]
    fn an_edited_loop_goes_on_with_the_variables_of_the_loop_it_was_and_not_where_that_is_unknown()
    {
        let [condition, one, two] = [("", 0), ("a", 1), ("a", 2)];
        let other = ("b", 7);
        let cases = [
            (vec![one, condition], vec![condition, two], "1"),
            (vec![condition, one], vec![two, condition], "1"),
            (vec![other, one], vec![condition, two], "8"),
            (vec![one, other], vec![other, two], "1"),
            (vec![one, other], vec![condition, one], "1"),
            (vec![one, one], vec![two, one], "2"),
            (vec![one, one], vec![one, two], "2"),
            (vec![one, one, condition], vec![two, condition, one], "2"),
            (vec![one, one], vec![condition, one], "2"),
            (vec![one, condition, one], vec![condition, one], "2"),
            (vec![one, other, one], vec![other, one], "9"),
            (vec![one, other, one], vec![other, one, condition], "9"),
            (vec![condition, one], vec![other, two], "After."),
            (
                vec![other, one, condition],
                vec![condition, condition, two],
                "After.",
            ),
        ];
        for (was, now, goes_on_with) in cases {
            let mut vm = vm(&nested(&was));
            assert_eq!(shown(&mut vm), text("One."));
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            let before = Arc::clone(vm.program());
            vm.set_program(&nested(&now).pack()).unwrap();
            assert!(vm.program().continues(&before));
            let exact = vm.restore(snapshot, Placement::Exact);
            vm.restore(snapshot, Placement::Translated).unwrap();

            assert_eq!(exact.is_ok(), goes_on_with != "After.", "{was:?} {now:?}");
            assert_eq!(shown(&mut vm), text(goes_on_with), "{was:?} {now:?}");
        }
    }

    /// The blocks of `letters`, the outermost first: a capital letter is a loop, and the letter is its code. One with a prime after it reads otherwise.
    fn blocks_of(letters: &str) -> Vec<Around> {
        let of = |is_loop: bool| {
            letters.bytes().filter(move |letter| {
                letter.is_ascii_alphabetic() && letter.is_ascii_uppercase() == is_loop
            })
        };
        let mut blocks: Vec<Around> = Vec::new();
        for letter in letters.bytes() {
            if letter == b'\'' {
                blocks.last_mut().unwrap().source[1] = 1;
                continue;
            }
            let is_loop = letter.is_ascii_uppercase();
            let code = [i32::from(letter), 0];
            blocks.push(Around {
                place: blocks.len(),
                depth: of(true).count() + of(false).count(),
                is_loop,
                number: blocks
                    .iter()
                    .filter(|block| block.is_loop == is_loop)
                    .count(),
                fellows: of(is_loop).count(),
                source: code,
                layout: code,
            });
        }
        blocks
    }

    #[test]
    fn a_block_is_taken_for_the_one_it_was() {
        let was = |were: &str, now: &str| {
            let places = same_as(&blocks_of(now), &blocks_of(were)).into_iter();
            let places = places
                .map(|place| place.map_or_else(|| "-".into(), |place| alloc::format!("{place}")));
            places.collect::<Vec<String>>().concat()
        };
        for (were, now, places) in [
            ("AbC", "AbC", "012"),
            ("AbA", "bA", "12"),
            ("ABA", "BA", "12"),
            ("ABA", "BA'", "12"),
            ("AA", "BA", "01"),
            ("AA", "AB", "01"),
            ("AA", "A", "0"),
            ("A'A", "A", "1"),
            ("AAbc", "CbcA", "0231"),
            ("A'AbcD", "bcA", "231"),
            ("AbcD", "bcA'", "120"),
            ("Ab", "bB", "10"),
            ("AB", "aC", "-1"),
            ("AB", "C", "-"),
            ("aB", "AC", "-1"),
            ("ab", "c", "0"),
        ] {
            assert_eq!(was(were, now), places, "{were} {now}");
        }
    }

    #[test]
    fn a_function_that_is_written_in_the_header_of_a_loop_needs_no_variables_of_the_loop() {
        let story = |is_loop: bool| {
            let names = ["__forIdx$", "f"].map(|name| [Code::str(name), Code::Pop]);
            let closure = Code::MakeClosure {
                captures: 0,
                arity: 0,
            };
            let give = vec![Code::sym("\0f"), closure, Code::set("f")];
            let before = if is_loop {
                let begin = vec![Code::BeginScope, Code::Int(1), Code::local("__forIdx$")];
                [begin, give, vec![Code::EnterBlock(1), Code::EndScope]].concat()
            } else {
                give
            };
            let entry = u32::try_from(before.len()).unwrap() + 1;
            let function = [Code::EnterBlock(0), Code::Void, Code::Return];
            let code = [
                before,
                vec![Code::Jump { to: entry + 3 }],
                function.to_vec(),
            ]
            .concat();
            let returning = Statement::new(&[Code::Nil, Code::Return]);
            let lines = [line("One."), line("Two."), returning];
            let mut body = Body::new(BodyKind::Function, &[], entry + 1).of(&lines);
            body.scopes = 0;
            let mut defining = Statement::new(&code).export("\0f", entry).block(body);
            if is_loop {
                let mut pass = Body::new(BodyKind::Loop, &[], 7).of(&[]);
                pass.scopes = 1;
                defining = defining.block(pass);
            }
            let call = [Code::get("f"), Code::call_value(0), Code::Pop];
            let mut story = Packed::new();
            let names = Statement::new(names.as_flattened());
            story.scene(&[names, defining, Statement::new(&call), line("After.")]);
            story.declare(Statement::new(&[Code::Nil, Code::global("f")]));
            story
        };
        let mut vm = vm(&story(false));
        assert_eq!(shown(&mut vm), text("One."));
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&story(true).pack()).unwrap();

        assert_eq!(vm.restore(snapshot, Placement::Exact), Ok(()));
        assert_eq!(shown(&mut vm), text("Two."));
    }

    /// A story whose one statement writes two texts into a capture, shows them after `shown` and is followed by another line.
    fn capturing(shown: &str) -> Packed {
        let code = [
            Code::text(shown),
            Code::BeginString,
            Code::text("held "),
            Code::text("text"),
            Code::EndString(CaptureForm::String),
            Code::Out,
            Code::Newline,
        ];
        let mut story = Packed::new();
        story.scene(&[Statement::new(&code), line("After.")]);
        story
    }

    #[test]
    fn what_a_statement_had_captured_goes_with_it_where_the_story_goes_on_after_it() {
        for (edited, shown_next) in [("Said: ", "Said: held text"), ("Told: ", "Said: After.")] {
            let mut vm = vm(&capturing("Said: "));
            let steps = Some(3);
            let options = RunOptions {
                steps,
                ..RunOptions::default()
            };
            assert_eq!(vm.run(&options).stop, Stop::StepLimit);
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            vm.set_program(&capturing(edited).pack()).unwrap();
            vm.restore(snapshot, Placement::Translated).unwrap();

            assert_eq!(shown(&mut vm), text(shown_next));
        }
    }

    /// The statement `if name then <statements> end`, whose block runs and has a scope of its own.
    fn scoped(name: &str, statements: &[Statement]) -> Statement {
        let mut body = Body::new(BodyKind::Plain, &[], 4).of(statements);
        body.scopes = 1;
        let code = [
            Code::get(name),
            Code::Pop,
            Code::BeginScope,
            Code::EnterBlock(0),
            Code::EndScope,
        ];
        Statement::new(&code).block(body)
    }

    /// The statement `local name = value`.
    fn local(name: &str, value: i32) -> Statement {
        Statement::new(&[Code::Int(value), Code::local(name)])
    }

    /// The statement that shows what the variable `name` holds.
    fn show(name: &str) -> Statement {
        Statement::new(&[Code::get(name), Code::Out, Code::Newline])
    }

    /// The program of the scene `start` whose body is `statements`, after `before` other statements. No statement of it has an id that one of a program with fewer before it has, as where a compiler wrote them again.
    fn after_others(before: usize, statements: &[Statement]) -> Packed {
        let mut story = Packed::new();
        for time in 0..before {
            let name = alloc::format!("other{time}");
            story.add_scene(Scene::named(&name, &[line("Other.")]));
        }
        story.scene(statements);
        story
    }

    /// What a story shows once it went back to where `was` had played `steps` instructions, in `now`, in which every statement was written again.
    fn shown_after(was: &[Statement], now: &[Statement], steps: Option<u64>) -> Vec<StoryPart> {
        let [was, now] = [(40, was), (0, now)].map(|(before, body)| after_others(before, body));
        let mut vm = vm(&was);
        let options = RunOptions {
            steps,
            ..RunOptions::default()
        };
        vm.run(&options);
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        vm.set_program(&now.pack_anew(&was)).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();
        let mut parts = Vec::new();
        while vm.standing().status != Status::Stopped {
            parts = [parts, shown(&mut vm)].concat();
        }
        parts
    }

    #[test]
    fn a_frame_keeps_its_variables_where_an_edit_wrote_a_block_around_its_place() {
        let lines = [line("One."), line("Two."), line("Three.")];
        let was = [&[local("kept", 42)], &lines[..], &[show("kept")]].concat();
        let now = [local("kept", 42), scoped("a", &lines), show("kept")];
        let expected = [text("Two."), text("Three."), text("42")].concat();

        assert_eq!(shown_after(&was, &now, None), expected);
    }

    #[test]
    fn a_frame_leaves_the_variables_of_a_block_that_an_edit_took_away_from_around_its_place() {
        let lines = [line("One."), line("Two."), line("Three.")];
        let inside = [&[local("x", 2)], &lines[..]].concat();
        let was = [local("x", 1), scoped("a", &inside), show("x")];
        let now = [
            &[local("x", 1), scoped("a", &[local("x", 2)])],
            &lines[..],
            &[show("x")],
        ];
        let expected = [text("Two."), text("Three."), text("1")].concat();

        assert_eq!(shown_after(&was, &now.concat(), None), expected);
    }

    #[test]
    fn a_frame_keeps_the_variables_of_the_block_it_was_in_inside_one_that_an_edit_wrote() {
        let inner = scoped(
            "a",
            &[local("x", 2), line("One."), show("x"), line("Three.")],
        );
        let was = [local("x", 1), inner.clone(), show("x")];
        let now = [
            local("x", 1),
            scoped("b", &[inner, line("Four.")]),
            show("x"),
        ];
        let expected = [text("2"), text("Three."), text("Four."), text("1")].concat();

        assert_eq!(shown_after(&was, &now, None), expected);
    }

    /// The two programs of a story that waits inside a capture of `outer` while a thread forked there is inside a capture of `inner`, and what it shows once it went back in a later version.
    fn forked(outer: [&str; 2], inner: [&str; 2]) -> Vec<StoryPart> {
        let version = |version: usize| {
            let around = Statement::new(&[
                Code::BeginString,
                Code::text(outer[version]),
                Code::Thread { to: 4 },
                Code::tunnel("side"),
                Code::EndString(CaptureForm::String),
                Code::Out,
                Code::Newline,
            ]);
            let inside = Statement::new(&[
                Code::BeginString,
                Code::text(inner[version]),
                Code::text("end"),
                Code::EndString(CaptureForm::String),
                Code::Out,
                Code::Newline,
            ]);
            let mut story = after_others(40 - version * 40, &[around, line("After.")]);
            let done = Statement::new(&[Code::Done]);
            story.add_scene(Scene::named("side", &[inside, done]));
            story
        };
        let mut vm = vm(&version(0));
        let options = RunOptions {
            steps: Some(6),
            ..RunOptions::default()
        };
        assert_eq!(vm.run(&options).stop, Stop::StepLimit);
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        vm.set_program(&version(1).pack_anew(&version(0))).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();
        let mut parts = Vec::new();
        while vm.standing().status != Status::Stopped {
            parts = [parts, shown(&mut vm)].concat();
        }
        parts
    }

    #[test]
    fn a_fork_leaves_only_the_capture_that_it_opened_itself() {
        let shown = forked(["outer", "outer"], ["inner ", "edited "]);

        assert_eq!(shown, [text("outer"), text("After.")].concat());
        let shown = forked(["outer", "edited"], ["inner ", "inner "]);
        assert_eq!(shown, [text("inner end"), text("After.")].concat());
    }

    #[test]
    fn a_tag_that_a_statement_had_open_goes_with_it_where_the_function_it_called_goes_on() {
        let story = |tag: &str, before: usize| {
            let tagged = Statement::new(&[
                Code::BeginTag,
                Code::text(tag),
                Code::call("f", 0),
                Code::Pop,
                Code::EndTag,
                Code::text("Body."),
                Code::Newline,
            ]);
            let mut story = after_others(before, &[tagged, line("After.")]);
            let body = [Code::Int(1), Code::Int(2), Code::Pop, Code::Return];
            story.function(Function::named("f").body(&body));
            story
        };
        let mut vm = vm(&story("was", 40));
        let options = RunOptions {
            steps: Some(5),
            ..RunOptions::default()
        };
        assert_eq!(vm.run(&options).stop, Stop::StepLimit);
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&story("now", 0).pack_anew(&story("was", 40)))
            .unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        let Stop::Beat { beat } = run(&mut vm) else {
            panic!("the story shows a line")
        };
        assert_eq!((beat.parts, beat.tags.len()), (text("After."), 0));
    }

    #[test]
    fn a_choice_whose_content_is_no_longer_there_is_not_offered() {
        let story = |header: i32, words: &str| {
            let choose = Statement::new(&[
                Code::BeginString,
                Code::text(words),
                Code::EndString(CaptureForm::StoryText),
                Code::Choice {
                    to: 5,
                    form: vec![ChoiceMark::Start],
                },
                Code::DoneForChoices,
                Code::text("Taken."),
                Code::Newline,
                Code::Done,
            ]);
            let mut body = Body::new(BodyKind::Loop, &[], 4).of(&[choose]);
            body.scopes = 1;
            let code = [
                Code::BeginScope,
                Code::Int(header),
                Code::local("__forIdx$"),
                Code::EnterBlock(0),
                Code::EndScope,
            ];
            let mut story = Packed::new();
            story.scene(&[Statement::new(&code).block(body), line("After.")]);
            story
        };
        let mut vm = vm(&story(1, "Pick"));
        assert!(matches!(run(&mut vm), Stop::Choices { .. }));
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&story(2, "Choose").pack()).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_ne!(vm.standing().status, Status::Choosing);
    }

    #[test]
    fn a_frame_keeps_the_variables_of_the_branch_that_an_edit_made_a_scene() {
        let lines = [local("x", 2), line("One."), show("x"), line("Three.")];
        let story = |branch: &str, before: usize| {
            let start = [local("x", 1), Statement::new(&[Code::jump_sym(branch)])];
            let mut story = after_others(before, &start);
            story.add_scene(Scene::named(branch, &lines));
            story
        };
        let (was, now) = (story("start.inner", 40), story("inner", 0));
        let mut vm = vm(&was);
        assert_eq!(shown(&mut vm), text("One."));
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&now.pack_anew(&was)).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_eq!(shown(&mut vm), text("2"));
    }

    #[test]
    fn a_story_between_two_passes_goes_on_with_the_loop_only_where_it_has_the_variables_it_reads() {
        let story = |hidden: &str, value: i32, before: usize| {
            let code = [
                Code::BeginScope,
                Code::Int(value),
                Code::local(hidden),
                Code::EnterBlock(0),
                Code::Jump { to: 8 },
                Code::get(hidden),
                Code::Out,
                Code::Newline,
                Code::EndScope,
            ];
            let next = Statement::new(&[Code::Leave(LeaveTo::Continue)]);
            let mut body = Body::new(BodyKind::Loop, &[], 5).of(&[line("One."), next]);
            body.scopes = 1;
            after_others(before, &[Statement::new(&code).block(body), line("After.")])
        };
        let was = story("__forIdx$", 7, 40);
        for (hidden, shown_next) in [("__forIdx$", "7"), ("__forIn_iter$", "After.")] {
            let mut vm = vm(&was);
            assert_eq!(shown(&mut vm), text("One."));
            let options = RunOptions {
                steps: Some(1),
                ..RunOptions::default()
            };
            assert_eq!(vm.run(&options).stop, Stop::StepLimit);
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            vm.set_program(&story(hidden, 8, 0).pack_anew(&was))
                .unwrap();
            vm.restore(snapshot, Placement::Translated).unwrap();

            assert_eq!(shown(&mut vm), text(shown_next));
        }
    }

    #[test]
    fn a_function_that_waits_for_a_fork_knows_where_it_began_to_write_once_text_before_it_went() {
        let story = |tag: &str, before: usize| {
            let tagged = Statement::new(&[
                Code::BeginTag,
                Code::text(tag),
                Code::call("f", 0),
                Code::Pop,
                Code::EndTag,
                Code::Newline,
            ]);
            let mut story = after_others(before, &[tagged, line("After.")]);
            story.function(Function::named("f").statements(&[
                Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("side")]),
                Statement::new(&[Code::Void, Code::Return]),
            ]));
            let aside = [Code::Int(1), Code::Pop, Code::Int(2), Code::Pop, Code::Done];
            story.add_scene(Scene::named("side", &[Statement::new(&aside)]));
            story
        };
        let began = |vm: &Vm<Silent>| {
            let threads = &vm.story.threads;
            let waiting = threads.stacks().next();
            waiting.and_then(|(frames, _)| frames.output_start())
        };
        let was = story("was", 40);
        let mut vm = vm(&was);
        let options = RunOptions {
            steps: Some(8),
            ..RunOptions::default()
        };
        assert_eq!(vm.run(&options).stop, Stop::StepLimit);
        assert_eq!(began(&vm), Some(2));
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&story("now", 0).pack_anew(&was)).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_eq!(began(&vm), Some(0));
    }
}
