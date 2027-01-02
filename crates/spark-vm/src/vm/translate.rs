//! Taking where a story stood in one version of its program to where that is in another.
//!
//! A story stands in the frames of its threads and of the choices it raised, each of which goes on at a position. [`Crossing::translation`] finds a place for every one of them before anything moves, and gives none where one has no place, so a story either goes back whole or stays. It keeps a position whose statement the program still holds, and finds any other by its form ([`super::placement`]).
//!
//! Where the program still holds every one of those positions, the story goes on with everything it held: a call in a function whose parameters changed ends with the arguments it was given. Otherwise a frame goes on only as far as the code it stands in still fits what it holds, by the rules that `stack` gives.
//!
//! A position is not held where a loop around it runs by variables that the frame has not got, as one that was a `while` and is a `for` now does: the frame then goes on after that loop.
//!
//! - `stack` says where each frame of a call stack goes on, and takes a story there. A save that is loaded into another program goes by it too.
//! - `around` says what was around a frame, and which of its variables it keeps: those of each block that is still there. A block that an edit wrote around its position opens a scope of its own, and the scopes of one that an edit took away are closed.

mod around;
mod stack;

use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use spark_program::{Address, Program, SequenceId, SymbolId, SymbolKind};

use super::capture::Place;
use super::choice::Choices;
use super::flow::Position;
use super::frame::{Frames, LocalSlot};
use super::land::{flow_symbol, is_written_at};
use super::place;
use super::placement::{Arrival, Form, Forms, Placed, Placer, next_after, raising, same_place};
use super::thread::Threads;
use crate::heap::Heap;
use crate::snapshot::Placement;

use stack::entry_of;

pub(crate) use around::{Block, FlowWas, LOOP_VARIABLE, LoopVariables, Surroundings};
pub(crate) use stack::{
    Begun, Binding, Came, Stack, Stand, Step, Translation, Walk, binding_of, fill_beneath,
    parameters_of, steps,
};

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

    /// The instruction that raises the choice which the one at `choice` raised, or `None` where the program no longer has the choice.
    pub(super) fn choice(&self, choice: Address) -> Option<Address> {
        if self.keeps_statements && self.to.chunk(choice.chunk()).is_some() {
            return Some(choice);
        }
        let mut forms = Forms::new(self.from);
        let form = forms.choice(choice)?;
        Placer::new(self.to, &forms.source(), usize::MAX).choice(&form)
    }

    /// Where `position` stands, where the program still holds the statement it is in, or the body it is at the end of, and the loops around that go on with what the frame holds. The start of a statement is right after the one before it for as long as both are held, so a statement that was written between the two runs.
    fn kept(&self, position: Position, entered: Option<SymbolId>) -> Option<Position> {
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
        self.keeps_loops(position, now, entered).then_some(now)
    }

    /// Whether every loop around `now` goes on with what a frame holds that stood at `was` and was entered at what is `entered` now. None is around a frame of a function that stands in the statement the function is written in.
    fn keeps_loops(&self, was: Position, now: Position, entered: Option<SymbolId>) -> bool {
        is_written_at(self.to, entered, now)
            || self.surroundings(was).loop_left(self.to, now).is_none()
    }

    /// What was around `position` in the first program.
    fn surroundings(&self, position: Position) -> Surroundings {
        Surroundings::of(self.from, position, |flow| self.symbol(flow))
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
        self.held(position, before).map(next_after)
    }

    /// Where `position` stands, where the program still holds it as it was: its statement, and the code that enters the scene or the branch it is in and the scene of that branch. The end of a body is right after its last statement, so a statement that was written there runs.
    fn kept_exactly(&self, position: Position, entered: Option<SymbolId>) -> Option<Position> {
        let was = self.from.sequence(position.sequence())?.chunks();
        let is_end = self.keeps_statements && position.entry() >= was.len();
        let last = is_end.then_some(position);
        let last = last.and_then(|position| self.after_the_one_before(position));
        let last = last.filter(|now| self.keeps_loops(position, *now, entered));
        let now = last.or_else(|| self.kept(position, entered))?;
        if is_written_at(self.to, entered, now) {
            return Some(now);
        }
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

impl Whereabouts<'_> {
    /// Every position that the story goes on at, each with what the frame that stands there was entered at.
    fn positions(self) -> impl Iterator<Item = (Position, Option<SymbolId>)> {
        let of = |frames: &Frames, top: Option<Position>| {
            let returns = frames.list().iter().skip(1).map(|frame| frame.return_to);
            let frames = frames.list().iter().zip(returns.chain([top]));
            let stood = frames.filter_map(|(frame, at)| Some((at?, frame.symbol)));
            stood.collect::<Vec<_>>()
        };
        let waiting = self.threads.stacks();
        let waiting = waiting.flat_map(move |(frames, resume)| of(frames, Some(resume)));
        let choices = self.choices.offers();
        let choices = choices.flat_map(move |(_, frames, target)| of(frames, Some(target)));
        let running = of(self.frames, self.position);
        running.into_iter().chain(waiting).chain(choices)
    }
}

