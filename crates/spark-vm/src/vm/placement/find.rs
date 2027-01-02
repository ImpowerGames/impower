//! Finding where the positions that forms name stand in a program.
//!
//! A [`Placer`] takes a form through the first five of the seven steps by which section 8 of `docs/engine/binary-program.md` loads a position, and the method for each step names it:
//!
//! 1. The body of a flow or of a script's declarations is found by its name (`Placer::named`), and that of a block by what heads it (`Placer::block`).
//! 2. A statement is found where its body and the one it was in have it in common (`Placer::matched`).
//! 3. One that they have not is looked for in the whole program (`Placer::elsewhere`).
//! 4. One that is found nowhere is taken for the one that stands between the same neighbours (`Lined::paired`).
//! 5. The place inside the statement follows from the anchor (`Placer::anchored`) and from the loops around it (`Placer::past_changed_loops`). What becomes of the frame that stood there is the other half of this step, which is the concern of `crate::vm::translate::stack`.
//!
//! The sixth and the seventh choose between the beats of a save, and belong to whoever loads one (`crate::save::read`).
//!
//! A placer keeps what it found out about the program and about the forms' listings, so that the many forms of one save cost little more than one. It counts the sources that it holds to one another, so that forms which someone made up cost no more than its caller allows.

use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use spark_program::{
    Address, Block, Chunk, ChunkId, Place, Program, Sequence, SequenceId, SymbolId, SymbolKind,
};

use super::align::{Match, Places, Print, matching, pairs, spend};
use super::rename::Renames;
use super::{
    Anchor, BodyOf, ChoiceCode, Form, Head, Level, Listing, PartRef, Role, Source, SymbolForm,
    Window, choices_of, prints_of,
};
use crate::vm::flow::Position;
use crate::vm::land::{blocks_around, flow_symbol, is_written_at, row_of};

/// How many neighbours on each side of a statement are looked at to find it wherever it went.
const LOOKED_AT: usize = 8;

/// How many of its neighbours a statement has to be found among, or all of them where it had fewer.
const FOUND_WITH: usize = 2;

/// How a position came to its place in another program.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::vm) enum Arrival {
    /// The place is the one the position had.
    There,
    /// The program has no such place any longer, and the position is right after the statement that it was inside.
    After,
}

/// Where a position stands in another program.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Placed {
    /// The place.
    pub(crate) position: Position,
    /// How the position came there.
    pub(in crate::vm) arrival: Arrival,
    /// The start of the statement that the position's own was found as.
    pub(in crate::vm) statement: Position,
}

impl Placed {
    /// The place, where it is the one that the position had.
    pub(crate) fn there(self) -> Option<Position> {
        (self.arrival == Arrival::There).then_some(self.position)
    }
}

/// Why a position stands after a statement that it was inside of.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Why {
    /// The code of the statement is laid out in another way.
    CodeDiffers,
    /// The statement no longer has the body that the position was to go on after.
    BodyGone,
    /// The statement is a loop whose code is laid out in another way, or one that was not around the position.
    LoopDiffers,
}

/// A statement that a position was inside of and stands after now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Passed {
    /// The start of the statement.
    pub(crate) statement: Position,
    pub(crate) why: Why,
}

/// The statements that a listing is lined up with: all of a body's, or those of a script's declarations that have one role.
#[derive(Clone, Copy, Debug)]
struct Body<'program> {
    sequence: &'program Sequence,
    role: Option<Role>,
}

/// What tells one such list of statements from another.
type BodyKey = (SequenceId, Option<Role>);

impl Body<'_> {
    const fn key(self) -> BodyKey {
        (self.sequence.id(), self.role)
    }
}

/// The statements of a body.
#[derive(Debug)]
struct Statements {
    /// The print of each.
    prints: Vec<Print>,
    /// Where those that read alike stand among them.
    places: Places,
    /// The place of each in its sequence.
    entries: Vec<usize>,
}

