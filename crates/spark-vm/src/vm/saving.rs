//! Saving a story and loading a save, as the story's part of it.
//!
//! What a save holds of a story is what a [`Moment`] gives: where the story stands, the visits of each symbol, the globals, and, reached from those, the tables, the functions and the captured variables. It holds no more. A table or a function that a caller alone holds is not in it, and neither is a field of the host's. A constant belongs to the program, and the tables the library is read as belong to the library, so a save names both and holds neither. The numbers that text names tables by begin anew in a loaded story, and the instruction that was executed last is not known to it.
//!
//! A moment is read from a snapshot without going back to it, so writing a save leaves the story as it stands, whatever it is doing. A snapshot of an earlier version of the program is the exception: the story goes back to it, to be captured where that is in the program of now, and then to where it stood. `crate::save` knows what the text looks like, and this module nothing of it.
//!
//! Loading reads the save twice. The first time it is read into a heap of its own, which says whether every part of it can be read and leaves the story alone, and that is all that checking a save does. The second time each beat becomes the story, one after another, and is captured, so the loaded story has the beats of the save to go back to.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::string::{String, ToString};
use alloc::sync::Arc;
use alloc::vec::Vec;
use core::fmt;

use spark_program::{Address, Program, SequenceId, SymbolId};

use super::capture::{Captured, Place, captured_in, each};
use super::choice::{Choice, Choices, Menu, Offer};
use super::count::{Counts, Visits};
use super::define::WaitingDefinitions;
use super::flow::{Position, Status};
use super::frame::{
    Answer, Captured as CapturedLocal, Frame, FrameKind, FrameParts, Frames, LocalSlot,
    MOST_FRAMES, MOST_SCOPES,
};
use super::globals::{Access, Global, Globals};
use super::land::blocks_around;
use super::library::LibraryTables;
use super::link::Linked;
use super::output::Line;
use super::place::{Mark, parse};
use super::random::Random;
use super::save_values::LoadedFrames;
use super::step::{RunOptions, Stop};
use super::thread::{Link, Threads, Waiting};
use super::translate::Crossing;
use super::{Story, Vm};
use crate::debug::WatchedCapture;
use crate::error::Diagnostic;
use crate::heap::{
    CellId, ClosureId, Heap, Held, HoldsTables, NoMemory, StringId, Table, TableId, TableVersionId,
    TextId,
};
use crate::host::Host;
use crate::save::{
    Anchors, Plan, ReadError, Reader, Save, SaveHeader, SaveReadError, ToRead, ToWrite,
};
use crate::save::{Written, names_shared_tables, source_of, write_save};
use crate::snapshot::{Beat, Placement, SaveHistory, SnapshotId, SnapshotKind, Still, ToSave};
use crate::story_part::StoryPart;
use crate::value::Value;

/// The name that a save gives the metatable of every string, which is one of the tables the library is read through.
const STRING_METATABLE: &[u8] = b"getmetatable(\"\")";

/// Why a story was not saved.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WriteSaveError {
    /// The story is inside a line or at a menu, in a beat whose start no run kept.
    NoBeatStart,
    /// There is no memory for the save's text.
    NoMemory,
}

impl fmt::Display for WriteSaveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NoBeatStart => {
                "The story is inside a beat whose start was not kept, so it cannot be saved here."
            }
            Self::NoMemory => "There is not enough memory for the save.",
        })
    }
}

impl core::error::Error for WriteSaveError {}

impl From<NoMemory> for WriteSaveError {
    fn from(_: NoMemory) -> Self {
        Self::NoMemory
    }
}

/// Why no save was written of a snapshot.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SaveAtError {
    /// The id names no snapshot of the VM's, or one that was let go.
    StaleSnapshot,
    /// The program holds no place for one of the snapshot's positions.
    Unrestorable,
    /// There is no memory for the save's text.
    NoMemory,
}

impl fmt::Display for SaveAtError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::StaleSnapshot => "The id names no snapshot of this story.",
            Self::Unrestorable => "The program has no place for the snapshot.",
            Self::NoMemory => "There is not enough memory for the save.",
        })
    }
}

impl core::error::Error for SaveAtError {}

impl From<NoMemory> for SaveAtError {
    fn from(_: NoMemory) -> Self {
        Self::NoMemory
    }
}

/// Why a save was not loaded.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LoadError {
    /// The save says something that no save says, or there is no memory for what it says.
    Unreadable {
        /// Why, as a sentence a player can be shown.
        message: String,
    },
    /// The program has a place for none of the beats that the save holds.
    Unplaced {
        /// The flow that the newest of them stood in, or the uri of the script for one among a script's declarations. It is empty for a beat that stood nowhere.
        flow: String,
    },
}

impl fmt::Display for LoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreadable { message } => f.write_str(message),
            Self::Unplaced { flow } => {
                f.write_str("The save cannot be placed in this program: in ")?;
                if flow.is_empty() {
                    f.write_str("the top level")?;
                } else {
                    write!(f, "'{flow}'")?;
                }
                f.write_str(", no beat it holds can be placed.")
            }
        }
    }
}

impl core::error::Error for LoadError {}

impl From<ReadError> for LoadError {
    fn from(error: ReadError) -> Self {
        match error {
            ReadError::Unreadable(message) => Self::Unreadable {
                message: message.into(),
            },
            ReadError::Unplaced(flow) => Self::Unplaced { flow },
        }
    }
}

/// What became of the choice that a save says was taken after its newest beat.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChosenAgain {
    /// It was taken again.
    Taken,
    /// The program has no place for it, or its menu does not offer it. The story stands at the loaded beat.
    Unplaced,
}

