//! Capturing a story, going back to what was captured, and keeping its beats.
//!
//! A [`Captured`] is what a snapshot holds of a story. Where the story stood is small, and every snapshot copies it whole. The counts, the globals, the tables and the captured variables are many and change little, so a keyframe names all of them and a delta those that changed since the snapshot before it. A table is held as the version it had, which copies nothing until the story next writes the table.
//!
//! Going back puts all of it into the story in place: every table, function and variable is the one it was, so an id that code outside the VM holds names the same one afterwards. What there was when the snapshot was taken holds what it held then, whether or not anything in the story reached it. What was made afterwards is no part of the snapshot, and what code outside the VM still holds of it stays as it is. A field of the host's is in every version of its table, so no way back undoes one.
//!
//! A snapshot holds the program it was captured in, and what it holds by an address, a symbol's id or a count id it holds in the terms of that one. A story that plays another version of the program by then goes back to it all the same: `super::translate` finds where the positions stand in the program, and what the program declares otherwise than the one of the snapshot did, its constants and the globals the snapshot knows nothing of, is as the program's own declarations left it. A chain of deltas can span versions whose tables only grew, since an id means the same in all of them.
//!
//! What belongs to one operation, as its warnings and its count of draws do, is in no snapshot, since none is running when one is taken. Neither are the tables the library is read as, which never change, the numbers that text names tables by, which are no part of the story, and what is the caller's: its holds on tables and functions, the verdicts it gave and the summary of what the story wrote.

use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;
use core::mem;

use spark_program::{Address, Program, SequenceId};

use super::choice::Choices;
use super::count::{Counts, KeptCounts};
use super::define::WaitingDefinitions;
use super::flow::{Position, executes};
use super::frame::Frames;
use super::globals::{Globals, KeptGlobals};
use super::land::flow_symbol;
use super::output::Line;
use super::random::Random;
use super::step::Stop;
use super::thread::Threads;
use super::translate::{Crossing, GoesOn, Moved, Translation, Whereabouts};
use super::{Story, Vm};
use crate::heap::{Digest, Digester, Heap, Kept, Marker, Trace};
use crate::host::Host;
use crate::save::Anchors;
use crate::snapshot::{
    BeatRecord, History, LoadSnapshotError, Placement, RestoreError, SnapshotId, SnapshotKind,
    Snapshots, Still,
};
use crate::value::{SymbolRef, Value};

/// Where a story stands, with everything that says how it goes on from there.
#[derive(Clone, Debug)]
pub(crate) struct Place {
    pub(crate) stack: Vec<Value>,
    pub(crate) line: Line,
    pub(crate) random: Random,
    pub(crate) frames: Frames,
    pub(crate) threads: Threads,
    pub(crate) choices: Choices,
    pub(crate) position: Option<Position>,
    pub(crate) previous: Option<Address>,
    pub(crate) last_sequence: Option<SequenceId>,
    pub(crate) paused: bool,
    /// What the declarations of the story that the snapshot is of left.
    pub(crate) anchors: Arc<Anchors>,
    pub(crate) waiting: WaitingDefinitions,
}

impl Place {
    /// Where its frames go on.
    const fn stood(&self) -> Whereabouts<'_> {
        Whereabouts {
            frames: &self.frames,
            position: self.position,
            threads: &self.threads,
            choices: &self.choices,
        }
    }

    /// How many bytes it holds.
    fn bytes(&self) -> usize {
        size_of::<Self>()
            + size_of_val(&*self.stack)
            + self.line.bytes()
            + self.frames.bytes()
            + self.threads.bytes()
            + self.choices.bytes()
            + self.waiting.bytes()
    }
}

impl Digest for Captured {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        let Place {
            stack,
            line,
            random,
            frames,
            threads,
            choices,
            position,
            previous,
            last_sequence,
            paused,
            waiting,
            anchors: _,
        } = &self.place;
        to.number(self.version);
        to.list(stack.iter(), |to, value| to.value(*value));
        line.digest(to);
        let (seed, drawn) = random.state();
        to.number(seed.cast_unsigned());
        to.number(u64::from(drawn));
        frames.digest(to);
        threads.digest(to);
        choices.digest(to);
        to.option(*position, |to, position| position.digest(to));
        to.flag(*paused);
        waiting.digest(to);
        let executes = position.is_some_and(|position| executes(&self.program, position));
        to.option((!executes).then_some(()), |to, ()| {
            to.option(*previous, Digester::address);
            to.option(*last_sequence, |to, sequence| {
                to.number(u64::from(sequence.get()));
            });
        });
    }
}

impl Trace for Place {
    fn trace(&self, marker: &mut Marker<'_>) {
        self.stack.trace(marker);
        self.line.trace(marker);
        self.frames.trace(marker);
        self.threads.trace(marker);
        self.choices.trace(marker);
        self.waiting.trace(marker);
        self.anchors.trace(marker);
    }
}

/// What one snapshot holds of a story.
#[derive(Debug)]
pub(super) struct Captured {
    /// The program whose positions and counts it holds.
    program: Arc<Program>,
    /// Which of the versions that the VM played that was, counted from 0.
    version: u64,
    pub(super) place: Place,
    pub(super) counts: KeptCounts,
    pub(super) globals: KeptGlobals,
    pub(super) objects: Kept,
}

impl Captured {
    /// How many bytes it holds outside the heap.
    fn bytes(&self) -> usize {
        self.place.bytes() + self.counts.bytes() + self.globals.bytes() + self.objects.bytes()
    }

    /// Gives each symbol that a value it holds names the number that `renumber` gives for it.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        let place = &mut self.place;
        for value in &mut place.stack {
            *value = value.renumbered(renumber);
        }
        place.frames.renumber(renumber);
        place.threads.renumber(renumber);
        place.choices.renumber(renumber);
        self.globals.renumber(renumber);
        self.objects.renumber(renumber);
    }

    /// The name of the flow it stands in, where it stands in one that has a name.
    fn flow(&self) -> Option<String> {
        let sequence = self.place.position?.sequence();
        let name = self
            .program
            .symbol_name(flow_symbol(&self.program, sequence)?)?;
        Some(String::from_utf8_lossy(name).into_owned())
    }
}

impl Trace for Captured {
    fn trace(&self, marker: &mut Marker<'_>) {
        self.place.trace(marker);
        self.globals.trace(marker);
        self.objects.trace(marker);
    }
}

/// What several snapshots stood on.
struct Stood<'captured>(Vec<&'captured Captured>);

impl Trace for Stood<'_> {
    fn trace(&self, marker: &mut Marker<'_>) {
        for captured in &self.0 {
            captured.trace(marker);
        }
    }
}

/// The snapshot a story was last captured as or went back to.
#[derive(Clone, Copy, Debug)]
pub(super) struct Base {
    snapshot: SnapshotId,
    /// How many instructions the story had executed then.
    executed: u64,
    /// Whether the story was run, placed or stopped since.
    left: bool,
}

