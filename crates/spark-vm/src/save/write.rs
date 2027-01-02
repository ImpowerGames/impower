//! Writing a story as a save's text.
//!
//! A save holds the story at several beats. The first is written whole and each one after it as what changed since: the globals, the counts, the tables and the captured variables that hold something else. A table is changed where its version is another, so whether it is written follows from the snapshots and no table is compared.
//!
//! Every table, function, iterator and userdata is written once, where the text first comes to it, under a number that every other mention of it gives, and so is the cell of every captured variable. Only what a beat's own values reach is written, so what a snapshot holds beside them, as a table that a caller alone holds, stays out of the save. Values nest as deep as a script nests them, so they are written from a list of what is still to do and never by a function that calls itself.
//!
//! The other VM reads what is written under a name that it knows and passes over the rest. An object that is first written inside such a part has to be written once more where that VM reads it, so [`Seen`] tells the two kinds of places apart.

use alloc::collections::{BTreeMap, BTreeSet};
use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{Address, Program, SequenceId, SymbolId};

use super::anchors::Reached;
use super::definitions::{Standing, is_the_programs, standing_of, stored_in, versions_beside};
use super::form::{FormWriter, binding_text, count, text};
use super::json::Writer;
use super::{
    ENGINE, ENGINE_VERSION, FORMAT, RUST_VM, STRING_MARK, WRITTEN_BY, add, gathered, key_text,
    unspelled,
};
use crate::heap::{
    CellId, Heap, IteratorId, MOST_ABOVE, NoMemory, StringId, TableId, TableVersionId, UserdataId,
    is_same, put_in,
};
use crate::heap::{ClosureId, HoldsTables, NativeIterator, Table};
use crate::native::{
    BuiltinId, CODES_STEP, GMATCH_STEP, IINSTANCES_STEP, INSTANCES_STEP, IPAIRS_STEP, LOOP_STEP,
    Library, PAIRS_STEP,
};
use crate::snapshot::Beat;
use crate::story_part::{StoryPart, shown_text};
use crate::value::{SurfaceValue, SymbolRef, Value};
use crate::vm::{
    Answer, CapturedLocal, FrameKind, Frames, LocalSlot, Lost, Moment, Offer, Piece, Position,
    StandingPlace, Visits, flow_symbol,
};

/// The name that a captured variable is written by where no frame says what it is called. The other VM reads such a variable from its cell and never by the name.
const UNNAMED: &[u8] = b"captured";

/// How many cells a reference is followed through to the variable at its end.
const MOST_REFERENCES: usize = 1 << 16;

/// What a save is written of.
pub(crate) struct ToWrite<'story> {
    /// The program the story plays.
    pub(crate) program: &'story Program,
    /// The library it calls.
    pub(crate) library: &'story Library,
    /// The tables it reads the library through, each by the name that leads to it.
    pub(crate) library_tables: BTreeMap<TableId, Vec<u8>>,
    /// The story at each beat, the oldest first.
    pub(crate) moments: Vec<Moment<'story>>,
    /// The instruction that raised the choice taken after the last of them.
    pub(crate) chosen: Option<Address>,
    /// The symbols that its values name and the program does not have.
    pub(crate) lost: &'story Lost,
    /// The game's own version.
    pub(crate) game_version: &'story str,
    /// The cells of the captured variables whose numbers are asked for.
    pub(crate) asked: Vec<CellId>,
}

/// A save that was written.
pub(crate) struct Written {
    /// Its text.
    pub(crate) text: String,
    /// The number the text gives each captured variable that was asked for, in their order, or `None` for one that it does not hold.
    pub(crate) numbers: Vec<Option<u64>>,
}

/// Writes the save that `story` says.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the text.
pub(crate) fn write_save(story: &ToWrite<'_>) -> Result<Written, NoMemory> {
    let mut writer = SaveWriter {
        story,
        json: Writer::default(),
        forms: FormWriter::new(story.program),
        objects: BTreeMap::new(),
        next_object: 1,
        cells: BTreeMap::new(),
        next_cell: 1,
        spots: BTreeMap::new(),
        shared: BTreeMap::new(),
        owners: BTreeMap::new(),
        counted: counted_in(story.program),
        aside: 0,
    };
    writer.save()?;
    let numbers = story.asked.iter().map(|cell| writer.number_of(*cell));
    let numbers = numbers.collect();
    Ok(Written {
        text: writer.json.finish()?,
        numbers,
    })
}

/// An object that a save gives a number.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Object {
    Table(TableId),
    Closure(ClosureId),
    Iterator(IteratorId),
    Userdata(UserdataId),
}

/// Whether an object was written, and where.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Seen {
    /// In a part that both VMs read.
    shared: bool,
    /// In a part that this one alone reads.
    aside: bool,
}

/// An object that was written.
struct Known {
    id: u64,
    seen: Seen,
    /// The version of each table that says what the object holds: a table's own, and those in which an iterator keeps its place.
    versions: Vec<Option<TableVersionId>>,
}

/// Where a captured variable stands in the call stack of a thread that has it.
#[derive(Clone, Debug)]
struct Spot {
    name: Vec<u8>,
    /// The number of its frame, counted from 1 at the bottom of the call stack.
    depth: usize,
    /// The number of its scope in the frame.
    scope: usize,
    /// Whether a frame holds the variable now, so that its value is written there.
    is_open: bool,
}

/// What a captured variable was written as.
#[derive(Clone, Copy, Debug, PartialEq)]
enum CellState {
    /// A frame held it.
    Open { depth: usize, scope: usize },
    /// It held this value itself.
    Closed(Value),
    /// It is the variable in the cell `with`, which holds `value`: a choice was taken whose thread shares the variable with another.
    Shared { with: CellId, value: Value },
}

impl CellState {
    /// Whether the variable is what `other` says too. Zero and negative zero are two values.
    fn is_same(self, other: Self) -> bool {
        match (self, other) {
            (Self::Closed(own), Self::Closed(other)) => is_same(own, other),
            (
                Self::Shared { with, value },
                Self::Shared {
                    with: other,
                    value: held,
                },
            ) => with == other && is_same(value, held),
            _ => self == other,
        }
    }
}

/// A captured variable that was written.
struct KnownCell {
    id: u64,
    name: Vec<u8>,
    seen: Seen,
    state: CellState,
}

/// What a reference to a variable leads to.
enum Variable {
    /// The global of this name.
    Global(StringId),
    /// The variable in this cell.
    Cell(CellId),
}

/// Something that is still to be written.
enum Task {
    Value(Value),
    /// The entries of a table that have a name, from one of them on.
    Entries {
        entries: Vec<(Vec<u8>, Value)>,
        next: usize,
    },
    /// What a table is beside those entries, from what it inherits from on.
    TableAbove(TableId, Standing),
    /// What it is beside its metatable.
    TableRest(TableId),
    /// The entries of a table that have no name, from one of them on.
    Unnamed {
        entries: Vec<Unnamed>,
        next: usize,
    },
    /// The values of a list, from one of them on.
    List {
        values: Vec<Value>,
        next: usize,
    },
    CloseClosure(u32),
    /// The step of an iterator and the values it takes it over.
    Stepped {
        step: BuiltinId,
        state: Vec<Value>,
    },
    CloseIterator,
    CloseAside,
    CloseMap,
    CloseList,
}

/// An entry of a table that no name of a member says: its place among all of the table's, its key and its value, or `None` for a key that was cleared.
#[derive(Clone, Copy)]
struct Unnamed {
    place: usize,
    key: Value,
    value: Option<Value>,
}

/// A frame's locals as a save writes them.
struct WrittenFrame<'frames> {
    scopes: &'frames [Vec<LocalSlot>],
    /// What each local holds.
    values: Vec<Value>,
    /// The captured variables that the frame holds.
    open: Vec<CellId>,
    /// The captured variables of threads that wait, and of a choice's, which the frame has copies of.
    borrowed: Vec<CellId>,
}