impl Crossing<'_> {
    /// Where a story that stood at `stood` goes on in the second program, or `None` where the program has no place for it. `heap` is the story's.
    pub(super) fn translation(
        &self,
        stood: Whereabouts<'_>,
        heap: &Heap,
        placement: Placement,
    ) -> Option<Translation> {
        let exact = self.translation_by(stood, heap, None);
        match placement {
            Placement::Exact => exact,
            Placement::Translated => exact.or_else(|| {
                let mut forms = Forms::new(self.from);
                let positions = stood.positions();
                let positions = positions.map(|(position, entered)| {
                    let entered = entered.and_then(|symbol| self.symbol(symbol));
                    (position, entered)
                });
                let mut written: Vec<(Position, Option<SymbolId>, Option<Form>)> = Vec::new();
                for (position, entered) in positions {
                    if self.kept(position, entered).is_none()
                        && written.iter().all(|(held, ..)| *held != position)
                    {
                        written.push((position, entered, forms.position(position)));
                    }
                }
                let source = forms.source();
                let mut placer = Placer::new(self.to, &source, usize::MAX);
                let placed = written.into_iter().map(|(position, entered, form)| {
                    let placed = form.and_then(|form| placer.position(&form, entered));
                    (position, placed)
                });
                let placed: Vec<(Position, Option<Placed>)> = placed.collect();
                self.translation_by(stood, heap, Some(&placed))
            }),
        }
    }

    /// The place `place`, where a story stood in the first program, as `translation` says it is in the second, once `heap` holds what it held then. An address of an instruction that the program no longer holds stays what it is, since it names nothing else for as long as the program's tables only grow.
    pub(super) fn taken(&self, place: Place, translation: Translation, heap: &mut Heap) -> Place {
        let flow = |flow| self.symbol(flow);
        let mut place = translation.apply(place, self.to, flow, heap);
        place.last_sequence = place.last_sequence.and_then(|body| self.body(body));
        if !self.keeps_tables {
            place.previous = None;
            place.line.forget_all_addresses();
        }
        place
    }

    /// Where the story goes on, where `placed` says where the positions stand that the program does not hold as they were. Every position has to be held exactly where there is none.
    fn translation_by(
        &self,
        stood: Whereabouts<'_>,
        heap: &Heap,
        placed: Option<&[(Position, Option<Placed>)]>,
    ) -> Option<Translation> {
        let placement = match placed {
            Some(_) => Placement::Translated,
            None => Placement::Exact,
        };
        let walk = |frames, top| {
            let mut stack = Held {
                crossing: *self,
                heap,
                frames,
                top,
                placed,
            };
            steps(self.to, &mut stack, placement)
        };
        let running = walk(stood.frames, stood.position)?;
        let waiting = stood.threads.stacks().map(|(frames, resume)| {
            let walk = walk(frames, Some(resume))?;
            walk.position()?;
            Some(walk)
        });
        let waiting = waiting.collect::<Option<_>>()?;
        let choices = stood.choices.offers().map(|(address, frames, target)| {
            let walk = walk(frames, Some(target)).filter(Walk::goes_on_there);
            let offered = walk.and_then(|walk| {
                let raising = raising(self.to, walk.position()?);
                let raising = raising.or_else(|| {
                    let held = self.to.chunk(address.chunk());
                    held.filter(|_| self.keeps_statements).map(|_| address)
                });
                Some((raising?, walk))
            });
            let is_lost = offered.is_none() && placed.is_none();
            (!is_lost).then_some(offered)
        });
        Some(Translation {
            running,
            waiting,
            choices: choices.collect::<Option<_>>()?,
        })
    }
}

