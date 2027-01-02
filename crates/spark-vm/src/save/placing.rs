//! Finding the place that a saved form means in the program a save was written for.
//!
//! In that program every body lists the statements that the form's listing does, so the statement stands at the place the form gives, and a [`Finder`] only has to hold the one to the other. A form is found where each body on its way reads as it did, each loop and each statement that it stands inside of is laid out as it was, and the flows around it bind the same parameters. Any other form has no place here: what an edit does to a place is the concern of I-3048.

use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use spark_program::{Address, Chunk, ChunkId, Place, Program, Sequence, SequenceId, SymbolId};

use super::form::print_in;
use super::json::Json;
use crate::vm::{
    Anchor, BodyOf, Bound, ChoiceCode, Form, Head, Level, Listing, PartRef, Position, Role, Source,
    SymbolForm, Window, choices_of, prints_of,
};

/// Finds the places that the forms of one save mean in one program.
pub(super) struct Finder<'save> {
    program: &'save Program,
    source: &'save Source,
    flows: BTreeMap<&'save [u8], SequenceId>,
    scripts: BTreeMap<&'save [u8], SequenceId>,
    /// Every symbol of the program, by its name.
    symbols: BTreeMap<&'save [u8], SymbolId>,
    /// Whether each body that was held to a listing reads as it says.
    held: BTreeMap<(usize, SequenceId, bool), bool>,
    /// Whether the parts of each statement that was held to a list are those it lists.
    listed: BTreeMap<(usize, ChunkId), bool>,
    /// The instructions that raise the choices of each statement that was asked for one.
    choices: BTreeMap<ChunkId, Vec<ChoiceCode>>,
}

impl<'save> Finder<'save> {
    pub(super) fn new(program: &'save Program, source: &'save Source) -> Self {
        let flows = program.flows().iter().filter_map(|flow| {
            let Place::Flow { symbol, .. } = program.sequence(*flow)?.place() else {
                return None;
            };
            Some((program.symbol_name(symbol)?, *flow))
        });
        let scripts = program.declarations();
        let symbols = u32::try_from(program.symbol_count()).unwrap_or(u32::MAX);
        let symbols = (0..symbols).filter_map(|number| {
            let symbol = program.symbol(number)?;
            Some((program.symbol_name(symbol)?, symbol))
        });
        Self {
            program,
            source,
            flows: flows.collect(),
            scripts: scripts.map(|body| (body.script(), body.id())).collect(),
            symbols: symbols.collect(),
            held: BTreeMap::new(),
            listed: BTreeMap::new(),
            choices: BTreeMap::new(),
        }
    }

    /// The place that `form` means.
    pub(super) fn position(&mut self, form: &Form) -> Option<Position> {
        let (body, entry) = self.statement(&form.levels)?;
        if form.bound.is_some() && Bound::around(self.program, body) != form.bound {
            return None;
        }
        let Some(chunk) = body.chunks().get(entry) else {
            let is_end = form.anchor == Anchor::End;
            return is_end.then(|| Position::new(body.id(), entry, 0));
        };
        let instruction = match form.anchor {
            Anchor::Start => 0,
            Anchor::End => return None,
            Anchor::Done => u32::try_from(chunk.code().len()).ok()?,
            Anchor::After(part) => {
                let block = self.block_of(chunk, part)?;
                chunk.blocks().get(block as usize)?.resume
            }
            Anchor::Break(part) => {
                let block = self.block_of(chunk, part)?;
                chunk.blocks().get(block as usize)?.break_to?
            }
            Anchor::Choice(part) => self.choice_code(chunk, part)?.to,
            Anchor::Inside(offset, layout) => {
                let instruction = offset.instruction(chunk)?;
                (chunk.layout_hash() == layout).then_some(instruction)?
            }
        };
        let is_in_code = instruction as usize <= chunk.code().len();
        is_in_code.then(|| Position::new(body.id(), entry, instruction))
    }

    /// Where the choice that `form` means goes on, and the instruction that raises it.
    pub(super) fn choice(&mut self, form: &Form) -> Option<(Position, Address)> {
        let Anchor::Choice(part) = form.anchor else {
            return None;
        };
        let target = self.position(form)?;
        let body = self.program.sequence(target.sequence())?;
        let chunk = body.chunks().get(target.entry())?;
        let raises = self.choice_code(chunk, part)?.at;
        Some((target, chunk.address(raises)))
    }

    /// The symbol named `name`, whether or not the program defines it.
    pub(super) fn named(&self, name: &[u8]) -> Option<SymbolId> {
        self.symbols.get(name).copied()
    }

    /// The symbol that `form` means, which the program defines.
    pub(super) fn symbol(&mut self, form: &SymbolForm) -> Option<SymbolId> {
        match form {
            SymbolForm::Named(name) => self.named(name).filter(|symbol| {
                let definition = self.program.definition(*symbol);
                definition.is_some_and(|definition| definition.kind.is_some())
            }),
            SymbolForm::Part { levels, part } => {
                let (body, entry) = self.statement(levels)?;
                let chunk = body.chunks().get(entry)?;
                let parts = self.program.chunk_parts(chunk.id())?;
                let held = part.kind.of(parts).get(part.index)?;
                self.is_listed(chunk, *part).then(|| held.symbol())?
            }
        }
    }

    /// The body of the flow named `name`.
    pub(super) fn flow(&self, name: &[u8]) -> Option<SequenceId> {
        self.flows.get(name).copied()
    }