struct SaveWriter<'story> {
    story: &'story ToWrite<'story>,
    json: Writer,
    forms: FormWriter<'story>,
    objects: BTreeMap<Object, Known>,
    next_object: u64,
    cells: BTreeMap<CellId, KnownCell>,
    next_cell: u64,
    /// Where each captured variable of the moment stands.
    spots: BTreeMap<CellId, Spot>,
    /// The cells that were written before and are the variable in the cell they are listed by, which a frame holds.
    shared: BTreeMap<CellId, Vec<CellId>>,
    /// The name of each global of the moment that was captured, by its own cell.
    owners: BTreeMap<CellId, StringId>,
    /// The symbol that each count id counts, where the program defines it.
    counted: BTreeMap<u32, SymbolId>,
    /// How many parts that this VM alone reads are being written, one inside another.
    aside: usize,
}

/// The symbol that each count id of `program` counts, of those that the program defines.
fn counted_in(program: &Program) -> BTreeMap<u32, SymbolId> {
    let symbols = u32::try_from(program.symbol_count()).unwrap_or(u32::MAX);
    let symbols = (0..symbols).filter_map(|number| program.symbol(number));
    let defined = symbols.filter(|symbol| {
        let definition = program.definition(*symbol);
        definition.is_some_and(|definition| definition.kind.is_some())
    });
    let counted = defined.filter_map(|symbol| Some((program.count_id(symbol)?, symbol)));
    counted.collect()
}

impl<'story> SaveWriter<'story> {
    /// The number that the save gives the captured variable in `cell`, as it is at the newest beat, or `None` for a global's and for one that the save does not hold.
    fn number_of(&self, cell: CellId) -> Option<u64> {
        match self.variable(self.story.moments.last()?, cell) {
            Variable::Global(_) => None,
            Variable::Cell(cell) => self.cells.get(&cell).map(|known| known.id),
        }
    }

    fn save(&mut self) -> Result<(), NoMemory> {
        let story = self.story;
        self.json.open_map()?;
        text(&mut self.json, b"engine", ENGINE.as_bytes())?;
        self.json.name(b"format")?;
        self.json.whole(FORMAT)?;
        text(&mut self.json, b"engineVersion", ENGINE_VERSION.as_bytes())?;
        text(
            &mut self.json,
            b"gameVersion",
            story.game_version.as_bytes(),
        )?;
        text(&mut self.json, WRITTEN_BY.as_bytes(), RUST_VM.as_bytes())?;
        self.json.name(b"beats")?;
        self.json.open_list()?;
        let mut before = None;
        for moment in &story.moments {
            self.moment(moment, before)?;
            before = Some(moment);
        }
        self.json.close_list()?;
        if let Some(chosen) = story.chosen {
            self.json.name(b"chosen")?;
            if !self.forms.choice(&mut self.json, chosen)? {
                self.json.null()?;
            }
        }
        self.forms.finish(&mut self.json)?;
        self.json.close_map()
    }

    /// Writes the story at one beat: whole where it is the first, and otherwise as what changed since `before`.
    fn moment(
        &mut self,
        moment: &Moment<'story>,
        before: Option<&Moment<'story>>,
    ) -> Result<(), NoMemory> {
        let known = gathered(self.objects.keys().copied())?;
        let known_cells = gathered(self.cells.keys().copied())?;
        self.locate(moment);
        self.json.open_map()?;
        self.beat(&moment.beat)?;
        self.standing(moment)?;
        match before {
            None => {
                self.json.name(b"variablesState")?;
                self.globals(moment, None)?;
                self.call_stacks(moment)?;
                self.counts(moment, None)?;
            }
            Some(before) => {
                self.json.name(b"globals")?;
                self.globals(moment, Some(before))?;
                self.gone(moment, before)?;
                self.call_stacks(moment)?;
                self.counts(moment, Some(before))?;
                self.changed_objects(moment, &known)?;
                self.changed_cells(moment, &known_cells)?;
            }
        }
        self.globals_table(moment)?;
        self.json.close_map()
    }

    /// Writes what the beat's record says of it.
    fn beat(&mut self, beat: &Beat) -> Result<(), NoMemory> {
        let flags = i64::from(beat.waited)
            | i64::from(beat.rewind_floor) << 1
            | i64::from(beat.decisions_fixed) << 2;
        self.json.name(b"flags")?;
        self.json.whole(flags)?;
        self.json.name(b"decisions")?;
        self.json.open_list()?;
        for decision in &beat.decisions {
            self.forms.choice(&mut self.json, *decision)?;
        }
        self.json.close_list()
    }

    /// Notes where each captured variable of the moment stands, and whose each global's cell is.
    fn locate(&mut self, moment: &Moment<'story>) {
        self.owners.clear();
        for global in &moment.globals {
            if let Value::VarPtr(cell) = global.value {
                self.owners.insert(cell, global.name);
            }
        }
        self.spots.clear();
        let place = moment.place;
        for offer in place.choices.each() {
            self.locate_in(moment.heap, &offer.frames, false);
            for (copy, variable) in &offer.copies {
                if let Some(spot) = self.spots.get(variable).cloned() {
                    self.spots.insert(*copy, spot);
                }
            }
        }
        for thread in place.threads.each() {
            self.locate_in(moment.heap, &thread.frames, true);
        }
        self.locate_in(moment.heap, &place.frames, true);
        self.shared.clear();
        let mut shared = Vec::new();
        for (cell, known) in &self.cells {
            let own = self.spots.get(cell).is_some_and(|spot| spot.is_open);
            if !own
                && let Variable::Cell(with) = self.variable(moment, *cell)
                && let Some(spot) = self.spots.get(&with)
                && spot.is_open
                && spot.name == known.name
            {
                shared.push((*cell, with, spot.clone()));
            }
        }
        for (cell, with, spot) in shared {
            self.shared.entry(with).or_default().push(cell);
            self.spots.insert(cell, spot);
        }
    }

    fn locate_in(&mut self, heap: &Heap, frames: &Frames, is_open: bool) {
        for (depth, frame) in (1..).zip(frames.clone().into_parts()) {
            for (scope, locals) in frame.scopes.iter().enumerate() {
                for local in locals {
                    if let (Value::VarPtr(cell), CapturedLocal::Yes) = (local.value, local.captured)
                    {
                        let spot = Spot {
                            name: spelled(heap, local),
                            depth,
                            scope,
                            is_open,
                        };
                        self.spots.insert(cell, spot);
                    }
                }
            }
        }
    }

    /// Writes where the story stands and the line it is writing.
    fn standing(&mut self, moment: &Moment<'story>) -> Result<(), NoMemory> {
        let place = moment.place;
        self.json.name(b"position")?;
        self.forms.position(&mut self.json, place.position)?;
        self.json.name(b"evalStack")?;
        self.values(moment, gathered(place.stack.iter().copied())?)?;
        self.json.name(b"output")?;
        self.pieces(moment, place.line.pieces())?;
        if let Some(carried) = place.line.carried() {
            self.json.name(b"carried")?;
            self.pieces(moment, &carried.pieces)?;
            self.json.name(b"carriedLineEndPending")?;
            self.json.bool(carried.waits)?;
            self.addresses(b"carriedAddresses", &carried.addresses)?;
        }
        let joining = place.line.joining();
        self.json.name(b"lineEndPending")?;
        self.json.bool(joining.waits)?;
        self.json.name(b"lineJoinable")?;
        self.json.bool(joining.joinable)?;
        if place.paused {
            self.json.name(b"paused")?;
            self.json.bool(true)?;
            if let Some(cut) = joining.cut {
                count(&mut self.json, b"lineCut", cut)?;
            }
            self.addresses(b"heldAddresses", place.line.held_addresses())?;
        }
        self.json.name(b"turnIdx")?;
        self.json.whole(turn_index(moment.turns))?;
        self.json.name(b"storySeed")?;
        self.json.whole(place.random.seeded())?;
        self.json.name(b"previousRandom")?;
        self.json.whole(place.random.previous().into())?;
        self.previous_flow(place.last_sequence)?;
        self.json.name(b"didSafeExit")?;
        self.json.bool(place.position.is_none())
    }