impl<H: Host> Vm<H> {
    /// Captures the story as it stands, whatever it is doing, and gives the snapshot's id. The caller holds the snapshot until [`Vm::release_snapshot`].
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Placement, RestoreError, RunOptions, SnapshotKind, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("choices", "sticky-choices-stay-sticky-after-one-is-chosen")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// let beginning = vm.capture(SnapshotKind::Keyframe);
    /// let first = vm.run(&RunOptions::default());
    /// let after = vm.capture(SnapshotKind::Delta);
    /// assert_eq!(vm.snapshot_needs(beginning), Some(vec![]));
    ///
    /// vm.restore(beginning, Placement::Translated)?;
    /// assert_eq!(vm.run(&RunOptions::default()), first);
    ///
    /// vm.release_snapshot(after);
    /// assert_eq!(vm.restore(after, Placement::Translated), Err(RestoreError::StaleSnapshot));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn capture(&mut self, kind: SnapshotKind) -> SnapshotId {
        let story = &mut self.story;
        let snapshot = story.capture(kind);
        story.hand_out(snapshot)
    }

    /// Captures the beat the story is in, and gives the snapshot's id. The caller holds the snapshot until [`Vm::release_snapshot`].
    ///
    /// Inside a line and at a menu that is the state the beat began in, where the run that began it recorded, so that going back to it plays the beat again. Otherwise it is the story as it stands. Where nothing changed since the story was at a snapshot, that snapshot is the answer, unless it is a delta and a keyframe was asked for. A snapshot taken right after a choice remembers the menu and the choice, and needs the menu's.
    pub fn capture_beat(&mut self, kind: SnapshotKind) -> SnapshotId {
        let story = &mut self.story;
        let still = story.still();
        let at = match still {
            Still::At(at) => Some(at),
            Still::Moved => None,
        };
        let held = story.history.start().or(at);
        let is_keyframe = held.is_some_and(|held| story.snapshots.is_keyframe(held));
        let kind = if is_keyframe {
            SnapshotKind::Delta
        } else {
            kind
        };
        let snapshot = match (story.history.start(), at, kind) {
            (Some(start), _, SnapshotKind::Keyframe) => story.capture_start_again(start),
            (Some(held), ..) | (None, Some(held), SnapshotKind::Delta) => {
                story.snapshots.hold(held);
                held
            }
            (None, ..) => story.capture(kind),
        };
        if story.history.start().is_none() {
            let snapshots = &mut story.snapshots;
            story
                .history
                .capture_beat(snapshots, snapshot, still, story.executed);
        }
        story.hand_out(snapshot)
    }

    /// Whether [`Vm::restore`] would take the story back to `snapshot` now.
    #[must_use]
    pub fn can_restore(&self, snapshot: SnapshotId, placement: Placement) -> bool {
        self.story.restorable(snapshot, placement).is_ok()
    }

    /// Takes the story back to `snapshot`: it stands where it stood, in the status it had, and its counts, its globals, its tables and its captured variables hold what they held. Each table and function is the one it was, so an id of one that the snapshot's story held is good. A field that the host wrote stays as the host wrote it last.
    ///
    /// The beat history is cut back to the snapshot's beat. Afterwards the story is no longer untouched.
    ///
    /// Where the snapshot was captured in an earlier version of the program, the story goes on where the snapshot's positions stand in this one. A position whose statement an edit changed is found by the source around it, or refused, as `placement` says. The program's constants hold what the program gives them, and a global that it declares and the snapshot knows nothing of holds what its declaration gave it.
    ///
    /// # Errors
    ///
    /// [`RestoreError::StaleSnapshot`] for a snapshot that was let go, and [`RestoreError::Unplaced`] where the program has no place for one of its positions, or for [`Placement::Exact`] does not hold it as it was captured. The story then stands where it stood.
    pub fn restore(
        &mut self,
        snapshot: SnapshotId,
        placement: Placement,
    ) -> Result<(), RestoreError> {
        let story = &mut self.story;
        let translation = story.restorable(snapshot, placement)?;
        story.snapshots.hold(snapshot);
        let from = story.program_of(snapshot);
        story.loaded = None;
        story.go_back(snapshot, translation);
        story.watches.leave_frames();
        let (executed, to) = (story.executed, Arc::clone(&story.program));
        let now = |choice| match from {
            Some(from) if !Arc::ptr_eq(&from, &to) => Crossing::new(&from, &to).choice(choice),
            Some(_) | None => Some(choice),
        };
        story
            .history
            .go_back(&mut story.snapshots, snapshot, executed, now);
        story.snapshots.let_go(snapshot);
        story.let_go_of_freed();
        story.collect_when_wanted();
        Ok(())
    }

    /// Loads `snapshot` as a save of it would be loaded: the story goes back to it, and the beat history is the snapshot's own beat and nothing else.
    ///
    /// # Errors
    ///
    /// [`LoadSnapshotError::StaleSnapshot`] for a snapshot that was let go, and [`LoadSnapshotError::Unloadable`] for one after a choice and one that was captured in another program. The story then stands where it stood, with the history it had.
    pub fn load_snapshot(&mut self, snapshot: SnapshotId) -> Result<(), LoadSnapshotError> {
        let story = &mut self.story;
        let program = story.program_of(snapshot);
        let program = program.ok_or(LoadSnapshotError::StaleSnapshot)?;
        let is_own = Arc::ptr_eq(&program, &story.program);
        if !is_own || story.snapshots.after(snapshot).is_some() {
            return Err(LoadSnapshotError::Unloadable);
        }
        story.snapshots.hold(snapshot);
        story.loaded = None;
        story.go_back(snapshot, None);
        story.watches.leave_frames();
        let loaded = story.capture(SnapshotKind::Delta);
        let executed = story.executed;
        story
            .history
            .load(&mut story.snapshots, loaded, snapshot, executed);
        story.snapshots.let_go(loaded);
        story.snapshots.let_go(snapshot);
        story.let_go_of_freed();
        story.collect_when_wanted();
        Ok(())
    }

    /// Ends the caller's hold on `snapshot`. The snapshot is let go once no beat of the history and no other snapshot needs it, and from then on its id names nothing. An id that names nothing, and one that was released already, is left alone.
    pub fn release_snapshot(&mut self, snapshot: SnapshotId) {
        self.story.snapshots.release(snapshot);
        self.story.let_go_of_freed();
    }

    /// The snapshots that `snapshot` cannot do without: its keyframe and the deltas it builds on, and the menu's where it is one after a choice. `None` for a snapshot that was let go.
    #[must_use]
    pub fn snapshot_needs(&self, snapshot: SnapshotId) -> Option<Vec<SnapshotId>> {
        self.story.snapshots.needs(snapshot)
    }

    /// An estimate, in bytes, of what `snapshots` hold together, where what several of them share counts once. It says nothing of what a snapshot needs and the list leaves out. `None` where one of them was let go.
    #[must_use]
    pub fn snapshots_size(&self, snapshots: &[SnapshotId]) -> Option<usize> {
        let mut distinct = snapshots.to_vec();
        distinct.sort_unstable();
        distinct.dedup();
        let captured = distinct.into_iter();
        let captured = captured.map(|snapshot| self.story.snapshots.captured(snapshot));
        let captured: Vec<&Captured> = captured.collect::<Option<_>>()?;
        let own: usize = captured.iter().map(|captured| captured.bytes()).sum();
        let objects: Vec<&Kept> = captured.iter().map(|captured| &captured.objects).collect();
        Some(own + self.story.heap.measure(&objects, &Stood(captured)))
    }

    /// The beat history, the oldest first: the points a rewind can go back to. A run that records adds the point it begins the story's first beat from, the point each line ends at and the point right after each choice. A line that ends in a menu adds none, since the start of its beat stands for the menu, and the record of that start lists the choice that was taken. Neither does a run on a story that shows a menu, which executes nothing. [`VmOptions::rewind_beats`](super::VmOptions::rewind_beats) says how many it keeps.
    #[must_use]
    pub fn history(&self) -> Vec<BeatRecord> {
        self.story.history.records(&self.story.snapshots)
    }
}

impl Story {
    /// The program that a snapshot was captured in, or `None` for one that was let go.
    pub(super) fn program_of(&self, snapshot: SnapshotId) -> Option<Arc<Program>> {
        let captured = self.snapshots.captured(snapshot)?;
        Some(Arc::clone(&captured.program))
    }

    /// Whether the story stands at the snapshot it was last captured as or went back to, with nothing executed, written or counted since. One that was captured in another version of the program is none it stands at.
    pub(super) fn still(&self) -> Still {
        let unchanged =
            self.heap.is_unwritten() && self.counts.is_unchanged() && self.globals.is_unchanged();
        let is_own = |base: &Base| {
            let captured = self.snapshots.captured(base.snapshot);
            captured.is_some_and(|captured| Arc::ptr_eq(&captured.program, &self.program))
        };
        let base = self.base.filter(|base| {
            unchanged && !base.left && base.executed == self.executed && is_own(base)
        });
        base.map_or(Still::Moved, |base| Still::At(base.snapshot))
    }

    /// Captures the story as it stands. The answer holds the snapshot, until it is let go.
    pub(super) fn capture(&mut self, kind: SnapshotKind) -> SnapshotId {
        let base = self.base.map(|base| base.snapshot);
        let takes_delta = |base: &SnapshotId| self.snapshots.takes_delta(*base);
        let parent = match kind {
            SnapshotKind::Keyframe => None,
            SnapshotKind::Delta => base.filter(takes_delta),
        };
        let place = self.standing_place();
        let (counts, globals, objects) = if parent.is_some() {
            let counts = self.counts.keep_changed();
            let globals = self.globals.keep_changed();
            (counts, globals, self.heap.keep_written())
        } else {
            let counts = self.counts.keep_all();
            let globals = self.globals.keep_all();
            (counts, globals, self.heap.keep_all())
        };
        let captured = Captured {
            program: Arc::clone(&self.program),
            version: self.version,
            place,
            counts,
            globals,
            objects,
        };
        let snapshot = self.snapshots.add(captured, parent);
        self.stand_at(snapshot);
        snapshot
    }

    /// Captures as a keyframe what `start`, the start of the beat the story is in, holds, and holds it as that start. The answer holds the snapshot, until it is let go.
    fn capture_start_again(&mut self, start: SnapshotId) -> SnapshotId {
        let chain = self.snapshots.chain(start);
        let layers = captured_in(&self.snapshots, &chain);
        let counts = each(&layers, |captured| &captured.counts);
        let globals = each(&layers, |captured| &captured.globals);
        let objects = each(&layers, |captured| &captured.objects);
        let (Some(captured), Some(globals)) = (layers.first(), Globals::keep_again(&globals))
        else {
            self.snapshots.hold(start);
            return start;
        };
        let captured = Captured {
            program: Arc::clone(&captured.program),
            version: captured.version,
            place: captured.place.clone(),
            counts: Counts::keep_again(&counts),
            globals,
            objects: self.heap.keep_again(&objects),
        };
        let again = self.snapshots.add(captured, None);
        if let Some(base) = &mut self.base
            && base.snapshot == start
        {
            base.snapshot = again;
        }
        self.history.replace_start(&mut self.snapshots, again);
        again
    }

