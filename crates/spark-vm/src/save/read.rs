//! Reading the stories that a save's text holds.
//!
//! A [`Reader`] first finds a place in the program for each beat of the save and says which beat is loaded, which is the sixth and the seventh step of section 8 of `docs/engine/binary-program.md` and reads nothing but the places. It then reads each beat up to that one, the oldest whole and each one after it as what changed, into a heap: the objects a beat names are made there, and a table that a later beat names again is given its new content in place. So whoever loads a save captures the story after each beat, and each snapshot goes on holding what its beat held.
//!
//! The text decides nothing it should not. A value is made from its own part of the text alone: an object that is only named is made from the place that defines it, wherever that stands, and what an object holds is read from a list of what is still to do, so no nesting of the text becomes a nesting of calls. A shape that the reader does not know, a number out of range and a name of nothing are an error or are left out, and none of them stops the program.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{Address, Program};

use super::anchors::{Anchors, Found, Path, Reached};
use super::form::{read_form, read_symbol};
use super::json::Writer;
use super::json::{Document, Json, JsonError};
use super::linking::{self, Above, Without};
use super::placing::{BeatPlace, passed_by, place_beat};
use super::positions::instruction_in;
use super::write::parts;
use super::{MATCHES, RUST_VM, STRING_MARK, Save, WRITTEN_BY, add, gathered, items_of, unspelled};
use crate::heap::{
    CellId, Closure, ClosureId, Heap, HoldsTables, IteratorId, NativeIterator, NoMemory, SetError,
    Table, TableId, TextId, Userdata, room_for,
};
use crate::native::{
    BuiltinId, CODES_STEP, GMATCH_STEP, IINSTANCES_STEP, INSTANCES_STEP, IPAIRS_STEP, LOOP_STEP,
    Library, PAIRS_STEP,
};
use crate::num::{number_text, read_number};
use crate::snapshot::Beat;
use crate::story_part::StoryPart;
use crate::value::{SurfaceValue, SymbolRef, Value};
use crate::vm::{
    Access, BodyOf, Carried, Choice, Form, Joining, Line, LoadedFrame, LoadedGlobal, LoadedLocal,
    LoadedMoment, LoadedOffer, LoadedStanding, LoadedThread, LoadedValues, Lost, Passed, Piece,
    Placer, Position, Random, Source, TextKind, Translation, Visits,
};

/// The names that the compiler gives the hidden locals of a `for` loop: its iterator, its state and the key it came to last.
const LOOP_LOCALS: [&[u8]; 3] = [b"__forIn_iter$", b"__forIn_state$", b"__forIn_ctrl$"];

/// How many values can be held inside each other where the inner one has to be made before the outer one, as in a multiple value.
const MOST_HELD: usize = 64;

/// How many lists and maps can stand inside each other in a part of a line, which is more than a directive nests.
const MOST_LEVELS: usize = 256;

/// How many nils of its own a table can hold, which are the fields that the overrides of a definition clear.
const MOST_NILS: usize = 1 << 12;

/// How many bytes of a name a warning gives.
const MOST_SHOWN: usize = 256;

/// How many slots the tables of a save can have together beside those that the text fills. A table that asks for more is sized by what it holds.
const SPARE_SLOTS: usize = 1 << 22;

/// What a player is told of a save whose text says something that no save says.
pub(super) const DAMAGED: &str = "The save holds something that this engine does not read.";

/// What a player is told of a save without beats.
const NO_BEAT: &str = "The save holds no beat.";

/// What a player is told of a save that the machine cannot hold.
const TOO_LARGE: &str = "There is not enough memory to load the save.";

/// Why a save was not loaded.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ReadError {
    /// It says something that no save says, or there is no memory for what it says. The message is a sentence a player can be shown.
    Unreadable(&'static str),
    /// The program has a place for none of its beats. The flow is the one the newest stood in.
    Unplaced(String),
}

impl From<NoMemory> for ReadError {
    fn from(_: NoMemory) -> Self {
        Self::Unreadable(TOO_LARGE)
    }
}

const fn damaged() -> ReadError {
    ReadError::Unreadable(DAMAGED)
}

/// What a save is read for.
pub(crate) struct ToRead<'save> {
    /// The program the story plays.
    pub(crate) program: &'save Program,
    /// The library it calls.
    pub(crate) library: &'save Library,
    /// What its declarations left.
    pub(crate) anchors: &'save Anchors,
    /// The story texts of its instructions, none of them in a trial.
    pub(crate) texts: Vec<TextId>,
    /// Whether the save is read only to say that it can be, into a heap that is not the story's.
    pub(crate) is_trial: bool,
    /// The table of globals that the loaded story reads its globals through.
    pub(crate) globals_table: TableId,
    /// The tables it reads the library through, by the name that leads to each.
    pub(crate) library_tables: BTreeMap<Vec<u8>, TableId>,
    /// The symbols that its values name and the program does not have, to which the save's are added.
    pub(crate) lost: Lost,
}

/// How much of what a save names more than once can be read again for each name, beside as many things as the save has bytes. A key of a walk counts as one.
const SPARE_WORK: usize = 1 << 16;

/// How many keys of a walk a captured variable of a closure counts as, whose text is as many times longer.
const VARIABLE: usize = 16;

/// How many characters of a searched string that are gone through again count as one key.
const CHARACTERS: usize = 16;

/// Which beat of a save is loaded.
pub(crate) struct Plan {
    /// The beat's place in the save.
    pub(crate) beat: usize,
    /// How many beats the save holds.
    pub(crate) beats: usize,
    /// Whether the story stands there exactly where the save says.
    pub(crate) is_exact: bool,
    /// The instruction that raised the choice taken after the beat, where the save says one and the program has a place for it.
    pub(crate) chosen: Option<Address>,
    /// Whether the save says a choice that the program has no place for.
    pub(crate) chosen_is_unplaced: bool,
}

/// What a token of the text says.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Table,
    Closure,
    Iterator,
    Userdata,
    /// The table of globals.
    Globals,
    /// A table that the library is read through.
    Library,
    /// A captured variable.
    Variable,
}

/// An object whose content is still to be read.
enum Fill<'save> {
    Table {
        table: TableId,
        token: Json<'save>,
        /// Whether the text said what it holds at an earlier beat.
        is_later: bool,
    },
    Cell(CellId, Json<'save>),
    /// What the text says of a table of a constant's, which keeps what it holds. What it holds can be no constant's, and the text can say it there alone. So it is read as a trial reads it, into a table that nothing holds.
    Within(Json<'save>),
}

/// What is read of where a beat stood.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stood {
    /// Everything, where the program has a place for it.
    Placed,
    /// What it holds by value, whatever the program has.
    Values,
}

/// Reads the beats of one save into one heap.
pub(crate) struct Reader<'save> {
    to: ToRead<'save>,
    placer: Placer<'save>,
    /// Where each beat stands in the program, once that was looked for, or `None` for one that the program has no place for.
    places: Vec<Option<BeatPlace>>,
    save: Json<'save>,
    beats: Vec<Json<'save>>,
    /// Whether this VM wrote the save, so that the name of a member says which key it is.
    is_typed: bool,
    /// Where the text defines each object, by its number.
    definitions: BTreeMap<i64, Json<'save>>,
    /// Where it defines each captured variable.
    variables: BTreeMap<i64, Json<'save>>,
    /// The object of the program's at each path that the text names.
    anchors: BTreeMap<&'save [u8], Found>,
    /// Those that a constant leads to, among the objects the text names.
    constants: BTreeSet<Reached>,
    objects: BTreeMap<i64, Value>,
    cells: BTreeMap<i64, CellId>,
    /// The story text for each that the save spells. A script can tell one story text from an equal one only as the key of a table, and two in a story that are equal are nearly always one that it holds twice, so those of a save that are spelled alike are one.
    story_texts: BTreeMap<&'save [u8], TextId>,
    /// The program's own story texts by how a save would spell them, once one was asked for.
    programs_texts: BTreeMap<Vec<u8>, TextId>,
    /// The names of the globals that the text refers to.
    named_globals: BTreeSet<&'save [u8]>,
    /// The cell of each of them that was referred to.
    global_cells: BTreeMap<&'save [u8], CellId>,
    /// The beat in which each object and each variable was given its content last.
    filled: BTreeMap<(bool, i64), usize>,
    beat: usize,
    fills: Vec<Fill<'save>>,
    /// What each table that was filled in this beat reads from.
    links: Vec<(TableId, Above)>,
    spare_slots: usize,
    spare_work: usize,
    /// What there is to tell of the place of the beat that was read last.
    beat_warnings: Vec<String>,
    warnings: Vec<String>,
    /// The statements that a choice taken from a menu was inside of, and that its place is after now.
    passed: Vec<Passed>,
}

impl<'save> Reader<'save> {
    /// Reads `save`, whose forms refer to `source`, for `to`. `heap` is the story's, which holds what the program's declarations left.
    pub(crate) fn new(
        save: &'save Save,
        source: &'save Source,
        to: ToRead<'save>,
        heap: &Heap,
    ) -> Result<Self, ReadError> {
        let spare_work = save.document.size().saturating_add(SPARE_WORK);
        let save = save.document.root();
        let beats = save.member("beats");
        let written_by = save.member(WRITTEN_BY).and_then(Json::text);
        let mut reader = Self {
            placer: Placer::new(to.program, source, MATCHES),
            places: Vec::new(),
            to,
            save,
            beats: gathered(beats.into_iter().flat_map(Json::items))?,
            is_typed: written_by == Some(RUST_VM.as_bytes()),
            definitions: BTreeMap::new(),
            variables: BTreeMap::new(),
            anchors: BTreeMap::new(),
            constants: BTreeSet::new(),
            objects: BTreeMap::new(),
            cells: BTreeMap::new(),
            story_texts: BTreeMap::new(),
            programs_texts: BTreeMap::new(),
            named_globals: BTreeSet::new(),
            global_cells: BTreeMap::new(),
            filled: BTreeMap::new(),
            beat: 0,
            fills: Vec::new(),
            links: Vec::new(),
            spare_slots: SPARE_SLOTS,
            spare_work,
            beat_warnings: Vec::new(),
            warnings: Vec::new(),
            passed: Vec::new(),
        };
        reader.index(heap)?;
        Ok(reader)
    }