    /// Writes the member `name` with the list of the instructions `addresses`, where there is any.
    fn addresses(&mut self, name: &[u8], addresses: &[Address]) -> Result<(), NoMemory> {
        if addresses.is_empty() {
            return Ok(());
        }
        self.json.name(name)?;
        self.json.open_list()?;
        for address in addresses {
            self.forms.address(&mut self.json, *address)?;
        }
        self.json.close_list()
    }

    /// Writes the member that names the flow the body `sequence` is in, where it is in one that has a name.
    fn previous_flow(&mut self, sequence: Option<SequenceId>) -> Result<(), NoMemory> {
        let program = self.story.program;
        let flow = sequence.and_then(|sequence| flow_symbol(program, sequence));
        match flow.and_then(|flow| program.symbol_name(flow)) {
            Some(name) => text(&mut self.json, b"previousFlow", name),
            None => Ok(()),
        }
    }

    /// Writes the globals: every one that was assigned and is no constant, or those of them that hold something else than at `before`.
    fn globals(
        &mut self,
        moment: &Moment<'story>,
        before: Option<&Moment<'story>>,
    ) -> Result<(), NoMemory> {
        self.json.open_map()?;
        let earlier = before.map(held_globals).unwrap_or_default().into_iter();
        let earlier: BTreeMap<StringId, Value> = earlier.collect();
        for (name, value) in held_globals(moment) {
            let was = earlier.get(&name).copied();
            let is_unsaid = before.is_none()
                && matches!(value, Value::Table(table) if is_the_programs(moment, table, kind_of(moment, table)) && self.stands_at(moment, table, name));
            if !was.is_some_and(|was| is_same(was, value)) && !is_unsaid {
                self.json
                    .name(moment.heap.string(name).unwrap_or_default())?;
                self.value(moment, value)?;
            }
        }
        self.json.close_map()
    }

    /// Whether the program's declarations left `table` in the global `name`, whose value a loaded story has where the save says none.
    fn stands_at(&self, moment: &Moment<'story>, table: TableId, name: StringId) -> bool {
        let global = moment
            .heap
            .string(name)
            .and_then(|name| moment.place.anchors.global(name));
        global == Some(Reached::Table(table))
    }

    /// Writes the names of the globals that were assigned at `before` and are not now.
    fn gone(&mut self, moment: &Moment<'story>, before: &Moment<'story>) -> Result<(), NoMemory> {
        let held: Vec<StringId> = held_globals(moment).iter().map(|(name, _)| *name).collect();
        let mut gone = held_globals(before);
        gone.retain(|(name, _)| !held.contains(name));
        if gone.is_empty() {
            return Ok(());
        }
        self.json.name(b"gone")?;
        self.json.open_list()?;
        for (name, _) in gone {
            self.json
                .string(moment.heap.string(name).unwrap_or_default())?;
        }
        self.json.close_list()
    }

    /// Writes the visits of each symbol that has any, or those that changed since `before`.
    fn counts(
        &mut self,
        moment: &Moment<'story>,
        before: Option<&Moment<'story>>,
    ) -> Result<(), NoMemory> {
        self.json.name(b"counts")?;
        self.json.open_list()?;
        let earlier = before.into_iter().flat_map(|before| before.visits.keys());
        let ids: BTreeSet<u32> = moment.visits.keys().chain(earlier).copied().collect();
        for id in ids {
            let visits = moment.visits.get(&id).copied().unwrap_or_default();
            let was = before.and_then(|before| before.visits.get(&id)).copied();
            if visits != was.unwrap_or_default()
                && let Some(symbol) = self.counted.get(&id).copied()
            {
                self.visits(symbol, visits)?;
            }
        }
        self.json.close_list()
    }

    fn visits(&mut self, symbol: SymbolId, visits: Visits) -> Result<(), NoMemory> {
        self.json.open_list()?;
        self.forms.symbol(&mut self.json, symbol)?;
        self.json.whole(visits.count.into())?;
        if visits.count > 0 {
            self.json.whole(turn_index(visits.turn))?;
        } else {
            self.json.null()?;
        }
        self.json.close_list()
    }

    /// Writes the call stack of the thread that runs, of each thread that waits and of each choice that was raised.
    fn call_stacks(&mut self, moment: &Moment<'story>) -> Result<(), NoMemory> {
        let place = moment.place;
        let threads = place.threads.each();
        self.json.name(b"frames")?;
        self.frames(moment, &place.frames, |local, cell| {
            thread_local(moment, place, threads.len(), local, cell)
        })?;
        if !threads.is_empty() {
            self.json.name(b"threads")?;
            self.json.open_list()?;
            for (number, thread) in threads.iter().enumerate() {
                self.json.open_map()?;
                self.json.name(b"position")?;
                self.forms.position(&mut self.json, Some(thread.resume))?;
                self.previous_flow(Some(thread.resume.sequence()))?;
                self.json.name(b"frames")?;
                self.frames(moment, &thread.frames, |local, cell| {
                    thread_local(moment, place, number, local, cell)
                })?;
                self.json.close_map()?;
            }
            self.json.close_list()?;
        }
        if place.choices.each().is_empty() {
            return Ok(());
        }
        self.json.name(b"choices")?;
        self.json.open_list()?;
        for offer in place.choices.each() {
            self.offer(moment, offer)?;
        }
        self.json.close_list()
    }

    fn offer(&mut self, moment: &Moment<'story>, offer: &Offer) -> Result<(), NoMemory> {
        self.json.open_map()?;
        text(
            &mut self.json,
            b"text",
            shown_text(&offer.choice.parts)?.bytes(),
        )?;
        let mut runs = Writer::default();
        parts(&mut runs, &offer.choice.parts)?;
        text(&mut self.json, b"runs", runs.text())?;
        self.json.name(b"tags")?;
        self.json.open_list()?;
        for tag in &offer.choice.tags {
            self.json.string(tag)?;
        }
        self.json.close_list()?;
        self.json.name(b"isInvisibleDefault")?;
        self.json.bool(offer.fallback)?;
        self.json.name(b"target")?;
        self.forms.position(&mut self.json, Some(offer.target))?;
        self.previous_flow(Some(offer.target.sequence()))?;
        self.json.name(b"frames")?;
        self.frames(moment, &offer.frames, |_, cell| {
            let held = offer.kept.iter().find(|(kept, _)| *kept == cell);
            let copies = offer.copies.iter().filter(|(_, of)| *of == cell);
            let mut borrowed: Vec<CellId> = copies.map(|(copy, _)| *copy).collect();
            borrowed.push(cell);
            (held.map_or(Value::Nil, |(_, held)| *held), borrowed, false)
        })?;
        self.json.close_map()
    }

