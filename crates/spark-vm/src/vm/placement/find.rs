//! Finding where the positions that forms name stand in a program.
//!
//! A [`Placer`] takes a form through the first five of the steps by which section 8 of `docs/engine/binary-program.md` loads a position, and the method for each step names it. The steps after those choose between the beats of a save, and belong to whoever loads one.

use alloc::vec::Vec;

use spark_program::{Address, Block, Chunk, Place, Program, Sequence, SequenceId, SymbolId};

use super::align::{Match, Print, matching, pairs};
use super::{
    Anchor, BodyOf, Form, Forms, Head, Level, PartRef, Role, Source, SymbolForm, Window,
    choices_of, prints_of,
};
use crate::vm::flow::Position;
use crate::vm::land::{blocks_around, row_of};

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
pub(in crate::vm) struct Placed {
    /// The place.
    pub(in crate::vm) position: Position,
    /// How the position came there.
    pub(in crate::vm) arrival: Arrival,
    /// The start of the statement that the position's own was found as.
    pub(in crate::vm) statement: Position,
}

/// The statements of a body that a listing is lined up with: all of them, or those of a script's declarations that have one role.
#[derive(Clone, Copy, Debug)]
struct Body<'program> {
    sequence: &'program Sequence,
    role: Option<Role>,
}

impl<'program> Body<'program> {
    /// The statements, each with its place in the sequence.
    fn statements(self) -> impl Iterator<Item = (usize, &'program Chunk)> {
        let statements = self.sequence.chunks().iter().enumerate();
        let statements = statements.map(|(entry, chunk)| (entry, chunk.as_ref()));
        statements.filter(move |(_, chunk)| self.role.is_none_or(|role| role == Role::of(chunk)))
    }

    /// The start of the statement at `place` among them, or the end of the sequence past the last.
    fn position(self, place: usize) -> Position {
        let statement = self.statements().nth(place);
        statement.map_or_else(
            || end_of(self.sequence),
            |(entry, _)| Position::new(self.sequence.id(), entry, 0),
        )
    }
}

/// What tells one lining up from another: the listing, where the window of it begins, and the body.
type LinedKey = (usize, usize, SequenceId, Option<Role>);

/// A window of a listing that was lined up with a body.
#[derive(Clone, Debug)]
struct Lined {
    matches: Vec<Match>,
    /// How many statements the body has.
    length: usize,
}

impl Lined {
    /// The place in the body of the statement at `at` of the window, where the two versions have it in common.
    fn matched(&self, at: usize) -> Option<usize> {
        self.matches.iter().find_map(|held| {
            let into = at.checked_sub(held.was)?;
            (into < held.length).then(|| held.now.saturating_add(into))
        })
    }

    /// Step 4: the place in the body of the statement that stands where the one at `at` of `window` did, counted from the last statement before it that the two versions have in common. The start and the end of the body, which had `length` statements, count as common where the window reaches them. `None` where fewer statements stand before the next common one than did.
    fn paired(&self, at: usize, window: &Window, length: usize) -> Option<usize> {
        let begins = window.from == 0;
        let ends = window.from.saturating_add(window.prints.len()) == length;
        let end = |held: &Match| {
            let [was, now] = [held.was, held.now].map(|start| start.saturating_add(held.length));
            (was, now)
        };
        let before = self.matches.iter().map(end);
        let before = before.take_while(|(was, _)| *was <= at).last();
        let (was, now) = before.or_else(|| begins.then_some((0, 0)))?;
        let mut after = self.matches.iter().filter(|held| held.was > at);
        let after = after.next().map(|held| held.now);
        let after = after.or_else(|| ends.then_some(self.length))?;
        let place = now.saturating_add(at.saturating_sub(was));
        (place < after).then_some(place)
    }
}

/// Finds in one program where the forms of another's positions stand.
#[derive(Debug)]
pub(crate) struct Placer<'program> {
    program: &'program Program,
    source: Source,
    lined: Vec<(LinedKey, Lined)>,
}

impl<'program> Placer<'program> {
    /// A placer that finds in `program` where the forms that `forms` wrote stand.
    pub(in crate::vm) fn new(program: &'program Program, forms: &Forms<'_>) -> Self {
        Self::of_source(program, forms.source())
    }