/// What was loaded of a save.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoadReport {
    /// What the save says of itself.
    pub header: SaveHeader,
    /// Which of the save's beats was loaded, counted from 0.
    pub beat: usize,
    /// How many beats the save holds.
    pub beats: usize,
    /// Whether the story stands exactly where the save says.
    pub exact: bool,
    /// What a player or an author may want to know, in the order it came up.
    pub warnings: Vec<String>,
    /// What became of the choice taken after the beat, or `None` where the save says none.
    pub chosen: Option<ChosenAgain>,
}

/// A menu that a load ran to, and the choice it took there.
#[derive(Clone, Debug, PartialEq)]
pub struct MenuTaken {
    /// The menu.
    pub menu: Menu,
    /// The choice's place in it.
    pub index: usize,
}

/// What [`Vm::load_save`] did.
#[derive(Clone, Debug, PartialEq)]
pub struct Loaded {
    /// What was loaded.
    pub report: LoadReport,
    /// The menu the load ran to and the choice it took again, or `None` where it took none.
    pub chose: Option<MenuTaken>,
    /// What the story raised while it ran to the menu.
    pub diagnostics: Vec<Diagnostic>,
}

/// A save that [`Vm::to_save`] wrote.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SavedStory {
    /// The save's text.
    pub text: String,
    /// Each watch that follows a captured variable which the save holds, in the order of the watches, for [`Vm::load_save`] to have it go on with the variable that is loaded.
    pub watched: Vec<WatchedCapture>,
}

/// A story as one snapshot holds it, read without going back to the snapshot.
pub(crate) struct Moment<'story> {
    /// The heap that holds its objects.
    pub(crate) heap: &'story Heap,
    /// Where the story stands.
    pub(crate) place: &'story Place,
    /// How many turns it had begun.
    pub(crate) turns: u32,
    /// The visits of each symbol that had any, by the symbol's count id.
    pub(crate) visits: BTreeMap<u32, Visits>,
    /// Every global, in the order the story gave them slots.
    pub(crate) globals: Vec<Global>,
    /// What a script did to the globals as a whole.
    pub(crate) access: Access,
    /// What the record of the beat says.
    pub(crate) beat: Beat,
    objects: Held<'story>,
}

impl HoldsTables for Moment<'_> {
    fn table(&self, table: TableId) -> Option<&Table> {
        self.heap.version(self.version(table)?)
    }

    fn string(&self, string: StringId) -> Option<&[u8]> {
        self.heap.string(string)
    }

    fn text(&self, text: TextId) -> Option<&[StoryPart]> {
        self.heap.text(text)
    }

    fn find(&self, bytes: &[u8]) -> Option<StringId> {
        self.heap.find(bytes)
    }
}

impl Moment<'_> {
    /// The version that `table` had, or `None` where there is none any longer.
    pub(crate) fn version(&self, table: TableId) -> Option<TableVersionId> {
        let version = self.objects.version(table);
        version.or_else(|| self.heap.version_of(table))
    }

    /// What `cell` held.
    pub(crate) fn cell(&self, cell: CellId) -> Value {
        let held = self.objects.cell(cell);
        held.or_else(|| self.heap.cell(cell)).unwrap_or(Value::Nil)
    }

    /// What `global` held, or `None` where it was never assigned. A global that is bound to a variable holds the reference to it.
    pub(crate) fn global(&self, global: &Global) -> Option<Value> {
        if let Value::VarPtr(cell) = global.value {
            Some(self.cell(cell)).filter(|held| *held != Value::Void)
        } else {
            global.assigned.then_some(global.value)
        }
    }
}

/// One beat of a save, with its objects in the heap it was read into.
pub(crate) struct LoadedMoment {
    /// Whether it says every global and every count, as against those that changed since the beat before it.
    pub(crate) is_whole: bool,
    /// What its record says.
    pub(crate) beat: Beat,
    /// How many turns the story had begun.
    pub(crate) turns: u32,
    /// Where the story stood, or `None` where the program has no place for that.
    pub(crate) standing: Option<LoadedStanding>,
    /// What is there by value of where it stood, where the beat was read for its values alone.
    pub(crate) values: Option<LoadedValues>,
    /// Visits, by the symbol's count id.
    pub(crate) visits: Vec<(u32, Visits)>,
    /// Globals.
    pub(crate) globals: Vec<LoadedGlobal>,
    /// The cell of each global that something in the save refers to.
    pub(crate) global_cells: Vec<(Vec<u8>, CellId)>,
    /// What a script did to the globals as a whole.
    pub(crate) access: Access,
}

/// A global of a save by its name, with what it holds, or `None` for one that is not assigned.
pub(crate) type LoadedGlobal = (Vec<u8>, Option<Value>);

/// Where a story of a save stood.
pub(crate) struct LoadedStanding {
    pub(crate) position: Option<Position>,
    /// Whether it stood inside a line, as a story does that a limit stopped.
    pub(crate) is_paused: bool,
    pub(crate) stack: Vec<Value>,
    pub(crate) line: Line,
    pub(crate) random: Random,
    pub(crate) last_sequence: Option<SequenceId>,
    pub(crate) frames: Vec<LoadedFrame>,
    pub(crate) threads: Vec<LoadedThread>,
    pub(crate) offers: Vec<LoadedOffer>,
}

/// What a beat says by value of where its story stood.
pub(crate) struct LoadedValues {
    pub(crate) random: Random,
    /// The frames of the thread that ran, each with the name of the flow it stood in.
    pub(crate) frames: Vec<(Option<Box<[u8]>>, LoadedFrame)>,
}