    /// Writes the call stack `frames`. `captured` gives, for the place of a captured local and its cell, what the variable holds, the cells of other threads that lead to it, and whether the call stack holds the variable itself.
    fn frames(
        &mut self,
        moment: &Moment<'story>,
        frames: &Frames,
        captured: impl Fn(usize, CellId) -> (Value, Vec<CellId>, bool),
    ) -> Result<(), NoMemory> {
        self.json.open_list()?;
        let mut first = 0;
        for (depth, parts) in frames.clone().into_parts().iter().enumerate() {
            let frame = parts.frame;
            let mut written = WrittenFrame {
                scopes: &parts.scopes,
                values: Vec::new(),
                open: Vec::new(),
                borrowed: Vec::new(),
            };
            for local in parts.scopes.iter().flatten() {
                let value = match local.captured() {
                    Some(cell) => {
                        let (value, borrowed, holds) = captured(first, cell);
                        written.borrowed.extend(borrowed);
                        if holds && local.captured == CapturedLocal::Yes {
                            written.open.push(cell);
                            let shared = self.shared.get(&cell).into_iter().flatten();
                            written.open.extend(shared);
                        }
                        value
                    }
                    None => local.value,
                };
                written.values.push(value);
                first = first.saturating_add(1);
            }
            self.json.open_map()?;
            let is_function = frame.kind == FrameKind::Function;
            let start = frame.output.and_then(|start| i64::try_from(start).ok());
            self.json.name(b"type")?;
            self.json.whole(i64::from(is_function))?;
            self.json.name(b"start")?;
            self.json
                .whole(start.unwrap_or(if is_function { -1 } else { 0 }))?;
            count(&mut self.json, b"height", frame.stack)?;
            if depth > 0 {
                self.entered(frame.symbol, frame.return_to)?;
            }
            if frame.answer == Answer::Dropped {
                self.json.name(b"dropResult")?;
                self.json.bool(true)?;
            }
            if let Some(closure) = frame.closure {
                self.aside = self.aside.saturating_add(1);
                self.json.name(b"closure")?;
                self.value(moment, Value::Closure(closure))?;
                self.aside = self.aside.saturating_sub(1);
            }
            self.locals(moment, &written)?;
            self.json.close_map()?;
        }
        self.json.close_list()
    }

    /// Writes what a frame was entered at and where it returns to.
    fn entered(
        &mut self,
        symbol: Option<SymbolId>,
        return_to: Option<Position>,
    ) -> Result<(), NoMemory> {
        if let Some(symbol) = symbol {
            self.json.name(b"fn")?;
            self.forms.symbol(&mut self.json, symbol)?;
            if let Some(layout) = binding_text(self.story.program, symbol) {
                text(&mut self.json, b"bound", layout.as_bytes())?;
            }
        }
        self.json.name(b"returnTo")?;
        self.forms.position(&mut self.json, return_to)
    }

    fn locals(
        &mut self,
        moment: &Moment<'story>,
        frame: &WrittenFrame<'_>,
    ) -> Result<(), NoMemory> {
        self.json.name(b"temps")?;
        self.json.open_list()?;
        let mut values = frame.values.iter();
        for scope in frame.scopes {
            self.json.open_map()?;
            for (local, value) in scope.iter().zip(values.by_ref()) {
                self.json.name(&spelled(moment.heap, local))?;
                self.value(moment, *value)?;
            }
            self.json.close_map()?;
        }
        self.json.close_list()?;
        let captured = [
            (&b"upvalues"[..], &frame.open),
            (b"borrowedUpvalues", &frame.borrowed),
        ];
        for (name, cells) in captured {
            if !cells.is_empty() {
                self.json.name(name)?;
                let cells = cells.iter().map(|cell| Value::VarPtr(*cell));
                self.values(moment, cells.collect())?;
            }
        }
        Ok(())
    }

    /// Writes the pieces of a line.
    fn pieces(&mut self, moment: &Moment<'story>, pieces: &[Piece]) -> Result<(), NoMemory> {
        self.json.open_list()?;
        for piece in pieces {
            match piece {
                Piece::Text { string, .. } => self.value(moment, Value::String(*string))?,
                Piece::Story(text) => self.value(moment, Value::Text(*text))?,
                Piece::Table(table) => self.value(moment, Value::Table(*table))?,
                Piece::Tag(tag) => self.value(moment, Value::Tag(*tag))?,
                Piece::Part(part) => self.mark(&part.plain())?,
                Piece::ValueOpen => self.mark(&mark_of("valueOpen", None))?,
                Piece::ValueClose => self.mark(&mark_of("valueClose", None))?,
                Piece::DirectiveOpen(directive) => {
                    self.mark(&mark_of("directiveOpen", Some(directive.plain())))?;
                }
                Piece::DirectiveClose => self.mark(&mark_of("directiveClose", None))?,
                Piece::TagOpen => self.json.string(b"#")?,
                Piece::TagClose => self.json.string(b"/#")?,
                Piece::Capture => self.json.string(b"str")?,
            }
        }
        self.json.close_list()
    }

    fn mark(&mut self, mark: &SurfaceValue) -> Result<(), NoMemory> {
        let mut held = Writer::default();
        plain(&mut held, mark)?;
        self.json.open_map()?;
        text(&mut self.json, b"^run", held.text())?;
        self.json.close_map()
    }

    /// Writes each object of `known` that holds something else than when it was written last.
    fn changed_objects(
        &mut self,
        moment: &Moment<'story>,
        known: &[Object],
    ) -> Result<(), NoMemory> {
        self.json.name(b"tables")?;
        self.json.open_list()?;
        for object in known {
            let versions = self.versions_of(moment, *object);
            let Some(held) = self.objects.get_mut(object) else {
                continue;
            };
            if held.versions == versions || !is_kept(moment.heap, *object) {
                continue;
            }
            held.versions = versions;
            let id = held.id;
            let mut tasks = Vec::new();
            self.define(moment, *object, id, &mut tasks)?;
            self.finish(moment, tasks)?;
        }
        self.json.close_list()
    }

    /// Writes each captured variable of `known` that is something else than when it was written last.
    fn changed_cells(&mut self, moment: &Moment<'story>, known: &[CellId]) -> Result<(), NoMemory> {
        self.json.name(b"cells")?;
        self.json.open_list()?;
        for cell in known {
            let state = self.state_of(moment, *cell);
            let Some(held) = self.cells.get_mut(cell) else {
                continue;
            };
            if held.state.is_same(state) || moment.heap.cell(*cell).is_none() {
                continue;
            }
            held.state = state;
            let id = held.id;
            self.json.open_list()?;
            self.json.whole(id.cast_signed())?;
            match state {
                CellState::Open { depth, scope } => {
                    self.json.whole(0)?;
                    self.json.whole(depth as i64)?;
                    self.json.whole(scope as i64)?;
                }
                CellState::Closed(value) => {
                    self.json.whole(1)?;
                    self.json.whole(1)?;
                    self.json.whole(-1)?;
                    self.value(moment, value)?;
                }
                CellState::Shared { with, value } => {
                    self.json.whole(1)?;
                    self.json.whole(1)?;
                    self.json.whole(-1)?;
                    self.value(moment, value)?;
                    self.aside = self.aside.saturating_add(1);
                    self.value(moment, Value::VarPtr(with))?;
                    self.aside = self.aside.saturating_sub(1);
                }
            }
            self.json.close_list()?;
        }
        self.json.close_list()
    }

    /// Writes what the table of globals is beside the globals, where the story made one.
    fn globals_table(&mut self, moment: &Moment<'story>) -> Result<(), NoMemory> {
        let access = moment.access;
        let Some(table) = access.table else {
            return Ok(());
        };
        self.json.name(b"globalsTable")?;
        self.aside = self.aside.saturating_add(1);
        self.json.open_map()?;
        self.json.name(b"metatableSet")?;
        self.json.bool(access.metatable_set)?;
        self.json.name(b"environmentGiven")?;
        self.json.bool(access.environment_given)?;
        let mut tasks = Vec::new();
        self.entries(moment, table, Standing::Plain, &mut tasks)?;
        self.finish(moment, tasks)?;
        self.aside = self.aside.saturating_sub(1);
        Ok(())
    }

    fn values(&mut self, moment: &Moment<'story>, values: Vec<Value>) -> Result<(), NoMemory> {
        self.json.open_list()?;
        self.finish(
            moment,
            Vec::from([Task::CloseList, Task::List { values, next: 0 }]),
        )
    }

    fn value(&mut self, moment: &Moment<'story>, value: Value) -> Result<(), NoMemory> {
        self.finish(moment, Vec::from([Task::Value(value)]))
    }