    /// A placer that finds in `program` where the forms stand that refer to `source`.
    pub(crate) const fn of_source(program: &'program Program, source: Source) -> Self {
        Self {
            program,
            source,
            lined: Vec::new(),
        }
    }

    /// The symbol that `form` names, which the program defines, or `None` where it has none that is that symbol. One without a name is the part of the statement found for it that is paired with the one it belonged to.
    pub(crate) fn symbol(&mut self, form: &SymbolForm) -> Option<SymbolId> {
        let program = self.program;
        match form {
            SymbolForm::Named(name) => {
                let symbols = u32::try_from(program.symbol_count()).unwrap_or(u32::MAX);
                let mut symbols = (0..symbols).filter_map(|number| program.symbol(number));
                symbols.find(|symbol| {
                    let definition = program.definition(*symbol);
                    program.symbol_name(*symbol) == Some(&**name)
                        && definition.is_some_and(|definition| definition.kind.is_some())
                })
            }
            SymbolForm::Part { levels, part } => {
                let statements = self.statements(levels);
                let chunk = self.chunk(statements.last().copied().flatten()?)?;
                let now = self.part_now(chunk, *part)?;
                let parts = program.chunk_parts(chunk.id())?;
                part.kind.of(parts).get(now)?.symbol()
            }
        }
    }

    /// Where the position that `form` names stands, or `None` where the program has no place for it.
    pub(in crate::vm) fn position(&mut self, form: &Form) -> Option<Placed> {
        let statements = self.statements(&form.levels);
        let statement = statements.last().copied().flatten()?;
        let placed = self.anchored(form.anchor, statement)?;
        Some(self.past_changed_loops(placed, &form.levels, &statements))
    }

    /// The instruction that raises the choice which `form` names, or `None` where the program has none that is that choice.
    pub(in crate::vm) fn choice(&mut self, form: &Form) -> Option<Address> {
        let position = self.position(form)?.position;
        raising(self.program, position)
    }

    /// Steps 1 to 4 for each of `levels`: the start of the statement that it names, or `None` where that is found nowhere. A statement can be found by itself where the ones it stood inside are not.
    fn statements(&mut self, levels: &[Level]) -> Vec<Option<Position>> {
        let mut statements = Vec::with_capacity(levels.len());
        let mut found = None;
        for level in levels {
            let body = self.body(&level.of, found);
            found = self.statement(level, body);
            statements.push(found);
        }
        statements
    }