    /// How the story goes back to `snapshot`, or why it cannot: where the snapshot's positions stand in the program, or `None` for a snapshot that was captured in the program itself.
    pub(super) fn restorable(
        &self,
        snapshot: SnapshotId,
        placement: Placement,
    ) -> Result<Option<Translation>, RestoreError> {
        let captured = self.snapshots.captured(snapshot);
        let captured = captured.ok_or(RestoreError::StaleSnapshot)?;
        if Arc::ptr_eq(&captured.program, &self.program) {
            return Ok(None);
        }
        let crossing = Crossing::new(&captured.program, &self.program);
        let stood = captured.place.stood();
        let translation = Translation::of(crossing, stood, &self.heap, placement);
        let unplaced = || RestoreError::Unplaced {
            flow: captured.flow(),
        };
        translation.map(Some).ok_or_else(unplaced)
    }

    /// Puts everything that `snapshot` holds back into the story. `translation` says where its positions stand, where it was captured in another version of the program.
    pub(super) fn go_back(&mut self, snapshot: SnapshotId, translation: Option<Translation>) {
        self.settle_writes();
        self.settle_written_cells();
        self.end_threads();
        let chain = self.snapshots.chain(snapshot);
        let layers = captured_in(&self.snapshots, &chain);
        let Some(to) = layers.first() else {
            return;
        };
        let from = Arc::clone(&to.program);
        let place = to.place.clone();
        let base = self.base.map(|base| base.snapshot);
        let between = base.and_then(|base| self.snapshots.between(base, snapshot));
        let between = between.map(|between| captured_in(&self.snapshots, &between));
        go_back_with(
            &layers,
            between.as_deref(),
            &mut self.counts,
            &mut self.globals,
            &mut self.heap,
        );
        let is_own = |captured: &&Captured| Arc::ptr_eq(&captured.program, &self.program);
        let is_linked = between
            .as_ref()
            .is_some_and(|between| layers.iter().chain(between).all(is_own));
        if let Some(translation) = translation {
            let program = Arc::clone(&self.program);
            let crossing = Crossing::new(&from, &program);
            if !crossing.keeps_tables() {
                let counts = Counts::keep_again(&each(&layers, |captured| &captured.counts));
                let counts = counts.renumbered(crossing.count_ids());
                self.counts.go_back(&[&counts], None);
            }
            let objects = each(&layers, |captured| &captured.objects);
            self.initial
                .give(&program, &objects, &mut self.globals, &mut self.heap);
            let waiting = place.waiting.clone();
            let stands = |name, kind| self.global_kind(name) == Some(kind);
            let place = Place {
                waiting: self.initial.waiting_beside(waiting, &objects, stands),
                anchors: self.initial.anchors_beside(&place.anchors),
                ..place
            };
            self.globals.link(self.linked.globals(), &mut self.heap);
            self.stand(place);
            self.translate(crossing, translation);
            self.stand_at(snapshot);
            if !crossing.keeps_tables() {
                self.base = None;
            }
        } else {
            if !is_linked {
                self.globals.link(self.linked.globals(), &mut self.heap);
            }
            self.stand(place);
            self.stand_at(snapshot);
        }
    }

    /// Makes the story stand at `place`.
    fn stand(&mut self, place: Place) {
        let Place {
            stack,
            line,
            random,
            frames,
            threads,
            choices,
            position,
            previous,
            last_sequence,
            paused,
            anchors,
            waiting,
        } = place;
        self.stack = stack;
        self.line = line;
        self.random = random;
        self.frames = frames;
        self.threads = threads;
        self.choices = choices;
        self.position = position;
        self.previous = previous;
        self.last_sequence = last_sequence;
        self.paused = paused;
        self.anchors = anchors;
        self.definitions.wait_again(waiting);
        self.untouched = false;
        self.note_gone_back();
    }

    /// Takes the story, which stands where a snapshot of the first program of `crossing` did, to where `translation` says that is in the second, which it plays. An address of an instruction that the program no longer holds stays what it is, since it names nothing else for as long as the program's tables only grow.
    fn translate(&mut self, crossing: Crossing<'_>, translation: Translation) {
        let held = (
            mem::take(&mut self.frames),
            mem::take(&mut self.threads),
            mem::take(&mut self.choices),
        );
        let Moved {
            frames,
            position,
            mut threads,
            choices,
            goes_on,
            left,
        } = translation.apply(crossing, self.position, held, &mut self.heap);
        for (cell, held) in threads.find_links(&frames) {
            self.heap.move_cell(cell, held);
        }
        self.frames = frames;
        self.threads = threads;
        self.choices = choices;
        self.position = position;
        if goes_on == GoesOn::Elsewhere {
            self.stack.truncate(self.frames.bottom());
        }
        let awaited = position.map_or(0, |position| crossing.awaited_at(position));
        self.fill_beneath(awaited);
        for (from, count) in self.line.drop_begun(&left) {
            self.frames.drop_output(from, count);
            self.threads.drop_output(from, count);
            self.choices.drop_output(from, count);
        }
        self.last_sequence = self.last_sequence.and_then(|body| crossing.body(body));
        if !crossing.keeps_tables() {
            self.previous = None;
            self.line.forget_all_addresses();
        }
    }

    /// Where the story stands, to be gone back to.
    fn standing_place(&self) -> Place {
        Place {
            stack: self.stack.clone(),
            line: self.line.clone(),
            random: self.random,
            frames: self.frames.clone(),
            threads: self.threads.clone(),
            choices: self.choices.clone(),
            position: self.position,
            previous: self.previous,
            last_sequence: self.last_sequence,
            paused: self.paused,
            anchors: Arc::clone(&self.anchors),
            waiting: self.definitions.waiting().clone(),
        }
    }

    /// Notes that the story is at `snapshot`.
    const fn stand_at(&mut self, snapshot: SnapshotId) {
        self.base = Some(Base {
            snapshot,
            executed: self.executed,
            left: false,
        });
    }

    /// Notes that the story was run, placed or stopped, so that it is at no snapshot.
    pub(super) const fn move_on(&mut self) {
        if let Some(base) = &mut self.base {
            base.left = true;
        }
    }

    /// Gives `snapshot`, which this holds, to the caller, who holds it from now on.
    fn hand_out(&mut self, snapshot: SnapshotId) -> SnapshotId {
        self.snapshots.own(snapshot);
        self.snapshots.let_go(snapshot);
        self.let_go_of_freed();
        snapshot
    }

    /// Gives up the versions of tables that the snapshots which were let go held. Where the story is over one of them, it is over the snapshot that one was a delta on from then on, with everything that one held as changed since, so the next delta and the next way back still cost what changed. It is over none where that was a keyframe.
    pub(super) fn let_go_of_freed(&mut self) {
        for freed in self.snapshots.take_freed() {
            let captured = &freed.captured;
            if let Some(base) = self.base.filter(|base| base.snapshot == freed.snapshot) {
                self.counts.list_again(&captured.counts);
                self.globals.list_again(&captured.globals);
                self.heap.list_again(&captured.objects);
                self.base = freed.parent.map(|snapshot| Base {
                    snapshot,
                    left: true,
                    ..base
                });
            }
            self.digests.forget(freed.snapshot);
            self.heap.let_go(&captured.objects);
        }
    }

    /// Notes that a run goes on. One that stands between two lines begins a beat, and where the run records, the story is kept as it stands as the start of that beat.
    pub(super) fn go_on(&mut self, history: History) {
        if !self.paused {
            match history {
                History::Record => {
                    let still = self.still();
                    let start = match still {
                        Still::At(at) => {
                            self.snapshots.hold(at);
                            at
                        }
                        Still::Moved => self.capture(SnapshotKind::Delta),
                    };
                    let snapshots = &mut self.snapshots;
                    self.history
                        .begin_beat(snapshots, start, still, self.executed);
                    self.snapshots.let_go(start);
                }
                History::Skip => self.history.leave(&mut self.snapshots),
            }
        }
        self.move_on();
        self.let_go_of_freed();
    }

    /// Notes that a run stopped for `stop`. A line that ended and a story that did are recorded as the points they are, where the run records. A menu was recorded when the run came to it, and any other stop is inside a beat.
    pub(super) fn rest(&mut self, history: History, stop: &Stop) {
        match stop {
            Stop::Beat { .. } | Stop::Ended { .. } => self.end_beat(history),
            Stop::Choices { .. }
            | Stop::Chose { .. }
            | Stop::StepLimit
            | Stop::DepthLimit
            | Stop::Breakpoint
            | Stop::Decision { .. }
            | Stop::Left { .. } => {}
        }
    }

    /// Notes that the story ended a line or itself, which is recorded as the point it is, where the run records.
    pub(super) fn end_beat(&mut self, history: History) {
        self.history.end_start(&mut self.snapshots);
        self.record_end(history);
    }