    /// Notes where the text defines each object and each captured variable, and which object of the program's each path that it names leads to.
    fn index(&mut self, heap: &Heap) -> Result<(), NoMemory> {
        let mut pending = Vec::new();
        for beat in self.beats.iter().rev() {
            for (name, member) in beat.members() {
                if name == b"tables" {
                    let changed = member.items().flat_map(|token| token.members());
                    for (_, member) in changed {
                        add(&mut pending, member)?;
                    }
                } else {
                    add(&mut pending, member)?;
                }
            }
        }
        while let Some(token) = pending.pop() {
            for inner in token
                .items()
                .chain(token.members().map(|(_, member)| member))
            {
                add(&mut pending, inner)?;
            }
            if !token.is_map() {
                continue;
            }
            let number = |name: &str| token.member(name).and_then(Json::whole);
            if let (Some(id), Some(_)) = (number("objid"), token.member("obj")) {
                self.definitions.entry(id).or_insert(token);
            }
            if token.member("cell").is_none() {
                let name = token.member("^var").and_then(Json::text);
                self.named_globals.extend(name);
            }
            let is_defined = token.member("closed").is_some() || token.member("si").is_some();
            if let Some(id) = number("cell").filter(|_| is_defined) {
                self.variables.entry(id).or_insert(token);
            }
            if let Some(anchor) = token.member("anchor").and_then(Json::text)
                && !self.anchors.contains_key(anchor)
                && let Some(path) = path_in(anchor)
                && let Some(found) = self.to.anchors.object_at(&path, heap)
            {
                self.anchors.insert(anchor, found);
            }
        }
        Ok(())
    }

    /// The names of the globals that something in the save refers to.
    pub(crate) fn named_globals(&self) -> Vec<Vec<u8>> {
        self.named_globals
            .iter()
            .map(|name| name.to_vec())
            .collect()
    }

    /// Has a reference to the global `name` lead to `cell`, which holds the global already.
    pub(crate) fn bind_global(&mut self, name: &[u8], cell: CellId) {
        if let Some(name) = self.named_globals.get(name) {
            self.global_cells.insert(name, cell);
        }
    }

    /// Which beat to load, once a place was looked for of each. A flow that was renamed is known by its new name only once the statements inside it were found there, and then every place is looked for again.
    ///
    /// # Errors
    ///
    /// [`ReadError::Unplaced`] where it has a place for none, and [`ReadError::Unreadable`] for a save without beats.
    pub(crate) fn plan(&mut self) -> Result<Plan, ReadError> {
        let mut plan = self.choose()?;
        if self.placer.settle_renames() {
            self.warnings.clear();
            plan = self.choose()?;
            self.placer.settle_renames();
        }
        plan.ok_or_else(|| self.refusal())
    }

    /// Looks for a place of each beat, the newest first, and says which one is loaded, or `None` where none has a place.
    fn choose(&mut self) -> Result<Option<Plan>, ReadError> {
        let beats = self.beats.len();
        let said = self.save.member("chosen").filter(|chosen| chosen.is_map());
        let mut chosen = None;
        self.places.clear();
        self.passed.clear();
        for beat in self.beats.iter().rev() {
            let place = place_beat(&mut self.placer, *beat)?;
            if let Some(said) = said.filter(|_| self.places.is_empty() && place.is_some()) {
                chosen = read_form(said).and_then(|form| self.placer.choice(&form));
                self.passed.extend(self.placer.take_passed());
            }
            add(&mut self.places, place)?;
        }
        self.places.reverse();
        let chosen_is_unplaced = said.is_some() && chosen.is_none();
        if chosen_is_unplaced {
            let warning = "The choice made after the saved beat cannot be placed.";
            self.warnings.push(warning.into());
        }
        Ok(self.newest_placed().map(|(beat, is_exact)| Plan {
            beat,
            beats,
            is_exact,
            chosen: chosen.filter(|_| beat.saturating_add(1) == beats),
            chosen_is_unplaced,
        }))
    }

    /// Step 6: the newest beat that stands exactly where the save says, or the newest that has a place at all where none does, and whether it stands there exactly.
    fn newest_placed(&self) -> Option<(usize, bool)> {
        let placed = self.places.iter().enumerate().rev();
        let mut placed =
            placed.filter_map(|(beat, place)| Some((beat, place.as_ref()?.translation.is_exact())));
        let newest = placed.next()?;
        if newest.1 {
            return Some(newest);
        }
        placed.find(|(_, is_exact)| *is_exact).or(Some(newest))
    }

    /// Step 7: the error of a save none of whose beats the program has a place for, which names the flow of the newest.
    fn refusal(&self) -> ReadError {
        let Some(newest) = self.beats.last() else {
            return ReadError::Unreadable(NO_BEAT);
        };
        let form = newest.member("position").and_then(read_form);
        ReadError::Unplaced(form.as_ref().map(flow_of).unwrap_or_default())
    }

    /// How many beats the save holds.
    ///
    /// # Errors
    ///
    /// [`ReadError::Unreadable`] for a save without beats.
    pub(crate) const fn beats(&self) -> Result<usize, ReadError> {
        match self.beats.len() {
            0 => Err(ReadError::Unreadable(NO_BEAT)),
            beats => Ok(beats),
        }
    }

    /// What the reader has to tell of the save, in the order it met it.
    pub(crate) fn warnings(&mut self) -> Vec<String> {
        let mut warnings = core::mem::take(&mut self.beat_warnings);
        warnings.append(&mut self.warnings);
        self.passed.extend(self.placer.take_passed());
        let passed = core::mem::take(&mut self.passed).into_iter();
        warnings.extend(passed.map(|passed| passed_by(self.to.program, passed)));
        warnings
    }

    /// Reads the beat numbered `beat` into `heap`, where every beat before it was read. The beat stands somewhere only where the program has a place for it.
    ///
    /// # Errors
    ///
    /// [`ReadError::Unreadable`] for a beat that says what no save says, and where there is no memory for it.
    pub(crate) fn read(&mut self, beat: usize, heap: &mut Heap) -> Result<LoadedMoment, ReadError> {
        self.read_as(beat, Stood::Placed, heap)
    }

    /// Reads the beat numbered `beat` into `heap` as [`Reader::read`] does, except that of where the beat stood it reads what is there by value, and nothing of the program's places.
    ///
    /// # Errors
    ///
    /// Those of [`Reader::read`].
    pub(crate) fn read_values(
        &mut self,
        beat: usize,
        heap: &mut Heap,
    ) -> Result<LoadedMoment, ReadError> {
        self.read_as(beat, Stood::Values, heap)
    }

    fn read_as(
        &mut self,
        beat: usize,
        stood: Stood,
        heap: &mut Heap,
    ) -> Result<LoadedMoment, ReadError> {
        self.beat = beat;
        let place = match stood {
            Stood::Placed => self.places.get_mut(beat).and_then(Option::take),
            Stood::Values => None,
        };
        let beat = self.beats.get(beat).copied().ok_or_else(damaged)?;
        let mut standing = if let Some(place) = place {
            self.beat_warnings = place.warnings;
            Some(self.standing(beat, place.translation, heap)?)
        } else {
            self.make_all(beat, heap)?;
            None
        };
        let values = match stood {
            Stood::Placed => None,
            Stood::Values => Some(self.values_of_standing(beat, heap)?),
        };
        let globals = self.globals(beat, heap)?;
        for token in items_of(beat, "tables") {
            let id = token.member("objid").and_then(Json::whole);
            let object = id.and_then(|id| self.objects.get(&id)).copied();
            if let Some(Value::Iterator(iterator)) = object.filter(|_| !self.is_typed) {
                move_iterator(iterator, token, heap)?;
            }
            if let Some(Value::Table(table)) = object {
                if self.takes_content(table) {
                    self.later(Fill::Table {
                        table,
                        token,
                        is_later: true,
                    })?;
                } else if self.is_constant(Reached::Table(table)) {
                    self.later(Fill::Within(token))?;
                }
            }
        }
        for changed in items_of(beat, "cells") {
            self.changed_cell(changed, heap)?;
        }
        let access = self.access(beat)?;
        self.fill(heap)?;
        for (table, above) in core::mem::take(&mut self.links) {
            let is_linked =
                !self.to.is_trial && linking::link(heap, self.to.anchors, table, &above);
            if let Above::Changed(name, _) = &above
                && let Some((kind, name)) = linking::names_of(name).filter(|_| !is_linked)
            {
                linking::name_gone(heap, table, kind, name)?;
            }
        }
        if let Some(standing) = standing.as_mut().filter(|_| !self.is_typed) {
            self.resume_loops(standing, heap)?;
        }
        let mut visits = Vec::new();
        for count in items_of(beat, "counts") {
            if let Some(visited) = self.visits(count)? {
                add(&mut visits, visited)?;
            }
        }
        let cells = core::mem::take(&mut self.global_cells);
        let of_globals = cells
            .iter()
            .filter(|(name, _)| !self.to.anchors.is_constant(name));
        let of_globals = of_globals.map(|(name, cell)| (name.to_vec(), *cell));
        let of_globals = of_globals.collect();
        self.global_cells = cells;
        Ok(LoadedMoment {
            is_whole: beat.member("variablesState").is_some(),
            beat: match &standing {
                Some(_) => self.beat_of(beat)?,
                None => Beat::default(),
            },
            turns: turns_of(beat.member("turnIdx")).ok_or_else(damaged)?,
            standing,
            values,
            visits,
            globals,
            global_cells: of_globals,
            access,
        })
    }