/// A thread of a save that waits.
pub(crate) struct LoadedThread {
    pub(crate) frames: Vec<LoadedFrame>,
    pub(crate) resume: Position,
}

/// A choice of a save that was raised.
pub(crate) struct LoadedOffer {
    pub(crate) choice: Choice,
    pub(crate) fallback: bool,
    pub(crate) target: Position,
    pub(crate) frames: Vec<LoadedFrame>,
}

/// One frame of a save.
pub(crate) struct LoadedFrame {
    /// Whether it runs a function, as against a flow.
    pub(crate) is_function: bool,
    pub(crate) symbol: Option<SymbolId>,
    /// The closure that was called to push it.
    pub(crate) closure: Option<ClosureId>,
    pub(crate) return_to: Option<Position>,
    /// Where the frame stands.
    pub(crate) at: Option<Position>,
    pub(crate) stack: usize,
    pub(crate) output: Option<usize>,
    /// Whether what it returns is dropped.
    pub(crate) is_dropped: bool,
    pub(crate) scopes: Vec<Vec<LoadedLocal>>,
}

/// One local of a save.
pub(crate) struct LoadedLocal {
    /// Its name as the instruction that declares it writes it.
    pub(crate) name: StringId,
    pub(crate) value: Value,
    /// The cell of the captured variable that the local is.
    pub(crate) open: Option<CellId>,
    /// The cells of the variables of other threads that the local has the place of, the nearest thread's first.
    pub(crate) borrowed: Vec<CellId>,
}

/// A captured variable of a call stack that was read.
struct Variable {
    /// The place of its local among the call stack's.
    place: usize,
    cell: CellId,
    value: Value,
    /// The cells of the variables that it has the place of.
    borrowed: Vec<CellId>,
}

impl<H: Host> Vm<H> {
    /// Writes a save of the story: the newest records of the beat history, as many as [`VmOptions::save_history`](super::VmOptions::save_history) says, with `game_version` as the game's own version. The story stands as it stood.
    ///
    /// Inside a line and at a menu the save holds the beat from where it began, and right after a choice it holds the menu's beat with the choice, which loading the save takes again.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{RunOptions, Save, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("saves", "continues-to-the-beats-and-state-the-story-had-when-it-was-written")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// vm.run(&RunOptions::default());
    ///
    /// let text = vm.to_save("1.0")?.text;
    /// let next = vm.run(&RunOptions::default()).stop;
    ///
    /// let save = Save::parse(&text)?;
    /// vm.check_save(&save)?;
    /// let loaded = vm.load_save(&save, &[])?;
    /// assert!(loaded.report.exact);
    /// assert_eq!(vm.run(&RunOptions::default()).stop, next);
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`WriteSaveError::NoBeatStart`] inside a line and at a menu where the run that began the beat kept no history, and [`WriteSaveError::NoMemory`] where there is none for the text.
    pub fn to_save(&mut self, game_version: &str) -> Result<SavedStory, WriteSaveError> {
        let story = &mut self.story;
        let status = story.standing().status;
        let is_inside = matches!(status, Status::Paused | Status::Choosing);
        if is_inside && story.history.start().is_none() {
            return Err(WriteSaveError::NoBeatStart);
        }
        let is_paused = status == Status::Paused;
        let told = story.history.to_save(&story.snapshots, is_paused);
        if let Some(told) = told.filter(|told| story.is_savable(told)) {
            let written = story.write(told, game_version)?;
            return Ok(story.saved(written));
        }
        let still = story.still();
        let live = story.hold_here();
        let executed = story.executed;
        let snapshots = &mut story.snapshots;
        let was = story.history.newest(snapshots);
        let told = story.history.save_at_rest(snapshots, live, still, executed);
        let written = story.write(told, game_version);
        if written.is_err() {
            story.history.take_back(&mut story.snapshots, live, was);
        }
        was.end(&mut story.snapshots);
        story.snapshots.let_go(live);
        story.let_go_of_freed();
        Ok(story.saved(written?))
    }

    /// Writes a save of the beat that `snapshot` holds, with as much of the beat history as `history` says and `game_version` as the game's own version. The story stands as it stood.
    ///
    /// A snapshot that [`Vm::capture_beat`] took right after a choice is saved as the menu's beat with the choice, which loading the save takes again.
    ///
    /// # Errors
    ///
    /// [`SaveAtError::StaleSnapshot`] for a snapshot that was let go, [`SaveAtError::Unrestorable`] for one that the program has no place for, and [`SaveAtError::NoMemory`] where there is none for the text.
    pub fn to_save_at(
        &mut self,
        snapshot: SnapshotId,
        game_version: &str,
        history: SaveHistory,
    ) -> Result<String, SaveAtError> {
        let story = &mut self.story;
        let told = story.told_at(snapshot, history);
        let told = told.ok_or(SaveAtError::StaleSnapshot)?;
        if !story.is_savable(&told) {
            return Err(SaveAtError::Unrestorable);
        }
        Ok(story.write(told, game_version)?.text)
    }

    /// Whether [`Vm::to_save_at`] would write a save of `snapshot` now, where there is memory for it.
    #[must_use]
    pub fn can_save_at(&self, snapshot: SnapshotId) -> bool {
        let told = self.story.told_at(snapshot, SaveHistory::Beat);
        told.is_some_and(|told| self.story.is_savable(&told))
    }

    /// Whether [`Vm::load_save`] would load `save`. The story stands as it stood.
    ///
    /// # Errors
    ///
    /// Those of [`Vm::load_save`].
    pub fn check_save(&self, save: &Save) -> Result<(), LoadError> {
        self.story.check(save)?;
        Ok(())
    }

    /// Replaces the story with the newest beat of `save` that the program has a place for, and the beat history with the beats of the save up to that one. Where that is the save's newest beat and the save says that a choice was taken after it, the story runs on to the menu and takes the choice again. A constant keeps the value it has. The story is no longer untouched, and an id of a table or a function that was handed out names nothing any longer. A snapshot that the caller holds stays.
    ///
    /// The program has a place for a beat only where every statement around it reads as it did when the save was written.
    ///
    /// `watched` is what [`Vm::to_save`] said of the watches when it wrote the save. A watch it names goes on following the variable it followed then, as the save holds it, where it still followed that variable, and every other watch finds its variable anew.
    ///
    /// # Errors
    ///
    /// [`LoadError::Unplaced`] where the program has a place for no beat of the save, and [`LoadError::Unreadable`] for a save that says what none says and where there is no memory for what it says. The story then stands where it stood, with the history it had.
    pub fn load_save(
        &mut self,
        save: &Save,
        watched: &[WatchedCapture],
    ) -> Result<Loaded, LoadError> {
        let (plan, warnings) = self.story.load(save, watched)?;
        let mut loaded = Loaded {
            report: LoadReport {
                header: save.header().clone(),
                beat: plan.beat,
                beats: plan.beats,
                exact: true,
                warnings,
                chosen: plan.chosen_is_unplaced.then_some(ChosenAgain::Unplaced),
            },
            chose: None,
            diagnostics: Vec::new(),
        };
        let menu = self.story.newest_record();
        if let (Some(chosen), Some(menu)) = (plan.chosen, menu) {
            self.choose_again(chosen, menu, &mut loaded);
        }
        self.story.find_watched();
        Ok(loaded)
    }

    /// Runs the loaded story to its menu and takes the choice that the instruction at `chosen` raises there. A condition on the way takes the verdict that waits for it, as in any run, and a verdict on the menu goes on waiting, since the save says what is chosen. Where the menu does not offer the choice, the story goes back to `menu`, the beat that was loaded.
    fn choose_again(&mut self, chosen: Address, menu: SnapshotId, loaded: &mut Loaded) {
        let verdicts = self.story.script.set_choices_aside();
        let ran = self.run(&RunOptions::default());
        self.story.script.put_choices_back(verdicts);
        loaded.diagnostics = ran.diagnostics;
        if let Stop::Choices { menu } = ran.stop {
            let mut choices = menu.choices.iter();
            let index = choices.position(|choice| choice.address == chosen);
            if let Some(index) = index.filter(|index| self.choose(*index).is_ok()) {
                loaded.report.chosen = Some(ChosenAgain::Taken);
                loaded.chose = Some(MenuTaken { menu, index });
                return;
            }
        }
        if self.restore(menu, Placement::Exact).is_err() {
            self.end();
        }
        let warning = "The choice made after the saved beat is not offered by its menu now.";
        loaded.report.warnings.push(warning.into());
        loaded.report.chosen = Some(ChosenAgain::Unplaced);
        loaded.report.exact = false;
    }
}

