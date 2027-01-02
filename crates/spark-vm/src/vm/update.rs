//! Giving a VM the next version of its program.
//!
//! An update is applied, checked and linked before the VM changes, so one that is declined leaves the VM and its story as they were. An update that is taken leaves the story as [`Vm::reset`] leaves it, but for the globals: where nothing that the declarations of the program could depend on changed, they do not run, and every global keeps what it holds. [`Declarations`] says which of the two happened.
//!
//! The snapshots and the beat history stay either way. A snapshot is taken to the new program when the story goes back to it, from the program it was captured in, so one that an edit leaves without a place has its place again once a later edit gives it back. The choices noted on the beats are taken there at once, and one that the program no longer has is forgotten.
//!
//! Within one generation of a program's tables every id means the same in each version, and the story takes up the strings and the globals that are new. A program of another generation has given out its ids anew, so its declarations always run, and what the snapshots hold of the symbols of the one before is renumbered as the program says. A symbol it dropped goes on as one that names nothing and keeps its label, until a version has a symbol of its name again.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::{Chunk, ChunkId, Instruction, Place, Program, SequenceId, SymbolId};

use super::count::Counts;
use super::digest::KnownDigests;
use super::globals::Globals;
use super::land::{flow_symbol, in_function};
use super::link::Linked;
use super::place::Marked;
use super::translate::Crossing;
use super::{Declared, Story, Vm, link};
use crate::error::SetProgramError;
use crate::heap::{Heap, Tracking};
use crate::host::Host;
use crate::story_part::StoryPart;
use crate::value::SymbolRef;

/// The generation of a symbol that no program has any longer, whose number is its place among [`Lost`]: no program's tables are of that generation, since a program lists what became of the symbols of each one before its own.
const LOST: u32 = u32::MAX;

/// The symbols that a value of the story names and that a program's tables no longer hold. The place of one that no value names any longer, or that a version has again, is free for another.
#[derive(Clone, Debug, Default)]
pub(crate) struct Lost(Vec<Option<LostSymbol>>);

/// A symbol that a program's tables no longer hold.
#[derive(Clone, Debug)]
struct LostSymbol {
    /// Its name, by which a later version has it again, or `None` for an anonymous one, which none has.
    name: Option<Box<[u8]>>,
    /// Its label, by which an error names it.
    label: Box<[u8]>,
    /// The label that a reader is shown.
    shown: Vec<u8>,
}

impl Lost {
    /// The reference that stands for the symbol from now on that `program` calls `symbol`.
    fn lose(&mut self, program: &Program, symbol: SymbolId) -> SymbolRef {
        let name = program.symbol_name(symbol);
        let name = name.filter(|name| !name.starts_with(&[0]));
        let lost = LostSymbol {
            name: name.map(Box::from),
            label: program.symbol_label(symbol).unwrap_or_default().into(),
            shown: program.shown_label(symbol).unwrap_or_default(),
        };
        let place = name.and_then(|name| self.named(name));
        place.map_or_else(|| self.hold(lost), Self::reference)
    }

    /// The reference that stands for a symbol that a save says the program of its story had: one of the name `name`, or an anonymous one, which its label tells from others.
    pub(crate) fn read(&mut self, name: Option<&[u8]>, label: &[u8]) -> SymbolRef {
        let mut held = self.0.iter();
        let place = match name {
            Some(name) => self.named(name),
            None => held.position(|held| {
                let held = held.as_ref().filter(|held| held.name.is_none());
                held.is_some_and(|held| *held.label == *label)
            }),
        };
        let lost = LostSymbol {
            name: name.map(Box::from),
            label: label.into(),
            shown: label.to_vec(),
        };
        place.map_or_else(|| self.hold(lost), Self::reference)
    }

    /// The name of the symbol that `symbol` stands for, or its label where it has none, as a save writes it. `None` for a symbol that is not lost.
    pub(crate) fn written(&self, symbol: SymbolRef) -> Option<(Option<&[u8]>, &[u8])> {
        let lost = self.get(symbol)?;
        Some((lost.name.as_deref(), &lost.label))
    }

    /// The place of the symbol of the name `name`.
    fn named(&self, name: &[u8]) -> Option<usize> {
        let mut held = self.0.iter();
        held.position(|held| held.as_ref().and_then(|held| held.name.as_deref()) == Some(name))
    }

    /// Holds `lost` where a place is free, and gives the reference that stands for it.
    fn hold(&mut self, lost: LostSymbol) -> SymbolRef {
        let place = self.0.iter().position(Option::is_none);
        let place = place.unwrap_or_else(|| {
            self.0.push(None);
            self.0.len().saturating_sub(1)
        });
        if let Some(free) = self.0.get_mut(place) {
            *free = Some(lost);
        }
        Self::reference(place)
    }