/// A call stack of a snapshot.
struct Held<'find> {
    crossing: Crossing<'find>,
    heap: &'find Heap,
    frames: &'find Frames,
    /// Where the newest frame goes on.
    top: Option<Position>,
    /// Where the positions stand that the program does not hold as they were, or `None` where every position has to be held exactly.
    placed: Option<&'find [(Position, Option<Placed>)]>,
}

impl Held<'_> {
    /// Where `frame` went on.
    fn was(&self, frame: usize) -> Option<Position> {
        let above = self.frames.list().get(frame.saturating_add(1));
        above.map_or(self.top, |above| above.return_to)
    }
}

impl Stack for Held<'_> {
    fn depth(&self) -> usize {
        self.frames.depth()
    }

    fn is_dropped(&mut self, frame: usize) -> bool {
        let Crossing { from, to, .. } = self.crossing;
        let symbol = self.frames.list().get(frame).and_then(|frame| frame.symbol);
        let was = symbol.and_then(|symbol| binding_of(from, symbol));
        let now = self.symbol(frame);
        was.is_some() && now.and_then(|symbol| binding_of(to, symbol)) != was
    }

    fn place(&mut self, frame: usize) -> Stand {
        let Some(was) = self.was(frame) else {
            return Stand::Nowhere;
        };
        let there = |position: Position| Placed {
            position,
            arrival: Arrival::There,
            statement: position.at(0),
        };
        let entered = self.symbol(frame);
        let now = match self.placed {
            None => self.crossing.kept_exactly(was, entered).map(there),
            Some(placed) => self.crossing.kept(was, entered).map(there).or_else(|| {
                let mut found = placed.iter().filter(|(held, _)| *held == was);
                found.next()?.1
            }),
        };
        now.map_or(Stand::Lost, Stand::At)
    }

    fn leaves_loop(&mut self, _statement: Position) {}

    fn surroundings(&mut self, frame: usize, _placed: Placed) -> Surroundings {
        let was = self.was(frame);
        was.map_or_else(Surroundings::default, |was| self.crossing.surroundings(was))
    }

    fn holds(&self, frame: usize, scope: usize, written: &[u8]) -> bool {
        let (name, number) = place::declaration(written);
        let name = self.heap.find(name);
        let is_it = |local: &LocalSlot| Some(local.name) == name && local.number == number;
        self.frames.locals_in(frame, scope).iter().any(is_it)
    }

    fn symbol(&mut self, frame: usize) -> Option<SymbolId> {
        let symbol = self.frames.list().get(frame)?.symbol?;
        self.crossing.symbol(symbol)
    }

    fn called_at(&self, frame: usize, return_to: Option<Position>) -> Option<Address> {
        let frame = self.frames.list().get(frame)?;
        self.crossing
            .call(frame.called_at?, frame.return_to?, return_to)
    }

    fn begun(&self, frame: usize, _step: Option<&Step>) -> Option<Begun> {
        let was = self.was(frame);
        was.map(|was| Begun::at(self.crossing.from, was))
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

    use crate::fixture::{Silent, run, vm};
    use crate::save::Save;
    use crate::snapshot::{Placement, RestoreError, SaveHistory, SnapshotId, SnapshotKind};
    use crate::story_part::StoryPart;
    use crate::vm::{RunOptions, Status, Stop, Vm};

    /// Where the story of `vm` stands, with everything that its frames hold. A load makes the closures of a save anew, so each stands there without its number.
    fn place(vm: &Vm<Silent>) -> String {
        let story = &vm.story;
        let frames = (&story.frames, &story.threads, &story.choices);
        let line = (&story.stack, &story.line, story.paused);
        let stands = alloc::format!("{:?} {frames:?} {line:?}", story.position);
        let number = "ClosureId(Key { slot: ";
        let mut parts = stands.split(number);
        let first = parts.next().unwrap();
        let others = parts.map(|part| part.trim_start_matches(char::is_numeric));
        [first]
            .into_iter()
            .chain(others)
            .collect::<Vec<_>>()
            .join(number)
    }

    /// The save `text` as the TypeScript VM writes it, which says of no block how many scopes it has.
    fn without_scopes(text: &str) -> Save {
        let said = (0..9).map(|scopes| alloc::format!(r#","scopes":{scopes}"#));
        let text = said.fold(String::from(text), |text, said| text.replace(&said, ""));
        assert!(!text.contains("scopes"));
        Save::parse(&text).unwrap()
    }

    /// What the next runs of the story of `vm` stop at, up to a menu or its end.
    fn stops(vm: &mut Vm<Silent>) -> Vec<Stop> {
        let mut stops = Vec::new();
        while vm.standing().status == Status::Ready || stops.is_empty() {
            stops.push(run(vm));
        }
        stops
    }

    /// Gives the story of `vm` the program that `now` makes of its own and has it go back to `snapshot`. A save of the snapshot has to take the story to the same place, and without the scopes of each block to where it goes on alike, and the answer is what a load of it tells.
    fn take_up(vm: &mut Vm<Silent>, snapshot: SnapshotId, now: &[u8]) -> Vec<String> {
        let save = vm.to_save_at(snapshot, "", SaveHistory::Beat).unwrap();
        vm.set_program(now).unwrap();
        vm.load_save(&without_scopes(&save)).unwrap();
        let without = (vm.story.position, stops(vm));
        let told = vm.load_save(&Save::parse(&save).unwrap()).unwrap();
        let loaded = place(vm);
        assert_eq!((vm.story.position, stops(vm)), without);
        vm.restore(snapshot, Placement::Translated).unwrap();
        assert_eq!(loaded, place(vm));
        assert_eq!(told.report.exact, told.report.warnings.is_empty());
        told.report.warnings
    }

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
            | Stop::DepthLimit) => panic!("{other:?}"),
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
    fn a_loop_goes_on_with_its_variables_from_a_save_that_names_no_parameters_of_its_scene() {
        let mut vm = vm(&nested(&[("a", 1)]));
        assert_eq!(shown(&mut vm), text("One."));
        let save = vm.to_save("").unwrap();
        let named = r#","params":[]"#;
        assert!(save.contains(named), "{save}");

        let save = Save::parse(&save.replace(named, "")).unwrap();

        assert!(vm.load_save(&save).unwrap().report.exact);
        assert_eq!(shown(&mut vm), text("1"));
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

    #[test]
    fn a_function_that_binds_its_arguments_in_a_scene_whose_parameters_changed_goes_on_there() {
        let story = |parameters: &[&str], before: usize| {
            let entry = 4;
            let code = [
                Code::sym("\0f"),
                Code::MakeClosure {
                    captures: 0,
                    arity: 1,
                },
                Code::set("f"),
                Code::Jump { to: entry + 4 },
                Code::local("a"),
                Code::EnterBlock(0),
                Code::Void,
                Code::Return,
            ];
            let returning = Statement::new(&[Code::Nil, Code::Return]);
            let body = Body::new(BodyKind::Function, &[], entry + 2).of(&[line("In."), returning]);
            let defining = Statement::new(&code).export("\0f", entry).block(body);
            let call = [Code::get("f"), Code::Int(5), Code::call_value(1), Code::Pop];
            let inside = [defining, Statement::new(&[Code::jump_sym("caller")])];
            let start = Statement::new(&[Code::Int(7), Code::jump_sym("s")]);
            let mut story = after_others(before, &[start]);
            story.add_scene(Scene::named("s", &inside).parameters(parameters));
            story.add_scene(Scene::named(
                "caller",
                &[Statement::new(&call), line("After.")],
            ));
            story.declare(Statement::new(&[Code::Nil, Code::global("f")]));
            story
        };
        let was = story(&["a"], 40);
        let mut vm = vm(&was);
        let options = RunOptions {
            steps: Some(1),
            ..RunOptions::default()
        };
        while vm.story.frames.depth() == 1 {
            vm.run(&options);
        }
        vm.run(&options);
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        let now = story(&["a", "b"], 0).pack_anew(&was);
        vm.set_program(&now).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_eq!(vm.story.frames.depth(), 2);
        let position = vm.story.position.unwrap();
        assert_eq!((position.entry(), position.instruction()), (1, 5));
        assert_eq!(shown(&mut vm), text("In."));
        assert_eq!(shown(&mut vm), text("After."));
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

            take_up(&mut vm, snapshot, &capturing(edited).pack());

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
        take_up(&mut vm, snapshot, &now.pack_anew(&was));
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

    #[test]
    fn a_frame_keeps_the_variables_of_the_block_it_was_in_where_an_edit_took_the_ones_around_away()
    {
        let inner = scoped("a", &[local("x", 2), line("One."), show("x")]);
        let lines = [local("p", 3), local("q", 4), inner, line("Last.")];
        let once = [scoped("b", &lines), line("After.")];
        let twice = [
            scoped("c", &[local("x", 5), scoped("b", &lines)]),
            line("After."),
        ];
        let now = [&lines[..], &[line("After.")]].concat();
        let expected = [text("2"), text("Last."), text("After.")].concat();

        for was in [once, twice] {
            assert_eq!(shown_after(&was, &now, None), expected);
        }
    }

    #[test]
    fn a_loop_goes_on_where_a_save_leaves_open_which_of_the_scopes_has_its_variables() {
        let [condition, one] = [("", 0), ("a", 1)];
        let was = nested(&[condition, one, condition]);
        let mut vm = vm(&was);
        assert_eq!(shown(&mut vm), text("One."));
        let save = vm.to_save("").unwrap();

        vm.set_program(&nested(&[one]).pack_anew(&was)).unwrap();
        let loaded = vm.load_save(&without_scopes(&save)).unwrap();

        assert!(loaded.report.exact);
        assert_eq!(shown(&mut vm), text("1"));
        assert_eq!(shown(&mut vm), text("After."));
    }

    #[test]
    fn what_a_function_captured_stays_where_the_statements_of_its_caller_and_of_what_it_entered_went()
     {
        let story = |before: usize, value: i32, words: &str, is_tunnel: bool| {
            let call = [Code::call("f", 0), Code::Pop, Code::Int(value), Code::Pop];
            let mut story = after_others(before, &[Statement::new(&call), line("After.")]);
            let saying = |words: &str, then: &[Code], last: &[Code]| {
                let end = [
                    Code::EndString(CaptureForm::String),
                    Code::Out,
                    Code::Newline,
                    Code::Void,
                ];
                let begin = [Code::BeginString, Code::text(words)];
                Statement::new(&[&begin, then, &end, last].concat())
            };
            let enter = if is_tunnel {
                vec![Code::tunnel("g")]
            } else {
                vec![Code::call("g", 0), Code::Pop]
            };
            let of_f = saying("f:", &enter, &[Code::Return]);
            story.function(Function::named("f").statements(&[of_f]));
            let then = [Code::text("end")];
            if is_tunnel {
                let back = Statement::new(&[Code::Void, Code::TunnelReturn]);
                story.add_scene(Scene::named(
                    "g",
                    &[saying(words, &then, &[Code::Pop]), back],
                ));
            } else {
                let of_g = saying(words, &then, &[Code::Return]);
                story.function(Function::named("g").statements(&[of_g]));
            }
            story
        };
        for is_tunnel in [false, true] {
            let was = story(40, 1, "g:", is_tunnel);
            let mut vm = vm(&was);
            let options = RunOptions {
                steps: Some(1),
                ..RunOptions::default()
            };
            while vm.story.line.begun().captures.len() < 2 {
                vm.run(&options);
            }
            vm.run(&options);
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            let now = story(0, 2, "G:", is_tunnel).pack_anew(&was);
            let told = take_up(&mut vm, snapshot, &now);

            assert_eq!(told.len(), 2, "{told:?}");
            assert_eq!(shown(&mut vm), text("f:"));
            assert_eq!(shown(&mut vm), text("After."));
        }
    }

    #[test]
    fn a_frame_was_pushed_by_no_instruction_of_a_statement_that_is_not_the_one_that_made_the_call()
    {
        let enter = Statement::new(&[Code::Int(1), Code::Pop, Code::tunnel("under")]);
        let story = |before: usize, statement: Statement| {
            let mut story = after_others(before, &[statement, line("After.")]);
            let back = Statement::new(&[Code::Void, Code::TunnelReturn]);
            let under = [line("One."), line("Two."), back];
            story.add_scene(Scene::named("under", &under));
            story
        };
        let edited = Statement::new(&[Code::Int(2), Code::Pop, Code::tunnel("under")]);
        let around = scoped("a", core::slice::from_ref(&enter));
        for (now, is_there) in [(enter.clone(), true), (edited, false), (around, false)] {
            let was = story(40, enter.clone());
            let mut vm = vm(&was);
            assert_eq!(shown(&mut vm), text("One."));
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            let told = take_up(&mut vm, snapshot, &story(0, now).pack_anew(&was));

            let pushed = vm.story.frames.list().last().unwrap().called_at;
            assert_eq!((told, pushed.is_some()), (Vec::new(), is_there));
            assert_eq!(shown(&mut vm), text("Two."));
            assert_eq!(shown(&mut vm), text("After."));
        }
    }

    #[test]
    fn a_function_written_in_a_loop_goes_on_binding_and_returning_whatever_became_of_the_loop() {
        let story = |before: usize, around: &[(&str, i32)]| {
            let entry = 4;
            let code = [
                Code::sym("written"),
                Code::MakeClosure {
                    captures: 0,
                    arity: 1,
                },
                Code::set("f"),
                Code::Jump { to: entry + 4 },
                Code::local("a"),
                Code::EnterBlock(0),
                Code::Void,
                Code::Return,
            ];
            let body = Body::new(BodyKind::Function, &[], entry + 2).of(&[line("In."), show("a")]);
            let defining = Statement::new(&code).export("written", entry).block(body);
            let mut inside = vec![defining, Statement::new(&[Code::jump_sym("caller")])];
            for (name, value) in around {
                let begin = [Code::Int(*value), Code::local(name)];
                let begin = [&[Code::BeginScope], &begin[..]].concat();
                let code = [&*begin, &[Code::EnterBlock(0), Code::EndScope]].concat();
                let mut body = Body::new(BodyKind::Loop, &[], 4).of(&inside);
                body.scopes = 1;
                inside = vec![Statement::new(&code).block(body)];
            }
            inside.push(line("After the loop."));
            let mut story = after_others(before, &inside);
            let call = [Code::get("f"), Code::Int(5), Code::call_value(1), Code::Pop];
            let caller = [Statement::new(&call), line("After.")];
            story.add_scene(Scene::named("caller", &caller));
            story.declare(Statement::new(&[Code::Nil, Code::global("f")]));
            story
        };
        let one = ("__forIdx$", 1);
        let step = RunOptions {
            steps: Some(1),
            ..RunOptions::default()
        };
        for now in [
            &[("__forIdx$", 2)][..],
            &[("__forIn_iter$", 1)],
            &[one, ("__forIdx$", 3)],
            &[],
        ] {
            let was = story(40, &[one]);
            let mut vm = vm(&was);
            while vm.story.frames.depth() == 1 {
                vm.run(&step);
            }
            let binding = vm.capture(SnapshotKind::Keyframe);
            assert_eq!(shown(&mut vm), text("In."));
            assert_eq!(shown(&mut vm), text("5"));
            vm.run(&step);
            assert_eq!(vm.story.frames.depth(), 2);
            let returning = vm.capture(SnapshotKind::Keyframe);
            let now = story(0, now).pack_anew(&was);

            assert_eq!(take_up(&mut vm, binding, &now), Vec::<String>::new());
            assert_eq!(shown(&mut vm), text("In."));
            assert_eq!(shown(&mut vm), text("5"));
            assert_eq!(shown(&mut vm), text("After."));
            vm.restore(returning, Placement::Translated).unwrap();
            assert_eq!(shown(&mut vm), text("After."));
        }
    }

    #[test]
    fn a_statement_that_writes_a_function_stays_in_the_loop_that_an_edit_left_around_it() {
        let entry = 4;
        let code = [
            Code::sym("written"),
            Code::MakeClosure {
                captures: 0,
                arity: 1,
            },
            Code::set("f"),
            Code::Jump { to: entry + 4 },
            Code::local("a"),
            Code::EnterBlock(0),
            Code::Void,
            Code::Return,
        ];
        let body = Body::new(BodyKind::Function, &[], entry + 2).of(&[line("In.")]);
        let defining = Statement::new(&code).export("written", entry).block(body);
        let inside = [defining, line("After.")];
        let around = |value: i32, inside: &[Statement]| {
            let begin = [Code::BeginScope, Code::Int(value), Code::local("__forIdx$")];
            let code = [&begin[..], &[Code::EnterBlock(0), Code::EndScope]].concat();
            let mut body = Body::new(BodyKind::Loop, &[], 4).of(inside);
            body.scopes = 1;
            Statement::new(&code).block(body)
        };
        let story = |before: usize, inside: &[Statement]| {
            let mut story = after_others(before, &[around(1, inside), line("Last.")]);
            story.declare(Statement::new(&[Code::Nil, Code::global("f")]));
            story
        };
        let was = story(40, &[around(2, &inside)]);
        let mut vm = vm(&was);
        let options = RunOptions {
            steps: Some(9),
            ..RunOptions::default()
        };
        vm.run(&options);
        assert_eq!(vm.story.stack.len(), 1);
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        let told = take_up(&mut vm, snapshot, &story(0, &inside).pack_anew(&was));

        assert_eq!(told, Vec::<String>::new());
        assert_eq!(shown(&mut vm), text("After."));
        assert_eq!(shown(&mut vm), text("Last."));
    }

    #[test]
    fn a_branch_that_an_edit_made_a_scene_or_a_scene_that_it_made_a_branch_binds_its_own_parameters()
     {
        let body = [line("One."), show("a"), line("Two.")];
        let story = |before: usize, outer: &str, inner: &str, parameters: &[&str]| {
            let begin = Statement::new(&[Code::Int(1), Code::jump_sym("outer")]);
            let given = (10..).take(parameters.len()).map(Code::Int);
            let given: Vec<Code> = given.chain([Code::jump_sym(inner)]).collect();
            let mut story = after_others(before, &[begin]);
            let scene = Scene::named("outer", &[Statement::new(&given)]);
            story.add_scene(scene.parameters(&[outer]));
            story.add_scene(Scene::named(inner, &body).parameters(parameters));
            story
        };
        let (branch, scene) = ("outer.inner", "inner");
        for outer in ["s", "a"] {
            for (from, to) in [(branch, scene), (scene, branch), (branch, branch)] {
                let was = story(40, outer, from, &["a"]);
                let mut vm = vm(&was);
                assert_eq!(shown(&mut vm), text("One."));
                let snapshot = vm.capture(SnapshotKind::Keyframe);
                let now = story(0, outer, to, &["a", "b"]).pack_anew(&was);

                let told = take_up(&mut vm, snapshot, &now);

                assert_eq!(told.len(), 1, "{outer} {from} {to} {told:?}");
                for words in ["One.", "10", "Two."] {
                    assert_eq!(shown(&mut vm), text(words), "{outer} {from} {to}");
                }
            }
        }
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
        take_up(&mut vm, snapshot, &version(1).pack_anew(&version(0)));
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

        take_up(
            &mut vm,
            snapshot,
            &story("now", 0).pack_anew(&story("was", 40)),
        );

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

        take_up(&mut vm, snapshot, &story(2, "Choose").pack());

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

        take_up(&mut vm, snapshot, &now.pack_anew(&was));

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

            let told = take_up(&mut vm, snapshot, &story(hidden, 8, 0).pack_anew(&was));

            assert_eq!(shown(&mut vm), text(shown_next));
            let is_left = "In 'start', at statement 0: a frame inside the loop resumes after it, since the loop's code differs.";
            let expected = (shown_next == "After.").then_some(is_left);
            assert_eq!(told, Vec::from_iter(expected));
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

        take_up(&mut vm, snapshot, &story("now", 0).pack_anew(&was));

        assert_eq!(began(&vm), Some(0));
    }
}