impl Statements {
    fn of(body: Body<'_>) -> Self {
        let statements = body.sequence.chunks().iter().enumerate();
        let statements =
            statements.filter(|(_, chunk)| body.role.is_none_or(|role| role == Role::of(chunk)));
        let (entries, prints): (Vec<usize>, Vec<Print>) = statements
            .map(|(entry, chunk)| (entry, chunk.fingerprint()))
            .unzip();
        Self {
            places: Places::of(&prints),
            prints,
            entries,
        }
    }

    /// Whether these are the statements that `listing` lists, each where it says.
    fn are_those_of(&self, listing: &Listing) -> bool {
        let mut windows = listing.windows.iter();
        listing.length == self.prints.len()
            && windows.all(|window| {
                let end = window.from.saturating_add(window.prints.len());
                self.prints.get(window.from..end) == Some(&*window.prints)
            })
    }
}

/// How a window of a listing stands to a body.
#[derive(Debug)]
struct Lined {
    /// The statements that the two have in common.
    matches: Vec<Match>,
    /// How many statements the body has.
    length: usize,
}

impl Lined {
    /// The stretch in common that begins last of those that begin at the statement at `at` of the window or before it, and the one after it.
    fn beside(&self, at: usize) -> (Option<&Match>, Option<&Match>) {
        let after = self.matches.partition_point(|held| held.was <= at);
        let before = after.checked_sub(1);
        (
            before.and_then(|before| self.matches.get(before)),
            self.matches.get(after),
        )
    }

    /// The place in the body of the statement at `at` of the window, where the two versions have it in common.
    fn matched(&self, at: usize) -> Option<usize> {
        let held = self.beside(at).0?;
        let into = at.checked_sub(held.was)?;
        (into < held.length).then(|| held.now.saturating_add(into))
    }

    /// Step 4: the place in the body of the statement that stands where the one at `at` of `window` did, which the two versions have not in common, counted from the last statement before it that they have. The start and the end of the body, which had `length` statements, count as common where the window reaches them. `None` where fewer statements stand before the next common one than did.
    fn paired(&self, at: usize, window: &Window, length: usize) -> Option<usize> {
        let begins = window.from == 0;
        let ends = window.from.saturating_add(window.prints.len()) == length;
        let (before, after) = self.beside(at);
        let before = before.map(|held| {
            let [was, now] = [held.was, held.now].map(|start| start.saturating_add(held.length));
            (was, now)
        });
        let (was, now) = before.or_else(|| begins.then_some((0, 0)))?;
        let after = after.map(|held| held.now);
        let after = after.or_else(|| ends.then_some(self.length))?;
        let place = now.saturating_add(at.saturating_sub(was));
        (place < after).then_some(place)
    }
}

/// What the program calls its bodies.
#[derive(Debug)]
struct Names<'program> {
    flows: BTreeMap<&'program [u8], SequenceId>,
    scripts: BTreeMap<&'program [u8], SequenceId>,
}

impl<'program> Names<'program> {
    fn of(program: &'program Program) -> Self {
        let flows = program.flows().iter().filter_map(|flow| {
            let Place::Flow { symbol, .. } = program.sequence(*flow)?.place() else {
                return None;
            };
            Some((program.symbol_name(symbol)?, *flow))
        });
        let scripts = program.declarations();
        Self {
            flows: flows.collect(),
            scripts: scripts.map(|body| (body.script(), body.id())).collect(),
        }
    }
}

/// Every symbol of `program` by its name, whether or not the program defines it.
fn symbols_of(program: &Program) -> BTreeMap<&[u8], SymbolId> {
    let symbols = u32::try_from(program.symbol_count()).unwrap_or(u32::MAX);
    let symbols = (0..symbols).filter_map(|number| {
        let symbol = program.symbol(number)?;
        Some((program.symbol_name(symbol)?, symbol))
    });
    symbols.collect()
}