    /// Step 1 for a flow and a script's declarations, which are found by their name. The body of a block is that of the part of the statement at `owner` which is paired with the one that headed the block, as the compiler pairs the parts of a statement it writes again.
    fn body(&self, of: &BodyOf, owner: Option<Position>) -> Option<Body<'program>> {
        let program = self.program;
        match of {
            BodyOf::Flow(name) => {
                let mut flows = program.flows().iter();
                let flow = flows.find_map(|flow| {
                    let held = program.sequence(*flow)?;
                    let Place::Flow { symbol, .. } = held.place() else {
                        return None;
                    };
                    (program.symbol_name(symbol)? == &**name).then_some(held)
                });
                flow.map(|sequence| Body {
                    sequence,
                    role: None,
                })
            }
            BodyOf::Script(script, role) => {
                let mut scripts = program.declarations();
                let sequence = scripts.find(|held| held.script() == &**script)?;
                let role = Some(*role);
                Some(Body { sequence, role })
            }
            BodyOf::Block { head, .. } => {
                let chunk = self.chunk(owner?)?;
                let block = match head {
                    Head::Part(part) => self.block_of(chunk, *part)?,
                    Head::Index(block) => *block,
                };
                let row = chunk.blocks().get(block as usize)?;
                let sequence = program.sequence(row.body)?;
                Some(Body {
                    sequence,
                    role: None,
                })
            }
        }
    }

    /// Steps 2 to 4: the start of the statement that `level` names, which was in what is `body` now, or the end of that body.
    fn statement(&mut self, level: &Level, body: Option<Body<'program>>) -> Option<Position> {
        let role = match &level.of {
            BodyOf::Script(_, role) => Some(*role),
            BodyOf::Flow(_) | BodyOf::Block { .. } => None,
        };
        let length = self.source.listings.get(level.listing)?.length;
        if level.entry >= length {
            let sequence = match body {
                Some(body) => body.sequence,
                None => {
                    let (window, at) = self.window(level.listing, length.checked_sub(1)?)?;
                    let last = self.elsewhere(window, at, role)?;
                    self.program.sequence(last.sequence())?
                }
            };
            return Some(end_of(sequence));
        }
        let (window, at) = self.window(level.listing, level.entry)?;
        let from = window.from;
        let lined = body.map(|body| (body, self.line_up(level.listing, from, body)));
        let matched = lined.as_ref().and_then(|(body, lined)| {
            let matched = lined.matched(at)?;
            Some(body.position(matched))
        });
        let (window, at) = self.window(level.listing, level.entry)?;
        let found = matched.or_else(|| self.elsewhere(window, at, role));
        found.or_else(|| {
            let (body, lined) = lined?;
            Some(body.position(lined.paired(at, window, length)?))
        })
    }

    /// The window of a listing that holds the statement at `entry`, and the statement's place in it.
    fn window(&self, listing: usize, entry: usize) -> Option<(&Window, usize)> {
        let mut windows = self.source.listings.get(listing)?.windows.iter();
        windows.find_map(|window| {
            let at = entry.checked_sub(window.from)?;
            (at < window.prints.len()).then_some((window, at))
        })
    }

    /// Step 2: lines the window of a listing that begins at `from` up with the statements of `body`.
    fn line_up(&mut self, listing: usize, from: usize, body: Body<'_>) -> Lined {
        let is_it =
            |(key, _): &&(LinedKey, Lined)| *key == (listing, from, body.sequence.id(), body.role);
        if let Some((_, lined)) = self.lined.iter().find(is_it) {
            return lined.clone();
        }
        let now = body.statements().map(|(_, chunk)| chunk.fingerprint());
        let now: Vec<Print> = now.collect();
        let was = self.window(listing, from);
        let was = was.map_or(&[][..], |(window, _)| &window.prints);
        let lined = Lined {
            matches: matching(was, &now),
            length: now.len(),
        };
        let key = (listing, from, body.sequence.id(), body.role);
        self.lined.push((key, lined.clone()));
        lined
    }

    /// Step 3: the statement of the whole program, or of the declarations with the role `role`, that stands among the neighbours which the statement at `at` of `window` had. `None` where none stands among enough of them, and where two stand among as many.
    fn elsewhere(&self, window: &Window, at: usize, role: Option<Role>) -> Option<Position> {
        let prints = &window.prints;
        let print = prints.get(at)?;
        let (before, after) = (prints.get(..at)?, prints.get(at.saturating_add(1)..)?);
        let mut longest = 0;
        let mut found = None;
        for sequence in self.program.sequences() {
            let is_declarations = matches!(sequence.place(), Place::Declarations { .. });
            let mut held = sequence.chunks().iter();
            if (role.is_some() && !is_declarations)
                || !held.any(|chunk| chunk.fingerprint() == *print)
            {
                continue;
            }
            let body = Body { sequence, role };
            let statements: Vec<(usize, &Chunk)> = body.statements().collect();
            for (place, (entry, chunk)) in statements.iter().enumerate() {
                let is_write = is_declarations && role.is_none() && Role::of(chunk) == Role::Writes;
                if chunk.fingerprint() != *print || is_write {
                    continue;
                }
                let above = statements.iter().take(place).rev();
                let left = alike(before.iter().rev(), above.map(|(_, chunk)| *chunk));
                let below = statements.iter().skip(place.saturating_add(1));
                let right = alike(after.iter(), below.map(|(_, chunk)| *chunk));
                let is_whole = left == before.len() && right == after.len();
                let neighbours = left.saturating_add(right);
                if neighbours < FOUND_WITH && !(is_whole && prints.len() <= FOUND_WITH) {
                    continue;
                }
                let run = neighbours.saturating_add(1);
                if run > longest {
                    longest = run;
                    found = Some(Position::new(sequence.id(), *entry, 0));
                } else if run == longest {
                    found = None;
                }
            }
        }
        found
    }

    /// The first half of step 5: the place that `anchor` names in the statement at `statement`, which can be the end of a body.
    fn anchored(&self, anchor: Anchor, statement: Position) -> Option<Placed> {
        let there = |position| Placed {
            position,
            arrival: Arrival::There,
            statement,
        };
        let Some(chunk) = self.chunk(statement) else {
            return matches!(anchor, Anchor::Start | Anchor::End).then_some(there(statement));
        };
        let after = Placed {
            position: next_after(statement),
            arrival: Arrival::After,
            statement,
        };
        let resumed = |part: PartRef, at: fn(&Block) -> Option<u32>| {
            let block = self.block_of(chunk, part);
            let row = block.and_then(|block| chunk.blocks().get(block as usize));
            let resumed = row.and_then(at);
            resumed.map_or(after, |to| there(statement.at(to)))
        };
        let last = u32::try_from(chunk.code().len()).ok()?;
        Some(match anchor {
            Anchor::Start => there(statement),
            Anchor::End => {
                let body = self.program.sequence(statement.sequence())?;
                there(end_of(body))
            }
            Anchor::Done => there(statement.at(last)),
            Anchor::After(part) => resumed(part, |row| Some(row.resume)),
            Anchor::Break(part) => resumed(part, |row| row.break_to),
            Anchor::Choice(part) => {
                let choice = self.part_now(chunk, part)?;
                let choice = *choices_of(self.program, chunk)?.get(choice)?;
                there(statement.at(choice.to))
            }
            Anchor::Inside(offset, layout) => {
                let to = offset.instruction(chunk);
                let to = to.filter(|_| layout == chunk.layout_hash());
                to.map_or(after, |to| there(statement.at(to)))
            }
        })
    }

    /// The second half of step 5: `placed`, or right after the outermost loop around it whose code is laid out another way than that of the loop the position was in, since the frame holds the variables of the loop it was in. `levels` are those the position was found by, and `statements` where the statement of each was found.
    fn past_changed_loops(
        &self,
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
                return Placed {
                    position: next_after(statement),
                    arrival: Arrival::After,
                    ..placed
                };
            }
        }
        placed
    }

    /// The code of the statement at `position`, or `None` at the end of a body.
    fn chunk(&self, position: Position) -> Option<&'program Chunk> {
        let chunks = self.program.sequence(position.sequence())?.chunks();
        chunks.get(position.entry()).map(AsRef::as_ref)
    }

    /// The place, among the parts of its kind that the statement `chunk` has, of the part that `part` was.
    fn part_now(&self, chunk: &Chunk, part: PartRef) -> Option<usize> {
        let was = &self.source.parts.get(part.list)?.prints;
        let now = prints_of(self.program, chunk.id(), part.kind);
        let paired = pairs(&now, was);
        paired.iter().position(|was| *was == Some(part.index))
    }

    /// The block of the statement `chunk` whose body belongs to the part that `part` was.
    fn block_of(&self, chunk: &Chunk, part: PartRef) -> Option<u32> {
        let now = self.part_now(chunk, part)?;
        let parts = self.program.chunk_parts(chunk.id())?;
        part.kind.of(parts).get(now)?.block()
    }
}

/// The start of the statement after the one that `statement` is in.
const fn next_after(statement: Position) -> Position {
    Position::new(statement.sequence(), statement.entry().saturating_add(1), 0)
}

/// The end of a body.
fn end_of(sequence: &Sequence) -> Position {
    Position::new(sequence.id(), sequence.chunks().len(), 0)
}

/// How many of the prints that `were` gives in turn are those of the statements that `now` gives, up to the first that is not, and up to as many as are looked at.
fn alike<'held>(
    were: impl Iterator<Item = &'held Print>,
    now: impl Iterator<Item = &'held Chunk>,
) -> usize {
    let alike = were.zip(now).take(LOOKED_AT);
    alike
        .take_while(|(was, now)| **was == now.fingerprint())
        .count()
}

/// The instruction that raises the choice which goes on at `position`, or `None` where none does.
pub(in crate::vm) fn raising(program: &Program, position: Position) -> Option<Address> {
    let chunks = program.sequence(position.sequence())?.chunks();
    let chunk = chunks.get(position.entry())?;
    let choices = choices_of(program, chunk)?;
    let mut choices = choices.iter();
    let choice = choices.find(|choice| choice.to == position.instruction())?;
    Some(chunk.address(choice.at))
}
