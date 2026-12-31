//! Taking where a story stood in one version of its program to where that is in another.
//!
//! A story stands in the frames of its threads and of the choices it raised, each of which goes on at a position. A [`Translation`] finds a place for every one of them before anything moves, and gives none where one has no place, so a story either goes back whole or stays. It keeps a position whose statement the program still holds, and finds any other by its form ([`super::placement`]).
//!
//! What a frame holds belongs to the code it was made by. So a frame goes on only as far as the code it stands in still fits what it holds, by the rules of the fifth step of loading a position in section 8 of `docs/engine/binary-program.md`:
//!
//! - A frame that was inside a statement whose code is another now, or inside a loop whose code is, goes on after it. What the statement had on the stack is dropped, and so is what a call it made returns.
//! - A frame of a function or a tunnel that binds its parameters by other code now is dropped with every frame above it, and the one beneath goes on after the statement that made the call.
//! - A frame in a scene or a branch whose parameters are other ones now begins that flow again past the code that binds them, with each of them bound by its name.
//! - A choice whose own frame could go on in none of these ways is no longer offered.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use spark_program::{Address, Instruction, Program, Sequence, SequenceId, SymbolId, SymbolKind};

use super::choice::Choices;
use super::flow::Position;
use super::frame::{Answer, FrameParts, Frames, LocalSlot};
use super::land::{blocks_around, depth_at, flow_symbol, scopes_of_flows};
use super::output::Writing;
use super::place;
use super::placement::{Arrival, Form, Forms, Placed, Placer, raising, same_place};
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
struct Parameter {
    /// The name its code binds it by, as the program writes it.
    name: Box<[u8]>,
    /// Whether it is the `...`.
    is_variadic: bool,
}