impl Story {
    /// What the program's declarations made, right after they ran.
    pub(super) fn anchors_made(&self) -> Anchors {
        let globals = self.globals.in_order().into_iter();
        let globals = globals.filter_map(|slot| {
            let name = self.globals.name(slot)?;
            let held = self.globals.get(slot, &self.heap)?;
            Some((self.heap.string(name)?.to_vec(), held))
        });
        let globals: Vec<(Vec<u8>, Value)> = globals.collect();
        Anchors::of(
            self.program.constant_names(),
            &globals,
            &self.heap,
            &|cell| self.globals.name_of_cell(cell).is_some(),
        )
    }

    /// Whether the newest beat of `told` can be gone back to, so that a save of it holds a beat.
    fn is_savable(&self, told: &ToSave) -> bool {
        let newest = told.beats.last();
        newest.is_some_and(|(snapshot, _)| self.is_restorable(*snapshot))
    }

    fn is_restorable(&self, snapshot: SnapshotId) -> bool {
        self.restorable(snapshot, Placement::Translated).is_ok()
    }

    /// The beats that a save of `snapshot` holds, of which `history` says how many, or `None` for a snapshot that was let go.
    fn told_at(&self, snapshot: SnapshotId, history: SaveHistory) -> Option<ToSave> {
        let from = self.program_of(snapshot)?;
        let now = |choice| {
            if Arc::ptr_eq(&from, &self.program) {
                Some(choice)
            } else {
                Crossing::new(&from, &self.program).choice(choice)
            }
        };
        let told = self
            .history
            .to_save_at(&self.snapshots, snapshot, history, now);
        Some(told)
    }

    /// Writes the save of the newest beats that `told` lists, back to the first that cannot be gone back to. The story goes back to each beat that was captured in an earlier version of the program, to be captured there in this one, and then to where it stood.
    fn write(&mut self, told: ToSave, game_version: &str) -> Result<Written, NoMemory> {
        let untouched = self.untouched;
        let mut here = None;
        let mut beats = Vec::new();
        for (snapshot, beat) in told.beats.into_iter().rev().take(self.save_history) {
            let Ok(translation) = self.restorable(snapshot, Placement::Translated) else {
                break;
            };
            let own = if let Some(translation) = translation {
                here = here.or_else(|| Some(self.hold_here()));
                self.go_back(snapshot, Some(translation));
                self.capture(SnapshotKind::Keyframe)
            } else {
                self.snapshots.hold(snapshot);
                snapshot
            };
            beats.push((own, beat));
        }
        if let Some(here) = here {
            self.go_back(here, None);
            self.untouched = untouched;
            self.snapshots.let_go(here);
        }
        beats.reverse();
        let written = self.write_own(&beats, told.chosen, game_version);
        for (snapshot, _) in beats {
            self.snapshots.let_go(snapshot);
        }
        self.let_go_of_freed();
        written
    }