    /// The reference that stands for the symbol at `place` among them.
    fn reference(place: usize) -> SymbolRef {
        SymbolRef::new(u32::try_from(place).unwrap_or(u32::MAX), LOST)
    }

    /// Takes out those that `program` has a symbol of the same name for, and gives what each is now by the reference that stood for it, which nothing may name from then on.
    fn take_found(&mut self, program: &Program) -> BTreeMap<SymbolRef, SymbolRef> {
        let mut found = BTreeMap::new();
        let names = self.0.iter().enumerate();
        let places =
            names.filter_map(|(place, lost)| Some((lost.as_ref()?.name.as_deref()?, place)));
        let places: BTreeMap<&[u8], usize> = places.collect();
        if places.is_empty() {
            return found;
        }
        let count = u32::try_from(program.symbol_count()).unwrap_or(u32::MAX);
        for symbol in (0..count).filter_map(|number| program.symbol(number)) {
            let name = program.symbol_name(symbol);
            if let Some(place) = name.and_then(|name| places.get(name)) {
                let now = SymbolRef::new(symbol.get(), program.generation());
                found.insert(Self::reference(*place), now);
            }
        }
        for (place, lost) in self.0.iter_mut().enumerate() {
            if found.contains_key(&Self::reference(place)) {
                *lost = None;
            }
        }
        found
    }

    /// Forgets those that the last collection of `heap` came to no value of, right after it.
    pub(super) fn forget_freed(&mut self, heap: &Heap) {
        for (place, lost) in self.0.iter_mut().enumerate() {
            if !heap.reached(Self::reference(place)) {
                *lost = None;
            }
        }
        while self.0.last().is_some_and(Option::is_none) {
            self.0.pop();
        }
    }

    fn get(&self, symbol: SymbolRef) -> Option<&LostSymbol> {
        let place = usize::try_from(symbol.symbol()).ok()?;
        let lost = self.0.get(place).filter(|_| symbol.generation() == LOST);
        lost?.as_ref()
    }

    /// The label by which an error names the symbol that `symbol` stands for, or `None` for one that is not lost.
    pub(super) fn label(&self, symbol: SymbolRef) -> Option<&[u8]> {
        self.get(symbol).map(|lost| &*lost.label)
    }

    /// The label that a reader is shown of the symbol that `symbol` stands for, or `None` for one that is not lost.
    pub(super) fn shown_label(&self, symbol: SymbolRef) -> Option<&[u8]> {
        self.get(symbol).map(|lost| &*lost.shown)
    }
}

/// What became of a story's declared globals when its VM was given the next version of the program.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Declarations {
    /// They carried over: each global holds what it held, no declaration ran, and every id of a table or a function is as good as it was.
    Carried,
    /// The declarations ran again, and every id of a table or a function that was handed out names nothing any longer.
    Rerun,
}

impl<H: Host> Vm<H> {
    /// Replaces the program with its next version, which the packed update `update` makes of it, and leaves the story at the beginning of that, as [`Vm::reset`] does. The snapshots and the beat history stay.
    ///
    /// The declared globals carry over where the update changes no declaration, no constant's name and no code inside a function, since a declaration may call any function, and where neither a warning that the declarations raised nor a write to a constant's table asks for them to run again. Otherwise the declarations run, and the second part of the answer is what they raised and decided. The writer of an update writes the whole program where the two versions share no table, and `update` may be that.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::{Program, UpdateError};
    /// use spark_vm::{Declarations, Placement, RunOptions, SetProgramError, SnapshotKind, Vm, VmOptions};
    ///
    /// let (area, case) = ("program-updates", "keeps-the-history-and-a-checkpoint-taken-before-it-restores-exa-a73ef5f8");
    /// let program = Arc::new(Program::from_bytes(&spark_corpus::program(area, case)?)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// vm.run(&RunOptions::default());
    /// let after_one = vm.capture(SnapshotKind::Keyframe);
    /// let two = vm.run(&RunOptions::default());
    ///
    /// let updates = spark_corpus::updates(area, case)?;
    /// let update = &updates.first().ok_or("an update")?.update;
    /// let (declarations, _) = vm.set_program(update)?;
    /// assert_eq!(declarations, Declarations::Carried);
    /// let again = vm.set_program(update);
    /// assert!(matches!(again, Err(SetProgramError::Update(UpdateError::WrongBase { .. }))));
    ///
    /// vm.restore(after_one, Placement::Translated)?;
    /// assert_eq!(vm.run(&RunOptions::default()), two);
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`SetProgramError::Update`] when `update` was made of another program than this one, or is none, and [`SetProgramError::Link`] when the program it makes calls a library function that the VM does not have, or holds an instruction that it does not run. The VM then plays the program and the story it did.
    pub fn set_program(
        &mut self,
        update: &[u8],
    ) -> Result<(Declarations, Declared), SetProgramError> {
        let story = &mut self.story;
        let was = Arc::clone(&story.program);
        let program = Arc::new(was.with_update(update)?);
        let linked = story.linked.updated(&was, &program, &story.library)?;
        let carries = story.carries_declarations(&program);
        story.abandon();
        story.watches.leave_story();
        story.loaded = None;
        story.ended = None;
        story.take_up(&was, program, Arc::new(linked));
        story.track_writes(Tracking::Off);
        story.digests = KnownDigests::default();
        story.version = story.version.saturating_add(1);
        story.counts = Counts::new(story.program.counted());
        story.seed_afresh(&mut self.host);
        if carries {
            story.forget_changes();
            story.globals.link(story.linked.globals(), &mut story.heap);
            story.place_at_beginning();
            story.untouched = false;
            story.collect_when_wanted();
            return Ok((Declarations::Carried, Declared::default()));
        }
        story.begin_operation();
        story.globals = Globals::new(story.linked.globals(), &mut story.heap);
        story.refs.begin_story();
        let declared = story.run_declarations(&mut self.host);
        story.forget_changes();
        story.place_at_beginning();
        story.untouched = true;
        Ok((Declarations::Rerun, declared))
    }
}