    /// Makes what `beat`, which the program has no place for, says where it stood, so that a later beat finds it as this one left it.
    fn make_all(&mut self, beat: Json<'save>, heap: &mut Heap) -> Result<(), ReadError> {
        let standing = [
            "evalStack",
            "output",
            "carried",
            "frames",
            "threads",
            "choices",
        ];
        for token in standing.iter().filter_map(|name| beat.member(name)) {
            self.make_within(token, heap)?;
        }
        Ok(())
    }

    /// Makes what `token`, a part of a beat that the story does not take, says.
    fn make_within(&mut self, token: Json<'save>, heap: &mut Heap) -> Result<(), ReadError> {
        let mut pending = Vec::from([token]);
        while let Some(token) = pending.pop() {
            let is = |name: &str| token.member(name).is_some();
            if (is("obj") && is("objid")) || (is("^var") && is("cell")) {
                self.value(token, heap, 0)?;
                continue;
            }
            let members = token.members().map(|(_, member)| member);
            for inner in token.items().chain(members) {
                add(&mut pending, inner)?;
            }
        }
        Ok(())
    }

    /// What `beat` says by value of where it stood: the state of its random generator, and the locals of the call stack that its flow ran in with the name of the flow that each frame stood in.
    fn values_of_standing(
        &mut self,
        beat: Json<'save>,
        heap: &mut Heap,
    ) -> Result<LoadedValues, ReadError> {
        let held = gathered(items_of(beat, "frames"))?;
        let above = held.iter().skip(1).map(|frame| frame.member("returnTo"));
        let places = above.chain([beat.member("position")]);
        let mut frames = Vec::new();
        for (frame, place) in held.iter().zip(places) {
            let form = place.and_then(read_form);
            let level = form.and_then(|form| form.levels.into_iter().next());
            let flow = level.and_then(|level| match level.of {
                BodyOf::Flow(name) => Some(name),
                BodyOf::Script(..) | BodyOf::Block { .. } => None,
            });
            let frame = LoadedFrame {
                is_function: false,
                closure: None,
                stack: 0,
                output: None,
                is_dropped: false,
                scopes: self.scopes(*frame, heap)?,
            };
            add(&mut frames, (flow, frame))?;
        }
        Ok(LoadedValues {
            random: random_of(beat)?,
            frames,
        })
    }

    /// What the beat's record says of it.
    fn beat_of(&mut self, beat: Json<'save>) -> Result<Beat, NoMemory> {
        let flags = beat.member("flags").and_then(Json::whole).unwrap_or(1);
        let decisions = items_of(beat, "decisions").filter_map(|decision| {
            let form = read_form(decision)?;
            self.placer.choice(&form)
        });
        Ok(Beat {
            waited: flags & 1 != 0,
            rewind_floor: flags & 2 != 0,
            decisions_fixed: flags & 4 != 0,
            decisions: gathered(decisions)?,
        })
    }

    /// Where the story stood at `beat`, and the line it was writing. `translation` says where its frames go on. A choice that is no longer offered is left out.
    fn standing(
        &mut self,
        beat: Json<'save>,
        mut translation: Translation,
        heap: &mut Heap,
    ) -> Result<LoadedStanding, ReadError> {
        let mut stack = Vec::new();
        for value in items_of(beat, "evalStack") {
            add(&mut stack, self.value(value, heap, 0)?)?;
        }
        let mut threads = Vec::new();
        for (thread, walk) in items_of(beat, "threads").zip(&translation.waiting) {
            let thread = LoadedThread {
                frames: self.frames(thread, heap)?,
                resume: walk.position().ok_or_else(damaged)?,
            };
            add(&mut threads, thread)?;
        }
        let frames = self.frames(beat, heap)?;
        let mut offers = Vec::new();
        for (choice, offered) in items_of(beat, "choices").zip(&translation.choices) {
            let Some((address, walk)) = offered else {
                self.make_within(choice, heap)?;
                continue;
            };
            let target = walk.position().ok_or_else(damaged)?;
            add(&mut offers, self.offer(choice, (*address, target), heap)?)?;
        }
        translation.choices.retain(Option::is_some);
        let flow = beat.member("previousFlow").and_then(Json::text);
        Ok(LoadedStanding {
            translation,
            is_paused: beat.member("paused").and_then(Json::bool) == Some(true),
            stack,
            line: self.line(beat, heap)?,
            random: random_of(beat)?,
            last_sequence: flow.and_then(|flow| self.placer.flow(flow)),
            frames,
            threads,
            offers,
        })
    }

    /// The line that was being written at `beat`, with what it left for the next one.
    fn line(&mut self, beat: Json<'save>, heap: &mut Heap) -> Result<Line, ReadError> {
        let is_true = |name: &str| beat.member(name).and_then(Json::bool) == Some(true);
        let pieces = self.pieces(beat, "output", heap)?;
        let carried = if beat.member("carried").is_some() {
            Some(Carried {
                pieces: self.pieces(beat, "carried", heap)?,
                waits: is_true("carriedLineEndPending"),
                addresses: self.addresses(beat, "carriedAddresses")?,
            })
        } else {
            None
        };
        let joining = Joining {
            waits: is_true("lineEndPending"),
            joinable: is_true("lineJoinable"),
            cut: beat.member("lineCut").and_then(Json::index),
        };
        let held = self.addresses(beat, "heldAddresses")?;
        Ok(Line::of(pieces, joining, carried, held))
    }

    /// The instructions that the member `name` of `beat` lists, without those that are no longer where they were.
    fn addresses(&self, beat: Json<'save>, name: &str) -> Result<Vec<Address>, ReadError> {
        let mut addresses = Vec::new();
        for form in items_of(beat, name) {
            let form = Document::read(form.text().ok_or_else(damaged)?).map_err(refused)?;
            if let Some(address) = instruction_in(self.to.program, form.root()) {
                add(&mut addresses, address)?;
            }
        }
        Ok(addresses)
    }

    fn pieces(
        &mut self,
        beat: Json<'save>,
        name: &str,
        heap: &mut Heap,
    ) -> Result<Vec<Piece>, ReadError> {
        let mut pieces = Vec::new();
        for piece in items_of(beat, name) {
            if let Some(piece) = self.piece(piece, heap)? {
                add(&mut pieces, piece)?;
            }
        }
        Ok(pieces)
    }

    /// The piece of a line that `token` is, or `None` for a directive of a kind this engine does not know.
    fn piece(&mut self, token: Json<'save>, heap: &mut Heap) -> Result<Option<Piece>, ReadError> {
        match token.text() {
            Some(b"str") => return Ok(Some(Piece::Capture)),
            Some(b"#") => return Ok(Some(Piece::TagOpen)),
            Some(b"/#") => return Ok(Some(Piece::TagClose)),
            Some(_) | None => {}
        }
        if let Some(mark) = token.member("^run") {
            let mark = Document::read(mark.text().ok_or_else(damaged)?).map_err(refused)?;
            return mark_of(mark.root());
        }
        match self.value(token, heap, 0)? {
            Value::String(string) => {
                let kind = TextKind::of(heap.string(string).unwrap_or_default());
                Ok(Some(Piece::Text { string, kind }))
            }
            Value::Text(text) => Ok(Some(Piece::Story(text))),
            Value::Table(table) => Ok(Some(Piece::Table(table))),
            Value::Tag(tag) => Ok(Some(Piece::Tag(tag))),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => Err(damaged()),
        }
    }

    /// The call stack that `holder` holds. The other VM can have several cells for one local, as after a choice whose thread was forked twice, and each finds the local by its name. Here the first is the local's, and each of the others refers to it.
    fn frames(
        &mut self,
        holder: Json<'save>,
        heap: &mut Heap,
    ) -> Result<Vec<LoadedFrame>, ReadError> {
        let mut frames: Vec<LoadedFrame> = Vec::new();
        for frame in items_of(holder, "frames") {
            let kind = frame.member("type").and_then(Json::whole);
            let is_function = kind == Some(1);
            if !is_function && kind != Some(0) {
                return Err(damaged());
            }
            let start = frame.member("start").and_then(Json::whole);
            let start = start.and_then(|start| usize::try_from(start).ok());
            let scopes = self.scopes(frame, heap)?;
            let closure = match frame.member("closure") {
                Some(closure) => {
                    let Value::Closure(closure) = self.value(closure, heap, 0)? else {
                        return Err(damaged());
                    };
                    Some(closure)
                }
                None => None,
            };
            let frame = LoadedFrame {
                is_function,
                stack: frame.member("height").and_then(Json::index).unwrap_or(0),
                output: start.filter(|_| is_function),
                is_dropped: frame.member("dropResult").and_then(Json::bool) == Some(true),
                closure,
                scopes,
            };
            add(&mut frames, frame)?;
        }
        Ok(frames)
    }

    /// The locals of each scope of `frame`. There is a scope at least.
    fn scopes(
        &mut self,
        frame: Json<'save>,
        heap: &mut Heap,
    ) -> Result<Vec<Vec<LoadedLocal>>, ReadError> {
        let mut scopes = Vec::new();
        for scope in items_of(frame, "temps") {
            let mut locals = Vec::new();
            for (name, value) in scope.members() {
                let local = LoadedLocal {
                    name: heap.try_intern(name)?,
                    value: self.value(value, heap, 0)?,
                    open: None,
                    borrowed: Vec::new(),
                };
                add(&mut locals, local)?;
            }
            add(&mut scopes, locals)?;
        }
        if scopes.is_empty() {
            scopes.push(Vec::new());
        }
        for (list, is_open) in [("upvalues", true), ("borrowedUpvalues", false)] {
            for variable in items_of(frame, list) {
                let cell = self.local_variable(variable, heap)?;
                let name = variable.member("^var").and_then(Json::text);
                let name = name.and_then(|name| heap.find(name));
                let scope = self.scope_of(variable);
                let Some(local) = named_in(&mut scopes, name, scope) else {
                    continue;
                };
                if is_open {
                    let own = *local.open.get_or_insert(cell);
                    if own != cell {
                        heap.set_cell(cell, Value::VarPtr(own));
                    }
                } else {
                    add(&mut local.borrowed, cell)?;
                }
            }
        }
        Ok(scopes)
    }