    /// The instruction that `form`, a compact form of an address, means.
    pub(super) fn address(&self, form: Json<'_>) -> Option<Address> {
        let mut body = match form.member("f") {
            Some(flow) => self.flows.get(flow.text()?),
            None => self.scripts.get(form.member("d")?.text()?),
        }
        .copied();
        let mut chunk: Option<&Chunk> = None;
        for level in form.member("l")?.items() {
            let mut level = level.items();
            let (block, entry) = (level.next()?.whole()?, level.next()?.index()?);
            if chunk.is_none() && block != -1 {
                return None;
            }
            if let Some(owner) = chunk {
                let block = owner.blocks().get(usize::try_from(block).ok()?)?;
                body = Some(block.body);
            }
            let chunks = self.program.sequence(body?)?.chunks();
            chunk = Some(chunks.get(entry)?);
        }
        let print = print_in(form.member("p")?.text()?)?;
        let chunk = chunk.filter(|chunk| chunk.fingerprint() == print)?;
        let offset = u32::try_from(form.member("o")?.whole()?).ok()?;
        let is_instruction = offset % 2 == 0 && ((offset / 2) as usize) < chunk.code().len();
        is_instruction.then(|| Address::new(chunk.id(), offset))
    }

    /// The body that the last of `levels` is, and the place in it that the level gives, which can be the body's end.
    fn statement(&mut self, levels: &[Level]) -> Option<(&'save Sequence, usize)> {
        let mut found: Option<(&'save Sequence, usize)> = None;
        for level in levels {
            let (body, role) = match &level.of {
                BodyOf::Flow(name) => (self.flows.get(&**name).copied()?, None),
                BodyOf::Script(script, role) => {
                    (self.scripts.get(&**script).copied()?, Some(*role))
                }
                BodyOf::Block { head, looped } => {
                    let (outer, entry) = found?;
                    let owner = outer.chunks().get(entry)?;
                    if looped.is_some_and(|layout| layout != owner.layout_hash()) {
                        return None;
                    }
                    let block = match head {
                        Head::Part(part) => self.block_of(owner, *part)?,
                        Head::Index(block) => *block,
                    };
                    (owner.blocks().get(block as usize)?.body, None)
                }
            };
            let body = self.program.sequence(body)?;
            if !self.reads_as(level.listing, body, role) {
                return None;
            }
            if !self.is_covered(level) {
                return None;
            }
            let entry = match role {
                Some(role) => {
                    let of_role = body.chunks().iter().enumerate();
                    let mut of_role = of_role.filter(|(_, chunk)| Role::of(chunk) == role);
                    of_role.nth(level.entry)?.0
                }
                None => Some(level.entry).filter(|entry| *entry <= body.chunks().len())?,
            };
            found = Some((body, entry));
        }
        found
    }

    /// Whether the statements of `body`, or those of them that have the role `role`, are the ones that the listing `listing` lists.
    fn reads_as(&mut self, listing: usize, body: &Sequence, role: Option<Role>) -> bool {
        let key = (listing, body.id(), role == Some(Role::Writes));
        if let Some(held) = self.held.get(&key) {
            return *held;
        }
        let listed = self.source.listings.get(listing);
        let holds = listed.is_some_and(|listed| is_listing_of(listed, body, role));
        self.held.insert(key, holds);
        holds
    }

    /// Whether the listing of `level` lists the statement that the level stands at, or the level stands at the end of its body.
    fn is_covered(&self, level: &Level) -> bool {
        let listing = self.source.listings.get(level.listing);
        listing.is_some_and(|listing| {
            let covers = |window: &Window| {
                let end = window.from.saturating_add(window.prints.len());
                (window.from..end).contains(&level.entry)
            };
            level.entry == listing.length || listing.windows.iter().any(covers)
        })
    }

    /// Whether the parts of the statement `chunk` are those of the list that `part` stands in.
    fn is_listed(&mut self, chunk: &Chunk, part: PartRef) -> bool {
        let key = (part.list, chunk.id());
        let held = self.listed.get(&key).copied();
        let list = self.source.parts.get(part.list);
        let is_listed = held.unwrap_or_else(|| {
            let now = list.map(|list| prints_of(self.program, chunk.id(), list.kind));
            now.is_some_and(|now| list.is_some_and(|list| list.prints == now))
        });
        self.listed.insert(key, is_listed);
        is_listed && list.is_some_and(|list| list.kind == part.kind)
    }

    /// The instructions of the statement `chunk` that raise the choice of `part`.
    fn choice_code(&mut self, chunk: &Chunk, part: PartRef) -> Option<ChoiceCode> {
        if !self.is_listed(chunk, part) {
            return None;
        }
        let program = self.program;
        let choices = self.choices.entry(chunk.id());
        let choices = choices.or_insert_with(|| choices_of(program, chunk).unwrap_or_default());
        choices.get(part.index).copied()
    }

    /// The block of the statement `chunk` whose body belongs to `part`.
    fn block_of(&mut self, chunk: &Chunk, part: PartRef) -> Option<u32> {
        let parts = self.program.chunk_parts(chunk.id())?;
        let held = part.kind.of(parts).get(part.index)?;
        self.is_listed(chunk, part).then(|| held.block())?
    }
}

fn is_listing_of(listing: &Listing, body: &Sequence, role: Option<Role>) -> bool {
    let statements = body.chunks().iter();
    let statements = statements.filter(|chunk| role.is_none_or(|role| role == Role::of(chunk)));
    let prints: Vec<_> = statements.map(|chunk| chunk.fingerprint()).collect();
    let mut windows = listing.windows.iter();
    listing.length == prints.len()
        && windows.all(|window| {
            let end = window.from.saturating_add(window.prints.len());
            prints.get(window.from..end) == Some(&*window.prints)
        })
}
