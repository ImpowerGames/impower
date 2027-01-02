//! Writing positions of a program as places in its source.
//!
//! [`Forms`] writes any number of positions of one program, and keeps what their forms share: the listings of the bodies they stand in and the parts of the statements they name. A short body is listed whole, and a long one around each position, so a form names the neighbours its statement is found again by.

use alloc::vec::Vec;
use core::ops::Range;

use spark_program::{Address, Chunk, ChunkId, Place, Program, Sequence, SequenceId};

use super::{
    Anchor, BodyOf, Bound, Form, Head, Level, Listing, Offset, PartKind, PartList, PartRef, Role,
    Source, Window, choices_of, prints_of,
};
use crate::vm::flow::Position;

/// How many statements a body can have and still be listed whole.
const LISTED_WHOLE: usize = 512;

/// How many statements a longer body is listed on each side of a position.
const LISTED_BESIDE: usize = 256;

/// A body that a form stands in.
#[derive(Debug)]
struct Listed {
    body: SequenceId,
    role: Option<Role>,
    /// The stretches to list, in order, none of which touches another.
    stretches: Vec<Range<usize>>,
}

/// The forms of positions of one program, with what they share.
#[derive(Debug)]
pub(crate) struct Forms<'program> {
    pub(super) program: &'program Program,
    listed: Vec<Listed>,
    parts: Vec<(ChunkId, PartKind)>,
}

impl<'program> Forms<'program> {
    /// The forms of no position of `program`.
    pub(crate) const fn new(program: &'program Program) -> Self {
        Self {
            program,
            listed: Vec::new(),
            parts: Vec::new(),
        }
    }

    /// The form of `position`, or `None` for a place that the program does not hold.
    pub(crate) fn position(&mut self, position: Position) -> Option<Form> {
        let body = self.program.sequence(position.sequence())?;
        let levels = self.levels(body, position.entry())?;
        let chunk = body.chunks().get(position.entry());
        Some(Form {
            levels,
            anchor: chunk.map_or(Anchor::End, |chunk| {
                self.anchor(chunk, position.instruction())
            }),
            bound: Bound::around(self.program, body),
        })
    }

    /// The form of the choice that the instruction at `address` raises, or `None` where no choice of the program is raised there.
    pub(crate) fn choice(&mut self, address: Address) -> Option<Form> {
        let (body, entry) = self.program.holder(address.chunk())?;
        let chunk = body.chunks().get(entry)?;
        let at = |instruction: u32| chunk.address(instruction) == address;
        let mut choices = choices_of(self.program, chunk)?.into_iter();
        let index = choices.position(|choice| at(choice.at))?;
        Some(Form {
            levels: self.levels(body, entry)?,
            anchor: Anchor::Choice(self.part(chunk.id(), PartKind::Choice, index)),
            bound: None,
        })
    }

    /// What the forms refer to.
    pub(crate) fn source(&self) -> Source {
        let listings = self.listed.iter().map(|listed| {
            let body = self.program.sequence(listed.body);
            let statements = body.map_or(&[][..], Sequence::chunks).iter();
            let statements = statements
                .filter(|chunk| listed.role.is_none_or(|role| role == Role::of(chunk)))
                .map(|chunk| chunk.fingerprint());
            let prints: Vec<_> = statements.collect();
            let windows = listed.stretches.iter().map(|stretch| Window {
                from: stretch.start,
                prints: prints.get(stretch.clone()).unwrap_or_default().to_vec(),
            });
            Listing {
                windows: windows.collect(),
                length: prints.len(),
            }
        });
        let parts = self.parts.iter();
        Source {
            listings: listings.collect(),
            parts: parts
                .map(|(chunk, kind)| PartList {
                    kind: *kind,
                    prints: prints_of(self.program, *chunk, *kind),
                })
                .collect(),
        }
    }

    /// The bodies that the statement at `entry` of `body` is in, the outermost first, where `entry` can be the end of `body`.
    pub(super) fn levels(&mut self, body: &Sequence, entry: usize) -> Option<Vec<Level>> {
        let mut levels = Vec::new();
        let (mut body, mut entry) = (body.id(), entry);
        loop {
            let held = self.program.sequence(body)?;
            let level = match held.place() {
                Place::Flow { symbol, .. } => {
                    let name = self.program.symbol_name(symbol)?;
                    let of = BodyOf::Flow(name.into());
                    self.level(held, None, entry, of)
                }
                Place::Declarations { .. } => {
                    let role = Role::of(held.chunks().get(entry)?);
                    let before = held.chunks().iter().take(entry);
                    let entry = before.filter(|chunk| Role::of(chunk) == role).count();
                    let of = BodyOf::Script(held.script().into(), role);
                    self.level(held, Some(role), entry, of)
                }
                Place::Block { owner, block, .. } => {
                    let (outer, at) = self.program.holder(owner)?;
                    let statement = outer.chunks().get(at)?;
                    let row = statement.blocks().get(block as usize)?;
                    let part = part_of(self.program, owner, block);
                    let head = part.map_or(Head::Index(block), |(kind, index)| {
                        Head::Part(self.part(owner, kind, index))
                    });
                    let looped = row.form.is_loop().then(|| statement.layout_hash());
                    let of = BodyOf::Block {
                        head,
                        looped,
                        scopes: Some(row.scopes as usize),
                    };
                    levels.push(self.level(held, None, entry, of));
                    (body, entry) = (outer.id(), at);
                    continue;
                }
            };
            levels.push(level);
            levels.reverse();
            return Some(levels);
        }
    }