    /// The scope that a captured variable is declared in, which the text says where it defines the variable.
    fn scope_of(&self, variable: Json<'save>) -> Option<usize> {
        let id = variable.member("cell").and_then(Json::whole);
        let defined = id.and_then(|id| self.variables.get(&id)).copied();
        let scope = variable.member("si").or_else(|| defined?.member("si"));
        scope.and_then(Json::index)
    }

    /// The choice that `choice` says, which the instruction at `address` raises and which goes on at `target`.
    fn offer(
        &mut self,
        choice: Json<'save>,
        (address, target): (Address, Position),
        heap: &mut Heap,
    ) -> Result<LoadedOffer, ReadError> {
        let mut tags = Vec::new();
        for tag in items_of(choice, "tags") {
            add(&mut tags, tag.text().map(Box::from).ok_or_else(damaged)?)?;
        }
        let fallback = choice.member("isInvisibleDefault").and_then(Json::bool);
        let parts = match choice.member("runs").and_then(Json::text) {
            Some(runs) => story_text(runs)?,
            None => {
                let text = choice.member("text").and_then(Json::text);
                let text = text.ok_or_else(damaged)?;
                room_for(text.len())?;
                let text = text.into();
                Vec::from([StoryPart::Text { text }])
            }
        };
        Ok(LoadedOffer {
            choice: Choice {
                address,
                parts,
                tags,
            },
            fallback: fallback == Some(true),
            target,
            frames: self.frames(choice, heap)?,
        })
    }

    /// The globals that `beat` says, each with what it holds, or `None` for one that was assigned and no longer is. A beat that says every global leaves out one whose value is the program's to give.
    fn globals(
        &mut self,
        beat: Json<'save>,
        heap: &mut Heap,
    ) -> Result<Vec<LoadedGlobal>, ReadError> {
        let mut globals = Vec::new();
        let held = ["variablesState", "globals"].into_iter();
        for (name, token) in held
            .filter_map(|name| beat.member(name))
            .flat_map(Json::members)
        {
            let value = self.value(token, heap, 0)?;
            if !self.to.anchors.is_constant(name) {
                add(&mut globals, (name.to_vec(), Some(value)))?;
            }
        }
        if let Some(said) = beat.member("variablesState") {
            let said: BTreeSet<&[u8]> = said.members().map(|(name, _)| name).collect();
            let anchors = self.to.anchors;
            for (name, object) in anchors.globals() {
                if !anchors.is_constant(name) && !said.contains(name) {
                    add(&mut globals, (name.to_vec(), Some(object.value())))?;
                }
            }
        }
        for name in items_of(beat, "gone") {
            let name = name.text().ok_or_else(damaged)?;
            if !self.to.anchors.is_constant(name) {
                add(&mut globals, (name.to_vec(), None))?;
            }
        }
        Ok(globals)
    }

    /// What `beat` says a script did to the globals as a whole. The table of globals is one that the story reads its globals through where the text names it.
    fn access(&mut self, beat: Json<'save>) -> Result<Access, ReadError> {
        let table = self.to.globals_table;
        let Some(said) = beat.member("globalsTable") else {
            let is_named = self
                .objects
                .values()
                .any(|value| *value == Value::Table(table));
            return Ok(Access::through(is_named.then_some(table), false, false));
        };
        let is_true = |name: &str| said.member(name).and_then(Json::bool) == Some(true);
        self.later(Fill::Table {
            table,
            token: said,
            is_later: true,
        })?;
        Ok(Access::through(
            Some(table),
            is_true("metatableSet"),
            is_true("environmentGiven"),
        ))
    }

    /// The visits of one symbol that `count` says, by the symbol's count id, or `None` for a symbol that the program does not count.
    fn visits(&mut self, count: Json<'save>) -> Result<Option<(u32, Visits)>, ReadError> {
        let mut count = count.items();
        let form = count.next().ok_or_else(damaged)?;
        let visits = count.next().and_then(Json::whole);
        let visits = visits.and_then(|visits| u32::try_from(visits).ok());
        let turn = turns_of(count.next().filter(|turn| !turn.is_null()));
        let symbol = read_symbol(form).and_then(|form| self.placer.symbol(&form));
        let id = symbol.and_then(|symbol| self.to.program.count_id(symbol));
        let visits = Visits {
            count: visits.ok_or_else(damaged)?,
            turn: turn.unwrap_or(0),
        };
        Ok(id.map(|id| (id, visits)))
    }

    /// Gives a captured variable what `changed` says it is since the beat before.
    fn changed_cell(&mut self, changed: Json<'save>, heap: &mut Heap) -> Result<(), ReadError> {
        let mut changed = changed.items();
        let id = changed.next().and_then(Json::whole).ok_or_else(damaged)?;
        let is_closed = changed.next().and_then(Json::whole) == Some(1);
        let value = changed.nth(2);
        let cell = self.cells.get(&id).copied();
        let is_told = |cell: &CellId| is_closed && !self.is_constant(Reached::Cell(*cell));
        let Some(cell) = cell.filter(is_told) else {
            return Ok(());
        };
        let value = match value {
            Some(value) => self.value(value, heap, 0)?,
            None => Value::Nil,
        };
        let shared = match changed.next() {
            Some(with) => Some(self.local_variable(with, heap)?),
            None => None,
        };
        let shared = shared.filter(|with| *with != cell);
        heap.set_cell(cell, shared.map_or(value, Value::VarPtr));
        Ok(())
    }

    /// Whether `object` is one of a constant's, which keeps what it holds.
    fn is_constant(&self, object: Reached) -> bool {
        self.constants.contains(&object)
    }

    /// Whether `table` is given what the save says it holds: it is no constant's, and none that the story reads its globals or the library through.
    fn takes_content(&self, table: TableId) -> bool {
        !self.is_constant(Reached::Table(table))
            && table != self.to.globals_table
            && !self.to.library_tables.values().any(|own| *own == table)
    }

    fn later(&mut self, fill: Fill<'save>) -> Result<(), ReadError> {
        add(&mut self.fills, fill)?;
        Ok(())
    }

    /// Gives every object that was made since the last time what the text says it holds.
    fn fill(&mut self, heap: &mut Heap) -> Result<(), ReadError> {
        while let Some(fill) = self.fills.pop() {
            match fill {
                Fill::Table {
                    table,
                    token,
                    is_later,
                } => self.fill_table(table, token, is_later, heap)?,
                Fill::Cell(cell, token) => {
                    if let Some(held) = token.member("cv") {
                        let held = self.value(held, heap, 0)?;
                        heap.set_cell(cell, held);
                    }
                }
                Fill::Within(token) => {
                    let aside = heap.new_table(Table::new());
                    self.fill_table(aside, token, false, heap)?;
                }
            }
        }
        Ok(())
    }

    /// The value that `token` is. `held` is how many values it is held in that are made after it.
    fn value(
        &mut self,
        token: Json<'save>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Value, ReadError> {
        if let Some(number) = token.number() {
            return Ok(Value::Number(number));
        }
        if let Some(value) = token.bool() {
            return Ok(Value::Bool(value));
        }
        if let Some(text) = token.text() {
            return match text.strip_prefix(b"^") {
                Some(string) => Ok(Value::String(heap.try_intern(string)?)),
                None if text == b"\n" => Ok(Value::String(heap.try_intern(text)?)),
                None => word(text).ok_or_else(damaged),
            };
        }
        if held > MOST_HELD {
            return Err(damaged());
        }
        if let Some(runs) = token.member("^runs") {
            let runs = runs.text().ok_or_else(damaged)?;
            return Ok(Value::Text(self.story_text(runs, heap)?));
        }
        if let Some(form) = token.member("^symsave") {
            return self.symbol(form.text().ok_or_else(damaged)?);
        }
        if token.member("^var").is_some() {
            return Ok(Value::VarPtr(self.variable(token, heap)?));
        }
        if let Some(tag) = token.member("#") {
            let tag = tag.text().ok_or_else(damaged)?;
            return Ok(Value::Tag(heap.try_intern(tag)?));
        }
        if let Some(values) = token.member("tuple") {
            let values = self.values(values, heap, held)?;
            return Ok(Value::Tuple(heap.new_tuple(values)));
        }
        if let Some(name) = token.member("stdfn").and_then(Json::text) {
            let function = self.to.library.find(name);
            return match function {
                Some(function) => Ok(Value::Builtin(function)),
                None => {
                    self.warn_nameless(Some(name))?;
                    Ok(Value::Symbol(self.to.lost.read(None, name)))
                }
            };
        }
        if let Some(id) = token.member("objref").and_then(Json::whole) {
            return self.named(id, token, heap, held);
        }
        if token.member("obj").is_some() {
            return self.defined(token, heap, held);
        }
        Err(damaged())
    }

    fn values(
        &mut self,
        list: Json<'save>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Vec<Value>, ReadError> {
        let mut values = Vec::new();
        for value in list.items() {
            let value = self.value(value, heap, held.saturating_add(1))?;
            add(&mut values, value)?;
        }
        Ok(values)
    }

    /// The value that names the symbol whose form is the text `form`.
    fn symbol(&mut self, form: &[u8]) -> Result<Value, ReadError> {
        let form = Document::read(form).map_err(refused)?;
        let form = form.root();
        let read = read_symbol(form);
        let symbol = read.and_then(|form| self.placer.symbol(&form));
        let program = self.to.program;
        Ok(match symbol {
            Some(symbol) => Value::Symbol(SymbolRef::new(symbol.get(), program.generation())),
            None => {
                let name = form.member("n").and_then(Json::text);
                let label = form.member("gone").and_then(Json::text).or(name);
                let held = name.and_then(|name| self.placer.symbol_named(name));
                let held = held.map(|held| SymbolRef::new(held.get(), program.generation()));
                let label = label.unwrap_or(b"function");
                let held = held.unwrap_or_else(|| self.to.lost.read(name, label));
                self.warn_nameless(name)?;
                Value::Symbol(held)
            }
        })
    }