    /// What a caller is given for the save `written`, which holds the captured variables of the watches that it has a number for.
    fn saved(&mut self, written: Written) -> SavedStory {
        let followed = self.watches.cells().into_iter();
        let saved = followed.zip(written.numbers);
        let saved = saved.filter_map(|((watch, cell), number)| Some((watch, cell, number?)));
        SavedStory {
            watched: self.watches.captured(saved),
            text: written.text,
        }
    }

    /// A snapshot of the story as it stands, which it holds until it is let go.
    fn hold_here(&mut self) -> SnapshotId {
        match self.still() {
            Still::At(at) => {
                self.snapshots.hold(at);
                at
            }
            Still::Moved => self.capture(SnapshotKind::Delta),
        }
    }

    /// Writes the save of `beats`, each a snapshot that was captured in the program of now.
    fn write_own(
        &self,
        beats: &[(SnapshotId, Beat)],
        chosen: Option<Address>,
        game_version: &str,
    ) -> Result<Written, NoMemory> {
        let moments = beats.iter();
        let moments = moments.filter_map(|(snapshot, beat)| self.moment(*snapshot, beat.clone()));
        let moments: Vec<Moment<'_>> = moments.collect();
        write_save(&ToWrite {
            program: &self.program,
            library: &self.library,
            library_tables: shared_tables(self.library_tables.as_ref(), &self.heap)
                .into_iter()
                .map(|(name, table)| (table, name))
                .collect(),
            moments,
            chosen,
            lost: &self.lost,
            game_version,
            asked: self
                .watches
                .cells()
                .into_iter()
                .map(|(_, cell)| cell)
                .collect(),
        })
    }