/// Finds in one program where the forms of another's positions stand.
#[derive(Debug)]
pub(crate) struct Placer<'program> {
    program: &'program Program,
    source: &'program Source,
    names: Names<'program>,
    /// The program's symbols by their names, once one was looked for.
    symbols: Option<BTreeMap<&'program [u8], SymbolId>>,
    bodies: BTreeMap<BodyKey, Statements>,
    /// Where each source stands in the program, once a statement was looked for in all of it.
    places: Option<BTreeMap<Print, Vec<(SequenceId, usize)>>>,
    /// Whether each body reads as the listing it was held to.
    unchanged: BTreeMap<(usize, BodyKey), bool>,
    /// How each window that was lined up stands to a body, by its listing and where it begins there. `None` where there was no work to spare for it.
    lined: BTreeMap<(usize, usize, BodyKey), Option<Lined>>,
    /// The place that each part of a list has among those of a statement now, by the place it had, for the parts that the statement has. `None` where there was no work to spare for it.
    parts: BTreeMap<(usize, ChunkId), Option<BTreeMap<usize, usize>>>,
    /// The instructions that raise the choices of each statement that was asked for one.
    choices: BTreeMap<ChunkId, Vec<ChoiceCode>>,
    renames: Renames,
    passed: Vec<Passed>,
    /// How many more sources can be held to one another.
    spare: usize,
}

impl<'program> Placer<'program> {
    /// A placer that finds in `program` where forms that refer to `source` stand. It holds no more than `spare` sources to one another, and finds nothing more once something takes more than is left.
    pub(crate) fn new(program: &'program Program, source: &'program Source, spare: usize) -> Self {
        Self {
            program,
            source,
            names: Names::of(program),
            symbols: None,
            bodies: BTreeMap::new(),
            places: None,
            unchanged: BTreeMap::new(),
            lined: BTreeMap::new(),
            parts: BTreeMap::new(),
            choices: BTreeMap::new(),
            renames: Renames::default(),
            passed: Vec::new(),
            spare,
        }
    }