impl Story {
    /// Whether the globals that the declarations gave their values are what those of `program`, the next version, would give them, but for what the story has written since.
    fn carries_declarations(&self, program: &Program) -> bool {
        self.initial.is_clean()
            && !self.heap.is_constant_written()
            && declares_alike(&self.program, program)
    }

    /// Goes on with `program`, which is linked as `linked` and is the next version of `was`, where the story stands nowhere: what the snapshots and the beats hold is good in it, and the story is at none of them.
    fn take_up(&mut self, was: &Program, program: Arc<Program>, linked: Arc<Linked>) {
        let crossing = Crossing::new(was, &program);
        self.base = None;
        self.history
            .go_on_in_program(&mut self.snapshots, |choice| crossing.choice(choice));
        self.let_go_of_freed();
        let found = self.lost.take_found(&program);
        if !crossing.keeps_tables() || !found.is_empty() {
            self.renumber(was, crossing, &found);
        }
        if !crossing.keeps_tables() {
            self.strings.clear();
            self.texts.clear();
            self.methods.clear();
            self.marked.clear();
        }
        self.beginning = Self::beginning_of(&program);
        self.program = program;
        self.linked = linked;
        self.intern_strings();
    }

    /// Gives each symbol of `was` that a value names the number it has now, wherever the story, its declarations, its snapshots or a caller hold the value, and each lost one of `found` the number that it has again.
    fn renumber(
        &mut self,
        was: &Program,
        crossing: Crossing<'_>,
        found: &BTreeMap<SymbolRef, SymbolRef>,
    ) {
        let (from, to) = (was.generation(), crossing.generation());
        let lost = &mut self.lost;
        let mut gone: BTreeMap<SymbolId, SymbolRef> = BTreeMap::new();
        let mut renumber = |reference: SymbolRef| {
            if let Some(now) = found.get(&reference) {
                return *now;
            }
            let is_named = reference.generation() == from && !crossing.keeps_tables();
            let Some(symbol) = was.symbol(reference.symbol()).filter(|_| is_named) else {
                return reference;
            };
            if let Some(now) = crossing.symbol(symbol) {
                return SymbolRef::new(now.get(), to);
            }
            *gone.entry(symbol).or_insert_with(|| {
                let again = crossing.symbol_named_as(symbol);
                let again = again.map(|now| SymbolRef::new(now.get(), to));
                again.unwrap_or_else(|| lost.lose(was, symbol))
            })
        };
        self.heap.renumber(&mut renumber);
        self.globals.renumber(&mut renumber);
        self.initial.renumber(&mut renumber);
        self.refs.renumber(&mut renumber);
        for captured in self.snapshots.all_captured_mut() {
            captured.renumber(&mut renumber);
        }
    }

    /// Takes the strings of the program that the story does not hold yet into its heap, and with each what the instructions that name it mean by it.
    pub(super) fn intern_strings(&mut self) {
        let program = Arc::clone(&self.program);
        let linked = Arc::clone(&self.linked);
        let heap = &mut self.heap;
        for string in program.strings().iter().skip(self.strings.len()) {
            self.strings.push(heap.intern(string));
            self.texts.push(None);
            let method = string.strip_prefix(link::METHOD_PREFIX);
            self.methods.push(method.map(|method| heap.intern(method)));
            self.marked.push(Marked::of(string, heap));
        }
        let names = linked.names().iter().zip(program.strings().iter());
        for (text, (name, string)) in self.texts.iter_mut().zip(names) {
            if name.story_text && text.is_none() {
                let text_of = |text: &[u8]| StoryPart::Text { text: text.into() };
                let parts = Some(string).filter(|string| !string.is_empty());
                *text = Some(heap.new_text(parts.map(text_of).into_iter().collect()));
            }
        }
    }
}