    /// Writes everything that `tasks` say, the last of them first.
    fn finish(&mut self, moment: &Moment<'story>, mut tasks: Vec<Task>) -> Result<(), NoMemory> {
        while let Some(task) = tasks.pop() {
            match task {
                Task::Value(value) => self.begin(moment, value, &mut tasks)?,
                Task::Entries { entries, next } => {
                    let Some((name, value)) = entries.get(next) else {
                        self.json.close_map()?;
                        continue;
                    };
                    self.json.name(name)?;
                    let value = *value;
                    let next = next.saturating_add(1);
                    later(&mut tasks, Task::Entries { entries, next })?;
                    later(&mut tasks, Task::Value(value))?;
                }
                Task::List { values, next } => {
                    if let Some(value) = values.get(next).copied() {
                        let next = next.saturating_add(1);
                        later(&mut tasks, Task::List { values, next })?;
                        later(&mut tasks, Task::Value(value))?;
                    }
                }
                Task::Unnamed { entries, next } => {
                    if let Some(entry) = entries.get(next).copied() {
                        let next = next.saturating_add(1);
                        later(&mut tasks, Task::Unnamed { entries, next })?;
                        self.json.open_list()?;
                        self.json.whole(entry.place as i64)?;
                        later(&mut tasks, Task::CloseList)?;
                        if let Some(value) = entry.value {
                            later(&mut tasks, Task::Value(value))?;
                        }
                        later(&mut tasks, Task::Value(entry.key))?;
                    }
                }
                Task::TableAbove(table, standing) => {
                    self.above(moment, table, &standing, &mut tasks)?;
                }
                Task::TableRest(table) => self.table_rest(moment, table, &mut tasks)?,
                Task::CloseClosure(arity) => {
                    self.json.close_map()?;
                    self.json.name(b"__closure_user_arity")?;
                    self.json.whole(arity.into())?;
                    self.json.close_map()?;
                    text(&mut self.json, b"is", b"closure")?;
                    self.json.close_map()?;
                }
                Task::Stepped { step, state } => self.stepped(step, state, &mut tasks)?,
                Task::CloseIterator => {
                    self.json.close_list()?;
                    self.json.close_map()?;
                    self.json.close_map()?;
                    text(&mut self.json, b"is", b"iterator")?;
                    self.json.close_map()?;
                }
                Task::CloseAside => {
                    self.aside = self.aside.saturating_sub(1);
                    self.json.close_list()?;
                    self.json.close_map()?;
                }
                Task::CloseMap => self.json.close_map()?,
                Task::CloseList => self.json.close_list()?,
            }
        }
        Ok(())
    }

    /// Writes `value`, and adds to `tasks` what is left to write of it.
    fn begin(
        &mut self,
        moment: &Moment<'story>,
        value: Value,
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        let heap = moment.heap;
        match value {
            Value::Nil => self.json.string(b"nil"),
            Value::Void => self.json.string(b"void"),
            Value::Bool(value) => self.json.bool(value),
            Value::Number(number) => self.number(number),
            Value::String(string) => self.string(heap.string(string).unwrap_or_default()),
            Value::Text(held) => {
                let mut runs = Writer::default();
                parts(&mut runs, heap.text(held).unwrap_or_default())?;
                self.json.open_map()?;
                text(&mut self.json, b"^runs", runs.text())?;
                self.json.close_map()
            }
            Value::Tag(tag) => {
                self.json.open_map()?;
                text(&mut self.json, b"#", heap.string(tag).unwrap_or_default())?;
                self.json.close_map()
            }
            Value::Tuple(tuple) => {
                self.json.open_map()?;
                self.json.name(b"tuple")?;
                self.json.open_list()?;
                later(tasks, Task::CloseMap)?;
                later(tasks, Task::CloseList)?;
                let values = heap.tuple(tuple).unwrap_or_default().iter();
                let values = gathered(values.copied())?;
                later(tasks, Task::List { values, next: 0 })
            }
            Value::Symbol(symbol) => self.symbol(symbol),
            Value::Builtin(function) => {
                let name = self.story.library.name(function).unwrap_or_default();
                match name {
                    PAIRS_STEP | IPAIRS_STEP | CODES_STEP => {
                        self.json.open_map()?;
                        self.iterator(moment, function, &[], tasks)
                    }
                    _ => {
                        self.json.open_map()?;
                        text(&mut self.json, b"stdfn", name.as_bytes())?;
                        self.json.close_map()
                    }
                }
            }
            Value::Table(table) => self.object(moment, Object::Table(table), tasks),
            Value::Closure(closure) => self.object(moment, Object::Closure(closure), tasks),
            Value::Iterator(iterator) => self.object(moment, Object::Iterator(iterator), tasks),
            Value::Userdata(userdata) => self.object(moment, Object::Userdata(userdata), tasks),
            Value::VarPtr(cell) => self.pointer(moment, cell, tasks),
        }
    }

    fn number(&mut self, number: f64) -> Result<(), NoMemory> {
        if number.is_nan() {
            self.json.string(b"nanf")
        } else if number.is_infinite() {
            let sign = number.is_sign_negative();
            self.json.string(if sign { b"-inff" } else { b"inff" })
        } else if number == 0.0 && number.is_sign_negative() {
            self.json.string(b"-0.0f")
        } else {
            self.json.number(number)
        }
    }

    fn string(&mut self, string: &[u8]) -> Result<(), NoMemory> {
        if string == b"\n" {
            self.json.string(string)
        } else {
            self.json.strings(&[b"^", string])
        }
    }

    /// Writes the value that names a symbol, or that names nothing the program defines.
    fn symbol(&mut self, reference: SymbolRef) -> Result<(), NoMemory> {
        let program = self.story.program;
        let is_own = reference.generation() == program.generation();
        let symbol = program.symbol(reference.symbol()).filter(|_| is_own);
        let mut form = Writer::default();
        match symbol {
            Some(symbol) => self.forms.symbol(&mut form, symbol)?,
            None => {
                form.open_map()?;
                match self.story.lost.written(reference) {
                    Some((Some(name), _)) => text(&mut form, b"n", name)?,
                    Some((None, label)) => text(&mut form, b"gone", label)?,
                    None => text(&mut form, b"gone", b"function")?,
                }
                form.close_map()?;
            }
        }
        self.json.open_map()?;
        text(&mut self.json, b"^symsave", form.text())?;
        self.json.close_map()
    }

    /// Writes `object`: by its number where the text holds it already, and whole otherwise.
    fn object(
        &mut self,
        moment: &Moment<'story>,
        object: Object,
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        let versions = self.versions_of(moment, object);
        let id = self.next_object;
        let known = self.objects.entry(object).or_insert_with(|| Known {
            id,
            seen: Seen::default(),
            versions: Vec::new(),
        });
        if known.id == id {
            self.next_object = id.saturating_add(1);
        }
        let id = known.id;
        if !note(&mut known.seen, self.aside > 0) {
            self.json.open_map()?;
            self.json.name(b"objref")?;
            self.json.whole(id.cast_signed())?;
            self.anchor(moment, reached(object))?;
            return self.json.close_map();
        }
        known.versions = versions;
        self.define(moment, object, id, tasks)
    }