    /// The program.
    pub(crate) const fn program(&self) -> &'program Program {
        self.program
    }

    /// What the forms refer to.
    pub(crate) const fn source(&self) -> &'program Source {
        self.source
    }

    /// Where the position that `form` names stands, which is one of a frame that was entered at `entered`, or `None` where the program has no place for it. The loops around the statement that a function is written in are not around a frame of the function.
    pub(crate) fn position(&mut self, form: &Form, entered: Option<SymbolId>) -> Option<Placed> {
        let statements = self.statements(&form.levels);
        let statement = statements.last().copied().flatten()?;
        let placed = self.anchored(form.anchor, statement)?;
        if is_written_at(self.program, entered, placed.position) {
            return Some(placed);
        }
        Some(self.past_changed_loops(placed, &form.levels, &statements))
    }

    /// The instruction that raises the choice which `form` names, or `None` where the program has none that is that choice.
    pub(crate) fn choice(&mut self, form: &Form) -> Option<Address> {
        let position = self.position(form, None)?.position;
        raising(self.program, position)
    }

    /// The symbol that `form` names, which the program defines.
    pub(crate) fn symbol(&mut self, form: &SymbolForm) -> Option<SymbolId> {
        match form {
            SymbolForm::Named(name) => self.symbol_named(name).filter(|symbol| {
                let definition = self.program.definition(*symbol);
                definition.is_some_and(|definition| definition.kind.is_some())
            }),
            SymbolForm::Part { levels, part } => {
                let statement = self.statements(levels).pop()??;
                let chunk = self.chunk(statement)?;
                let index = self.part_now(chunk, *part)?;
                let parts = self.program.chunk_parts(chunk.id())?;
                part.kind.of(parts).get(index)?.symbol()
            }
        }
    }

    /// The symbol that is called now what was called `name`, whether or not the program defines it.
    pub(crate) fn symbol_named(&mut self, name: &[u8]) -> Option<SymbolId> {
        let now = self.renames.name(name);
        let name = now.as_deref().unwrap_or(name);
        let program = self.program;
        let symbols = self.symbols.get_or_insert_with(|| symbols_of(program));
        symbols.get(name).copied()
    }

    /// The body of the flow that is called now what was called `name`.
    pub(crate) fn flow(&self, name: &[u8]) -> Option<SequenceId> {
        let now = self.renames.name(name);
        let name = now.as_deref().unwrap_or(name);
        self.names.flows.get(name).copied()
    }

    /// Whether the flow that was called `name` is one that gives a frame no scope, as a function does not.
    pub(crate) fn has_no_scope(&mut self, name: &[u8]) -> bool {
        let symbol = self.symbol_named(name);
        let definition = symbol.and_then(|symbol| self.program.definition(symbol));
        let kind = definition.and_then(|definition| definition.kind);
        kind.is_some_and(|kind| !matches!(kind, SymbolKind::Scene | SymbolKind::Branch))
    }

    /// The declarations of the script `script`.
    pub(crate) fn script(&self, script: &[u8]) -> Option<SequenceId> {
        self.names.scripts.get(script).copied()
    }

    /// Finds out which flows were renamed, by where the statements that were looked for so far were found, and says whether any was. From then on a name that a form holds is read as what it is now.
    pub(crate) fn settle_renames(&mut self) -> bool {
        let program = self.program;
        let symbols = self.symbols.get_or_insert_with(|| symbols_of(program));
        self.renames.settle(|name| {
            let symbol = symbols.get(name);
            let definition = symbol.and_then(|symbol| program.definition(*symbol));
            definition.is_some_and(|definition| definition.kind.is_some())
        })
    }

    /// The statements that positions stand after, of those placed since this was last asked, in the order they were met.
    pub(crate) fn take_passed(&mut self) -> Vec<Passed> {
        core::mem::take(&mut self.passed)
    }

    /// Steps 1 to 4 for each of `levels`: the start of the statement that it names, or `None` where that is found nowhere. A statement can be found by itself where the ones it stood inside are not.
    pub(crate) fn statements(&mut self, levels: &[Level]) -> Vec<Option<Position>> {
        let mut statements = Vec::with_capacity(levels.len());
        let mut found = None;
        let flow = match levels.first().map(|level| &level.of) {
            Some(BodyOf::Flow(name)) => Some(&**name),
            Some(BodyOf::Script(..) | BodyOf::Block { .. }) | None => None,
        };
        for level in levels {
            let body = match &level.of {
                BodyOf::Flow(_) | BodyOf::Script(..) => self.named(&level.of),
                BodyOf::Block { head, .. } => found.and_then(|owner| self.block(owner, *head)),
            };
            found = self.statement(level, body);
            let sequence = found.map(Position::sequence);
            let is_moved = sequence != body.map(|body| body.sequence.id());
            let now = sequence.filter(|_| is_moved);
            let now = now.and_then(|now| flow_symbol(self.program, now));
            let now = now.and_then(|now| self.program.symbol_name(now));
            if let (Some(was), Some(now)) = (flow, now) {
                self.renames.note(was, now);
            }
            statements.push(found);
        }
        statements
    }

    /// Step 1: the body of a flow or of a script's declarations, by its name.
    fn named(&self, of: &BodyOf) -> Option<Body<'program>> {
        let (sequence, role) = match of {
            BodyOf::Flow(name) => (self.flow(name)?, None),
            BodyOf::Script(script, role) => (self.script(script)?, Some(*role)),
            BodyOf::Block { .. } => return None,
        };
        let sequence = self.program.sequence(sequence)?;
        Some(Body { sequence, role })
    }

    /// Step 1 for the body of the block that `head` heads in the statement at `owner`.
    fn block(&mut self, owner: Position, head: Head) -> Option<Body<'program>> {
        let body = self.row_of(self.chunk(owner)?, head)?.body;
        Some(Body {
            sequence: self.program.sequence(body)?,
            role: None,
        })
    }

    /// Steps 2 to 4: the start of the statement that `level` names, which was in what is `body` now, or the end of that body.
    fn statement(&mut self, level: &Level, body: Option<Body<'program>>) -> Option<Position> {
        let role = match &level.of {
            BodyOf::Script(_, role) => Some(*role),
            BodyOf::Flow(_) | BodyOf::Block { .. } => None,
        };
        let source = self.source;
        let listing = source.listings.get(level.listing)?;
        spend(&mut self.spare, listing.windows.len())?;
        if level.entry >= listing.length {
            let sequence = match body {
                Some(body) => body.sequence,
                None => {
                    let (window, at) = listing.window(listing.length.checked_sub(1)?)?;
                    let last = self.elsewhere(window, at, role)?;
                    self.program.sequence(last.sequence())?
                }
            };
            return Some(end_of(sequence));
        }
        let (window, at) = listing.window(level.entry)?;
        if let Some(body) = body
            && self.is_unchanged(level.listing, body)
        {
            return self.start_of(body, level.entry);
        }
        let matched = body.and_then(|body| {
            let place = self.matched(level.listing, window, at, body)?;
            self.start_of(body, place)
        });
        let found = matched.or_else(|| self.elsewhere(window, at, role));
        found.or_else(|| {
            let body = body?;
            let lined = self.line_up(level.listing, window, body)?;
            let place = lined.paired(at, window, listing.length)?;
            self.start_of(body, place)
        })
    }

    /// The statements of `body`.
    fn statements_of(&mut self, body: Body<'_>) -> &Statements {
        let statements = self.bodies.entry(body.key());
        statements.or_insert_with(|| Statements::of(body))
    }

    /// The start of the statement at `place` among those of `body`.
    fn start_of(&mut self, body: Body<'_>, place: usize) -> Option<Position> {
        let entry = *self.statements_of(body).entries.get(place)?;
        Some(Position::new(body.sequence.id(), entry, 0))
    }

    /// Whether the statements of `body` are the ones that the listing `listing` lists, so that each stands where it stood. Where a body repeats itself, as in a run of equal lines, nothing but its place tells a statement from another.
    fn is_unchanged(&mut self, listing: usize, body: Body<'_>) -> bool {
        let key = (listing, body.key());
        if let Some(held) = self.unchanged.get(&key) {
            return *held;
        }
        let listed = self.source.listings.get(listing);
        let statements = self.statements_of(body);
        let is_unchanged = listed.is_some_and(|listed| statements.are_those_of(listed));
        self.unchanged.insert(key, is_unchanged);
        is_unchanged
    }

    /// Step 2: the place among the statements of `body` of the one at `at` of `window`, a window of the listing `listing`, where the two have it in common.
    fn matched(
        &mut self,
        listing: usize,
        window: &Window,
        at: usize,
        body: Body<'_>,
    ) -> Option<usize> {
        self.line_up(listing, window, body)?.matched(at)
    }

    /// How `window`, a window of the listing `listing`, stands to `body`.
    fn line_up(&mut self, listing: usize, window: &Window, body: Body<'_>) -> Option<&Lined> {
        let key = (listing, window.from, body.key());
        if !self.lined.contains_key(&key) {
            self.statements_of(body);
            let now = self.bodies.get(&body.key())?;
            let matches = matching(&window.prints, &now.places, &mut self.spare);
            let length = now.prints.len();
            let lined = matches.map(|matches| Lined { matches, length });
            self.lined.insert(key, lined);
        }
        self.lined.get(&key)?.as_ref()
    }

    /// Where every statement of the program stands that reads as `print`, or `None` where there is no work to spare for so many.
    fn places_of(&mut self, print: Print) -> Option<Vec<(SequenceId, usize)>> {
        let program = self.program;
        let places = self.places.get_or_insert_with(|| {
            let mut places: BTreeMap<Print, Vec<(SequenceId, usize)>> = BTreeMap::new();
            for sequence in program.sequences() {
                for (entry, chunk) in sequence.chunks().iter().enumerate() {
                    let held = places.entry(chunk.fingerprint()).or_default();
                    held.push((sequence.id(), entry));
                }
            }
            places
        });
        let places = places.get(&print).map_or(&[][..], Vec::as_slice);
        spend(&mut self.spare, places.len())?;
        Some(places.to_vec())
    }

    /// Step 3: the statement of the whole program, or of the declarations with the role `role`, that stands among the neighbours which the statement at `at` of `window` had. `None` where none stands among enough of them, and where two stand among as many.
    fn elsewhere(&mut self, window: &Window, at: usize, role: Option<Role>) -> Option<Position> {
        let prints = &window.prints;
        let (before, after) = (prints.get(..at)?, prints.get(at.saturating_add(1)..)?);
        let places = self.places_of(*prints.get(at)?)?;
        let mut longest = 0;
        let mut found = None;
        for (sequence, entry) in places {
            let sequence = self.program.sequence(sequence)?;
            let chunk = sequence.chunks().get(entry)?;
            let is_looked_at = match sequence.place() {
                Place::Declarations { .. } => Role::of(chunk) == role.unwrap_or(Role::Globals),
                Place::Flow { .. } | Place::Block { .. } => role.is_none(),
            };
            if !is_looked_at {
                continue;
            }
            let held = self.statements_of(Body { sequence, role });
            let place = held.entries.binary_search(&entry).ok()?;
            let above = held.prints.get(..place).unwrap_or_default();
            let below = held.prints.get(place.saturating_add(1)..);
            let left = alike(before.iter().rev(), above.iter().rev());
            let right = alike(after.iter(), below.unwrap_or_default().iter());
            let is_whole = left == before.len() && right == after.len();
            let neighbours = left.saturating_add(right);
            if neighbours < FOUND_WITH && !(is_whole && prints.len() <= FOUND_WITH) {
                continue;
            }
            let run = neighbours.saturating_add(1);
            if run > longest {
                longest = run;
                found = Some(Position::new(sequence.id(), entry, 0));
            } else if run == longest {
                found = None;
            }
        }
        found
    }

    /// The first half of step 5 for a position: the place that `anchor` names in the statement at `statement`, which can be the end of a body.
    fn anchored(&mut self, anchor: Anchor, statement: Position) -> Option<Placed> {
        let there = |position| Placed {
            position,
            arrival: Arrival::There,
            statement,
        };
        let Some(chunk) = self.chunk(statement) else {
            return matches!(anchor, Anchor::Start | Anchor::End).then_some(there(statement));
        };
        let (to, why) = match anchor {
            Anchor::Start => (Some(0), Why::CodeDiffers),
            Anchor::End => {
                let body = self.program.sequence(statement.sequence())?;
                return Some(there(end_of(body)));
            }
            Anchor::Done => {
                let end = u32::try_from(chunk.code().len()).ok()?;
                (Some(end), Why::CodeDiffers)
            }
            Anchor::After(part) => {
                let row = self.row_of(chunk, Head::Part(part));
                (row.map(|row| row.resume), Why::BodyGone)
            }
            Anchor::Break(part) => {
                let row = self.row_of(chunk, Head::Part(part));
                (row.and_then(|row| row.break_to), Why::BodyGone)
            }
            Anchor::Choice(part) => {
                let choice = self.choice_code(chunk, part)?;
                (Some(choice.to), Why::CodeDiffers)
            }
            Anchor::Inside(offset, layout) => {
                let to = offset.instruction(chunk);
                let to = to.filter(|_| layout == chunk.layout_hash());
                (to, Why::CodeDiffers)
            }
        };
        let placed = there(statement);
        Some(match to {
            Some(to) => there(statement.at(to)),
            None => self.pass(statement, why, placed),
        })
    }

    /// `placed` with the position right after the statement at `statement`, for the reason `why`.
    fn pass(&mut self, statement: Position, why: Why, placed: Placed) -> Placed {
        self.passed.push(Passed { statement, why });
        Placed {
            position: next_after(statement),
            arrival: Arrival::After,
            ..placed
        }
    }

    /// The second half of step 5 for a position: `placed`, or right after the outermost loop around it whose code is laid out another way than that of the loop the position was in, since the frame holds the variables of the loop it was in. `levels` are those the position was found by, and `statements` where the statement of each was found.
    fn past_changed_loops(
        &mut self,
        placed: Placed,
        levels: &[Level],
        statements: &[Option<Position>],
    ) -> Placed {
        let was = |loop_at: Position| {
            let mut inside = levels.iter().skip(1).zip(statements);
            let (level, _) = inside.rfind(|(_, owner)| **owner == Some(loop_at))?;
            match level.of {
                BodyOf::Block { looped, .. } => looped,
                BodyOf::Flow(_) | BodyOf::Script(..) => None,
            }
        };
        for entered in blocks_around(self.program, placed.position.sequence()) {
            let is_loop = row_of(self.program, entered).is_some_and(|row| row.form.is_loop());
            let statement = Position::new(entered.sequence, entered.entry, 0);
            let layout = self.chunk(statement).map(Chunk::layout_hash);
            if is_loop && was(statement) != layout {
                return self.pass(statement, Why::LoopDiffers, placed);
            }
        }
        placed
    }

    /// The code of the statement at `position`, or `None` at the end of a body.
    fn chunk(&self, position: Position) -> Option<&'program Chunk> {
        let chunks = self.program.sequence(position.sequence())?.chunks();
        chunks.get(position.entry()).map(AsRef::as_ref)
    }

    /// The place, among the parts of its kind that the statement `chunk` has, of the part that `part` was. The two are paired as the compiler pairs the parts of a statement that it writes again.
    fn part_now(&mut self, chunk: &Chunk, part: PartRef) -> Option<usize> {
        let key = (part.list, chunk.id());
        let source = self.source;
        let list = source.parts.get(part.list)?;
        if list.kind != part.kind {
            return None;
        }
        if !self.parts.contains_key(&key) {
            let now = prints_of(self.program, chunk.id(), part.kind);
            let paired = pairs(&now, &list.prints, &mut self.spare);
            let places = paired.map(|paired| {
                let paired = paired.into_iter().enumerate();
                let places = paired.filter_map(|(place, was)| Some((was?, place)));
                places.collect()
            });
            self.parts.insert(key, places);
        }
        let places = self.parts.get(&key)?.as_ref()?;
        places.get(&part.index).copied()
    }

    /// The row of the block that `head` heads in the statement `chunk`.
    fn row_of<'chunk>(&mut self, chunk: &'chunk Chunk, head: Head) -> Option<&'chunk Block> {
        let block = match head {
            Head::Part(part) => {
                let now = self.part_now(chunk, part)?;
                let parts = self.program.chunk_parts(chunk.id())?;
                part.kind.of(parts).get(now)?.block()?
            }
            Head::Index(block) => block,
        };
        chunk.blocks().get(block as usize)
    }

    /// The instructions of the statement `chunk` that raise the choice which `part` was.
    fn choice_code(&mut self, chunk: &Chunk, part: PartRef) -> Option<ChoiceCode> {
        let choice = self.part_now(chunk, part)?;
        let program = self.program;
        let choices = self.choices.entry(chunk.id());
        let choices = choices.or_insert_with(|| choices_of(program, chunk).unwrap_or_default());
        choices.get(choice).copied()
    }

    /// The block that `head` heads in the statement at `owner`, with what that statement reads as, or `None` where it has no such block.
    pub(crate) fn block_at(
        &mut self,
        owner: Position,
        head: Head,
    ) -> Option<(&'program Block, Print)> {
        let chunk = self.chunk(owner)?;
        Some((self.row_of(chunk, head)?, chunk.fingerprint()))
    }
}