    /// Records the point the story stands at, where the run records and no start of a beat stands for it. The start of a beat that ends in a menu stays, and stands for the menu.
    pub(super) fn record_end(&mut self, history: History) {
        if history == History::Record && self.history.start().is_none() {
            let end = self.capture(SnapshotKind::Delta);
            self.history
                .end_beat(&mut self.snapshots, end, self.executed);
            self.snapshots.let_go(end);
        }
        self.let_go_of_freed();
    }

    /// Notes that the choice which the instruction at `choice` raised is taken from the menu that shows.
    pub(super) fn leave_beat_by(&mut self, choice: Address) {
        self.history.choose(&mut self.snapshots, choice);
        self.move_on();
        self.let_go_of_freed();
    }

    /// Notes that the story was placed or stopped by something that is no part of a beat, so that it is in none: by its caller, or for want of memory to show again the menu it stood at.
    pub(super) fn leave_beat(&mut self) {
        self.history.start_over(&mut self.snapshots);
        self.move_on();
        self.let_go_of_freed();
    }

    /// Notes that what the story holds was changed by its caller, so that it is at no snapshot and not as the choice it took last left it. It is at the beat it was at.
    pub(super) fn edited(&mut self) {
        self.history.forget_choice(&mut self.snapshots);
        self.move_on();
        self.let_go_of_freed();
    }

    /// Notes that an error in a call from outside stopped the story, so that it is in no beat.
    pub(super) fn leave_beat_by_error(&mut self) {
        self.history.leave(&mut self.snapshots);
        self.history.end_start(&mut self.snapshots);
        self.move_on();
        self.let_go_of_freed();
    }

    /// Notes that a call from outside, which began when the story had executed `executed` instructions, left the story at the beat it was at.
    pub(super) const fn stay_at_beat(&mut self, executed: u64) {
        self.history.stay(executed, self.executed);
    }

    /// Forgets every beat, and the snapshot the story is at, whose changes the story no longer keeps track of. The snapshots a caller holds stay.
    pub(super) fn forget_beats(&mut self) {
        self.history.clear(&mut self.snapshots);
        self.base = None;
        self.let_go_of_freed();
    }
}

/// What each of `snapshots` captured, in their order.
pub(super) fn captured_in<'story>(
    held: &'story Snapshots<Captured>,
    snapshots: &[SnapshotId],
) -> Vec<&'story Captured> {
    let captured = snapshots.iter().filter_map(|id| held.captured(*id));
    captured.collect()
}

/// Gives the counts, the globals and the objects of a story what the newest of `layers`, the first of them, says they held, where `between` are the snapshots on the way there.
fn go_back_with(
    layers: &[&Captured],
    between: Option<&[&Captured]>,
    counts: &mut Counts,
    globals: &mut Globals,
    heap: &mut Heap,
) {
    let of_counts = |captured| each(captured, |captured| &captured.counts);
    let of_globals = |captured| each(captured, |captured| &captured.globals);
    let of_objects = |captured| each(captured, |captured| &captured.objects);
    counts.go_back(&of_counts(layers), between.map(of_counts).as_deref());
    globals.go_back(&of_globals(layers), between.map(of_globals).as_deref());
    heap.go_back(&of_objects(layers), between.map(of_objects).as_deref());
}

/// One part of each of `captured`, in their order.
pub(super) fn each<'captured, T>(
    captured: &[&'captured Captured],
    part: fn(&'captured Captured) -> &'captured T,
) -> Vec<&'captured T> {
    captured.iter().map(|captured| part(captured)).collect()
}

#[cfg(test)]
mod tests {
    use alloc::collections::BTreeMap;
    use alloc::string::String;
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_corpus::{ChoiceMark, Code, Function, Packed, Scene, Statement};
    use spark_program::{CaptureForm, IntrinsicOp};

    use crate::fixture::{Silent, called, local_function, number, run, vm};
    use crate::heap::{CellId, Closure, Counts, Table, TableId};
    use crate::literal::Literal;
    use crate::refs::{EntryKey, Scalar, TableRefId, ValueRef};
    use crate::snapshot::{
        History, LoadSnapshotError, Placement, RestoreError, SnapshotId, SnapshotKind,
    };
    use crate::value::{SurfaceValue, SymbolRef, Value};
    use crate::vm::frame::{FrameKind, MOST_FRAMES};
    use crate::vm::random::Random;
    use crate::vm::{Ending, RunOptions, StartTarget, Status, Stop, Vm, VmOptions};

    const TRANSLATED: Placement = Placement::Translated;

    /// The code that writes `words` as a line.
    fn line(words: &str) -> [Code; 2] {
        [Code::text(words), Code::Newline]
    }

    /// The code that adds 1 to the global `name`.
    fn add_one(name: &str) -> [Code; 4] {
        [
            Code::get(name),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::global(name),
        ]
    }

    /// The code that writes `value` under the key 1 of the table that the global `name` holds.
    fn write_entry(name: &str, value: i32) -> [Code; 4] {
        [
            Code::get(name),
            Code::Int(1),
            Code::Int(value),
            Code::StoreIndex,
        ]
    }

    fn statement(parts: &[&[Code]]) -> Statement {
        Statement::new(&parts.concat())
    }

    fn scene(statements: &[Statement]) -> Vm<Silent> {
        let mut packed = Packed::new();
        packed.scene(statements);
        vm(&packed)
    }

    /// A story of four lines that gives the global `n` a number and the global `t` a table before the first, and adds to both before each of the others.
    fn counting() -> Vm<Silent> {
        let made = [
            Code::Int(0),
            Code::global("n"),
            Code::Int(1),
            Code::Int(0),
            Code::MakeTable { pairs: 1 },
            Code::global("t"),
        ];
        let shown = [Code::get("n"), Code::Out, Code::Newline];
        let mut statements = vec![statement(&[&made, &shown])];
        for number in 1..4 {
            let table = write_entry("t", number);
            statements.push(statement(&[&add_one("n"), &table, &shown]));
        }
        scene(&statements)
    }

    /// What the globals `n` and `t` of [`counting`] hold.
    fn held(vm: &Vm<Silent>) -> [SurfaceValue; 2] {
        ["n", "t"].map(|name| vm.global(name).unwrap())
    }

    fn counted(count: f64) -> [SurfaceValue; 2] {
        [number(count), SurfaceValue::List(vec![number(count)])]
    }

    /// Plays `vm` with `play` until its story has stopped.
    fn finish(vm: &mut Vm<Silent>, play: fn(&mut Vm<Silent>) -> Stop) {
        while !matches!(play(vm), Stop::Ended { .. }) {}
    }

    fn skip(vm: &mut Vm<Silent>) -> Stop {
        let options = RunOptions {
            history: History::Skip,
            ..RunOptions::default()
        };
        vm.run(&options).stop
    }