    /// Writes `object` whole under the number `id`.
    fn define(
        &mut self,
        moment: &Moment<'story>,
        object: Object,
        id: u64,
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        let heap = moment.heap;
        self.json.open_map()?;
        self.json.name(b"objid")?;
        self.json.whole(id.cast_signed())?;
        self.anchor(moment, reached(object))?;
        match object {
            Object::Table(table) => {
                if let Some(name) = self.story.library_tables.get(&table) {
                    self.json.name(b"obj")?;
                    self.json.open_map()?;
                    self.json.close_map()?;
                    text(&mut self.json, b"library", name)?;
                    return self.json.close_map();
                }
                if moment.access.table == Some(table) {
                    self.json.name(b"obj")?;
                    self.json.open_map()?;
                    self.json.name(b"__globals_proxy")?;
                    self.json.bool(true)?;
                    self.json.close_map()?;
                    text(&mut self.json, b"is", b"globals")?;
                    return self.json.close_map();
                }
                self.entries(moment, table, standing_of(moment, table), tasks)
            }
            Object::Closure(closure) => {
                let Some(closure) = heap.closure(closure) else {
                    return self.json.close_map();
                };
                self.json.name(b"obj")?;
                self.json.open_map()?;
                self.json.name(b"__closure_fn")?;
                self.symbol(closure.function())?;
                self.json.name(b"__closure_upvals")?;
                self.json.open_map()?;
                self.json.name(b"obj")?;
                self.json.open_map()?;
                later(tasks, Task::CloseClosure(closure.arity()))?;
                let cells = closure.captures().iter().enumerate();
                let cells = cells.map(|(number, cell)| {
                    let name = alloc::format!("{number}").into_bytes();
                    (name, Value::VarPtr(*cell))
                });
                later(
                    tasks,
                    Task::Entries {
                        entries: cells.collect(),
                        next: 0,
                    },
                )
            }
            Object::Iterator(iterator) => {
                let Some(held) = heap.iterator(iterator) else {
                    return self.json.close_map();
                };
                self.iterator(moment, held.step(), held.state(), tasks)
            }
            Object::Userdata(userdata) => {
                self.json.name(b"obj")?;
                self.json.open_map()?;
                self.json.name(b"__userdata")?;
                self.json.bool(true)?;
                self.json.close_map()?;
                text(&mut self.json, b"is", b"userdata")?;
                later(tasks, Task::CloseMap)?;
                let metatable = heap.userdata(userdata).and_then(|held| held.metatable());
                match metatable {
                    Some(metatable) => {
                        self.json.name(b"mt")?;
                        later(tasks, Task::Value(Value::Table(metatable)))
                    }
                    None => Ok(()),
                }
            }
        }
    }

    /// Writes an iterator whose step is the library's function `step` over the values `state`, in an object that is open: the fields that the other VM steps through, and then the step and the state themselves.
    fn iterator(
        &mut self,
        moment: &Moment<'story>,
        step: BuiltinId,
        state: &[Value],
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        let name = self.story.library.name(step).unwrap_or_default();
        self.json.name(b"obj")?;
        self.json.open_map()?;
        let kind: &[u8] = match name {
            LOOP_STEP | PAIRS_STEP => b"^pairs",
            IPAIRS_STEP => b"^ipairs",
            GMATCH_STEP => b"^gmatch",
            CODES_STEP => b"^utf8codes",
            INSTANCES_STEP => b"^instances",
            IINSTANCES_STEP => b"^iinstances",
            _ => b"^",
        };
        text(&mut self.json, b"__builtin_iter", kind)?;
        if let (
            GMATCH_STEP,
            [
                Value::String(subject),
                Value::String(pattern),
                Value::Table(next),
            ],
        ) = (name, state)
        {
            let [subject, pattern] =
                [subject, pattern].map(|string| moment.heap.string(*string).unwrap_or_default());
            let next = moment.table(*next);
            let passed = next.map(|next| next.get(Value::Number(1.0)));
            let passed = passed.and_then(whole).unwrap_or(0);
            self.json.name(b"__builtin_iter_state")?;
            self.json.open_map()?;
            self.json.name(b"obj")?;
            self.json.open_map()?;
            self.json.name(b"__gmatch_input")?;
            self.string(subject)?;
            self.json.name(b"__gmatch_pattern")?;
            self.string(pattern)?;
            self.json.close_map()?;
            self.json.close_map()?;
            let units = units_in(subject.get(..passed).unwrap_or(subject));
            let past = passed.saturating_sub(subject.len());
            count(
                &mut self.json,
                b"__builtin_iter_cursor",
                units.saturating_add(past),
            )?;
        } else {
            text(&mut self.json, b"__builtin_iter_cursor", b"nil")?;
        }
        let state = gathered(state.iter().copied())?;
        if let (INSTANCES_STEP | IINSTANCES_STEP, Some(kind)) = (name, state.get(1).copied()) {
            self.json.name(b"__builtin_iter_state")?;
            later(tasks, Task::Stepped { step, state })?;
            return later(tasks, Task::Value(kind));
        }
        self.stepped(step, state, tasks)
    }

    /// Writes the members of an iterator that this VM alone reads, and closes it.
    fn stepped(
        &mut self,
        step: BuiltinId,
        state: Vec<Value>,
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        let name = self.story.library.name(step).unwrap_or_default();
        self.json.name(b"__iter_step")?;
        self.string(name.as_bytes())?;
        self.json.name(b"__iter_state")?;
        self.json.open_map()?;
        self.json.name(b"tuple")?;
        self.json.open_list()?;
        later(tasks, Task::CloseIterator)?;
        later(
            tasks,
            Task::List {
                values: state,
                next: 0,
            },
        )
    }

    /// Writes what `table` is, in an object that is open: its entries, what it inherits from and the rest. A definition and an instance have the fields they store alone, and a block that no definition leads to has those it reads as well, since nothing gives them to it once it is read.
    fn entries(
        &mut self,
        moment: &Moment<'story>,
        table: TableId,
        standing: Standing,
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        self.json.name(b"obj")?;
        self.json.open_map()?;
        let entries = match standing {
            Standing::Defined(_) | Standing::Instance(_) => without_host(
                moment,
                table,
                stored_in(moment, table, kind_of(moment, table)),
            ),
            Standing::Loose => {
                let mut fields = Vec::new();
                for level in moment.levels_until(table, None) {
                    for (key, value) in without_host(moment, level, moment.own_entries(level)) {
                        put_in(&mut fields, key, value);
                    }
                }
                fields
            }
            Standing::Plain | Standing::Changed(..) | Standing::Block(..) => {
                let mut places = places_of(moment, table)?;
                let has_value =
                    |key: Value, value: Value| !value.is_nil() || is_cleared(moment, table, key);
                places.retain(|(key, value)| has_value(*key, *value));
                for (key, value) in moment.own_entries(table) {
                    if value.is_nil() && !places.iter().any(|(held, _)| *held == key) {
                        add(&mut places, (key, value))?;
                    }
                }
                places
            }
        };
        let named = entries.into_iter();
        let named = named.filter_map(|(key, value)| Some((member_name(moment.heap, key)?, value)));
        later(tasks, Task::TableAbove(table, standing))?;
        later(
            tasks,
            Task::Entries {
                entries: gathered(named)?,
                next: 0,
            },
        )
    }

    /// Writes what a table inherits from: its metatable, or the definition that `standing` names. A block that the script gave no metatable in the place of the one it had says so, since the program's own is still one.
    fn above(
        &mut self,
        moment: &Moment<'story>,
        table: TableId,
        standing: &Standing,
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        match standing {
            Standing::Plain => {
                later(tasks, Task::TableRest(table))?;
                let metatable = moment.table(table).and_then(Table::metatable);
                if let Some(metatable) = metatable {
                    self.json.name(b"mt")?;
                    later(tasks, Task::Value(Value::Table(metatable)))?;
                } else if moment.place.anchors.was_block(table) {
                    self.json.name(b"within")?;
                    self.json.open_list()?;
                    self.json.close_list()?;
                }
                return Ok(());
            }
            Standing::Defined(name) => text(&mut self.json, b"defself", name)?,
            Standing::Instance(of) => text(&mut self.json, b"defref", of)?,
            Standing::Changed(of, stated) => {
                text(&mut self.json, b"defref", of)?;
                self.json.name(b"changed")?;
                self.json.open_list()?;
                for path in stated {
                    self.json.open_list()?;
                    self.keys(moment, path)?;
                    self.json.close_list()?;
                }
                self.json.close_list()?;
                return later(tasks, Task::TableRest(table));
            }
            Standing::Block(from, path) => {
                self.json.name(b"within")?;
                self.json.open_list()?;
                self.json.string(from)?;
                self.keys(moment, path)?;
                self.json.close_list()?;
                return later(tasks, Task::TableRest(table));
            }
            Standing::Loose => {}
        }
        if moment.table(table).is_some_and(Table::is_frozen) {
            self.json.name(b"frz")?;
            self.json.whole(1)?;
        }
        self.json.close_map()
    }