    /// The story as `snapshot` holds it, for the beat that `beat` tells of.
    fn moment(&self, snapshot: SnapshotId, beat: Beat) -> Option<Moment<'_>> {
        let chain = self.snapshots.chain(snapshot);
        let layers: Vec<&Captured> = captured_in(&self.snapshots, &chain);
        let counts = Counts::keep_again(&each(&layers, |captured| &captured.counts));
        let globals = Globals::keep_again(&each(&layers, |captured| &captured.globals))?;
        let objects = each(&layers, |captured| &captured.objects);
        let visits = counts.visits().filter(|(_, visits)| visits.count > 0);
        Some(Moment {
            heap: &self.heap,
            place: &layers.first()?.place,
            turns: counts.turns(),
            visits: visits.collect(),
            globals: globals.each().collect(),
            access: globals.access(),
            beat,
            objects: Held::in_layers(&objects),
        })
    }

    /// The snapshot of the newest record of the beat history.
    fn newest_record(&self) -> Option<SnapshotId> {
        let records = self.history.records(&self.snapshots);
        records.last().map(|record| record.snapshot)
    }

    /// Reads `save` without loading it, and says which beat of it a load would load.
    fn check(&self, save: &Save) -> Result<Plan, ReadError> {
        self.try_read(save, |reader, heap| {
            let plan = reader.plan()?;
            for beat in 0..=plan.beat {
                let moment = reader.read(beat, heap)?;
                if let Some(standing) = moment.standing {
                    stand(standing, self.places(), self.beside(), heap)?;
                }
            }
            Ok(plan)
        })
    }

    /// Reads the values of `save` without loading them.
    fn check_values(&self, save: &Save) -> Result<(), ReadError> {
        self.try_read(save, |reader, heap| {
            for beat in 0..reader.beats()? {
                let values = reader.read_values(beat, heap)?.values;
                if let Some(values) = values {
                    frames_of(values.frames, self.places(), heap)?;
                }
            }
            Ok(())
        })
    }

    /// Has `read` read `save` into a heap of its own, where it finds nothing of the story's.
    fn try_read<T>(
        &self,
        save: &Save,
        read: impl FnOnce(&mut Reader<'_>, &mut Heap) -> Result<T, ReadError>,
    ) -> Result<T, ReadError> {
        let mut heap = Heap::new();
        let globals_table = heap.new_table(Table::new());
        let library_tables =
            names_shared_tables(save)?.then(|| LibraryTables::of(&self.library, &mut heap));
        let library_tables = shared_tables(library_tables.as_ref(), &heap);
        let source = source_of(save)?;
        let to = ToRead {
            program: &self.program,
            library: &self.library,
            anchors: &self.anchors,
            texts: Vec::new(),
            is_trial: true,
            globals_table,
            library_tables: library_tables.into_iter().collect(),
            lost: self.lost.clone(),
        };
        let mut reader = Reader::new(save, &source, to, &self.heap)?;
        read(&mut reader, &mut heap)
    }

    fn places(&self) -> Places<'_> {
        Places {
            program: &self.program,
            linked: &self.linked,
        }
    }

    /// What a story that loads a save goes on having of the program's: what its declarations left, and the definitions that wait for another.
    fn beside(&self) -> (Arc<Anchors>, WaitingDefinitions) {
        let waiting = self.definitions.waiting().clone();
        (Arc::clone(&self.anchors), waiting)
    }

    /// Loads `save`, and gives which beat of it that was and what the reader had to tell. The watches go on as `watched` says.
    fn load(
        &mut self,
        save: &Save,
        watched: &[WatchedCapture],
    ) -> Result<(Plan, Vec<String>), ReadError> {
        self.check(save)?;
        self.take_from(save, Some(watched), |story, reader, beats| {
            let plan = reader.plan()?;
            for beat in 0..=plan.beat {
                story.end_threads();
                let moment = reader.read(beat, &mut story.heap)?;
                let kind = if beats.is_empty() {
                    SnapshotKind::Keyframe
                } else {
                    SnapshotKind::Delta
                };
                beats.extend(story.become_moment(moment, kind)?);
            }
            if let (Some(chosen), Some((_, newest))) = (plan.chosen, beats.last_mut())
                && let Some(place) = newest.decisions.iter().rposition(|held| *held == chosen)
            {
                newest.decisions.remove(place);
            }
            let executed = story.executed;
            story
                .history
                .load_all(&mut story.snapshots, beats.clone(), plan.chosen, executed);
            story.loaded = None;
            Ok(plan)
        })
    }

    /// Takes the values of `save`, and leaves the story stopped.
    pub(super) fn load_values(&mut self, save: &Save) -> Result<(), SaveReadError> {
        let loaded = self.check_values(save);
        let loaded = loaded.and_then(|()| {
            self.take_from(save, None, |story, reader, _| {
                let mut newest = None;
                for beat in 0..reader.beats()? {
                    story.end_threads();
                    let mut moment = reader.read_values(beat, &mut story.heap)?;
                    newest = moment.values.take().or(newest);
                    story.become_moment(moment, SnapshotKind::Delta)?;
                }
                story.abandon();
                story.ended = None;
                if let Some(LoadedValues { random, frames }) = newest {
                    story.random = random;
                    let places = Places {
                        program: &story.program,
                        linked: &story.linked,
                    };
                    story.loaded = Some(frames_of(frames, places, &mut story.heap)?);
                }
                story.forget_beats();
                Ok(())
            })
        });
        loaded.map(|_| ()).map_err(|error| {
            let message = match LoadError::from(error) {
                LoadError::Unreadable { message } => message,
                unplaced @ LoadError::Unplaced { .. } => unplaced.to_string(),
            };
            SaveReadError::Unreadable { message }
        })
    }

    /// Has `take` read `save` and make the story what the save says, and gives its answer with what the reader had to tell. `take` is given the list of the beats it captures, which hold their snapshots until it is done. The watches go on as `watched` says. Where it is `None`, each finds its variable anew and keeps the lineage of the one it followed, which a save that is loaded next can bring back. Where `take` fails, the story is what it was.
    fn take_from<T>(
        &mut self,
        save: &Save,
        watched: Option<&[WatchedCapture]>,
        take: impl FnOnce(
            &mut Self,
            &mut Reader<'_>,
            &mut Vec<(SnapshotId, Beat)>,
        ) -> Result<T, ReadError>,
    ) -> Result<(T, Vec<String>), ReadError> {
        let source = source_of(save)?;
        let (program, library) = (Arc::clone(&self.program), Arc::clone(&self.library));
        let anchors = Arc::clone(&self.anchors);
        let is_shared = names_shared_tables(save)?;
        let globals_table = self.new_globals_table(is_shared);
        let to = ToRead {
            program: &program,
            library: &library,
            anchors: &anchors,
            texts: self.texts.iter().copied().flatten().collect(),
            is_trial: false,
            globals_table,
            library_tables: shared_tables(self.library_tables.as_ref(), &self.heap)
                .into_iter()
                .collect(),
            lost: self.lost.clone(),
        };
        let mut reader = Reader::new(save, &source, to, &self.heap)?;
        self.settle_writes();
        self.settle_written_cells();
        let before = self.capture(SnapshotKind::Delta);
        let untouched = self.untouched;
        self.heap.load(true);
        for name in reader.named_globals() {
            let name_held = self.heap.find(&name);
            if let Some(slot) = name_held.and_then(|name| self.globals.slot_of(name))
                && let Some(cell) = self.globals.cell(slot, &mut self.heap)
            {
                reader.bind_global(&name, cell);
            }
        }
        let mut beats = Vec::new();
        let taken = take(self, &mut reader, &mut beats);
        self.heap.load(false);
        self.globals.take_written();
        if taken.is_err() {
            self.go_back(before, None);
            self.untouched = untouched;
        }
        let held = beats.into_iter().map(|(snapshot, _)| snapshot);
        for snapshot in held.chain([before]) {
            self.snapshots.let_go(snapshot);
        }
        let taken = match taken {
            Ok(taken) => taken,
            Err(error) => {
                self.let_go_of_freed();
                return Err(error);
            }
        };
        self.note_gone_back();
        self.let_go_of_freed();
        self.refs.begin_story();
        match watched {
            Some(watched) => self
                .watches
                .follow_loaded(watched, |number| reader.cell_numbered(number)),
            None => self.watches.leave_story(),
        }
        let warnings = reader.warnings();
        self.lost = reader.into_lost();
        self.collect_when_wanted();
        Ok((taken, warnings))
    }

    /// Makes the story what `moment` says, and captures it as `kind` says. Every thread of the beat before has ended. The answer holds the snapshot, and is `None` for a beat that the program has no place for, whose values the story takes all the same for the beats after it.
    fn become_moment(
        &mut self,
        moment: LoadedMoment,
        kind: SnapshotKind,
    ) -> Result<Option<(SnapshotId, Beat)>, ReadError> {
        let standing = moment.standing;
        let beside = self.beside();
        let places = Places {
            program: &self.program,
            linked: &self.linked,
        };
        let standing = standing.map(|held| stand(held, places, beside, &mut self.heap));
        let place = standing.transpose()?;
        if moment.is_whole {
            self.counts.forget();
            let names = self.anchors.names();
            let names = names.filter_map(|name| self.heap.find(name));
            self.globals.keep_first(self.globals.reached(names));
            for name in self.globals.names() {
                let bytes = self.heap.string(name).unwrap_or_default();
                if !self.anchors.is_constant(bytes) {
                    self.globals.give(name, None, &mut self.heap);
                }
            }
            let names = self.anchors.names();
            let names = names.filter_map(|name| self.heap.find(name));
            self.globals.assign_first(names);
        }
        self.counts.take(moment.turns, moment.visits);
        for (name, held) in moment.globals {
            let name = self.heap.try_intern(&name)?;
            self.globals.give(name, held, &mut self.heap);
        }
        for (name, cell) in moment.global_cells {
            let name = self.heap.try_intern(&name)?;
            self.globals.live_in(name, cell, &mut self.heap);
        }
        self.globals.take_access(moment.access);
        self.move_on();
        self.untouched = false;
        let Some(place) = place else {
            return Ok(None);
        };
        self.stack = place.stack;
        self.line = place.line;
        self.random = place.random;
        self.frames = place.frames;
        self.threads = place.threads;
        self.choices = place.choices;
        self.position = place.position;
        self.previous = place.previous;
        self.last_sequence = place.last_sequence;
        self.paused = place.paused;
        self.ended = None;
        if self.position.is_none() {
            self.open_menu();
        }
        Ok(Some((self.capture(kind), moment.beat)))
    }
}