    /// The level of the statement at `entry` among those of `body` that have the role `role`, or among all of them, which is listed from now on.
    fn level(&mut self, body: &Sequence, role: Option<Role>, entry: usize, of: BodyOf) -> Level {
        let statements = body.chunks().iter();
        let length = role.map_or(body.chunks().len(), |role| {
            statements.filter(|chunk| Role::of(chunk) == role).count()
        });
        let stretch = if length <= LISTED_WHOLE {
            0..length
        } else {
            let end = entry.saturating_add(LISTED_BESIDE).saturating_add(1);
            entry.saturating_sub(LISTED_BESIDE)..end.min(length)
        };
        let is_it = |listed: &Listed| listed.body == body.id() && listed.role == role;
        let listing = self.listed.iter().position(is_it).unwrap_or_else(|| {
            self.listed.push(Listed {
                body: body.id(),
                role,
                stretches: Vec::new(),
            });
            self.listed.len().saturating_sub(1)
        });
        if let Some(listed) = self.listed.get_mut(listing) {
            add(&mut listed.stretches, stretch);
        }
        Level { listing, entry, of }
    }

    /// The part at `index` among those of the kind `kind` of the statement `chunk`, whose list the forms refer to from now on.
    pub(super) fn part(&mut self, chunk: ChunkId, kind: PartKind, index: usize) -> PartRef {
        let listed = self.parts.iter().position(|held| *held == (chunk, kind));
        let list = listed.unwrap_or_else(|| {
            self.parts.push((chunk, kind));
            self.parts.len().saturating_sub(1)
        });
        PartRef { list, kind, index }
    }

    /// Where the instruction `instruction` of the statement `chunk` stands in the statement.
    fn anchor(&mut self, chunk: &Chunk, instruction: u32) -> Anchor {
        if instruction == 0 {
            return Anchor::Start;
        }
        if instruction as usize >= chunk.code().len() {
            return Anchor::Done;
        }
        for (block, row) in (0..).zip(chunk.blocks()) {
            let resumes = row.resume == instruction;
            if !resumes && row.break_to != Some(instruction) {
                continue;
            }
            if let Some((kind, index)) = part_of(self.program, chunk.id(), block) {
                let part = self.part(chunk.id(), kind, index);
                return if resumes {
                    Anchor::After(part)
                } else {
                    Anchor::Break(part)
                };
            }
        }
        let choices = choices_of(self.program, chunk).unwrap_or_default();
        let choice = choices.iter().position(|choice| choice.to == instruction);
        if let Some(index) = choice {
            return Anchor::Choice(self.part(chunk.id(), PartKind::Choice, index));
        }
        Anchor::Inside(Offset::of(chunk, instruction), chunk.layout_hash())
    }
}

/// The part of the statement `chunk` that the body of its block `block` belongs to, by its kind and its place among those of that kind.
fn part_of(program: &Program, chunk: ChunkId, block: u32) -> Option<(PartKind, usize)> {
    let parts = program.chunk_parts(chunk)?;
    PartKind::ALL.into_iter().find_map(|kind| {
        let mut parts = kind.of(parts).iter();
        let index = parts.position(|part| part.block() == Some(block))?;
        Some((kind, index))
    })
}

/// Adds `stretch` to `stretches`, which are in order, as one stretch with each that it touches.
fn add(stretches: &mut Vec<Range<usize>>, mut stretch: Range<usize>) {
    stretches.retain(|held| {
        let touches = held.start <= stretch.end && stretch.start <= held.end;
        if touches {
            stretch.start = stretch.start.min(held.start);
            stretch.end = stretch.end.max(held.end);
        }
        !touches
    });
    let place = stretches.partition_point(|held| held.start < stretch.start);
    stretches.insert(place, stretch);
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::add;

    #[test]
    fn stretches_that_touch_are_listed_as_one() {
        let mut stretches = Vec::new();
        for stretch in [10..20, 40..50, 0..5] {
            add(&mut stretches, stretch);
        }
        assert_eq!(stretches, [0..5, 10..20, 40..50]);

        add(&mut stretches, 20..30);
        assert_eq!(stretches, [0..5, 10..30, 40..50]);
        add(&mut stretches, 4..45);
        assert_eq!(stretches.len(), 1);
        assert_eq!(stretches[0], 0..50);
    }
}