/// Whether what `now` runs to give a story its globals is what `was` ran: the same declarations in the same order, with the same constants among them, and the same code inside every function.
fn declares_alike(was: &Program, now: &Program) -> bool {
    let is_same = |id: &ChunkId| was.chunk(*id) == now.chunk(*id);
    let constants = |program: &Program| {
        let names = program.constant_names().map(Box::from);
        names.collect::<BTreeSet<Box<[u8]>>>()
    };
    now.continues(was)
        && was.is_luau() == now.is_luau()
        && was.initialization() == now.initialization()
        && now.initialization().iter().all(is_same)
        && constants(was) == constants(now)
        && functions_of(was) == functions_of(now)
}

/// The code that a declaration can come to beside its own: each body that is inside a function or a block of a declaration, with the flow it is in and its statements, and each statement that defines a function.
fn functions_of(program: &Program) -> (Vec<Reached<'_>>, BTreeMap<ChunkId, &Arc<Chunk>>) {
    let mut bodies = Vec::new();
    let mut defining = BTreeMap::new();
    for body in program.sequences() {
        let flow = flow_symbol(program, body.id());
        let is_block = matches!(body.place(), Place::Block { .. });
        if in_function(program, body.id()) || (is_block && flow.is_none()) {
            bodies.push((body.id(), flow, body.chunks()));
        } else {
            let chunks = body.chunks().iter();
            let chunks = chunks.filter(|chunk| defines_function(chunk));
            defining.extend(chunks.map(|chunk| (chunk.id(), chunk)));
        }
    }
    (bodies, defining)
}

/// A body that a declaration can come to: its id, the flow it is in and its statements.
type Reached<'program> = (SequenceId, Option<SymbolId>, &'program [Arc<Chunk>]);

/// Whether a statement defines a function: it exports a symbol that is no label, whose export is the instruction that counts it.
fn defines_function(chunk: &Chunk) -> bool {
    chunk.exports().iter().any(|export| {
        let at = chunk.code().get(export.at as usize);
        at != Some(&Instruction::Visit(export.symbol))
    })
}