    /// The symbols that the story's values name and the program does not have, once the save is read.
    pub(crate) fn into_lost(self) -> Lost {
        self.to.lost
    }

    /// Warns of the value of a function that neither the program nor the library has, which is called `name` where it has a name.
    fn warn_nameless(&mut self, name: Option<&[u8]>) -> Result<(), ReadError> {
        let shown = name.map(|name| name.get(..MOST_SHOWN).unwrap_or(name));
        let shown = shown.map_or("an anonymous function".into(), String::from_utf8_lossy);
        let warning =
            alloc::format!("A function value of the save ({shown}) names nothing in this program.");
        add(&mut self.warnings, warning)?;
        Ok(())
    }

    /// The object numbered `id`, which `token` names.
    fn named(
        &mut self,
        id: i64,
        token: Json<'save>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Value, ReadError> {
        if let Some(object) = self.objects.get(&id) {
            return Ok(*object);
        }
        if let Some(definition) = self.definitions.get(&id).copied() {
            return self.defined(definition, heap, held);
        }
        if let Some(object) = self.programs(token, heap) {
            self.objects.insert(id, object);
            return Ok(object);
        }
        let object = match self.found(token, heap).map(|found| found.object) {
            Some(Reached::Closure(_)) => {
                let nothing = SymbolRef::new(u32::MAX, self.to.program.generation());
                let closure = Closure::new(nothing, 0, Vec::new());
                Value::Closure(heap.new_closure(closure))
            }
            Some(Reached::Userdata(_)) => Value::Userdata(heap.new_userdata(Userdata::new(None))),
            Some(Reached::Table(_) | Reached::Cell(_)) | None => {
                Value::Table(heap.new_table(Table::new()))
            }
        };
        self.objects.insert(id, object);
        Ok(object)
    }

    /// The object of the program's that `token` says it is, where it says so and the object is one that takes what the token says. A trial finds none, so that it reads all that the save says.
    fn programs(&mut self, token: Json<'save>, heap: &Heap) -> Option<Value> {
        let found = self.found(token, heap).filter(|_| !self.to.is_trial)?;
        if found.is_constant {
            self.constants.insert(found.object);
        }
        Some(found.object.value())
    }

    /// Where the object that `token` says stands among the program's, where one of the same kind does that takes what the token says. In a trial `heap` holds none of the program's objects, so any table takes it.
    fn found(&self, token: Json<'save>, heap: &Heap) -> Option<Found> {
        let anchor = token.member("anchor")?.text()?;
        let found = *self.anchors.get(anchor)?;
        let is_defined = token.member("defself").is_some();
        let changes = token.member("changed").and(token.member("defref"));
        let is_taken = match (found.object, self.kind_of(token)) {
            (Reached::Table(table), Kind::Table) => {
                self.to.is_trial
                    || token.member("obj").is_none()
                    || linking::takes(heap, table, is_defined, changes.and_then(Json::text))
            }
            (Reached::Closure(_), Kind::Closure)
            | (Reached::Userdata(_), Kind::Userdata)
            | (Reached::Cell(_), Kind::Variable) => true,
            (
                Reached::Table(_) | Reached::Closure(_) | Reached::Userdata(_) | Reached::Cell(_),
                _,
            ) => false,
        };
        is_taken.then_some(found)
    }

    /// What `token` says an object. A token that only names one says a table.
    fn kind_of(&self, token: Json<'save>) -> Kind {
        if token.member("^var").is_some() {
            return Kind::Variable;
        }
        if token.member("library").is_some() {
            return Kind::Library;
        }
        let is = token.member("is").and_then(Json::text);
        let content = token.member("obj");
        let is_a = |kind: &[u8], field: &str| {
            if self.is_typed {
                is == Some(kind)
            } else {
                content.is_some_and(|content| content.member(field).is_some())
            }
        };
        if is_a(b"globals", "__globals_proxy") {
            Kind::Globals
        } else if is_a(b"closure", "__closure_fn") {
            Kind::Closure
        } else if is_a(b"iterator", "__builtin_iter") {
            Kind::Iterator
        } else if is_a(b"userdata", "__userdata") {
            Kind::Userdata
        } else {
            Kind::Table
        }
    }

    /// The object that `token` defines. Where an earlier beat made it, it is given what the token says from now on.
    fn defined(
        &mut self,
        token: Json<'save>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Value, ReadError> {
        let id = token.member("objid").and_then(Json::whole);
        let is_known = id.is_some_and(|id| self.objects.contains_key(&id));
        let known = id.and_then(|id| self.objects.get(&id)).copied();
        let object = match known.or_else(|| self.programs(token, heap)) {
            Some(object) => object,
            None => return self.made(token, id, heap, held),
        };
        if let Some(id) = id {
            self.objects.insert(id, object);
        }
        if matches!(object, Value::Userdata(_))
            && let Some(metatable) = token.member("mt")
        {
            self.value(metatable, heap, held.saturating_add(1))?;
        }
        if let (Some(id), Value::Table(table)) = (id, object)
            && self.is_constant(Reached::Table(table))
            && self.is_due(false, id)
        {
            self.later(Fill::Within(token))?;
        } else if let (Some(id), Value::Table(table)) = (id, object)
            && self.takes_content(table)
        {
            let is_later = is_known && self.filled.contains_key(&(false, id));
            if self.is_due(false, id) {
                self.later(Fill::Table {
                    table,
                    token,
                    is_later,
                })?;
            }
        }
        if let Value::Closure(closure) = object
            && !is_known
            && !self.is_constant(Reached::Closure(closure))
        {
            return self.programs_closure(closure, token, id, heap, held);
        }
        Ok(object)
    }