    fn steps(steps: u64) -> RunOptions<'static> {
        RunOptions {
            steps: Some(steps),
            ..RunOptions::default()
        }
    }

    /// The id that names the table which the global `name` holds.
    fn global_table(vm: &mut Vm<Silent>, name: &str) -> TableRefId {
        let story = &mut vm.story;
        let name = story.heap.find(name.as_bytes()).unwrap();
        let slot = story.globals.slot_of(name).unwrap();
        let value = story.globals.get(slot, &story.heap).unwrap();
        let ValueRef::Table(table) = story.refs.ref_of(&story.heap, value) else {
            panic!("{value:?}")
        };
        table
    }

    /// The id of the table which the global `t` holds, which the caller holds from now on.
    fn held_table(vm: &mut Vm<Silent>) -> TableRefId {
        let table = global_table(vm, "t");
        let story = &mut vm.story;
        assert!(story.refs.hold(&story.heap, &ValueRef::Table(table)));
        table
    }

    fn write(vm: &mut Vm<Silent>, table: TableRefId, value: f64) {
        let one = EntryKey::Number(1.0);
        let story = &mut vm.story;
        let value = Literal::Number(value);
        let written = story.refs.set_entry(&mut story.heap, table, &one, &value);
        written.unwrap();
    }

    /// The number under the key 1 of `table`, as a caller reads it.
    fn entry(vm: &mut Vm<Silent>, table: TableRefId) -> Option<f64> {
        let entries = vm.story.refs.entries(&vm.story.heap, table)?;
        let first = &entries.first()?.value;
        if let ValueRef::Scalar(Scalar::Number(number)) = first {
            Some(*number)
        } else {
            None
        }
    }

    /// Has the heap collect.
    fn collect(vm: &mut Vm<Silent>) {
        while !vm.story.heap.wants_collection() {
            let garbage = Table::with_capacity(4096, 0).unwrap();
            vm.story.heap.new_table(garbage);
        }
        vm.story.collect_when_wanted();
    }

    fn recorded(vm: &Vm<Silent>) -> Vec<(SnapshotId, bool)> {
        let records = vm.history().into_iter();
        let records = records.map(|record| (record.snapshot, record.waited));
        records.collect()
    }

    #[test]
    fn every_snapshot_of_a_story_takes_it_back_in_any_order() {
        let (whole, delta) = (SnapshotKind::Keyframe, SnapshotKind::Delta);
        for kinds in [[whole, whole], [whole, delta], [delta, whole]] {
            let mut vm = counting();
            let taken: Vec<_> = (0..4)
                .map(|count| {
                    let stop = run(&mut vm);
                    (vm.capture(kinds[count % 2]), stop)
                })
                .collect();

            for at in [3, 0, 2, 1, 1, 3, 2, 0] {
                vm.restore(taken[at].0, TRANSLATED).unwrap();
                assert_eq!(held(&vm), counted(at as f64));
                assert_eq!(vm.standing().status, Status::Ready);
                if let Some((_, next)) = taken.get(at + 1) {
                    assert_eq!(run(&mut vm), *next);
                }
                collect(&mut vm);
            }
        }
    }

    #[test]
    fn a_table_s_id_names_the_same_table_after_going_back() {
        let mut vm = counting();
        run(&mut vm);
        let before = vm.capture(SnapshotKind::Keyframe);
        let table = held_table(&mut vm);
        run(&mut vm);
        assert_eq!(entry(&mut vm, table), Some(1.0));

        vm.restore(before, TRANSLATED).unwrap();

        assert_eq!(entry(&mut vm, table), Some(0.0));
        assert_eq!(global_table(&mut vm, "t"), table);
        write(&mut vm, table, 9.0);
        let nine = SurfaceValue::List(vec![number(9.0)]);
        assert_eq!(vm.global("t"), Ok(nine));
    }

    /// Gives the global `t` nil in the place of its table, which the caller goes on holding, as a layout does the list it shows.
    fn held_apart(vm: &mut Vm<Silent>) -> TableRefId {
        let table = held_table(vm);
        let story = &mut vm.story;
        let name = story.heap.find(b"t").unwrap();
        let slot = story.globals.slot_of(name).unwrap();
        story.globals.set(slot, Value::Nil, &mut story.heap);
        table
    }

    #[test]
    fn a_table_that_only_the_caller_holds_goes_back_to_what_it_held_whatever_was_captured_between()
    {
        for kind in [SnapshotKind::Keyframe, SnapshotKind::Delta] {
            for (is_written, between) in [(false, 2), (true, 2), (true, 0), (false, 40), (true, 40)]
            {
                let mut vm = counting();
                run(&mut vm);
                vm.capture(SnapshotKind::Keyframe);
                let table = held_apart(&mut vm);
                write(&mut vm, table, 7.0);
                let target = vm.capture(kind);
                for _ in 0..between {
                    if is_written {
                        write(&mut vm, table, 8.0);
                    }
                    for kind in [SnapshotKind::Delta, SnapshotKind::Keyframe] {
                        let snapshot = vm.capture(kind);
                        vm.release_snapshot(snapshot);
                    }
                }
                if is_written {
                    write(&mut vm, table, 9.0);
                }
                collect(&mut vm);

                vm.restore(target, TRANSLATED).unwrap();

                assert_eq!(entry(&mut vm, table), Some(7.0), "{kind:?} {between}");
                collect(&mut vm);
                assert_eq!(entry(&mut vm, table), Some(7.0));
            }
        }
    }

    #[test]
    fn a_table_made_after_a_snapshot_and_held_by_the_caller_stays_as_it_is() {
        let mut vm = counting();
        let before = vm.capture(SnapshotKind::Keyframe);
        run(&mut vm);
        let table = held_table(&mut vm);

        vm.restore(before, TRANSLATED).unwrap();
        collect(&mut vm);

        assert_eq!(entry(&mut vm, table), Some(0.0));
        let again = vm.capture(SnapshotKind::Delta);
        write(&mut vm, table, 5.0);
        vm.restore(again, TRANSLATED).unwrap();
        assert_eq!(entry(&mut vm, table), Some(0.0));
    }

    #[test]
    fn a_field_the_host_wrote_is_undone_by_no_way_back() {
        let mut vm = counting();
        run(&mut vm);
        let before = vm.capture(SnapshotKind::Keyframe);
        let table = held_table(&mut vm);
        write(&mut vm, table, 9.0);
        let story = &mut vm.story;
        let table = story.refs.table(&story.heap, table).unwrap();
        let loading = Value::String(story.heap.intern(b"loading"));
        let set_host_field = |vm: &mut Vm<Silent>, value| {
            let written = vm.story.heap.set_host_field(table, loading, value);
            written.unwrap();
        };
        let entries = |vm: &Vm<Silent>| {
            let table = vm.story.heap.table(table).unwrap();
            [Value::Number(1.0), loading].map(|key| table.get(key))
        };

        set_host_field(&mut vm, Value::Bool(true));
        vm.restore(before, TRANSLATED).unwrap();
        assert_eq!(entries(&vm), [Value::Number(0.0), Value::Bool(true)]);

        set_host_field(&mut vm, Value::Nil);
        run(&mut vm);
        vm.restore(before, TRANSLATED).unwrap();
        assert_eq!(entries(&vm), [Value::Number(0.0), Value::Nil]);
    }

    /// What the heap of `vm` holds once it holds nothing that nothing reaches.
    fn reached(vm: &mut Vm<Silent>) -> Counts {
        vm.story.refs.begin_run();
        collect(vm);
        vm.story.heap.counts()
    }

    #[test]
    fn once_every_snapshot_is_released_the_heap_holds_what_the_story_alone_does() {
        let mut plain = counting();
        let mut vm = counting();
        let mut taken = Vec::new();
        for kind in [SnapshotKind::Keyframe, SnapshotKind::Delta].repeat(2) {
            skip(&mut plain);
            skip(&mut vm);
            taken.push(vm.capture(kind));
            taken.push(vm.capture_beat(kind));
        }
        vm.restore(taken[1], TRANSLATED).unwrap();
        finish(&mut vm, skip);
        finish(&mut plain, skip);
        let story_alone = reached(&mut plain);
        assert!(reached(&mut vm).versions > story_alone.versions);

        for snapshot in taken.into_iter().rev() {
            vm.release_snapshot(snapshot);
        }

        assert_eq!(vm.story.snapshots.counts(), (0, 0));
        assert_eq!(reached(&mut vm), story_alone);
    }

    #[test]
    fn once_a_reset_empties_the_history_its_snapshots_are_gone() {
        let mut plain = counting();
        let mut vm = counting();
        finish(&mut plain, skip);
        finish(&mut vm, run);
        assert_eq!(vm.history().len(), 6);
        assert_eq!(vm.story.snapshots.counts(), (6, 6));

        plain.reset(Some(1));
        vm.reset(Some(1));

        assert!(vm.history().is_empty());
        assert_eq!(vm.story.snapshots.counts(), (0, 0));
        assert_eq!(reached(&mut vm), reached(&mut plain));
    }

    #[test]
    fn a_snapshot_that_was_let_go_is_declined_by_every_operation() {
        let mut vm = counting();
        let whole = vm.capture(SnapshotKind::Keyframe);
        let stale = vm.capture(SnapshotKind::Delta);
        vm.release_snapshot(stale);
        vm.release_snapshot(stale);
        let standing = vm.standing();

        assert!(!vm.can_restore(stale, TRANSLATED));
        let restored = vm.restore(stale, TRANSLATED);
        assert_eq!(restored, Err(RestoreError::StaleSnapshot));
        let loaded = vm.load_snapshot(stale);
        assert_eq!(loaded, Err(LoadSnapshotError::StaleSnapshot));
        assert_eq!(vm.snapshot_needs(stale), None);
        assert_eq!(vm.snapshots_size(&[whole, stale]), None);
        assert_eq!(vm.standing(), standing);
        assert!(vm.snapshots_size(&[whole]).is_some());
    }

    #[test]
    fn a_delta_is_over_the_newest_snapshot_that_is_still_there_and_whole_where_none_is() {
        let mut vm = counting();
        run(&mut vm);
        let first = vm.capture(SnapshotKind::Keyframe);
        skip(&mut vm);
        let second = vm.capture(SnapshotKind::Delta);
        let third = vm.capture(SnapshotKind::Delta);
        assert_eq!(vm.snapshot_needs(third), Some(vec![first, second]));
        vm.release_snapshot(second);
        vm.release_snapshot(third);

        let over = vm.capture(SnapshotKind::Delta);

        assert_eq!(vm.snapshot_needs(over), Some(vec![first]));
        skip(&mut vm);
        vm.restore(over, TRANSLATED).unwrap();
        assert_eq!(held(&vm), counted(1.0));
        vm.restore(first, TRANSLATED).unwrap();
        assert_eq!(held(&vm), counted(0.0));

        let last = vm.capture(SnapshotKind::Keyframe);
        vm.release_snapshot(last);
        let whole = vm.capture(SnapshotKind::Delta);
        assert_eq!(vm.snapshot_needs(whole), Some(vec![]));
    }

    #[test]
    fn a_story_goes_back_from_a_snapshot_that_was_let_go() {
        let mut vm = counting();
        run(&mut vm);
        let first = vm.capture(SnapshotKind::Keyframe);
        for _ in 0..3 {
            skip(&mut vm);
            skip(&mut vm);
            let fork = vm.capture(SnapshotKind::Delta);
            vm.release_snapshot(fork);

            vm.restore(first, TRANSLATED).unwrap();

            assert_eq!(held(&vm), counted(0.0));
        }
    }

    #[test]
    fn a_story_goes_back_to_each_of_more_deltas_than_one_chain_holds() {
        let mut vm = counting();
        run(&mut vm);
        let table = held_table(&mut vm);
        let taken: Vec<SnapshotId> = (0..150)
            .map(|count| {
                write(&mut vm, table, f64::from(count));
                vm.capture(SnapshotKind::Delta)
            })
            .collect();
        let needs = taken.iter().map(|taken| vm.snapshot_needs(*taken));
        let longest = needs.map(|needs| needs.unwrap().len()).max();
        assert_eq!(longest, Some(64));

        for count in [149_usize, 0, 64, 65, 3, 130, 129] {
            vm.restore(taken[count], TRANSLATED).unwrap();
            assert_eq!(entry(&mut vm, table), Some(count as f64));
        }
    }

    #[test]
    fn what_several_snapshots_share_counts_once_in_their_size() {
        const LONG: usize = 5000;
        let mut vm = counting();
        run(&mut vm);
        let table = held_table(&mut vm);
        let story = &mut vm.story;
        let list = story.refs.table(&story.heap, table).unwrap();
        story
            .heap
            .table_mut(list)
            .unwrap()
            .resize_array(LONG)
            .unwrap();
        let first = vm.capture(SnapshotKind::Keyframe);
        let second = vm.capture(SnapshotKind::Keyframe);

        let size = |snapshots: &[SnapshotId]| vm.snapshots_size(snapshots).unwrap();
        let one = size(&[first]);
        let two = size(&[first, second]);

        assert!(one > LONG * size_of::<Value>());
        assert!(two > one && two < one + LONG * size_of::<Value>());
        assert_eq!(size(&[first, second, first]), two);
        assert_eq!(size(&[]), 0);
    }

    /// The code that raises a choice which shows `words` and goes on at the instruction `to`.
    fn raise(words: &str, to: u32) -> [Code; 4] {
        [
            Code::BeginString,
            Code::text(words),
            Code::EndString(CaptureForm::StoryText),
            Code::Choice {
                to,
                form: vec![ChoiceMark::Start],
            },
        ]
    }

    /// A line, and then a menu that adds to the global `n` before it shows two choices, each of which writes a line and ends the story.
    fn menu_story() -> Vm<Silent> {
        let begins = [Code::Int(0), Code::global("n")];
        let left = [&line("Left.")[..], &[Code::Done]].concat();
        let right = [&line("Right.")[..], &[Code::Done]].concat();
        let menu = [
            &add_one("n")[..],
            &raise("Left", 13),
            &raise("Right", 16),
            &[Code::Done],
            &left,
            &right,
        ];
        scene(&[statement(&[&begins, &line("Before.")]), statement(&menu)])
    }

    #[test]
    fn a_menu_s_beat_is_captured_as_its_start_and_what_follows_a_choice_remembers_the_menu() {
        let mut vm = menu_story();
        run(&mut vm);
        let menu = run(&mut vm);
        assert!(matches!(menu, Stop::Choices { .. }));
        let at_menu = vm.capture_beat(SnapshotKind::Delta);
        assert_eq!(vm.capture_beat(SnapshotKind::Delta), at_menu);
        let showing = vm.capture(SnapshotKind::Keyframe);
        vm.choose(1).unwrap();
        let after = vm.capture_beat(SnapshotKind::Delta);
        let right = run(&mut vm);

        assert!(vm.snapshot_needs(after).unwrap().contains(&at_menu));
        assert_eq!(vm.load_snapshot(after), Err(LoadSnapshotError::Unloadable));

        vm.restore(at_menu, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Ready);
        assert_eq!(vm.global("n"), Ok(number(0.0)));
        assert_eq!(run(&mut vm), menu);
        assert_eq!(vm.global("n"), Ok(number(1.0)));

        vm.restore(after, TRANSLATED).unwrap();
        assert_eq!(run(&mut vm), right);

        vm.restore(showing, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Choosing);
        assert_eq!(run(&mut vm), menu);
        vm.choose(0).unwrap();
        assert_ne!(run(&mut vm), right);
    }

    #[test]
    fn a_beat_that_is_asked_for_whole_is_the_same_beat_and_needs_no_other_snapshot() {
        let mut vm = menu_story();
        run(&mut vm);
        let start = vm.history()[1].snapshot;
        let menu = run(&mut vm);
        let whole = vm.capture_beat(SnapshotKind::Keyframe);

        assert_ne!(whole, start);
        assert_eq!(vm.snapshot_needs(whole), Some(vec![]));
        assert_eq!(vm.capture_beat(SnapshotKind::Keyframe), whole);
        assert_eq!(vm.capture_beat(SnapshotKind::Delta), whole);
        assert_eq!(recorded(&vm).last(), Some(&(whole, true)));
        assert!(!vm.can_restore(start, TRANSLATED));

        vm.choose(0).unwrap();
        run(&mut vm);
        vm.restore(whole, TRANSLATED).unwrap();
        assert_eq!(vm.global("n"), Ok(number(0.0)));
        assert_eq!(vm.history().len(), 2);
        assert_eq!(run(&mut vm), menu);
    }

    #[test]
    fn a_line_goes_on_where_a_snapshot_inside_it_was_taken() {
        let mut vm = menu_story();
        assert_eq!(vm.run(&steps(3)).stop, Stop::StepLimit);
        let inside = vm.capture(SnapshotKind::Keyframe);
        let begun = vm.capture_beat(SnapshotKind::Delta);
        let first = run(&mut vm);

        vm.restore(inside, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Paused);
        assert_eq!(run(&mut vm), first);

        vm.load_snapshot(inside).unwrap();
        assert_eq!(vm.standing().status, Status::Paused);
        assert_eq!(vm.history().len(), 1);
        assert_eq!(run(&mut vm), first);

        vm.restore(begun, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Ready);
        assert_eq!(run(&mut vm), first);
    }

    #[test]
    fn a_loaded_snapshot_is_the_whole_history_and_the_story_plays_on_from_it() {
        let mut vm = counting();
        run(&mut vm);
        let first = vm.capture_beat(SnapshotKind::Keyframe);
        let next = run(&mut vm);

        vm.load_snapshot(first).unwrap();

        assert_eq!(held(&vm), counted(0.0));
        assert_eq!(vm.history().len(), 1);
        assert!(vm.history()[0].waited);
        assert_eq!(run(&mut vm), next);
        assert_eq!(vm.history().len(), 2);
        assert!(vm.can_restore(first, TRANSLATED));
    }

    #[test]
    fn a_run_that_skips_the_history_keeps_no_start_and_records_nothing() {
        let mut vm = menu_story();
        skip(&mut vm);
        assert!(matches!(skip(&mut vm), Stop::Choices { .. }));
        assert!(vm.history().is_empty());
        assert_eq!(vm.story.snapshots.counts(), (0, 0));

        let showing = vm.capture_beat(SnapshotKind::Delta);
        vm.choose(0).unwrap();
        let after = vm.capture_beat(SnapshotKind::Delta);

        assert_eq!(vm.snapshot_needs(after), Some(vec![showing]));
        vm.load_snapshot(after).unwrap();
        vm.restore(showing, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Choosing);
    }

    #[test]
    fn the_history_keeps_as_many_beats_as_the_vm_was_asked_to() {
        let plain = counting();
        for (asked, kept) in [(0, 1), (1, 1), (3, 3), (128, 6)] {
            let options = VmOptions {
                rewind_beats: asked,
                ..VmOptions::default()
            };
            let (mut vm, _) = plain.sibling(Silent::default(), options);
            finish(&mut vm, run);

            assert_eq!(vm.history().len(), kept);
            let oldest = vm.history()[0].snapshot;
            assert_eq!(vm.restore(oldest, TRANSLATED), Ok(()));
        }
    }

    #[test]
    fn a_call_leaves_the_story_at_its_beat_whose_record_then_holds_what_the_call_wrote() {
        let mut packed = Packed::new();
        let begins = [Code::Int(0), Code::global("n")];
        packed.scene(&[
            statement(&[&begins, &line("One.")]),
            statement(&[&line("Two.")]),
        ]);
        let returns = [Code::Void, Code::Return];
        let add = [&add_one("n")[..], &returns].concat();
        packed.function(Function::named("add").body(&add));
        let fail = [Code::str("no"), Code::run_std("error", 1)];
        packed.function(Function::named("fail").body(&[&fail[..], &returns].concat()));
        let mut vm = vm(&packed);
        run(&mut vm);
        let before = recorded(&vm);

        called(&mut vm, "add").unwrap();
        let written = vm.capture_beat(SnapshotKind::Delta);
        assert_eq!(recorded(&vm), [before[0], (written, true)]);

        run(&mut vm);
        assert_eq!(recorded(&vm).len(), 3);
        vm.restore(written, TRANSLATED).unwrap();
        assert_eq!(vm.global("n"), Ok(number(1.0)));

        assert_eq!(called(&mut vm, "fail"), Err("no".into()));
        let stopped = vm.capture_beat(SnapshotKind::Delta);
        assert_eq!(recorded(&vm), [before[0], (written, true)]);
        vm.restore(written, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Ready);
        vm.restore(stopped, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Stopped);
    }

    #[test]
    fn an_error_in_a_call_at_a_menu_leaves_nothing_of_the_menu_s_beat_to_capture() {
        let mut packed = Packed::new();
        let menu = [&raise("Only", 5)[..], &[Code::Done], &line("Done.")].concat();
        packed.scene(&[Statement::new(&menu)]);
        let fail = [Code::str("no"), Code::run_std("error", 1), Code::Void];
        packed.function(Function::named("fail").body(&[&fail[..], &[Code::Return]].concat()));
        let mut vm = vm(&packed);
        assert!(matches!(run(&mut vm), Stop::Choices { .. }));
        let start = vm.capture_beat(SnapshotKind::Delta);

        assert_eq!(called(&mut vm, "fail"), Err("no".into()));

        let stopped = vm.capture_beat(SnapshotKind::Delta);
        assert_ne!(stopped, start);
        vm.restore(stopped, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Stopped);
    }

    #[test]
    fn a_call_that_fails_before_it_executes_anything_leaves_the_snapshot_the_story_was_at() {
        for kind in [SnapshotKind::Delta, SnapshotKind::Keyframe] {
            let mut packed = Packed::new();
            packed.scene(&[Statement::new(&line("One."))]);
            packed.function(Function::named("quiet").body(&[Code::Void, Code::Return]));
            let mut vm = vm(&packed);
            for _ in 1..MOST_FRAMES {
                let frames = &mut vm.story.frames;
                frames.push(FrameKind::Tunnel, None, None, 0, None, None);
            }
            run(&mut vm);
            let ended = recorded(&vm);
            let executed = vm.story.executed;

            assert_eq!(called(&mut vm, "quiet"), Err("stack overflow".into()));
            assert_eq!(vm.story.executed, executed);
            let stopped = vm.capture_beat(kind);

            assert_eq!(recorded(&vm), ended);
            vm.restore(stopped, TRANSLATED).unwrap();
            assert_eq!(vm.standing().status, Status::Stopped);
        }
    }

    #[test]
    fn placing_or_stopping_the_story_leaves_its_beat_and_keeps_the_history() {
        let mut vm = counting();
        run(&mut vm);
        let ready = vm.capture_beat(SnapshotKind::Delta);
        vm.run(&steps(1));
        assert_eq!(vm.capture_beat(SnapshotKind::Delta), ready);

        vm.end();
        let ended = vm.capture_beat(SnapshotKind::Delta);
        assert_ne!(ended, ready);
        assert_eq!(vm.history().len(), 2);
        vm.restore(ended, TRANSLATED).unwrap();
        assert_eq!(vm.standing().status, Status::Stopped);

        vm.start(&StartTarget::Beginning, None).unwrap();
        run(&mut vm);
        vm.restore(ready, TRANSLATED).unwrap();
        assert_eq!(held(&vm), counted(0.0));
        assert!(!vm.standing().untouched);
    }

    #[test]
    fn a_story_goes_back_to_before_a_reset_and_to_where_an_error_left_it() {
        let begins = [Code::Int(0), Code::global("n")];
        let fails = [Code::str("no"), Code::run_std("error", 1)];
        let mut vm = scene(&[
            statement(&[&begins, &line("One.")]),
            statement(&[&add_one("n"), &fails]),
        ]);
        let one = run(&mut vm);
        let before = vm.capture(SnapshotKind::Keyframe);
        let failed = run(&mut vm);
        let error = Some(Ending::Error);
        assert!(matches!(failed, Stop::Ended { ending, .. } if ending == error));
        let after = vm.capture(SnapshotKind::Delta);

        vm.reset(Some(5));
        assert_eq!(run(&mut vm), one);
        for _ in 0..2 {
            vm.restore(before, TRANSLATED).unwrap();
            assert_eq!(vm.global("n"), Ok(number(0.0)));
            assert_eq!(run(&mut vm), failed);
            vm.restore(after, TRANSLATED).unwrap();
            assert_eq!(vm.global("n"), Ok(number(1.0)));
            assert_eq!(vm.standing().status, Status::Stopped);
        }
    }

    #[test]
    fn a_global_that_was_first_written_after_a_snapshot_has_no_place_among_them_again() {
        let mut packed = Packed::new();
        for name in ["late", "later"] {
            let code = [
                Code::get("_G"),
                Code::str(name),
                Code::True,
                Code::StoreIndex,
                Code::Void,
                Code::Return,
            ];
            let writes = alloc::format!("write_{name}");
            packed.function(Function::named(&writes).body(&code));
        }
        let mut vm = vm(&packed);
        let places = |vm: &Vm<Silent>| {
            let place = |name: &str| {
                let name = vm.story.heap.find(name.as_bytes())?;
                vm.story.globals.slot_of(name)
            };
            ["late", "later"].map(place)
        };
        let before = vm.capture(SnapshotKind::Keyframe);
        called(&mut vm, "write_late").unwrap();
        called(&mut vm, "write_later").unwrap();
        let after = vm.capture(SnapshotKind::Delta);
        let [late, later] = places(&vm);
        assert!(late.is_some() && late < later);

        vm.restore(before, TRANSLATED).unwrap();
        assert_eq!(places(&vm), [None, None]);
        called(&mut vm, "write_later").unwrap();
        called(&mut vm, "write_late").unwrap();
        let other = vm.capture(SnapshotKind::Delta);
        assert_eq!(places(&vm), [later, late]);

        for _ in 0..2 {
            vm.restore(after, TRANSLATED).unwrap();
            assert_eq!(places(&vm), [late, later]);
            assert_eq!(vm.global("late"), Ok(SurfaceValue::Bool(true)));
            vm.restore(other, TRANSLATED).unwrap();
            assert_eq!(places(&vm), [later, late]);
        }
    }

    #[test]
    fn a_captured_variable_goes_back_and_the_closures_that_share_it_still_do() {
        let bump = [
            Code::get("count"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("count"),
        ];
        let read = [Code::get("count"), Code::Return];
        let make = Function::named("make").statements(&[
            Statement::new(&[Code::Int(0), Code::local("count")]),
            local_function("add", "\0add", &[], &["count"], &bump),
            local_function("read", "\0read", &[], &["count"], &read),
            Statement::new(&[
                Code::get("add"),
                Code::global("bump"),
                Code::get("read"),
                Code::global("peek"),
                Code::Void,
                Code::Return,
            ]),
        ]);
        let calls = |name: &str, global: &str| {
            Function::named(name).body(&[Code::get(global), Code::call_value(0), Code::Return])
        };
        let mut packed = Packed::new();
        for function in [make, calls("up", "bump"), calls("now", "peek")] {
            packed.function(function);
        }
        let mut vm = vm(&packed);
        called(&mut vm, "make").unwrap();
        called(&mut vm, "up").unwrap();
        let one = vm.capture(SnapshotKind::Keyframe);
        called(&mut vm, "up").unwrap();
        let two = vm.capture(SnapshotKind::Delta);

        for (snapshot, count) in [(one, 1.0), (two, 2.0), (one, 1.0)] {
            vm.restore(snapshot, TRANSLATED).unwrap();
            collect(&mut vm);
            assert_eq!(called(&mut vm, "now"), Ok(vec![number(count)]));
            called(&mut vm, "up").unwrap();
            assert_eq!(called(&mut vm, "now"), Ok(vec![number(count + 1.0)]));
        }
    }

    #[test]
    fn a_snapshot_has_no_place_in_a_program_without_the_flow_it_stood_in_and_names_that() {
        let mut vm = counting();
        run(&mut vm);
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        vm.end();
        let nowhere = vm.capture(SnapshotKind::Keyframe);
        let mut packed = Packed::new();
        let another = [Statement::new(&line("Another."))];
        packed.add_scene(Scene::named("elsewhere", &another));
        vm.set_program(&packed.pack()).unwrap();

        for placement in [Placement::Translated, Placement::Exact] {
            assert!(!vm.can_restore(snapshot, placement));
            let flow = Some(String::from("start"));
            let restored = vm.restore(snapshot, placement);
            assert_eq!(restored, Err(RestoreError::Unplaced { flow }));
            assert_eq!(vm.restore(nowhere, placement), Ok(()));
        }
        for unloadable in [snapshot, nowhere] {
            let loaded = vm.load_snapshot(unloadable);
            assert_eq!(loaded, Err(LoadSnapshotError::Unloadable));
        }
    }

    /// What each table and each cell holds as a caller expects it: the number and the other table under the keys 1 and 2 of a table, and the value of a cell.
    #[derive(Clone, Default)]
    struct Expected {
        tables: BTreeMap<TableId, [Value; 2]>,
        cells: BTreeMap<CellId, Value>,
    }

    impl Expected {
        /// What is expected once the story went back to where `then` was: what there was then holds what it held, and the rest what it holds.
        fn go_back(&mut self, then: &Self) {
            for (table, held) in &mut self.tables {
                *held = then.tables.get(table).copied().unwrap_or(*held);
            }
            for (cell, held) in &mut self.cells {
                *held = then.cells.get(cell).copied().unwrap_or(*held);
            }
        }

        /// Holds the heap of `vm` to what is expected of each table and cell it has not freed, and to having freed nothing that one of them refers to.
        fn check(&self, vm: &Vm<Silent>) {
            let heap = &vm.story.heap;
            let is_whole = |value: Value| {
                let Value::Table(table) = value else {
                    return true;
                };
                heap.table(table).is_some()
            };
            for (table, expected) in &self.tables {
                if let Some(held) = heap.table(*table) {
                    let held = [1.0, 2.0].map(|key| held.get(Value::Number(key)));
                    assert_eq!(held, *expected);
                    assert!(is_whole(held[1]));
                }
            }
            for (cell, expected) in &self.cells {
                if let Some(held) = heap.cell(*cell) {
                    assert_eq!(held, *expected);
                    assert!(is_whole(held));
                }
            }
        }
    }

    #[test]
    fn whatever_way_a_story_goes_back_each_thing_holds_what_it_held_then() {
        let mut vm = counting();
        for seed in 0..60 {
            vm.reset(Some(seed));
            let mut random = Random::new(seed);
            let mut pick = |below: usize| random.draw() as usize % below.max(1);
            let mut expected = Expected::default();
            let mut taken: Vec<(SnapshotId, Expected)> = Vec::new();
            for step in 0..200 {
                let tables: Vec<TableId> = expected.tables.keys().copied().collect();
                let alive =
                    |vm: &Vm<Silent>, table: &TableId| vm.story.heap.table(*table).is_some();
                let tables: Vec<TableId> = tables
                    .into_iter()
                    .filter(|table| alive(&vm, table))
                    .collect();
                let table = tables.get(pick(tables.len())).copied();
                let story = &mut vm.story;
                match (pick(10), table) {
                    (0 | 1, _) | (_, None) => {
                        let made = story.heap.new_table(Table::new());
                        expected.tables.insert(made, [Value::Nil; 2]);
                        let cell = story.heap.new_cell(Value::Table(made));
                        expected.cells.insert(cell, Value::Table(made));
                        let captured = Closure::new(SymbolRef::new(0, 0), 0, vec![cell]);
                        let closure = Value::Closure(story.heap.new_closure(captured));
                        let given = story.refs.ref_of(&story.heap, closure);
                        assert!(story.refs.hold(&story.heap, &given));
                    }
                    (2 | 3, Some(table)) => {
                        let other = tables[pick(tables.len())];
                        let values = [Value::Number(f64::from(step)), Value::Table(other)];
                        let mut written = story.heap.table_mut(table).unwrap();
                        written.set(Value::Number(1.0), values[0]).unwrap();
                        written.set(Value::Number(2.0), values[1]).unwrap();
                        drop(written);
                        expected.tables.insert(table, values);
                    }
                    (4, Some(table)) => {
                        let cells: Vec<CellId> = expected.cells.keys().copied().collect();
                        let cell = cells[pick(cells.len())];
                        if story.heap.set_cell(cell, Value::Table(table)) {
                            expected.cells.insert(cell, Value::Table(table));
                        }
                    }
                    (5, Some(_)) => {
                        let kind = [SnapshotKind::Keyframe, SnapshotKind::Delta][pick(2)];
                        taken.push((vm.capture(kind), expected.clone()));
                    }
                    (6 | 7, Some(_)) => {
                        if let Some((snapshot, then)) = taken.get(pick(taken.len())) {
                            vm.restore(*snapshot, TRANSLATED).unwrap();
                            expected.go_back(then);
                        }
                    }
                    (8, Some(_)) if !taken.is_empty() => {
                        let (snapshot, _) = taken.swap_remove(pick(taken.len()));
                        vm.release_snapshot(snapshot);
                    }
                    (_, Some(table)) => {
                        let given = story.refs.ref_of(&story.heap, Value::Table(table));
                        story.refs.begin_run();
                        if pick(2) == 0 {
                            story.refs.hold(&story.heap, &given);
                        }
                        collect(&mut vm);
                    }
                }
                expected.check(&vm);
            }
            for (snapshot, _) in taken {
                vm.release_snapshot(snapshot);
            }
            assert_eq!(vm.story.snapshots.counts(), (0, 0));
            let counts = reached(&mut vm);
            assert_eq!(counts.versions, counts.tables);
        }
    }

    #[test]
    fn what_only_a_snapshot_s_locals_and_globals_reach_is_there_when_the_story_goes_back() {
        let table = |name: Code| {
            let made = [Code::Int(1), Code::Int(7), Code::MakeTable { pairs: 1 }];
            [&made[..], &[name]].concat()
        };
        let show = |name: &str| [Code::get(name), Code::Int(1), Code::Index, Code::Out];
        let mut vm = scene(&[
            statement(&[&table(Code::local("own")), &table(Code::global("shared"))]),
            Statement::new(&line("One.")),
            statement(&[&show("own"), &show("shared"), &[Code::Newline]]),
        ]);
        run(&mut vm);
        let before = vm.capture(SnapshotKind::Keyframe);
        let shown = run(&mut vm);

        vm.reset(Some(1));
        collect(&mut vm);
        vm.restore(before, TRANSLATED).unwrap();

        assert!(!vm.standing().untouched);
        assert_eq!(run(&mut vm), shown);
    }

    #[test]
    fn a_function_the_caller_holds_keeps_the_variable_of_its_thread_when_a_fork_is_gone_back_from()
    {
        let forks = [
            Code::Thread { to: 5 },
            Code::Int(2),
            Code::set("x"),
            Code::text("In the fork."),
            Code::Newline,
        ];
        let reads = [Code::get("x"), Code::Return];
        let mut vm = scene(&[
            Statement::new(&[Code::Int(1), Code::local("x")]),
            local_function("read", "\0read", &[], &["x"], &reads),
            Statement::new(&[Code::get("read"), Code::global("kept")]),
            Statement::new(&forks),
        ]);
        let before = vm.capture(SnapshotKind::Keyframe);
        run(&mut vm);
        assert_eq!(vm.story.threads.waiting(), 1);
        let story = &mut vm.story;
        let name = story.heap.find(b"kept").unwrap();
        let slot = story.globals.slot_of(name).unwrap();
        let read = story.globals.get(slot, &story.heap).unwrap();
        let given = story.refs.ref_of(&story.heap, read);
        assert!(story.refs.hold(&story.heap, &given));
        let Value::Closure(read) = read else {
            panic!("{read:?}")
        };

        vm.restore(before, TRANSLATED).unwrap();
        collect(&mut vm);

        let captured = vm.story.heap.closure(read).unwrap().captures()[0];
        assert_eq!(vm.story.heap.cell(captured), Some(Value::Number(1.0)));
    }

    #[test]
    fn a_menu_is_left_from_the_flow_the_snapshot_stood_in() {
        let choice = [&raise("Stay", 5)[..], &[Code::Jump { to: 6 }, Code::Done]].concat();
        let mut packed = Packed::new();
        packed.scene(&[Statement::new(&choice)]);
        packed.add_scene(Scene::named("other", &[Statement::new(&line("There."))]));
        let mut vm = vm(&packed);
        assert_eq!(vm.run(&steps(5)).stop, Stop::StepLimit);
        let before = vm.capture(SnapshotKind::Keyframe);
        let other = StartTarget::Flow {
            name: "other",
            arguments: &[],
        };
        vm.start(&other, None).unwrap();
        run(&mut vm);

        vm.restore(before, TRANSLATED).unwrap();
        assert!(matches!(run(&mut vm), Stop::Choices { .. }));
        vm.choose(0).unwrap();

        let scene = vm.story.beginning.unwrap().symbol;
        assert_eq!(vm.story.visits(scene), 1);
    }

    #[test]
    fn a_story_is_at_a_snapshot_until_something_is_written() {
        let mut vm = counting();
        run(&mut vm);
        let ready = vm.capture_beat(SnapshotKind::Delta);
        vm.restore(ready, TRANSLATED).unwrap();
        assert_eq!(vm.capture_beat(SnapshotKind::Delta), ready);
        let table = global_table(&mut vm, "t");

        write(&mut vm, table, 4.0);

        let written = vm.capture_beat(SnapshotKind::Delta);
        assert_ne!(written, ready);
        assert_eq!(vm.capture_beat(SnapshotKind::Delta), written);
        vm.restore(ready, TRANSLATED).unwrap();
        assert_eq!(held(&vm), counted(0.0));
    }
}