    /// Writes the keys `path` as the names of members, up to one that has no name.
    fn keys(&mut self, moment: &Moment<'story>, path: &[Value]) -> Result<(), NoMemory> {
        for key in path {
            let Some(name) = member_name(moment.heap, *key) else {
                return Ok(());
            };
            self.json.string(&name)?;
        }
        Ok(())
    }

    /// Writes what a table is beside its named entries and its metatable, and closes it: whether it is frozen, the sizes of its parts, the border it keeps, and the entries that have no name, among them the keys that were cleared.
    fn table_rest(
        &mut self,
        moment: &Moment<'story>,
        table: TableId,
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        let Some(held) = moment.table(table) else {
            return self.json.close_map();
        };
        if held.is_frozen() {
            self.json.name(b"frz")?;
            self.json.whole(1)?;
        }
        let sizes: [(&[u8], usize); 3] = [
            (b"cap", held.array_size()),
            (b"bnd", held.boundary()),
            (b"hash", held.hash_size()),
        ];
        for (name, size) in sizes {
            if size > 0 {
                count(&mut self.json, name, size)?;
            }
        }
        let places = places_of(moment, table)?.into_iter().enumerate();
        let unnamed = places.filter_map(|(place, (key, value))| {
            let is_held = !value.is_nil() || is_cleared(moment, table, key);
            let value = is_held.then_some(value);
            let has_name = is_held && member_name(moment.heap, key).is_some();
            (!has_name).then_some(Unnamed { place, key, value })
        });
        let unnamed = gathered(unnamed)?;
        if unnamed.is_empty() {
            return self.json.close_map();
        }
        self.json.name(b"unnamed")?;
        self.json.open_list()?;
        self.aside = self.aside.saturating_add(1);
        later(tasks, Task::CloseAside)?;
        later(
            tasks,
            Task::Unnamed {
                entries: unnamed,
                next: 0,
            },
        )
    }

    /// Writes the reference to the variable in `cell`, with the variable itself where the text does not hold it yet.
    fn pointer(
        &mut self,
        moment: &Moment<'story>,
        cell: CellId,
        tasks: &mut Vec<Task>,
    ) -> Result<(), NoMemory> {
        self.json.open_map()?;
        let cell = match self.variable(moment, cell) {
            Variable::Global(name) => {
                let name = moment.heap.string(name).unwrap_or_default();
                text(&mut self.json, b"^var", name)?;
                self.json.name(b"ci")?;
                self.json.whole(0)?;
                return self.json.close_map();
            }
            Variable::Cell(cell) => cell,
        };
        let state = self.state_of(moment, cell);
        let spot = self.spots.get(&cell);
        let name = spot.map_or(UNNAMED, |spot| &spot.name);
        text(&mut self.json, b"^var", name)?;
        count(&mut self.json, b"ci", spot.map_or(1, |spot| spot.depth))?;
        let scope = spot.map(|spot| spot.scope);
        let id = self.next_cell;
        let known = self.cells.entry(cell).or_insert_with(|| KnownCell {
            id,
            name: name.to_vec(),
            seen: Seen::default(),
            state,
        });
        if known.id == id {
            self.next_cell = id.saturating_add(1);
        }
        self.json.name(b"cell")?;
        self.json.whole(known.id.cast_signed())?;
        let is_new = note(&mut known.seen, self.aside > 0);
        if is_new {
            known.state = state;
        }
        self.anchor(moment, Some(Reached::Cell(cell)))?;
        if !is_new {
            return self.json.close_map();
        }
        if let Some(scope) = scope {
            count(&mut self.json, b"si", scope)?;
        }
        later(tasks, Task::CloseMap)?;
        match state {
            CellState::Open { .. } => Ok(()),
            CellState::Closed(value) | CellState::Shared { value, .. } => {
                self.json.name(b"closed")?;
                self.json.whole(1)?;
                self.json.name(b"cv")?;
                later(tasks, Task::Value(value))
            }
        }
    }

    /// The variable that a reference to `cell` leads to: through each cell that only refers to another, up to a global's own and to one that a frame holds.
    fn variable(&self, moment: &Moment<'story>, cell: CellId) -> Variable {
        let mut cell = cell;
        for _ in 0..MOST_REFERENCES {
            if let Some(name) = self.owners.get(&cell) {
                return Variable::Global(*name);
            }
            let is_open = self.spots.get(&cell).is_some_and(|spot| spot.is_open);
            let held = moment.cell(cell);
            if let Value::VarPtr(next) = held
                && !is_open
            {
                cell = next;
            } else {
                break;
            }
        }
        Variable::Cell(cell)
    }

    fn state_of(&self, moment: &Moment<'story>, cell: CellId) -> CellState {
        match self.spots.get(&cell).filter(|spot| spot.is_open) {
            Some(spot) => CellState::Open {
                depth: spot.depth,
                scope: spot.scope,
            },
            None => self.closed(moment, cell),
        }
    }

    /// What the variable in `cell`, which no frame holds, is: the one in another cell where it leads to one of the same name.
    fn closed(&self, moment: &Moment<'story>, cell: CellId) -> CellState {
        let value = moment.cell(cell);
        if let Value::VarPtr(_) = value
            && let Variable::Cell(with) = self.variable(moment, cell)
            && let (Some(own), Some(other)) = (self.cells.get(&cell), self.cells.get(&with))
            && own.name == other.name
        {
            let value = moment.cell(with);
            return CellState::Shared { with, value };
        }
        CellState::Closed(value)
    }

    /// Writes the member that says where `object` stands, where the program's declarations made it.
    fn anchor(&mut self, moment: &Moment<'story>, object: Option<Reached>) -> Result<(), NoMemory> {
        let anchors = &moment.place.anchors;
        let Some(path) = object.and_then(|object| anchors.path_of(object)) else {
            return Ok(());
        };
        let mut anchor = Writer::default();
        anchor.open_list()?;
        for step in path {
            anchor.string(&step)?;
        }
        anchor.close_list()?;
        text(&mut self.json, b"anchor", anchor.text())
    }

    /// The versions that say what `object` holds. The table of globals and the library's tables hold nothing of the story's that is written with them.
    fn versions_of(&self, moment: &Moment<'story>, object: Object) -> Vec<Option<TableVersionId>> {
        match object {
            Object::Table(table) => {
                let is_own = moment.access.table != Some(table)
                    && !self.story.library_tables.contains_key(&table);
                if !is_own {
                    return Vec::new();
                }
                let own = [moment.version(table)].into_iter();
                own.chain(versions_beside(moment, table)).collect()
            }
            Object::Iterator(iterator) => {
                let state = moment.heap.iterator(iterator).map(NativeIterator::state);
                let tables = state.unwrap_or_default().iter().filter_map(|value| {
                    if let Value::Table(table) = value {
                        Some(moment.version(*table))
                    } else {
                        None
                    }
                });
                tables.collect()
            }
            Object::Closure(_) | Object::Userdata(_) => Vec::new(),
        }
    }
}

/// Adds `task` to `tasks`.
fn later(tasks: &mut Vec<Task>, task: Task) -> Result<(), NoMemory> {
    add(tasks, task)
}

/// Notes that an object is written in a part of the kind that `is_aside` says, and says whether it has to be written whole there.
const fn note(seen: &mut Seen, is_aside: bool) -> bool {
    if seen.shared || (is_aside && seen.aside) {
        return false;
    }
    if is_aside {
        seen.aside = true;
    } else {
        seen.shared = true;
    }
    true
}

const fn reached(object: Object) -> Option<Reached> {
    match object {
        Object::Table(table) => Some(Reached::Table(table)),
        Object::Closure(closure) => Some(Reached::Closure(closure)),
        Object::Userdata(userdata) => Some(Reached::Userdata(userdata)),
        Object::Iterator(_) => None,
    }
}