/// The tables `tables` that the library is read through, each with the name that a save gives it. There are none where the story made none.
fn shared_tables(tables: Option<&LibraryTables>, heap: &Heap) -> Vec<(Vec<u8>, TableId)> {
    let Some(tables) = tables else {
        return Vec::new();
    };
    let mut shared = Vec::from([(Vec::new(), tables.names)]);
    let mut place = 0;
    while let Some((name, table)) = shared.get(place).cloned() {
        place += 1;
        for (key, held) in heap.table(table).into_iter().flat_map(Table::entries) {
            if let (Value::String(key), Value::Table(inside)) = (key, held) {
                let key = heap.string(key).unwrap_or_default();
                let dot: &[u8] = if name.is_empty() { b"" } else { b"." };
                shared.push(([&*name, dot, key].concat(), inside));
            }
        }
    }
    let strings = tables
        .strings
        .map(|table| (STRING_METATABLE.to_vec(), table));
    shared.extend(strings);
    shared
}

/// What says where the positions of a save lie in the program.
#[derive(Clone, Copy)]
struct Places<'story> {
    program: &'story Program,
    linked: &'story Linked,
}

impl Places<'_> {
    /// Whether `frame`, which stands at `at`, is a function's that still binds its arguments. The code that does stands in the statement that writes the function, so the blocks around that are not the call's.
    fn binds(&self, frame: &LoadedFrame, at: Position) -> bool {
        let entry = frame.symbol.and_then(|symbol| self.linked.target(symbol));
        entry.is_some_and(|entry| {
            let entry = entry.position;
            frame.is_function && (entry.sequence(), entry.entry()) == (at.sequence(), at.entry())
        })
    }
}

/// Why a save is not loaded that holds more call frames or scopes than a story can.
const TOO_DEEP: ReadError =
    ReadError::Unreadable("The save holds more calls inside each other than a story can.");

/// Where a story stands that stood as `standing` says, whose objects are in `heap`, and that has beside it what [`Story::beside`] gives.
///
/// # Errors
///
/// An error where the save holds more call frames or scopes than a story can.
fn stand(
    standing: LoadedStanding,
    places: Places<'_>,
    (anchors, definitions): (Arc<Anchors>, WaitingDefinitions),
    heap: &mut Heap,
) -> Result<Place, ReadError> {
    let deep = || TOO_DEEP;
    let depth = standing.stack.len();
    let mut stacks = Vec::new();
    let mut resumes = Vec::new();
    for thread in standing.threads {
        stacks.push(call_stack(thread.frames, depth, places, heap).ok_or_else(deep)?);
        resumes.push(thread.resume);
    }
    let (frames, own) = call_stack(standing.frames, depth, places, heap).ok_or_else(deep)?;
    let mut above = &own;
    let mut links = Vec::new();
    for (_, variables) in stacks.iter().rev() {
        links.push(links_between(variables, above, heap));
        above = variables;
    }
    for variable in &own {
        heap.set_cell(variable.cell, variable.value);
    }
    let waiting = stacks.into_iter().zip(resumes).zip(links.into_iter().rev());
    let waiting = waiting.map(|(((frames, _), resume), links)| Waiting {
        number: 0,
        frames,
        resume,
        links,
    });
    let mut offers = Vec::new();
    for offer in standing.offers {
        let (frames, variables) = call_stack(offer.frames, depth, places, heap).ok_or_else(deep)?;
        offers.push(offered(
            offer.choice,
            offer.fallback,
            offer.target,
            frames,
            variables,
        ));
    }
    Ok(Place {
        stack: standing.stack,
        line: standing.line,
        random: standing.random,
        frames,
        threads: Threads::of(waiting.collect()).ok_or_else(deep)?,
        choices: Choices::of(offers).ok_or_else(deep)?,
        position: standing.position,
        previous: None,
        last_sequence: standing.last_sequence,
        paused: standing.is_paused && standing.position.is_some(),
        anchors,
        waiting: definitions,
    })
}