    /// The closure `closure` of the program's, where `token` says a closure of the same function over the same variables, or the one it says. What the variables hold is read either way.
    fn programs_closure(
        &mut self,
        closure: ClosureId,
        token: Json<'save>,
        id: Option<i64>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Value, ReadError> {
        let made = self.made(token, id, heap, held)?;
        let Value::Closure(said) = made else {
            return Ok(made);
        };
        let (own, said) = (heap.closure(closure), heap.closure(said));
        let is_same = own.zip(said).is_some_and(|(own, said)| {
            own.function() == said.function()
                && own.arity() == said.arity()
                && own.captures() == said.captures()
        });
        let object = if is_same {
            Value::Closure(closure)
        } else {
            made
        };
        if let Some(id) = id {
            self.objects.insert(id, object);
        }
        Ok(object)
    }

    /// Notes that an object, or a captured variable where `is_cell`, is given its content in this beat, and says whether it was not yet.
    fn is_due(&mut self, is_cell: bool, id: i64) -> bool {
        self.filled.insert((is_cell, id), self.beat) != Some(self.beat)
    }

    /// Makes the object that `token` defines, whose number is `id`. A table is made empty, and what it holds is read later.
    fn made(
        &mut self,
        token: Json<'save>,
        id: Option<i64>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Value, ReadError> {
        let object = self.made_of(token, id, heap, held)?;
        if let Some(id) = id {
            self.objects.insert(id, object);
        }
        Ok(object)
    }

    fn made_of(
        &mut self,
        token: Json<'save>,
        id: Option<i64>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Value, ReadError> {
        let content = token.member("obj").ok_or_else(damaged)?;
        match self.kind_of(token) {
            Kind::Library => {
                let name = token.member("library").and_then(Json::text);
                let table = name.and_then(|name| self.to.library_tables.get(name));
                return table.copied().map(Value::Table).ok_or_else(damaged);
            }
            Kind::Globals => return Ok(Value::Table(self.to.globals_table)),
            Kind::Closure => return self.closure(content, heap, held),
            Kind::Iterator => return self.iterator(content, id, heap, held),
            Kind::Userdata => {
                let metatable = match token.member("mt") {
                    Some(metatable) => {
                        let metatable = self.value(metatable, heap, held.saturating_add(1))?;
                        Some(metatable.as_table().ok_or_else(damaged)?)
                    }
                    None => None,
                };
                let userdata = heap.new_userdata(Userdata::new(metatable));
                return Ok(Value::Userdata(userdata));
            }
            Kind::Variable => return Err(damaged()),
            Kind::Table => {}
        }
        let table = heap.new_table(Table::new());
        if let Some(id) = id {
            self.is_due(false, id);
        }
        self.later(Fill::Table {
            table,
            token,
            is_later: false,
        })?;
        Ok(Value::Table(table))
    }

    fn closure(
        &mut self,
        content: Json<'save>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Value, ReadError> {
        let function = content.member("__closure_fn").ok_or_else(damaged)?;
        let Value::Symbol(function) = self.value(function, heap, held.saturating_add(1))? else {
            return Err(damaged());
        };
        let captured = content.member("__closure_upvals").ok_or_else(damaged)?;
        let named = captured.member("objref").and_then(Json::whole);
        let captured = named
            .and_then(|id| self.definitions.get(&id).copied())
            .unwrap_or(captured);
        let captured = captured.member("obj").ok_or_else(damaged)?;
        let mut variables: Vec<(usize, Json<'save>)> = Vec::new();
        for (number, variable) in captured.members() {
            let number = core::str::from_utf8(number).ok();
            let number = number.and_then(|number| number.parse().ok());
            add(&mut variables, (number.ok_or_else(damaged)?, variable))?;
        }
        self.spend(variables.len().saturating_mul(VARIABLE))?;
        variables.sort_by_key(|(number, _)| *number);
        let mut cells = Vec::new();
        for (place, (number, variable)) in variables.into_iter().enumerate() {
            if number != place || variable.member("^var").is_none() {
                return Err(damaged());
            }
            add(&mut cells, self.variable(variable, heap)?)?;
        }
        let arity = content.member("__closure_user_arity").and_then(Json::whole);
        let arity = arity.and_then(|arity| u32::try_from(arity).ok());
        let closure = Closure::new(function, arity.ok_or_else(damaged)?, cells);
        Ok(Value::Closure(heap.new_closure(closure)))
    }

    /// The iterator whose fields are `content`. One without a number of its own is the function that takes its steps, which is a value by itself.
    fn iterator(
        &mut self,
        content: Json<'save>,
        id: Option<i64>,
        heap: &mut Heap,
        held: usize,
    ) -> Result<Value, ReadError> {
        let text = |name: &str| {
            let text = content.member(name).and_then(Json::text);
            text.and_then(|text| text.strip_prefix(b"^"))
        };
        if self.is_typed {
            let step = text("__iter_step").and_then(|name| self.to.library.find(name));
            let step = step.ok_or_else(damaged)?;
            if id.is_none() {
                return Ok(Value::Builtin(step));
            }
            let state = content.member("__iter_state");
            let state = state.and_then(|state| state.member("tuple"));
            let state = self.values(state.ok_or_else(damaged)?, heap, held)?;
            let iterator = NativeIterator::new(step, state);
            return Ok(Value::Iterator(heap.new_iterator(iterator)));
        }
        let step = match text("__builtin_iter") {
            Some(b"pairs") => PAIRS_STEP,
            Some(b"ipairs") => IPAIRS_STEP,
            Some(b"gmatch") => GMATCH_STEP,
            Some(b"utf8codes") => CODES_STEP,
            Some(b"instances") => INSTANCES_STEP,
            Some(b"iinstances") => IINSTANCES_STEP,
            Some(_) | None => return Err(damaged()),
        };
        let function = self.step(step)?;
        if step == PAIRS_STEP || step == IPAIRS_STEP {
            return Ok(Value::Builtin(function));
        }
        let state = content.member("__builtin_iter_state").ok_or_else(damaged)?;
        if step == INSTANCES_STEP || step == IINSTANCES_STEP {
            let Value::Table(kind) = self.value(state, heap, held.saturating_add(1))? else {
                return Err(damaged());
            };
            let mut state = Vec::from([place_table(1, heap)?, Value::Table(kind)]);
            let instances = heap.instances_of(kind);
            self.spend(instances.len())?;
            state.extend(instances.into_iter().map(|(name, _)| name));
            let iterator = NativeIterator::new(function, state);
            return Ok(Value::Iterator(heap.new_iterator(iterator)));
        }
        let named = state.member("objref").and_then(Json::whole);
        let state = named
            .and_then(|id| self.definitions.get(&id).copied())
            .unwrap_or(state);
        let state = state.member("obj").ok_or_else(damaged)?;
        if step == CODES_STEP {
            let input = state.member("__utf8codes_input").ok_or_else(damaged)?;
            let input = self.value(input, heap, held.saturating_add(1))?;
            let place = place_table(cursor_of(content), heap)?;
            let iterator = NativeIterator::new(function, Vec::from([input, place]));
            return Ok(Value::Iterator(heap.new_iterator(iterator)));
        }
        let mut strings = Vec::new();
        for name in ["__gmatch_input", "__gmatch_pattern"] {
            let string = state.member(name).ok_or_else(damaged)?;
            strings.push(self.value(string, heap, held.saturating_add(1))?);
        }
        let Some(Value::String(subject)) = strings.first() else {
            return Err(damaged());
        };
        let subject = heap.string(*subject).unwrap_or_default();
        self.spend(subject.len() / CHARACTERS)?;
        let passed = bytes_before(subject, cursor_of(content));
        strings.push(place_table(passed, heap)?);
        let iterator = NativeIterator::new(function, strings);
        Ok(Value::Iterator(heap.new_iterator(iterator)))
    }

    /// Counts `work` more things that are read for a name of what the save says elsewhere. A trial alone counts them, since the program's own tables are longer than the save says, and what it takes is loaded.
    ///
    /// # Errors
    ///
    /// An error where the save names more than any save would.
    fn spend(&mut self, work: usize) -> Result<(), ReadError> {
        if self.to.is_trial {
            self.spare_work = self.spare_work.checked_sub(work).ok_or_else(damaged)?;
        }
        Ok(())
    }

    /// The library's function `name`, which takes the steps of an iterator.
    fn step(&self, name: &str) -> Result<BuiltinId, ReadError> {
        let step = self.to.library.find(name.as_bytes());
        step.ok_or_else(damaged)
    }

    /// The cell of the variable that `token` refers to, which a frame declares. A global is none, and a variable of a constant's is another than the one it says.
    fn local_variable(&mut self, token: Json<'save>, heap: &mut Heap) -> Result<CellId, ReadError> {
        if token.member("cell").is_none() && token.member("ci").and_then(Json::whole) <= Some(0) {
            return Err(damaged());
        }
        let cell = self.variable(token, heap)?;
        Ok(if self.is_constant(Reached::Cell(cell)) {
            heap.new_cell(Value::Nil)
        } else {
            cell
        })
    }

    /// The cell of the variable that `token` refers to.
    fn variable(&mut self, token: Json<'save>, heap: &mut Heap) -> Result<CellId, ReadError> {
        let name = token.member("^var").and_then(Json::text);
        let name = name.ok_or_else(damaged)?;
        let Some(id) = token.member("cell").and_then(Json::whole) else {
            let is_local = token.member("ci").and_then(Json::whole) > Some(0);
            if is_local {
                return Ok(heap.new_cell(Value::Nil));
            }
            let cells = self.global_cells.entry(name);
            return Ok(*cells.or_insert_with(|| heap.new_cell(Value::Void)));
        };
        let known = self.cells.get(&id).copied();
        let programs = match self.programs(token, heap) {
            Some(Value::VarPtr(cell)) => Some(cell),
            _ => None,
        };
        let cell = known.or(programs);
        let cell = cell.unwrap_or_else(|| heap.new_cell(Value::Nil));
        if self.is_constant(Reached::Cell(cell)) {
            self.cells.insert(id, cell);
            return Ok(cell);
        }
        self.cells.insert(id, cell);
        let defines = token.member("closed").is_some() || token.member("si").is_some();
        let definition = if defines {
            Some(token)
        } else {
            let first = self.variables.get(&id).copied();
            first.filter(|_| known.is_none())
        };
        if let Some(definition) = definition
            && self.is_due(true, id)
        {
            self.later(Fill::Cell(cell, definition))?;
        }
        Ok(cell)
    }

    /// Gives `table` what `token` says it holds, and has it read from the definition the token names.
    fn fill_table(
        &mut self,
        table: TableId,
        token: Json<'save>,
        is_later: bool,
        heap: &mut Heap,
    ) -> Result<(), ReadError> {
        let of = token
            .member("defref")
            .map(|of| of.text().ok_or_else(damaged));
        let of = of.transpose()?;
        let is_defined = token.member("defself").is_some();
        let stated = token.member("changed");
        if is_defined || (of.is_some() && stated.is_none()) {
            let mut fields = Vec::new();
            for (name, value) in token.member("obj").ok_or_else(damaged)?.members() {
                let value = self.value(value, heap, 0)?;
                add(&mut fields, (self.key(name, heap)?, value))?;
            }
            if is_later && self.to.anchors.path_of(Reached::Table(table)).is_none() {
                heap.replace_table(table, Table::new());
            }
            let is_frozen = token.member("frz").is_some();
            let all = is_later || self.is_typed;
            linking::give_stored(heap, table, &fields, all, is_frozen);
            if let Some((kind, name)) = self.gone_definition(token) {
                linking::name_gone(heap, table, &kind, name)?;
            }
            if let Some(of) = of {
                add(&mut self.links, (table, Above::Instance(of.to_vec())))?;
            }
            return Ok(());
        }
        let held = self.table(token, heap)?;
        let mut without = Without::Block;
        if let (Some(of), Some(stated)) = (of, stated) {
            let mut paths = Vec::new();
            for path in stated.items() {
                add(&mut paths, self.keys(path.items(), heap)?)?;
            }
            without = Without::Link;
            let above = Above::Changed(of.to_vec(), paths);
            add(&mut self.links, (table, above))?;
        } else if let Some(within) = token.member("within") {
            let mut names = within.items();
            match names.next() {
                Some(from) => {
                    let from = from.text().ok_or_else(damaged)?.to_vec();
                    without = Without::Link;
                    let above = Above::Block(from, self.keys(names, heap)?);
                    add(&mut self.links, (table, above))?;
                }
                None => without = Without::Any,
            }
        }
        linking::put(heap, table, held, without);
        Ok(())
    }

    /// The story text of the program's that has the parts `said`. The program's are looked up by how a save would spell them.
    fn programs_text(
        &mut self,
        said: &[StoryPart],
        heap: &Heap,
    ) -> Result<Option<TextId>, ReadError> {
        for text in core::mem::take(&mut self.to.texts) {
            let mut spelled = Writer::default();
            parts(&mut spelled, heap.text(text).unwrap_or_default())?;
            let spelled = spelled.text().to_vec();
            self.programs_texts.entry(spelled).or_insert(text);
        }
        if self.programs_texts.is_empty() {
            return Ok(None);
        }
        let mut spelled = Writer::default();
        parts(&mut spelled, said)?;
        Ok(self.programs_texts.get(spelled.text()).copied())
    }

    /// The story text that the save spells `runs`, which is the program's own where the program holds an equal one.
    fn story_text(&mut self, runs: &'save [u8], heap: &mut Heap) -> Result<TextId, ReadError> {
        if let Some(text) = self.story_texts.get(runs) {
            return Ok(*text);
        }
        let parts = story_text(runs)?;
        let text = match self.programs_text(&parts, heap)? {
            Some(text) => text,
            None => heap.try_new_text(parts)?,
        };
        self.story_texts.insert(runs, text);
        Ok(text)
    }

    /// The kind and the name of the definition that `token` says, where the program has none there. The global that holds a definition is called by both.
    fn gone_definition(&self, token: Json<'save>) -> Option<(Vec<u8>, &'save [u8])> {
        let name = token.member("defself")?.text()?;
        let anchor = token.member("anchor")?.text()?;
        if self.anchors.contains_key(anchor) {
            return None;
        }
        let path = path_in(anchor)?;
        let [global] = path.as_slice() else {
            return None;
        };
        let kind = global.strip_prefix(b"$")?.strip_suffix(name)?;
        let kind = kind.strip_suffix(b"_").filter(|kind| !kind.is_empty())?;
        Some((kind.to_vec(), name))
    }

    /// The keys that the names `names` of members are.
    fn keys(
        &self,
        names: impl Iterator<Item = Json<'save>>,
        heap: &mut Heap,
    ) -> Result<Vec<Value>, ReadError> {
        let mut keys = Vec::new();
        for name in names {
            let key = self.key(name.text().ok_or_else(damaged)?, heap)?;
            add(&mut keys, key)?;
        }
        Ok(keys)
    }

    /// The table whose content `token` says.
    fn table(&mut self, token: Json<'save>, heap: &mut Heap) -> Result<Table, ReadError> {
        let size = |name: &str| token.member(name).and_then(Json::index).unwrap_or(0);
        let mut table = self.sized(size("cap"), size("hash"));
        let content = token.member("obj").ok_or_else(damaged)?;
        let mut unnamed = items_of(token, "unnamed").peekable();
        let mut place = 0;
        let mut nils = 0_usize;
        let mut named = content.members();
        loop {
            let is_next = unnamed.peek().is_some_and(|entry| {
                let at = entry.items().next().and_then(Json::index);
                at.is_none_or(|at| at <= place)
            });
            let entry = if is_next { unnamed.next() } else { None };
            let (key, value) = if let Some(entry) = entry {
                let mut entry = entry.items().skip(1);
                let key = self.value(entry.next().ok_or_else(damaged)?, heap, 0)?;
                (key, entry.next())
            } else if let Some((name, value)) = named.next() {
                (self.key(name, heap)?, Some(value))
            } else if let Some(entry) = unnamed.next() {
                let mut entry = entry.items().skip(1);
                let key = self.value(entry.next().ok_or_else(damaged)?, heap, 0)?;
                (key, entry.next())
            } else {
                break;
            };
            place = place.saturating_add(1);
            let held = match value {
                Some(value) if value.is_null() => Value::Nil,
                Some(value) => self.value(value, heap, 0)?,
                None => Value::Nil,
            };
            table.set(key, held).map_err(|error| match error {
                SetError::OutOfMemory => NoMemory.into(),
                SetError::NilKey | SetError::NanKey | SetError::TooLarge => damaged(),
            })?;
            if held.is_nil() && value.is_some_and(|value| !value.is_null()) {
                nils = nils.saturating_add(1);
                if nils > MOST_NILS {
                    return Err(damaged());
                }
                table.hold(key, held);
            }
        }
        if let Some(metatable) = token.member("mt") {
            let Value::Table(metatable) = self.value(metatable, heap, 0)? else {
                return Err(damaged());
            };
            table.set_metatable(Some(metatable));
        }
        let boundary = size("bnd");
        table.keep_boundary(boundary.min(table.array_size()));
        if token.member("frz").is_some() {
            table.freeze();
        }
        Ok(table)
    }

    /// An empty table with parts of these sizes, or one without where the save asks for more than it may.
    fn sized(&mut self, array: usize, hash: usize) -> Table {
        let asked = array.saturating_add(hash);
        let Some(left) = self.spare_slots.checked_sub(asked) else {
            return Table::new();
        };
        self.spare_slots = left;
        Table::with_capacity(array, hash).unwrap_or_default()
    }

    /// The key that the member `name` of a table is the entry of.
    fn key(&self, name: &[u8], heap: &mut Heap) -> Result<Value, ReadError> {
        let key = if self.is_typed {
            if let Some(string) = name.strip_prefix(STRING_MARK) {
                return Ok(Value::String(heap.try_intern(string)?));
            }
            unspelled(name)
        } else {
            unspelled(name).or_else(|| number_in(name))
        };
        match key {
            Some(key) => Ok(key),
            None => Ok(Value::String(heap.try_intern(name)?)),
        }
    }

    /// Lets each loop through a table that the other VM was inside go on after the key it had come to. That VM's loop calls an iterator that finds its place by the key. The iterator here holds the keys that are left, so it is made once the table holds them.
    fn resume_loops(
        &mut self,
        standing: &mut LoadedStanding,
        heap: &mut Heap,
    ) -> Result<(), ReadError> {
        let threads = standing.threads.iter_mut();
        let stacks = threads.map(|thread| &mut thread.frames);
        let stacks = stacks.chain(standing.offers.iter_mut().map(|offer| &mut offer.frames));
        let stacks = stacks.chain([&mut standing.frames]);
        let walks = [PAIRS_STEP, "next"].map(|name| self.to.library.find(name.as_bytes()));
        let codes = self.to.library.find(CODES_STEP.as_bytes());
        for scope in stacks.flatten().flat_map(|frame| &mut frame.scopes) {
            let Some(places) = loop_in(scope, heap) else {
                continue;
            };
            let held = places.map(|place| scope.get(place).map_or(Value::Nil, |local| local.value));
            let [iterator, state, control] = held;
            if let (Value::Iterator(iterator), Some(codes)) = (iterator, codes) {
                resume_codes(codes, iterator, scope, places, heap);
            }
            let (Value::Builtin(walk), Value::Table(table)) = (iterator, state) else {
                continue;
            };
            if !walks.contains(&Some(walk)) {
                continue;
            }
            let entries = heap.block_fields(table).into_iter();
            let entries = entries.filter(|(_, value)| !value.is_nil());
            let keys = gathered(entries.map(|(key, _)| key))?;
            self.spend(keys.len())?;
            let control = control.or_nil();
            let reached = keys.iter().position(|key| *key == control);
            let next = match (control, reached) {
                (Value::Nil, _) => 1,
                (_, Some(reached)) => reached.saturating_add(2),
                (_, None) => keys.len().saturating_add(1),
            };
            let state = [place_table(next, heap)?].into_iter().chain(keys);
            let state = gathered(state)?;
            let iterator = NativeIterator::new(self.step(LOOP_STEP)?, state);
            let iterator = Value::Iterator(heap.new_iterator(iterator));
            if let Some(local) = places.first().and_then(|place| scope.get_mut(*place)) {
                local.value = iterator;
            }
        }
        Ok(())
    }
}

/// How far the iterator of the other VM's whose fields are `content` has come.
fn cursor_of(content: Json<'_>) -> usize {
    let cursor = content.member("__builtin_iter_cursor");
    cursor.and_then(Json::index).unwrap_or(0)
}

/// Moves `iterator` to where `token` says it stands since the beat before. An iterator of the other VM's keeps its place among its own fields, and one of this VM's in the last value of its state.
fn move_iterator(iterator: IteratorId, token: Json<'_>, heap: &mut Heap) -> Result<(), ReadError> {
    let content = token.member("obj").ok_or_else(damaged)?;
    let state = heap.iterator(iterator).map(NativeIterator::state);
    let Some([Value::String(text), .., Value::Table(kept)]) = state else {
        return Ok(());
    };
    let (text, kept) = (*text, *kept);
    let is_of_units = content.member("__builtin_iter").and_then(Json::text) == Some(b"^gmatch");
    let cursor = cursor_of(content);
    let place = if is_of_units {
        bytes_before(heap.string(text).unwrap_or_default(), cursor)
    } else {
        cursor
    };
    heap.replace_table(kept, table_of_place(place)?);
    Ok(())
}

/// Has the loop whose hidden locals are at `places` of `scope` go on through the characters of a string, where the iterator `iterator` is one of `step` that holds the string and the place it came to: the loop gives the step both.
fn resume_codes(
    step: BuiltinId,
    iterator: IteratorId,
    scope: &mut [LoadedLocal],
    places: [usize; 3],
    heap: &Heap,
) {
    let held = heap.iterator(iterator).filter(|held| held.step() == step);
    let Some([text, reached]) = held.map(NativeIterator::state) else {
        return;
    };
    let reached = reached.as_table().and_then(|reached| heap.table(reached));
    let reached = reached.map_or(Value::Nil, |reached| reached.get(Value::Number(1.0)));
    let values = [Value::Builtin(step), *text, reached];
    for (place, value) in places.into_iter().zip(values) {
        if let Some(local) = scope.get_mut(place) {
            local.value = value;
        }
    }
}

/// Whether `save` names the table of globals or a table that the library is read through, so that whoever loads it makes them.
pub(crate) fn names_shared_tables(save: &Save) -> Result<bool, ReadError> {
    let mut pending = Vec::from([save.document.root()]);
    let names: BTreeSet<&[u8]> = [&b"library"[..], b"globalsTable", b"__globals_proxy"].into();
    while let Some(token) = pending.pop() {
        for (name, member) in token.members() {
            if names.contains(name) {
                return Ok(true);
            }
            add(&mut pending, member)?;
        }
        for item in token.items() {
            add(&mut pending, item)?;
        }
    }
    Ok(false)
}

fn refused(error: JsonError) -> ReadError {
    match error {
        JsonError::Malformed => damaged(),
        JsonError::NoMemory => NoMemory.into(),
    }
}

/// The name of the flow that `form` stands in, or of the script for a place among its declarations.
fn flow_of(form: &Form) -> String {
    let name = match form.levels.first().map(|level| &level.of) {
        Some(BodyOf::Flow(name) | BodyOf::Script(name, _)) => &**name,
        Some(BodyOf::Block { .. }) | None => &[],
    };
    String::from_utf8_lossy(name).into_owned()
}

/// The path that `anchor` writes.
fn path_in(anchor: &[u8]) -> Option<Path> {
    let path = Document::read(anchor).ok()?;
    let steps = path.root().items();
    steps.map(|step| step.text().map(<[u8]>::to_vec)).collect()
}

/// The whole number that `number` is, rounded down as the TypeScript VM rounds those it writes.
fn whole_of(number: Json<'_>) -> Option<i64> {
    let floor = |number: f64| libm::floor(number) as i64;
    number.whole().or_else(|| number.number().map(floor))
}

/// How many turns were begun where a save says that the turn is `turn`, which counts the first as 0.
fn turns_of(turn: Option<Json<'_>>) -> Option<u32> {
    let turns = turn?.whole()?.checked_add(1)?;
    u32::try_from(turns).ok()
}

/// The value that the word `text` is: one without content, or a number that is written as a string.
fn word(text: &[u8]) -> Option<Value> {
    match text {
        b"nil" => Some(Value::Nil),
        b"void" => Some(Value::Void),
        b"inff" => Some(Value::Number(f64::INFINITY)),
        b"-inff" => Some(Value::Number(f64::NEG_INFINITY)),
        b"nanf" => Some(Value::Number(f64::NAN)),
        _ => {
            let number = text.strip_suffix(b"f")?;
            let digits = number.strip_prefix(b"-").unwrap_or(number);
            let is_decimal = digits.first().is_some_and(u8::is_ascii_digit)
                && !digits.contains(&b'x')
                && !digits.contains(&b'X');
            let number = is_decimal.then_some(number)?;
            read_number(number).map(Value::Number)
        }
    }
}

/// The number that `name` is the text of in JavaScript, whose exponent has no zero before it.
fn number_in(name: &[u8]) -> Option<Value> {
    let number = read_number(name).filter(|number| number.is_finite())?;
    let text = number_text(number).replace("e-0", "e-");
    (text.as_bytes() == name).then_some(Value::Number(number))
}

/// How many bytes of `text` stand before its UTF-16 unit `units`, and past its end one for each unit past the end.
fn bytes_before(text: &[u8], units: usize) -> usize {
    let mut left = units;
    let mut bytes: usize = 0;
    for chunk in text.utf8_chunks() {
        for character in chunk.valid().chars() {
            if left == 0 {
                return bytes;
            }
            left = left.saturating_sub(character.len_utf16());
            bytes = bytes.saturating_add(character.len_utf8());
        }
        let invalid = chunk.invalid().len().min(left);
        left = left.saturating_sub(invalid);
        bytes = bytes.saturating_add(invalid);
        if left == 0 {
            return bytes;
        }
    }
    bytes.saturating_add(left)
}

/// A table in which an iterator keeps its place, at `place`.
fn place_table(place: usize, heap: &mut Heap) -> Result<Value, ReadError> {
    Ok(Value::Table(heap.new_table(table_of_place(place)?)))
}

/// A table that holds `place` under 1.
fn table_of_place(place: usize) -> Result<Table, ReadError> {
    let mut table = Table::with_capacity(1, 0).map_err(|_| ReadError::from(NoMemory))?;
    let set = table.set(Value::Number(1.0), Value::Number(place as f64));
    set.map_err(|_| ReadError::from(NoMemory))?;
    Ok(table)
}

/// The local `name` of the scope `scope`, or of the innermost scope that has one where that has none.
fn named_in(
    scopes: &mut [Vec<LoadedLocal>],
    name: Option<crate::heap::StringId>,
    scope: Option<usize>,
) -> Option<&mut LoadedLocal> {
    let name = name?;
    let holds = |locals: &Vec<LoadedLocal>| locals.iter().any(|local| local.name == name);
    let own = scope.filter(|scope| scopes.get(*scope).is_some_and(holds));
    let scope = own.or_else(|| scopes.iter().rposition(holds))?;
    let mut locals = scopes.get_mut(scope)?.iter_mut();
    locals.find(|local| local.name == name)
}

/// The places in `scope` of the three hidden locals of a `for` loop: the iterator, its state and the key it came to last.
fn loop_in(scope: &[LoadedLocal], heap: &Heap) -> Option<[usize; 3]> {
    let place = |name: &[u8]| {
        let name = heap.find(name)?;
        scope.iter().position(|local| local.name == name)
    };
    let [iterator, state, control] = LOOP_LOCALS;
    Some([place(iterator)?, place(state)?, place(control)?])
}

/// The plain value that `value` writes, which nests `levels` lists and maps at the most.
fn plain(value: Json<'_>, levels: usize) -> Option<SurfaceValue> {
    if let Some(text) = value.text() {
        return Some(SurfaceValue::String(text.into()));
    }
    if let Some(number) = value.number() {
        return Some(SurfaceValue::Number(number));
    }
    if let Some(value) = value.bool() {
        return Some(SurfaceValue::Bool(value));
    }
    let levels = levels.checked_sub(1)?;
    if value.is_list() {
        let items = value.items().map(|item| plain(item, levels));
        return items.collect::<Option<_>>().map(SurfaceValue::List);
    }
    if value.is_map() {
        let members = value.members();
        let members = members.map(|(name, member)| Some((name.into(), plain(member, levels)?)));
        return members.collect::<Option<_>>().map(SurfaceValue::Map);
    }
    Some(SurfaceValue::Nil)
}

/// The part of a line that `part` writes, or `None` for a directive of a kind this engine does not know, which is left out.
fn part_of(part: Json<'_>) -> Result<Option<StoryPart>, ReadError> {
    let read = plain(part, MOST_LEVELS).and_then(|part| StoryPart::read(&part));
    let is_directive = part.member("kind").and_then(Json::text) == Some(b"directive");
    if read.is_none() && !is_directive {
        return Err(damaged());
    }
    Ok(read)
}

/// The story text whose parts are the text `parts`.
fn story_text(parts: &[u8]) -> Result<Vec<StoryPart>, ReadError> {
    room_for(parts.len())?;
    let document = Document::read(parts).map_err(refused)?;
    if !document.root().is_list() {
        return Err(damaged());
    }
    let mut read = Vec::new();
    for part in document.root().items() {
        if let Some(part) = part_of(part)? {
            add(&mut read, part)?;
        }
    }
    Ok(read)
}

/// The mark among the parts of a line that `mark` writes.
fn mark_of(mark: Json<'_>) -> Result<Option<Piece>, ReadError> {
    match mark.member("kind").and_then(Json::text) {
        Some(b"valueOpen") => Ok(Some(Piece::ValueOpen)),
        Some(b"valueClose") => Ok(Some(Piece::ValueClose)),
        Some(b"directiveClose") => Ok(Some(Piece::DirectiveClose)),
        Some(b"directiveOpen") => {
            let directive = mark.member("directive").ok_or_else(damaged)?;
            let directive = plain(directive, MOST_LEVELS).ok_or_else(damaged)?;
            let part = SurfaceValue::Map(Vec::from([
                (
                    b"kind"[..].into(),
                    SurfaceValue::String(b"directive"[..].into()),
                ),
                (b"directive"[..].into(), directive),
            ]));
            match StoryPart::read(&part) {
                Some(StoryPart::Directive { directive }) => {
                    Ok(Some(Piece::DirectiveOpen(directive)))
                }
                Some(StoryPart::Text { .. } | StoryPart::Raw { .. } | StoryPart::Tag { .. })
                | None => Err(damaged()),
            }
        }
        Some(_) => Ok(part_of(mark)?.map(Piece::Part)),
        None => Err(damaged()),
    }
}

/// The state of the random generator at `beat`.
fn random_of(beat: Json<'_>) -> Result<Random, ReadError> {
    let seed = beat.member("storySeed").and_then(whole_of);
    let previous = beat.member("previousRandom").and_then(whole_of);
    let previous = u32::try_from(previous.unwrap_or(0)).ok();
    let (seed, previous) = seed.zip(previous).ok_or_else(damaged)?;
    Ok(Random::after(seed, previous))
}

#[cfg(test)]
mod tests {
    use super::super::write::units_in;
    use super::{bytes_before, number_in, word};
    use crate::value::Value;

    #[test]
    fn a_place_in_a_string_is_the_same_one_counted_in_bytes_and_in_units() {
        let text = b"a\xC3\xA9\xFF\xF0\x9F\x98\x80z";
        for (units, bytes) in [(0, 0), (1, 1), (2, 3), (3, 4), (5, 8), (6, 9), (8, 11)] {
            assert_eq!(bytes_before(text, units), bytes, "{units}");
            if bytes <= text.len() {
                assert_eq!(units_in(&text[..bytes]), units, "{bytes}");
            }
        }
    }

    #[test]
    fn a_word_is_a_value_without_content_or_a_number_with_its_mark() {
        assert_eq!(word(b"nil"), Some(Value::Nil));
        assert_eq!(word(b"3.0f"), Some(Value::Number(3.0)));
        assert_eq!(word(b"-1e+21f"), Some(Value::Number(-1e21)));
        assert_eq!(word(b"-inff"), Some(Value::Number(f64::NEG_INFINITY)));
        let zero = word(b"-0.0f");
        assert!(matches!(zero, Some(Value::Number(zero)) if zero.is_sign_negative()));
        for text in [&b"f"[..], b"0x1f", b"str", b"inf", b"3.0", b"-f"] {
            assert_eq!(word(text), None);
        }
    }

    #[test]
    fn a_small_number_s_key_is_read_as_either_vm_writes_it() {
        assert_eq!(number_in(b"1e-7"), Some(Value::Number(1e-7)));
        assert_eq!(number_in(b"1.5e-10"), Some(Value::Number(1.5e-10)));
        assert_eq!(number_in(b"1e-07"), None);
        assert_eq!(number_in(b"01"), None);
    }
}