fn is_kept(heap: &Heap, object: Object) -> bool {
    match object {
        Object::Table(table) => heap.table(table).is_some(),
        Object::Closure(closure) => heap.closure(closure).is_some(),
        Object::Iterator(iterator) => heap.iterator(iterator).is_some(),
        Object::Userdata(userdata) => heap.userdata(userdata).is_some(),
    }
}

/// The globals that a save holds, each with its value: those that were assigned and are no constants, in the order they were assigned.
fn held_globals(moment: &Moment<'_>) -> Vec<(StringId, Value)> {
    let is_constant = |name: StringId| {
        let name = moment.heap.string(name).unwrap_or_default();
        moment.place.anchors.is_constant(name)
    };
    let globals = moment.globals.iter();
    let globals = globals.filter(|global| !is_constant(global.name));
    let mut globals: Vec<_> = globals.collect();
    globals.sort_by_key(|global| global.order);
    globals
        .into_iter()
        .filter_map(|global| Some((global.name, moment.global(global)?)))
        .collect()
}

/// What the local at `place` holds in the call stack of the thread numbered `number`, whose captured variable is in `cell`; the cells of the threads beneath it that refer to that one, the nearest first; and that the call stack holds the variable itself.
fn thread_local(
    moment: &Moment<'_>,
    place: &StandingPlace,
    number: usize,
    local: usize,
    cell: CellId,
) -> (Value, Vec<CellId>, bool) {
    let threads = place.threads.each();
    let link_at = |number: usize| {
        let links = &threads.get(number)?.links;
        links.iter().find(|link| link.place == local)
    };
    let value = link_at(number).map_or_else(|| moment.cell(cell), |link| link.kept);
    let mut lent = Vec::new();
    let mut copy = cell;
    for beneath in (0..number).rev() {
        let Some(link) = link_at(beneath).filter(|link| link.copy == copy) else {
            break;
        };
        let frames = threads.get(beneath).map(|thread| &thread.frames);
        if frames.is_some_and(|frames| frames.is_given_out(local)) {
            lent.push(link.original);
        }
        copy = link.original;
    }
    (value, lent, true)
}

/// How a save counts turns: one less than the VM does, which counts those that were begun.
fn turn_index(turns: u32) -> i64 {
    i64::from(turns).saturating_sub(1)
}

/// The name of a local as an instruction that declares it writes it.
fn spelled(heap: &Heap, local: &LocalSlot) -> Vec<u8> {
    let mut name = heap.string(local.name).unwrap_or_default().to_vec();
    if local.number > 0 {
        name.extend_from_slice(alloc::format!("~{}", local.number).as_bytes());
    }
    name
}

/// Every place of `table` that has a key, without those of the fields the host wrote and without a cleared key whose object is gone.
fn places_of(moment: &Moment<'_>, table: TableId) -> Result<Vec<(Value, Value)>, NoMemory> {
    let host = moment.heap.host_keys(table).unwrap_or_default();
    let mut places = Vec::new();
    for (key, value) in moment
        .table(table)
        .into_iter()
        .flat_map(Table::keyed_places)
    {
        let is_gone = value.is_nil() && !is_held(moment.heap, key);
        if !host.contains(&key) && !is_gone {
            add(&mut places, (key, value))?;
        }
    }
    Ok(places)
}

/// The fields `fields` of `table` without those the host wrote in it.
fn without_host(
    moment: &Moment<'_>,
    table: TableId,
    mut fields: Vec<(Value, Value)>,
) -> Vec<(Value, Value)> {
    let host = moment.heap.host_keys(table).unwrap_or_default();
    fields.retain(|(key, _)| !host.contains(key));
    fields
}

/// Whether the heap still holds what the key `key` is.
fn is_held(heap: &Heap, key: Value) -> bool {
    match key {
        Value::Table(table) => heap.table(table).is_some(),
        Value::Closure(closure) => heap.closure(closure).is_some(),
        Value::Userdata(userdata) => heap.userdata(userdata).is_some(),
        Value::Iterator(iterator) => heap.iterator(iterator).is_some(),
        Value::Text(text) => heap.text(text).is_some(),
        Value::Tuple(tuple) => heap.tuple(tuple).is_some(),
        Value::VarPtr(cell) => heap.cell(cell).is_some(),
        Value::Nil
        | Value::Void
        | Value::Bool(_)
        | Value::Number(_)
        | Value::String(_)
        | Value::Symbol(_)
        | Value::Builtin(_)
        | Value::Tag(_) => true,
    }
}

/// Whether `table` holds nil of its own under `key`.
fn is_cleared(moment: &Moment<'_>, table: TableId, key: Value) -> bool {
    let held = moment.table(table);
    held.is_some_and(|held| held.is_cleared(key))
}

/// The name of the member that an entry under `key` is, or `None` for a key that no name says.
fn member_name(heap: &Heap, key: Value) -> Option<Vec<u8>> {
    let name = key_text(heap, key)?;
    let is_read_as_another = matches!(key, Value::String(_))
        && (name.starts_with(STRING_MARK) || unspelled(&name).is_some());
    Some(if is_read_as_another {
        [STRING_MARK, &name].concat()
    } else {
        name
    })
}

/// The whole number from 0 up that `value` is.
fn whole(value: Value) -> Option<usize> {
    if let Value::Number(number) = value
        && number >= 0.0
    {
        Some(number as usize)
    } else {
        None
    }
}

/// How many UTF-16 units `text` has as a JavaScript string, in which each byte that is no part of UTF-8 is one.
pub(super) fn units_in(text: &[u8]) -> usize {
    let units = text.utf8_chunks().map(|chunk| {
        let valid = chunk.valid().encode_utf16().count();
        valid.saturating_add(chunk.invalid().len())
    });
    units.sum()
}

/// The mark `kind` among the parts of a line, with the directive it begins.
fn mark_of(kind: &str, directive: Option<SurfaceValue>) -> SurfaceValue {
    let mut mark = Vec::from([(
        b"kind"[..].into(),
        SurfaceValue::String(kind.as_bytes().into()),
    )]);
    mark.extend(directive.map(|directive| (b"directive"[..].into(), directive)));
    SurfaceValue::Map(mark)
}

/// The kind that the definition `table` belongs to, as the declarations left it, where `table` no longer reads from one.
fn kind_of(moment: &Moment<'_>, table: TableId) -> Option<TableId> {
    let kind = moment.string(moment.defined(table)?.kind?)?;
    let is_kind = |level: TableId| moment.defined(level).is_some_and(|own| own.kind.is_none());
    let above = core::iter::successors(moment.index_of(table), |level| moment.index_of(*level));
    if above.take(MOST_ABOVE).any(is_kind) {
        return None;
    }
    moment.place.anchors.global(kind)?.value().as_table()
}

/// Writes story text as the list of its parts.
pub(super) fn parts(json: &mut Writer, parts: &[StoryPart]) -> Result<(), NoMemory> {
    json.open_list()?;
    for part in parts {
        plain(json, &part.plain())?;
    }
    json.close_list()
}

/// Writes the plain form of a part of a line, which nests no deeper than directives do.
fn plain(json: &mut Writer, value: &SurfaceValue) -> Result<(), NoMemory> {
    match value {
        SurfaceValue::Nil => json.null(),
        SurfaceValue::Bool(value) => json.bool(*value),
        SurfaceValue::Number(number) if number.is_finite() => json.number(*number),
        SurfaceValue::Number(_) => json.null(),
        SurfaceValue::String(string) => json.string(string),
        SurfaceValue::List(values) => {
            json.open_list()?;
            for value in values {
                plain(json, value)?;
            }
            json.close_list()
        }
        SurfaceValue::Map(entries) => {
            json.open_map()?;
            for (name, value) in entries {
                json.name(name)?;
                plain(json, value)?;
            }
            json.close_map()
        }
    }
}
