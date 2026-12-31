//! Giving a VM the next version of its program.
//!
//! An update is applied, checked and linked before the VM changes, so one that is declined leaves the VM and its story as they were. An update that is taken leaves the story as [`Vm::reset`] leaves it, but for the globals: where nothing that the declarations of the program could depend on changed, they do not run, and every global keeps what it holds. [`Declarations`] says which of the two happened.
//!
//! The snapshots and the beat history stay either way. A snapshot is taken to the new program when the story goes back to it, from the program it was captured in, so one that an edit leaves without a place has its place again once a later edit gives it back. The choices noted on the beats are taken there at once, and one that the program no longer has is forgotten.
//!
//! Within one generation of a program's tables every id means the same in each version, and the story takes up the strings and the globals that are new. A program of another generation has given out its ids anew, so its declarations always run, and what the snapshots hold of the symbols of the one before is renumbered as the program says. A symbol it dropped goes on as one that names nothing and keeps its label.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::{Chunk, ChunkId, Instruction, Program, SequenceId, SymbolId};

use super::count::Counts;
use super::globals::Globals;
use super::land::{flow_symbol, in_function};
use super::link::Linked;
use super::place::Marked;
use super::translate::Crossing;
use super::{Declared, Story, Vm, link};
use crate::error::SetProgramError;
use crate::heap::Tracking;
use crate::host::Host;
use crate::story_part::StoryPart;
use crate::value::SymbolRef;

/// The generation of a symbol that no program has any longer, whose number is its place among [`Lost`]: no program's tables are of that generation, since a program lists what became of the symbols of each one before its own.
const LOST: u32 = u32::MAX;

/// The labels of the symbols that a value of the story names and that a program's tables no longer hold, each once, by which text goes on naming them.
#[derive(Clone, Debug, Default)]
pub(super) struct Lost(Vec<Box<[u8]>>);

impl Lost {
    /// The reference that stands for the symbol labelled `label` from now on. An anonymous symbol, whose name begins with a NUL, is told from every other by `is_named`, and two of them are never one.
    fn lose(&mut self, label: &[u8], is_named: bool) -> SymbolRef {
        let mut held = self.0.iter();
        let place = held.position(|held| is_named && **held == *label);
        let place = place.unwrap_or_else(|| {
            self.0.push(label.into());
            self.0.len().saturating_sub(1)
        });
        SymbolRef::new(u32::try_from(place).unwrap_or(u32::MAX), LOST)
    }

    /// The label of the symbol that `symbol` stands for, or `None` for one that is not lost.
    pub(super) fn label(&self, symbol: SymbolRef) -> Option<&[u8]> {
        let place = usize::try_from(symbol.symbol()).ok()?;
        let label = self.0.get(place).filter(|_| symbol.generation() == LOST);
        label.map(AsRef::as_ref)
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
        story.ended = None;
        story.take_up(&was, program, Arc::new(linked));
        story.heap.track_writes(Tracking::Off);
        story.heap.take_changed();
        story.counts = Counts::new(story.program.counted());
        story.seed_afresh(&mut self.host);
        if carries {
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
        if !crossing.keeps_tables() {
            self.renumber(was, crossing);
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

    /// Gives each symbol of `was` that a value names the number it has now, in the heap and in what the snapshots hold beside it.
    fn renumber(&mut self, was: &Program, crossing: Crossing<'_>) {
        let (from, to) = (was.generation(), crossing.generation());
        let lost = &mut self.lost;
        let mut gone: BTreeMap<SymbolId, SymbolRef> = BTreeMap::new();
        let mut renumber = |reference: SymbolRef| {
            let is_named = reference.generation() == from;
            let Some(symbol) = was.symbol(reference.symbol()).filter(|_| is_named) else {
                return reference;
            };
            if let Some(now) = crossing.symbol(symbol) {
                return SymbolRef::new(now.get(), to);
            }
            *gone.entry(symbol).or_insert_with(|| {
                let name = was.symbol_name(symbol).unwrap_or_default();
                let label = was.symbol_label(symbol).unwrap_or_default();
                lost.lose(label, !name.starts_with(&[0]))
            })
        };
        self.heap.renumber(&mut renumber);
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

/// The code of the functions of a program: each body that is inside one, with the flow it is in and its statements, and each statement that defines one.
fn functions_of(program: &Program) -> (Vec<FunctionBody<'_>>, BTreeSet<ChunkId>) {
    let mut bodies = Vec::new();
    let mut defining = BTreeSet::new();
    for body in program.sequences() {
        if in_function(program, body.id()) {
            let chunks = body.chunks().iter().map(AsRef::as_ref).collect();
            bodies.push((body.id(), flow_symbol(program, body.id()), chunks));
        } else {
            let chunks = body.chunks().iter();
            let chunks = chunks.filter(|chunk| defines_function(chunk));
            defining.extend(chunks.map(|chunk| chunk.id()));
        }
    }
    (bodies, defining)
}

/// A body inside a function: its id, the flow it is in and its statements.
type FunctionBody<'program> = (SequenceId, Option<SymbolId>, Vec<&'program Chunk>);

/// Whether a statement defines a function: it exports a symbol that is no label, whose export is the instruction that counts it.
fn defines_function(chunk: &Chunk) -> bool {
    chunk.exports().iter().any(|export| {
        let at = chunk.code().get(export.at as usize);
        at != Some(&Instruction::Visit(export.symbol))
    })
}