/// The start of the statement after the one that `statement` is in.
pub(in crate::vm) const fn next_after(statement: Position) -> Position {
    Position::new(statement.sequence(), statement.entry().saturating_add(1), 0)
}

/// The end of a body.
fn end_of(sequence: &Sequence) -> Position {
    Position::new(sequence.id(), sequence.chunks().len(), 0)
}

/// How many of the prints that `were` gives in turn are those that `now` gives, up to the first that is not, and up to as many as are looked at.
fn alike<'held>(
    were: impl Iterator<Item = &'held Print>,
    now: impl Iterator<Item = &'held Print>,
) -> usize {
    let alike = were.zip(now).take(LOOKED_AT);
    alike.take_while(|(was, now)| was == now).count()
}

/// The instruction that raises the choice which goes on at `position`, or `None` where none does.
pub(crate) fn raising(program: &Program, position: Position) -> Option<Address> {
    let chunks = program.sequence(position.sequence())?.chunks();
    let chunk = chunks.get(position.entry())?;
    let choices = choices_of(program, chunk)?;
    let mut choices = choices.iter();
    let choice = choices.find(|choice| choice.to == position.instruction())?;
    Some(chunk.address(choice.at))
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_corpus::{ChoiceMark, Code, Packed, Statement};
    use spark_program::Program;

    use super::Placer;
    use crate::vm::placement::{
        Anchor, BodyOf, Form, Level, Listing, PartKind, PartList, PartRef, Source, Window,
    };

    /// A scene of three statements, of which the second offers a choice.
    fn program() -> Program {
        let line = |words: &str| Statement::new(&[Code::text(words), Code::Newline]);
        let form = vec![ChoiceMark::Start];
        let choice = Statement::new(&[
            Code::text("Go on."),
            Code::Choice { to: 2, form },
            Code::text("On."),
            Code::Newline,
        ]);
        let mut packed = Packed::new();
        packed.scene(&[line("First."), choice, line("Last.")]);
        Program::from_bytes(&packed.pack()).unwrap()
    }

    fn form(at: usize, anchor: Anchor) -> Form {
        let level = Level {
            listing: 0,
            entry: at,
            of: BodyOf::Flow(b"start".as_slice().into()),
        };
        Form {
            levels: Vec::from([level]),
            anchor,
            bound: None,
        }
    }

    /// The listing of the scene of `program` with the stretches of it that begin and end at `windows`.
    fn listed(program: &Program, windows: &[(usize, usize)]) -> Listing {
        let scene = program.flows().first().unwrap();
        let chunks = program.sequence(*scene).unwrap().chunks();
        let prints: Vec<_> = chunks.iter().map(|chunk| chunk.fingerprint()).collect();
        let windows = windows.iter().map(|(from, to)| Window {
            from: *from,
            prints: prints[*from..*to].to_vec(),
        });
        Listing {
            windows: windows.collect(),
            length: prints.len(),
        }
    }

    #[test]
    fn a_statement_has_a_place_only_where_a_window_lists_it() {
        let program = program();
        for (windows, places) in [
            (&[(0, 3)][..], [true, true, true]),
            (&[(0, 1), (2, 3)], [true, false, true]),
            (&[(0, 0)], [false, false, false]),
            (&[], [false, false, false]),
        ] {
            let source = Source {
                listings: Vec::from([listed(&program, windows)]),
                parts: Vec::new(),
            };
            let mut placer = Placer::new(&program, &source, 100);
            let found =
                [0, 1, 2].map(|at| placer.position(&form(at, Anchor::Start), None).is_some());
            assert_eq!(found, places, "{windows:?}");
        }
    }

    #[test]
    fn a_list_of_parts_that_takes_more_work_than_there_is_ends_the_search() {
        let program = program();
        let part = PartRef {
            list: 0,
            kind: PartKind::Choice,
            index: 0,
        };
        let source = Source {
            listings: Vec::from([listed(&program, &[(0, 3)])]),
            parts: Vec::from([PartList {
                kind: PartKind::Choice,
                prints: vec![[1, 1]; 1000],
            }]),
        };
        let option = form(1, Anchor::Choice(part));

        let mut placer = Placer::new(&program, &source, 500);
        assert_eq!(placer.position(&option, None), None);
        assert_eq!(placer.spare, 0);
        assert_eq!(placer.position(&form(0, Anchor::Start), None), None);

        let mut placer = Placer::new(&program, &source, 5000);
        assert!(placer.position(&option, None).is_some());
        let left = placer.spare;
        assert!(placer.position(&option, None).is_some());
        assert_eq!(left - placer.spare, 1);
        assert_eq!(placer.position(&form(0, Anchor::Choice(part)), None), None);
        assert_eq!(left - placer.spare, 2);
        let held = placer
            .parts
            .values()
            .map(|held| held.as_ref().unwrap().len());
        assert_eq!(held.collect::<Vec<_>>(), [0, 1]);
    }
}