/// What binds the parameters of a frame's function or tunnel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Binding {
    /// Code with this layout.
    Code([i32; 2]),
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

    /// Where `position` stands, where the program still holds the statement it is in, or the body it is at the end of. The start of a statement is right after the one before it for as long as both are held, so a statement that was written between the two runs.
    fn kept(&self, position: Position) -> Option<Position> {
        if !self.keeps_statements {
            return None;
        }
        let was = self.from.sequence(position.sequence())?.chunks();
        if position.entry() < was.len() {
            let there = self.held(position, position.entry())?;
            return Some(self.after_the_one_before(position).unwrap_or(there));
        }
        let body = self.to.sequence(position.sequence())?;
        Some(Position::new(body.id(), body.chunks().len(), 0))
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
        let last = Some(position).filter(|_| self.keeps_statements);
        let last = last.filter(|position| position.entry() >= was.len());
        let last = last.and_then(|position| self.after_the_one_before(position));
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

/// How many captures the statement at `position` has open there, of those its own code opens.
fn captures_at(program: &Program, position: Position) -> usize {
    let chunks = program.sequence(position.sequence()).map(Sequence::chunks);
    let chunk = chunks.and_then(|chunks| chunks.get(position.entry()));
    let code = chunk.map_or(&[][..], |chunk| chunk.code());
    let code = code.iter().take(position.instruction() as usize);
    code.fold(0, |open: usize, instruction| {
        if matches!(instruction, Instruction::BeginString) {
            open.saturating_add(1)
        } else if matches!(instruction, Instruction::EndString(_)) {
            open.saturating_sub(1)
        } else {
            open
        }
    })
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
fn parameters_of(program: &Program, flow: SymbolId) -> Vec<Parameter> {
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
fn binding_of(program: &Program, symbol: SymbolId) -> Option<Binding> {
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

/// What a translation gives a story in the place of what it held.
#[derive(Debug)]
pub(super) struct Moved {
    pub(super) frames: Frames,
    pub(super) position: Option<Position>,
    pub(super) threads: Threads,
    pub(super) choices: Choices,
    /// Whether the statement that the running thread was in goes on with the line.
    pub(super) writing: Writing,
    /// For each capture of the line that was open, the outermost first, whether the story left the statement that opened it.
    pub(super) left: Vec<bool>,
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
            forms: None,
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
                    forms: Some(placed.collect()),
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
        let mut left = Vec::new();
        let waiting = threads
            .stacks()
            .map(|(frames, resume)| (frames, Some(resume)));
        let steps = self.waiting.iter().chain([&self.running]);
        for ((frames, top), steps) in waiting.chain([(&frames, stood)]).zip(steps) {
            let returns = frames.list().iter().skip(1).map(|frame| frame.return_to);
            for (place, was) in returns.chain([top]).enumerate() {
                let step = steps.get(place);
                let stays = step.is_some_and(|step| matches!(step.came, Came::There));
                let open = was.map_or(0, |was| captures_at(crossing.from, was));
                left.extend(core::iter::repeat_n(!stays, open));
            }
        }
        let position = self.running.last().and_then(|step| step.position);
        let came = self.running.last().map(|step| &step.came);
        let writing = match came {
            Some(Came::There) => Writing::Goes,
            Some(Came::After | Came::Restarted { .. }) | None => Writing::Left,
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
            writing,
            left,
        }
    }
}

/// Every position that the story goes on at where it stood at `stood`.
fn positions_of(stood: Whereabouts<'_>) -> impl Iterator<Item = Position> {
    let waiting = stood.threads.stacks();
    let waiting = waiting.flat_map(|(frames, resume)| frames.returns().chain([resume]));
    let choices = stood.choices.raised();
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
    forms: Option<Vec<(Position, Option<Placed>)>>,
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
        let choices = stood.choices.raised().map(|(address, frames, target)| {
            let offered = self.choice(address, frames, target);
            let is_lost = offered.is_none() && self.forms.is_none();
            (!is_lost).then_some(offered)
        });
        let choices = choices.collect::<Option<_>>()?;
        Some(Translation {
            running,
            waiting,
            choices,
        })
    }

    /// The instruction that raises a choice, which was the one at `address`, and where its frames go on, whose newest goes on at `target` once it is taken. `None` where the frame that offers it is dropped or its flow begins again.
    fn choice(
        &self,
        address: Address,
        frames: &Frames,
        target: Position,
    ) -> Option<(Address, Vec<Step>)> {
        let steps = self.steps(frames, Some(target))?;
        let last = steps.last()?;
        let is_whole = steps.len() == frames.depth();
        if !is_whole || matches!(last.came, Came::Restarted { .. }) {
            return None;
        }
        let position = last.position?;
        let body = self.crossing.to.sequence(position.sequence())?;
        body.chunks().get(position.entry())?;
        let raising = raising(self.crossing.to, position);
        Some((raising.unwrap_or(address), steps))
    }

    /// Where `position` stands now.
    fn place(&self, position: Position) -> Option<Placed> {
        let there = |position: Position| Placed {
            position,
            arrival: Arrival::There,
            statement: position.at(0),
        };
        let Some(forms) = &self.forms else {
            return self.crossing.kept_exactly(position).map(there);
        };
        let kept = self.crossing.kept(position).map(there);
        kept.or_else(|| {
            let placed = forms.iter().find(|(held, _)| *held == position);
            placed.and_then(|(_, placed)| *placed)
        })
    }

    /// Where each frame of the call stack `frames` goes on, whose newest frame goes on at `top`. `None` where one of them has no place.
    fn steps(&self, frames: &Frames, top: Option<Position>) -> Option<Vec<Step>> {
        let list = frames.list();
        let translates = self.forms.is_some();
        let mut above = list.iter().skip(1);
        let dropped = above.position(|frame| translates && self.is_dropped(frame.symbol));
        let kept = dropped.map_or(list.len(), |place| place.saturating_add(1));
        let returns = list.iter().skip(1).map(|frame| frame.return_to);
        let mut steps = Vec::with_capacity(kept);
        for (place, was) in returns.chain([top]).take(kept).enumerate() {
            let Some(was) = was else {
                steps.push(Step {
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

    /// The step that begins a scene or a branch again, where the frame at `place` of `frames` stood at `was` and stands at `now`, in a flow whose parameters are other ones now and which the frame holds as it was entered. The scene of a branch comes first, since its body goes to the branch again.
    fn restart(&self, was: Position, now: Position, frames: &Frames, place: usize) -> Option<Step> {
        let Crossing { from, to, .. } = self.crossing;
        let was_in = flows_of(from, was.sequence());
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
                Some(position) => self.settle(part, position, &step.came, heap, kept),
                None => part.blocks.clear(),
            }
            beneath = Some(step);
        }
        Frames::of_parts(parts)
    }

    /// Makes the blocks and the scopes of the frame `part` those of `position`, which it came to by `came`.
    fn settle(
        &self,
        part: &mut FrameParts,
        position: Position,
        came: &Came,
        heap: &mut Heap,
        kept: &dyn Fn(CellId) -> Option<Value>,
    ) {
        let blocks = blocks_around(self.to, position.sequence());
        let flows = scopes_of_flows(self.to, position.sequence());
        let flows = flows.iter().flatten().count();
        let depth = depth_at(self.to, position, &blocks, flows);
        part.blocks = blocks;
        match came {
            Came::There => {}
            Came::After => part.scopes.truncate(depth),
            Came::Restarted { was, now } => {
                part.scopes.truncate(depth.min(flows.saturating_add(1)));
                part.scopes.resize_with(depth, Vec::new);
                bind_again(&mut part.scopes, flows, (was, now), heap, kept);
            }
        }
    }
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