/// The call stack of a save whose values alone are loaded, whose `frames` stand nowhere. A variable that a frame captured lives in its cell.
///
/// # Errors
///
/// An error where the save holds more call frames or scopes than a story can.
fn frames_of(
    frames: Vec<(Option<Box<[u8]>>, LoadedFrame)>,
    places: Places<'_>,
    heap: &mut Heap,
) -> Result<LoadedFrames, ReadError> {
    let (flows, held): (Vec<_>, Vec<_>) = frames.into_iter().unzip();
    if held.is_empty() {
        let frames = Frames::of_parts(Vec::new());
        return Ok(LoadedFrames { frames, flows });
    }
    let (frames, own) = call_stack(held, 0, places, heap).ok_or(TOO_DEEP)?;
    for variable in &own {
        heap.set_cell(variable.cell, variable.value);
    }
    Ok(LoadedFrames { frames, flows })
}

/// The variables of a thread that waits which the thread above it has the place of, with what each holds. The cell of each such variable refers to the other's from then on, and that of any other holds its value.
fn links_between(waiting: &[Variable], above: &[Variable], heap: &mut Heap) -> Vec<Link> {
    let mut links = Vec::new();
    for variable in waiting {
        let mut above = above.iter();
        let copy = above.find(|copy| copy.place == variable.place && !copy.borrowed.is_empty());
        let held = copy.map_or(variable.value, |copy| Value::VarPtr(copy.cell));
        heap.set_cell(variable.cell, held);
        links.extend(copy.map(|copy| Link {
            place: variable.place,
            original: variable.cell,
            copy: copy.cell,
            kept: variable.value,
        }));
    }
    links
}

/// The choice whose flow goes on with the call stack `frames`, whose captured variables are `variables`. Each of them lives in the cell of the oldest thread that has it.
fn offered(
    choice: Choice,
    fallback: bool,
    target: Position,
    frames: Frames,
    variables: Vec<Variable>,
) -> Offer {
    let mut frames = frames;
    let (mut kept, mut copies) = (Vec::new(), Vec::new());
    for variable in variables {
        let (oldest, nearer) = match variable.borrowed.split_last() {
            Some((oldest, nearer)) => (*oldest, nearer),
            None => (variable.cell, &[][..]),
        };
        frames.capture(variable.place, oldest);
        copies.extend(nearer.iter().map(|copy| (*copy, oldest)));
        kept.push((oldest, variable.value));
    }
    Offer {
        choice,
        fallback,
        target,
        frames,
        kept,
        copies,
    }
}

/// The call stack that `held` was read as, over a stack of `depth` values, and its captured variables. A variable that has the place of another thread's, and that nothing refers to itself, is given a cell. `None` for no frame and for more than a call stack holds.
fn call_stack(
    held: Vec<LoadedFrame>,
    depth: usize,
    places: Places<'_>,
    heap: &mut Heap,
) -> Option<(Frames, Vec<Variable>)> {
    let scopes: usize = held.iter().map(|frame| frame.scopes.len()).sum();
    if held.is_empty() || held.len() > MOST_FRAMES || scopes > MOST_SCOPES {
        return None;
    }
    let mut parts = Vec::with_capacity(held.len());
    let mut variables = Vec::new();
    let mut place = 0;
    for (level, frame) in held.into_iter().enumerate() {
        let kind = match (level, frame.is_function) {
            (0, _) => FrameKind::Flow,
            (_, true) => FrameKind::Function,
            (_, false) => FrameKind::Tunnel,
        };
        let blocks = frame.at.filter(|at| !places.binds(&frame, *at));
        let blocks = blocks.map(|at| blocks_around(places.program, at.sequence()));
        let mut scopes = Vec::with_capacity(frame.scopes.len());
        for scope in frame.scopes {
            let mut locals = Vec::new();
            locals.try_reserve(scope.len()).ok()?;
            for local in scope {
                let (name, number) = declared(local.name, heap).ok()?;
                let mut slot = LocalSlot::new(name, number, local.value);
                let is_copy = local.open.is_none() && !local.borrowed.is_empty();
                let cell = local
                    .open
                    .or_else(|| is_copy.then(|| heap.new_cell(Value::Nil)));
                if let Some(cell) = cell {
                    slot.value = Value::VarPtr(cell);
                    slot.captured = if is_copy {
                        CapturedLocal::Copied
                    } else {
                        CapturedLocal::Yes
                    };
                    variables.try_reserve(1).ok()?;
                    variables.push(Variable {
                        place,
                        cell,
                        value: local.value,
                        borrowed: local.borrowed,
                    });
                }
                locals.push(slot);
                place += 1;
            }
            scopes.push(locals);
        }
        let mut entered = Frame::new(
            kind,
            frame.symbol,
            frame.return_to,
            frame.stack.min(depth),
            frame.output,
            frame
                .return_to
                .and_then(|to| called_from(places.program, to)),
        );
        entered.closure = frame.closure;
        if frame.is_dropped {
            entered.answer = Answer::Dropped;
        }
        parts.push(FrameParts {
            frame: entered,
            scopes,
            blocks: blocks.unwrap_or_default(),
        });
    }
    Some((Frames::of_parts(parts), variables))
}

/// The instruction that made a call which returns to `return_to`: the one before it.
fn called_from(program: &Program, return_to: Position) -> Option<Address> {
    let chunks = program.sequence(return_to.sequence())?.chunks();
    let chunk = chunks.get(return_to.entry())?;
    Some(chunk.address(return_to.instruction().checked_sub(1)?))
}

/// The local that a declaration under the name `written` declares: its name, and which of the name's declarations it is.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the name.
fn declared(written: StringId, heap: &mut Heap) -> Result<(StringId, u32), NoMemory> {
    let placed = parse(heap.string(written).unwrap_or_default());
    if let Mark::Deepest(number) = placed.mark {
        let name = placed.path();
        Ok((heap.try_intern(&name)?, number))
    } else {
        Ok((written, 0))
    }
}

#[cfg(test)]
mod tests;