#[cfg(test)]
mod tests {
    use alloc::collections::BTreeMap;
    use alloc::sync::Arc;
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Scene, Statement};
    use spark_program::{Decision, Instruction, IntrinsicOp, Program, Truth, UpdateError};

    use super::{Declarations, declares_alike};
    use crate::error::{LinkError, SetProgramError};
    use crate::fixture::{Silent, address_where, called, library, number, run, text, vm, vm_with};
    use crate::heap::{Table, Tracking};
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::reactive::Deps;
    use crate::refs::ValueRef;
    use crate::search::{Verdict, WriteSummary};
    use crate::snapshot::{Placement, SnapshotKind};
    use crate::value::{SurfaceValue, SymbolRef, Value};
    use crate::vm::{ConditionTaken, DefinitionName, RunOptions, Status, Stop, Vm};

    /// Why an update was declined.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Why {
        WrongBase,
        Malformed,
        UnknownFunction,
    }

    fn why_of(error: &SetProgramError) -> Option<Why> {
        match error {
            SetProgramError::Update(UpdateError::WrongBase { .. }) => Some(Why::WrongBase),
            SetProgramError::Update(UpdateError::Malformed(_)) => Some(Why::Malformed),
            SetProgramError::Link(LinkError::UnknownFunction { .. }) => Some(Why::UnknownFunction),
            SetProgramError::Update(UpdateError::WrongEntries { .. })
            | SetProgramError::Link(LinkError::Instruction { .. }) => None,
        }
    }

    /// The code that writes `words` as a line.
    fn line(words: &str) -> Statement {
        Statement::new(&[Code::text(words), Code::Newline])
    }

    /// A statement that adds 1 to the global `n`, and one that shows it.
    fn counted() -> [Statement; 2] {
        let add = [
            Code::get("n"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::global("n"),
        ];
        let show = [Code::get("n"), Code::Out, Code::Newline];
        [Statement::new(&add), Statement::new(&show)]
    }

    /// The declaration of the global `name` as `value`.
    fn store(name: &str, value: Code) -> Statement {
        Statement::new(&[value, Code::global(name)])
    }

    /// A story of three counted lines, a function `twice` that a global holds, and the scenes `more` after its own.
    fn story(more: &[&str]) -> Packed {
        let mut story = Packed::new();
        story.scene(&[counted(), counted(), counted()].concat());
        let twice = [
            Code::get("n"),
            Code::get("n"),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::Return,
        ];
        story.function(Function::named("twice").body(&twice));
        story.declare(store("n", Code::Int(0)));
        story.declare(store("f", Code::sym("twice")));
        for name in more {
            story.add_later(Scene::named(name, &[line(name)]));
        }
        story
    }

    /// The VM of [`story`], whose story stands inside its second line.
    fn inside_a_line() -> Vm<Silent> {
        let mut vm = vm(&story(&[]));
        run(&mut vm);
        let options = RunOptions {
            steps: Some(6),
            ..RunOptions::default()
        };
        assert_eq!(vm.run(&options).stop, Stop::StepLimit);
        assert_eq!(vm.standing().status, Status::Paused);
        vm
    }

    /// Everything that the story of `vm` does from where it stands.
    fn played_on(vm: &mut Vm<Silent>) -> Vec<Stop> {
        let mut stops = Vec::new();
        while !matches!(stops.last(), Some(Stop::Ended { .. })) {
            stops.push(run(vm));
        }
        stops
    }

    /// What the global `name` holds.
    fn held(vm: &mut Vm<Silent>, name: &str) -> Value {
        let story = &mut vm.story;
        let name = story.heap.intern(name.as_bytes());
        let slot = story.globals.slot_of(name).unwrap();
        story.globals.get(slot, &story.heap).unwrap()
    }

    /// The reference that names what the global `name` holds.
    fn given_out(vm: &mut Vm<Silent>, name: &str) -> ValueRef {
        let held = held(vm, name);
        vm.story.refs.ref_of(&vm.story.heap, held)
    }

    #[test]
    fn an_update_that_is_declined_leaves_the_story_inside_the_line_it_was_in() {
        let area = "program-updates";
        let case = "in-a-scene-that-one-edit-deletes-and-the-next-gives-back-has-it-b9248787";
        let of_another = spark_corpus::updates(area, case).unwrap().remove(1).update;
        let mut unknown = story(&["unlinked"]);
        unknown.function(Function::named("odd").body(&[Code::run_std("no such", 0)]));
        let mut unread = story(&[]).pack();
        unread.truncate(50);

        let expected = played_on(&mut inside_a_line());
        for (update, why) in [
            (of_another, Why::WrongBase),
            (unread, Why::Malformed),
            (unknown.pack(), Why::UnknownFunction),
        ] {
            let mut vm = inside_a_line();
            let (standing, program) = (vm.standing(), Arc::clone(vm.program()));

            let error = vm.set_program(&update).unwrap_err();

            assert_eq!(why_of(&error), Some(why), "{error}");
            assert_eq!(vm.standing(), standing);
            assert!(Arc::ptr_eq(vm.program(), &program));
            assert_eq!(played_on(&mut vm), expected);
        }
    }

    #[test]
    fn a_function_given_out_after_each_of_many_updates_is_one_reference() {
        let names = ["a", "b", "c", "d", "e", "f", "g", "h"];
        let mut vm = vm(&story(&[]));
        let mut given = Vec::new();
        let mut held = Vec::new();
        for count in 1..=names.len() {
            let update = story(&names[..count]).pack();
            let (declarations, _) = vm.set_program(&update).unwrap();
            assert_eq!(declarations, Declarations::Carried);
            given.push(given_out(&mut vm, "f"));
            run(&mut vm);
            held.push(vm.story.refs.len());
        }

        assert!(given.iter().all(|id| *id == given[0]));
        assert!(held.iter().all(|entries| *entries == held[0]));
    }

    #[test]
    fn a_function_given_out_after_each_of_many_updates_that_renumber_it_is_one_reference_at_a_time()
    {
        let mut vm = vm(&story(&[]));
        let mut held = Vec::new();
        for round in 0..8 {
            let start = Function::named("first").body(&[Code::Return]);
            let mut other = Packed::new();
            if round % 2 == 0 {
                other.function(start);
            }
            let twice = [Code::Int(round), Code::Return];
            other.function(Function::named("twice").body(&twice));
            other.declare(store("f", Code::sym("twice")));
            let (declarations, _) = vm.set_program(&other.pack_anew(&story(&[]))).unwrap();
            assert_eq!(declarations, Declarations::Rerun);
            given_out(&mut vm, "f");
            held.push(vm.story.refs.len());
        }

        assert!(held.iter().all(|held| *held == 1), "{held:?}");
    }

    #[test]
    fn the_globals_carry_over_an_update_that_adds_a_scene_and_the_story_begins_again() {
        let mut vm = vm(&story(&[]));
        run(&mut vm);
        run(&mut vm);

        let (declarations, declared) = vm.set_program(&story(&["more"]).pack()).unwrap();

        assert_eq!(declarations, Declarations::Carried);
        assert!(declared.diagnostics.is_empty() && declared.conditions.is_empty());
        assert_eq!(vm.standing().status, Status::Ready);
        assert_eq!(vm.global("n"), Ok(number(2.0)));
        run(&mut vm);
        assert_eq!(vm.global("n"), Ok(number(3.0)));
        assert_eq!(called(&mut vm, "twice"), Ok(vec![number(6.0)]));
    }

    #[test]
    fn the_declarations_run_again_where_one_of_them_or_a_function_is_another_one() {
        let changed_function = {
            let mut changed = Packed::new();
            changed.scene(&[counted(), counted(), counted()].concat());
            changed.function(Function::named("twice").body(&[Code::get("n"), Code::Return]));
            changed.declare(store("n", Code::Int(0)));
            changed.declare(store("f", Code::sym("twice")));
            changed
        };
        let mut one_more = story(&[]);
        one_more.declare(store("late", Code::Int(7)));

        for update in [changed_function, one_more] {
            let mut vm = vm(&story(&[]));
            run(&mut vm);
            let given = given_out(&mut vm, "f");

            let (declarations, _) = vm.set_program(&update.pack()).unwrap();

            assert_eq!(declarations, Declarations::Rerun);
            assert_eq!(vm.global("n"), Ok(number(0.0)));
            assert!(!vm.story.refs.hold(&vm.story.heap, &given));
        }
    }

    #[test]
    fn a_program_declares_alike_only_where_everything_a_declaration_can_run_is_the_same() {
        let read = |story: &Packed| Program::from_bytes(&story.pack()).unwrap();
        let was = read(&story(&[]));
        assert!(declares_alike(&was, &read(&story(&["more"]))));
        let mut helped = story(&[]);
        helped.function(Function::named("help"));
        assert!(!declares_alike(&was, &read(&helped)));
        let anew = story(&[]).pack_anew(&story(&[]));
        assert!(!declares_alike(&was, &Program::from_bytes(&anew).unwrap()));
    }

    #[test]
    fn write_tracking_is_off_after_an_update_and_the_changed_set_is_empty() {
        let write = [
            Code::get("t"),
            Code::Int(1),
            Code::get("n"),
            Code::StoreIndex,
        ];
        let table = [Code::MakeTable { pairs: 0 }, Code::global("t")];
        let story = |more: &[&str]| {
            let mut story = story(more);
            story.declare(Statement::new(&table));
            story.function(Function::named("write").body(&write));
            story
        };
        let mut vm = vm(&story(&[]));
        vm.track_writes(Tracking::On);
        vm.track_changes(Tracking::On);
        called(&mut vm, "write").unwrap();
        assert_eq!(vm.take_write_summary().tables.len(), 1);
        run(&mut vm);
        called(&mut vm, "write").unwrap();

        vm.set_program(&story(&["more"]).pack()).unwrap();

        assert_eq!(vm.take_write_summary(), WriteSummary::default());
        assert!(vm.take_changes() == Deps::default());
        run(&mut vm);
        called(&mut vm, "write").unwrap();
        assert_eq!(vm.take_write_summary(), WriteSummary::default());
        assert!(vm.take_changes() != Deps::default());

        let mut rerun = story(&["more"]);
        rerun.declare(Statement::new(&write));
        let (declarations, _) = vm.set_program(&rerun.pack()).unwrap();
        assert_eq!(declarations, Declarations::Rerun);
        assert!(vm.take_changes() == Deps::default());
        vm.reset(Some(1));
        assert!(vm.take_changes() == Deps::default());
    }

    #[test]
    fn a_function_that_a_snapshot_holds_is_the_same_one_once_an_update_gave_its_symbol_another_id()
    {
        let mut vm = vm(&story(&[]));
        run(&mut vm);
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        let mut anew = Packed::new();
        let shown = [
            Code::get("f"),
            Code::sym("twice"),
            Code::Intrinsic(IntrinsicOp::Equal),
            Code::Return,
        ];
        anew.function(Function::named("same").body(&shown));
        let mut later = anew.clone();
        for part in [&mut anew, &mut later] {
            part.scene(&[counted(), counted(), counted()].concat());
            part.function(Function::named("twice").body(&[Code::Int(5), Code::Return]));
            part.declare(store("n", Code::Int(0)));
            part.declare(store("f", Code::Int(0)));
        }

        vm.set_program(&anew.pack_anew(&story(&[]))).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_eq!(vm.global("n"), Ok(number(1.0)));
        assert_eq!(called(&mut vm, "same"), Ok(vec![SurfaceValue::Bool(true)]));
    }

    #[test]
    fn a_function_that_the_program_dropped_keeps_its_name_until_a_version_has_it_again() {
        let mut vm = vm(&story(&[]));
        run(&mut vm);
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        let mut without = Packed::new();
        without.scene(&[counted(), counted(), counted()].concat());
        without.declare(store("n", Code::Int(0)));
        without.declare(store("f", Code::Int(0)));

        vm.set_program(&without.pack_anew(&story(&[]))).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        let Value::Symbol(symbol) = held(&mut vm, "f") else {
            panic!("the global holds the function")
        };
        assert_eq!(vm.story.lost.label(symbol), Some(&b"twice"[..]));
        assert_eq!(vm.global("n"), Ok(number(1.0)));

        let mut again = without.clone();
        again.add_later(Scene::named("other", &[line("Other.")]));
        vm.set_program(&again.pack_anew(&story(&[]))).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();
        assert_eq!(held(&mut vm, "f"), Value::Symbol(symbol));
        again.add_later(Scene::named("twice", &[line("Again.")]));
        vm.set_program(&again.pack_anew(&story(&[]))).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();
        let program = Arc::clone(vm.program());
        let mut symbols = (0..).map_while(|number| program.symbol(number));
        let twice = symbols.find(|symbol| program.symbol_name(*symbol) == Some(b"twice"));
        let twice = SymbolRef::new(twice.unwrap().get(), program.generation());
        assert_eq!(held(&mut vm, "f"), Value::Symbol(twice));
    }

    #[test]
    fn a_snapshot_comes_back_through_every_version_that_was_played_since() {
        let mut vm = vm(&story(&[]));
        let mut taken = BTreeMap::new();
        for (round, names) in [&[][..], &["a"], &["a", "b"], &["a", "b", "c"]]
            .iter()
            .enumerate()
        {
            vm.set_program(&story(names).pack()).unwrap();
            for _ in 0..=round % 3 {
                run(&mut vm);
            }
            taken.insert(vm.capture(SnapshotKind::Delta), vm.global("n").unwrap());
        }
        for (snapshot, held) in taken.iter().chain(taken.iter().rev()) {
            vm.restore(*snapshot, Placement::Exact).unwrap();
            assert_eq!(vm.global("n"), Ok(held.clone()));
            vm.reset(Some(1));
        }
    }

    #[test]
    fn a_global_that_the_snapshot_does_not_hold_has_what_its_declaration_gave_it() {
        let mut vm = vm(&story(&[]));
        run(&mut vm);
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        let mut more = story(&[]);
        more.declare(store("late", Code::str("first")));

        vm.set_program(&more.pack()).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_eq!(vm.global("late"), Ok(text("first")));
        assert_eq!(vm.global("n"), Ok(number(1.0)));
    }

    #[test]
    fn a_dropped_function_that_a_version_has_again_is_the_one_that_the_story_and_a_caller_hold() {
        let mut vm = vm(&story(&[]));
        run(&mut vm);
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        let mut without = Packed::new();
        without.scene(&[counted(), counted(), counted()].concat());
        without.declare(store("n", Code::Int(0)));
        without.declare(store("f", Code::Int(0)));
        vm.set_program(&without.pack_anew(&story(&[]))).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();
        let given = given_out(&mut vm, "f");
        let Value::Symbol(lost) = held(&mut vm, "f") else {
            panic!("the global holds the function")
        };

        without.add_later(Scene::named("twice", &[line("Again.")]));
        let (declarations, _) = vm.set_program(&without.pack_anew(&story(&[]))).unwrap();

        assert_eq!(declarations, Declarations::Carried);
        let Value::Symbol(found) = held(&mut vm, "f") else {
            panic!("the global holds the function")
        };
        assert_ne!(found, lost);
        assert_eq!(found.generation(), vm.program().generation());
        assert_eq!(given_out(&mut vm, "f"), given);
        assert_eq!(vm.story.refs.len(), 1);
        let program = Arc::clone(vm.program());
        assert!(vm.story.lost.take_found(&program).is_empty());
    }

    #[test]
    fn a_dropped_function_is_forgotten_once_no_value_names_it() {
        let holding = |round: usize| {
            let name = alloc::format!("\0fn{round}");
            let mut story = Packed::new();
            story.function(Function::named(&name).body(&[Code::Return]));
            story.declare(store("f", Code::sym(&name)));
            story
        };
        let mut vm = vm(&holding(0));
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        vm.set_program(&holding(1).pack_anew(&holding(0))).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();
        let Value::Symbol(lost) = held(&mut vm, "f") else {
            panic!("the global holds the function")
        };
        collect(&mut vm);
        assert!(vm.story.lost.label(lost).is_some());

        vm.reset(Some(1));
        vm.release_snapshot(snapshot);
        collect(&mut vm);
        assert!(vm.story.lost.0.is_empty());
    }

    /// Has the heap collect.
    fn collect(vm: &mut Vm<Silent>) {
        while !vm.story.heap.wants_collection() {
            let garbage = Table::with_capacity(4096, 0).unwrap();
            vm.story.heap.new_table(garbage);
        }
        vm.story.collect_when_wanted();
    }

    #[test]
    fn a_digest_is_found_again_after_an_update_that_renumbers_what_a_keyframe_holds() {
        let mut anew = Packed::new();
        anew.function(Function::named("first"));
        anew.scene(&[counted(), counted(), counted()].concat());
        anew.function(Function::named("twice").body(&[Code::Int(5), Code::Return]));
        anew.declare(store("n", Code::Int(0)));
        anew.declare(store("f", Code::sym("twice")));
        let digest = |asks_before: bool| {
            let mut vm = vm(&story(&[]));
            run(&mut vm);
            let snapshot = vm.capture(SnapshotKind::Keyframe);
            if asks_before {
                assert!(vm.snapshot_digest(snapshot).is_some());
            }
            vm.set_program(&anew.pack_anew(&story(&[]))).unwrap();
            vm.snapshot_digest(snapshot).unwrap()
        };

        assert_eq!(digest(true), digest(false));
    }

    #[test]
    fn a_verdict_that_waits_is_taken_in_the_next_version() {
        let decide = [
            Code::True,
            Code::JumpIfFalse {
                to: 5,
                truth: Truth::Story,
                decision: Decision::Site,
            },
            Code::text("Yes."),
            Code::Newline,
            Code::Done,
            Code::text("No."),
            Code::Newline,
        ];
        let mut story = Packed::new();
        story.scene(&[Statement::new(&decide)]);
        let mut vm = vm(&story);
        let site = address_where(&vm, |code| matches!(code, Instruction::JumpIfFalse { .. }));
        vm.set_decisions(&[Verdict::Condition { site, value: false }]);
        story.add_later(Scene::named("more", &[line("More.")]));

        vm.set_program(&story.pack()).unwrap();

        let conditions = vm.run(&RunOptions::default()).conditions;
        assert_eq!(conditions, [ConditionTaken { site, value: false }]);
    }

    /// `define_in(name, kind, parent)`: defines an empty table.
    fn define_in(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let table = context.new_table(0, 0)?;
        let [name, kind, parent] = [0, 1, 2].map(|place| context.value(place));
        context.define_in_kinds(table, DefinitionName { name, kind }, parent);
        Ok(0)
    }

    #[test]
    fn a_definition_waits_after_going_back_only_where_the_story_has_the_kind_it_is_of() {
        let define = |name: &str, parent: Code| {
            Statement::new(&[
                Code::str(name),
                Code::str("item"),
                parent,
                Code::run_std("define_in", 3),
            ])
        };
        let mut now = Packed::new();
        now.declare(define("axe", Code::Nil));
        now.declare(define("bow", Code::str("late")));
        let mut with_kind = Packed::new();
        with_kind.declare(define("axe", Code::Nil));

        for (was, is_waiting) in [(with_kind, false), (Packed::new(), true)] {
            let mut library = library();
            library.define("define_in", Builtin::new(define_in));
            let mut vm = vm_with(&was, library);
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            vm.set_program(&now.pack_anew(&was)).unwrap();
            assert!(vm.story.definitions.waiting().bytes() > 0);
            vm.restore(snapshot, Placement::Translated).unwrap();

            assert_eq!(vm.story.definitions.waiting().bytes() > 0, is_waiting);
        }
    }

    #[test]
    fn a_definition_waits_after_going_back_whatever_locals_the_story_has_or_had() {
        let story = |hides: bool| {
            let mut story = Packed::new();
            let hiding = Statement::new(&[Code::Int(1), Code::local("item")]);
            let hiding = hides.then_some(hiding).into_iter().collect();
            let beats = [counted(), counted(), counted()].concat();
            story.scene(&[hiding, beats].concat());
            story.declare(store("n", Code::Int(0)));
            story
        };
        for (hides_then, hides_now) in [(false, true), (true, false), (true, true)] {
            let was = story(hides_then);
            let mut now = story(hides_now);
            now.declare(Statement::new(&[
                Code::str("bow"),
                Code::str("item"),
                Code::str("late"),
                Code::run_std("define_in", 3),
            ]));
            let mut library = library();
            library.define("define_in", Builtin::new(define_in));
            let mut vm = vm_with(&was, library);
            run(&mut vm);
            let snapshot = vm.capture(SnapshotKind::Keyframe);
            vm.set_program(&now.pack_anew(&was)).unwrap();
            run(&mut vm);
            let is_hidden = vm.story.variable_named(b"item").as_table().is_none();
            assert_eq!(is_hidden, hides_now);

            vm.restore(snapshot, Placement::Translated).unwrap();

            let is_hidden = vm.story.variable_named(b"item").as_table().is_none();
            assert_eq!(is_hidden, hides_then);
            assert!(vm.story.definitions.waiting().bytes() > 0);
        }
    }
}
