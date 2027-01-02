//! Finding where a story that a save holds goes on in the program that loads it.
//!
//! [`place_beat`] finds a place for every frame of every thread that one beat of a save holds, by the first five steps of section 8 of `docs/engine/binary-program.md`, and says what a player or an author is told of it. It reads the places alone and makes nothing of what the beat holds. The steps themselves are those by which a story goes back to a snapshot of another version of its program: [`Placer`] finds the positions, and [`steps`] what becomes of a frame, which a [`Saved`] call stack answers for.
//!
//! What a save does not say, as the code of a statement that is another now, is left open, and the answer says that it is.

use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{Address, Program, SymbolId};

use super::form::{binding_text, read_form, read_symbol};
use super::json::{Json, Writer};
use super::{add, gathered, items_of};
use crate::heap::NoMemory;
use crate::snapshot::Placement;
use crate::vm::{
    Anchor, Begun, Block, BodyOf, Came, FlowWas, Form, Head, LOOP_VARIABLE, LoopVariables,
    PartKind, PartRef, Passed, Placed, Placer, Position, Stack, Stand, Step, Surroundings,
    Translation, Walk, Why, flow_symbol, opened_at, raising, steps,
};

/// Where a beat of a save stands in the program.
pub(super) struct BeatPlace {
    /// Where each of its frames goes on.
    pub(super) translation: Translation,
    /// What there is to tell of that, in the order it came up.
    pub(super) warnings: Vec<String>,
}

/// Where the beat `beat` stands, or `None` where the program has no place for one of its positions. A choice that it has no place for is not offered, and the beat has its place without it.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the beat's frames.
pub(super) fn place_beat(
    placer: &mut Placer<'_>,
    beat: Json<'_>,
) -> Result<Option<BeatPlace>, NoMemory> {
    let program = placer.program();
    let mut warnings = Vec::new();
    let Some(running) = walk(placer, (beat, "position"), &mut warnings)? else {
        return Ok(None);
    };
    warnings.extend(restarted(program, &running, Held::ByAThread));
    let mut waiting = Vec::new();
    for thread in items_of(beat, "threads") {
        let walk = walk(placer, (thread, "position"), &mut warnings)?;
        let Some(walk) = walk.filter(|walk| walk.position().is_some()) else {
            return Ok(None);
        };
        warnings.extend(restarted(program, &walk, Held::ByAThread));
        add(&mut waiting, walk)?;
    }
    let mut choices = Vec::new();
    let mut lost = Vec::new();
    for choice in items_of(beat, "choices") {
        let walk = walk(placer, (choice, "target"), &mut warnings)?;
        warnings.extend(
            walk.as_ref()
                .and_then(|walk| restarted(program, walk, Held::ByAChoice)),
        );
        let walk = walk.filter(Walk::goes_on_there);
        let offered = walk.and_then(|walk| Some((raising(program, walk.position()?)?, walk)));
        if offered.is_none() {
            add(&mut lost, choice_lost(choice)?)?;
        }
        add(&mut choices, offered)?;
    }
    warnings.append(&mut lost);
    Ok(Some(BeatPlace {
        translation: Translation {
            running,
            waiting,
            choices,
        },
        warnings,
    }))
}

/// Where the frames of the call stack that `holder` holds go on, whose newest stands at the form that the member `top` gives. `None` for a call stack without frames, and where the program has no place for one of them.
fn walk(
    placer: &mut Placer<'_>,
    (holder, top): (Json<'_>, &str),
    warnings: &mut Vec<String>,
) -> Result<Option<Walk>, NoMemory> {
    let frames = gathered(items_of(holder, "frames"))?;
    if frames.is_empty() {
        return Ok(None);
    }
    let returns = frames.iter().skip(1).map(|frame| frame.member("returnTo"));
    let positions = returns.chain([holder.member(top)]);
    let positions = gathered(positions.map(|form| match form {
        Some(form) if !form.is_null() => read_form(form).map(Some),
        Some(_) | None => Some(None),
    }))?;
    for form in positions.iter().flatten().flatten() {
        placer.statements(&form.levels);
    }
    let program = placer.program();
    let mut stack = Saved {
        placer,
        program,
        frames,
        positions,
        warnings,
    };
    let walk = steps(program, &mut stack, Placement::Translated);
    stack.tell_of_passed();
    Ok(walk)
}

/// A call stack of a save.
struct Saved<'walk, 'save, 'program> {
    placer: &'walk mut Placer<'program>,
    program: &'program Program,
    frames: Vec<Json<'save>>,
    /// Where each frame goes on, or nothing for one that goes on nowhere. `None` for a form that is none.
    positions: Vec<Option<Option<Form>>>,
    warnings: &'walk mut Vec<String>,
}

impl Saved<'_, '_, '_> {
    /// Tells of the statements that a position stands after now.
    fn tell_of_passed(&mut self) {
        let passed = self.placer.take_passed().into_iter();
        let passed = passed.map(|passed| passed_by(self.program, passed));
        self.warnings.extend(passed);
    }

    /// The scene and the branch that gave a frame at `form` a scope each, with the names that their entries bound, as far as the form gives them.
    fn flows(placer: &mut Placer<'_>, form: &Form) -> Vec<FlowWas> {
        let Some(BodyOf::Flow(own)) = form.levels.first().map(|level| &level.of) else {
            return Vec::new();
        };
        let bound = form.bound.as_ref();
        let dot = own.iter().rposition(|byte| *byte == b'.');
        let scene = dot.and_then(|dot| own.get(..dot));
        let scene = match bound {
            Some(bound) => bound.scene.as_ref().map(|names| (scene, Some(names))),
            None if placer.has_no_scope(own) => return Vec::new(),
            None => scene.map(|scene| (Some(scene), None)),
        };
        let own = (Some(&**own), bound.map(|bound| &bound.own));
        let flows = scene.into_iter().chain([own]);
        let flows = flows.map(|(name, names)| FlowWas {
            now: name.and_then(|name| placer.symbol_named(name)),
            bound: names.cloned().unwrap_or_default(),
        });
        flows.collect()
    }

    /// The blocks that gave a frame at `form` scopes, each with how many it opened as far as that is known, and whether they begin at the body of a function that is written in a statement.
    fn blocks(placer: &mut Placer<'_>, form: &Form) -> (bool, Vec<(Block, Opened)>) {
        let found = placer.statements(&form.levels);
        let source = placer.source();
        let owners = form.levels.iter().zip(found);
        let mut in_function = false;
        let mut blocks = Vec::new();
        for (level, (owner, found)) in form.levels.iter().skip(1).zip(owners) {
            let BodyOf::Block {
                head,
                looped,
                scopes,
            } = level.of
            else {
                continue;
            };
            let listing = source.listings.get(owner.listing);
            let print = listing.and_then(|listing| listing.print(owner.entry));
            let now = found.and_then(|found| placer.block_at(found, head));
            let same = now.filter(|(_, now)| Some(*now) == print);
            let is_it = same.is_some_and(|(row, _)| row.form.is_function());
            if is_it || is_of_function(&level.of) {
                in_function = true;
                blocks.clear();
            }
            let block = Block {
                is_loop: looped.is_some(),
                source: print.unwrap_or_default(),
                layout: looped,
                scopes: None,
                variables: LoopVariables::new(),
            };
            let opened = Opened {
                was: scopes.or_else(|| same.map(|(row, _)| row.scopes as usize)),
                now: now.map(|(row, _)| row.scopes as usize),
            };
            blocks.push((block, opened));
        }
        (in_function, blocks)
    }
}

/// Whether `of` is the body of a function that is written in a statement.
const fn is_of_function(of: &BodyOf) -> bool {
    matches!(
        of,
        BodyOf::Block {
            head: Head::Part(PartRef {
                kind: PartKind::Function,
                ..
            }),
            ..
        }
    )
}

/// The names of the variables that each scope of `frame` holds, as a program declares them.
fn scopes_of<'save>(frame: Option<&Json<'save>>) -> Vec<Vec<&'save [u8]>> {
    let scopes = frame
        .into_iter()
        .flat_map(|frame| items_of(*frame, "temps"));
    let names = scopes.map(|scope| scope.members().map(|(name, _)| name).collect());
    names.collect()
}

/// How many scopes a block of a save's frame opened.
#[derive(Clone, Copy, Debug)]
struct Opened {
    /// How many it opened, where the save says it, or its statement reads the same now.
    was: Option<usize>,
    /// How many the block opens that stands at its place now.
    now: Option<usize>,
}

/// How many scopes each of `blocks` opened, where `room` is how many they opened together, as far as the statement that the frame stands in says how many of the frame's are its own.
///
/// Where the save says it of each block, that is how many. Otherwise each opened as many as it does now, where that comes to as many as there is room for. Where it does not, a block that is alone in having nothing else known of it opened what the others leave. `None` where that says it of none.
fn scopes_opened(blocks: &[Opened], room: Option<usize>) -> Option<Vec<usize>> {
    let was: Option<Vec<usize>> = blocks.iter().map(|block| block.was).collect();
    if was.is_some() {
        return was;
    }
    let sum = |counts: &[usize]| counts.iter().copied().fold(0, usize::saturating_add);
    let now: Option<Vec<usize>> = blocks.iter().map(|block| block.was.or(block.now)).collect();
    if let Some(now) = now.filter(|now| room.is_none_or(|room| room == sum(now))) {
        return Some(now);
    }
    let mut counts: Vec<usize> = blocks.iter().map(|block| block.was.unwrap_or(0)).collect();
    let theirs = sum(&counts);
    let mut open = blocks.iter().zip(&mut counts);
    let (_, alone) = open.find(|(block, _)| block.was.is_none())?;
    if open.any(|(block, _)| block.was.is_none()) {
        return None;
    }
    *alone = room?.checked_sub(theirs)?;
    Some(counts)
}

/// The names among `scopes` of variables that a loop runs by.
fn loop_variables(scopes: &[Vec<&[u8]>]) -> LoopVariables {
    let names = scopes.iter().flatten();
    let names = names.filter(|name| name.starts_with(LOOP_VARIABLE));
    names.map(|name| (*name).into()).collect()
}

impl Stack for Saved<'_, '_, '_> {
    fn depth(&self) -> usize {
        self.frames.len()
    }

    fn is_dropped(&mut self, frame: usize) -> bool {
        let Some(frame_was) = self.frames.get(frame).copied() else {
            return false;
        };
        let Some(form) = frame_was.member("fn") else {
            return false;
        };
        let why = match self.symbol(frame) {
            None => "the program no longer has it",
            Some(symbol) => {
                let bound = frame_was.member("bound").and_then(Json::text);
                let now = binding_text(self.program, symbol);
                if bound.is_none_or(|bound| now.is_some_and(|now| now.as_bytes() == bound)) {
                    return false;
                }
                "it binds its parameters in other code"
            }
        };
        let name = form.member("n").and_then(Json::text);
        let name = name.map_or_else(
            || "an anonymous function".into(),
            |name| alloc::format!("'{}'", String::from_utf8_lossy(name)),
        );
        self.warnings.push(alloc::format!(
            "The frame of {name} is dropped, since {why}; its caller resumes after the statement that called it."
        ));
        true
    }

    fn place(&mut self, frame: usize) -> Stand {
        let entered = self.symbol(frame);
        match self.positions.get(frame) {
            Some(Some(Some(form))) => {
                let placed = self.placer.position(form, entered);
                placed.map_or(Stand::Lost, Stand::At)
            }
            Some(Some(None)) => Stand::Nowhere,
            Some(None) | None => Stand::Lost,
        }
    }

    fn leaves_loop(&mut self, statement: Position) {
        self.tell_of_passed();
        let why = Why::LoopDiffers;
        let passed = Passed { statement, why };
        self.warnings.push(passed_by(self.program, passed));
    }

    fn surroundings(&mut self, frame: usize, placed: Placed) -> Surroundings {
        let scopes = scopes_of(self.frames.get(frame));
        let Some(Some(Some(form))) = self.positions.get(frame) else {
            return Surroundings::default();
        };
        let kind = self
            .frames
            .get(frame)
            .and_then(|frame| frame.member("type"));
        let is_function = kind.and_then(Json::whole) == Some(1);
        let (in_function, around) = Self::blocks(self.placer, form);
        let flows = if in_function || (form.bound.is_none() && is_function) {
            Vec::new()
        } else {
            Self::flows(self.placer, form)
        };
        let (mut blocks, counts): (Vec<Block>, Vec<Opened>) = around.into_iter().unzip();
        let mut left = scopes
            .get(flows.len().saturating_add(1)..)
            .unwrap_or_default();
        let opened = placed.there().map(|at| opened_at(self.program, at));
        let room = opened.and_then(|opened| left.len().checked_sub(opened));
        let counts = scopes_opened(&counts, room);
        for (number, block) in blocks.iter_mut().enumerate() {
            let count = counts.as_ref().and_then(|counts| counts.get(number));
            block.scopes = count.copied();
            let split = count.and_then(|count| left.split_at_checked(*count));
            let (own, inner) = split.unwrap_or((left, left));
            left = inner;
            block.variables = loop_variables(own);
        }
        Surroundings {
            flows,
            blocks,
            opened: None,
            variables: loop_variables(left),
        }
    }

    fn holds(&self, frame: usize, scope: usize, written: &[u8]) -> bool {
        let scopes = scopes_of(self.frames.get(frame));
        let scope = scopes.get(scope);
        scope.is_some_and(|names| names.contains(&written))
    }

    fn symbol(&mut self, frame: usize) -> Option<SymbolId> {
        let form = self.frames.get(frame)?.member("fn").and_then(read_symbol)?;
        self.placer.symbol(&form)
    }

    fn called_at(&self, frame: usize, return_to: Option<Position>) -> Option<Address> {
        let return_to = return_to?;
        let chunks = self.program.sequence(return_to.sequence())?.chunks();
        let chunk = chunks.get(return_to.entry())?;
        let call = return_to.instruction().checked_sub(1)?;
        let beneath = self.positions.get(frame.checked_sub(1)?)?.as_ref()?;
        let beneath = beneath.as_ref()?;
        let level = beneath.levels.last()?;
        let listing = self.placer.source().listings.get(level.listing)?;
        let is_as_it_was = matches!(beneath.anchor, Anchor::Inside(..))
            || listing.print(level.entry) == Some(chunk.fingerprint());
        is_as_it_was.then(|| chunk.address(call))
    }

    fn begun(&self, _frame: usize, step: Option<&Step>) -> Option<Begun> {
        let step = step.filter(|step| matches!(step.came, Came::There))?;
        Some(Begun::at(self.program, step.position?))
    }
}

/// What holds a call stack.
#[derive(Clone, Copy)]
enum Held {
    ByAThread,
    ByAChoice,
}

/// What there is to tell of a flow that the newest frame of `walk` begins again.
fn restarted(program: &Program, walk: &Walk, held: Held) -> Option<String> {
    let Came::Restarted { flow, .. } = &walk.steps.last()?.came else {
        return None;
    };
    let flow = String::from_utf8_lossy(program.symbol_name(*flow)?);
    Some(match held {
        Held::ByAThread => alloc::format!(
            "The save inside '{flow}' resumes at its start, since its parameters changed; each parameter takes the saved argument of the same name, or nil."
        ),
        Held::ByAChoice => alloc::format!(
            "A choice raised in '{flow}' is dropped, since the flow's parameters changed."
        ),
    })
}

/// What there is to tell of `choice`, which is no longer offered.
fn choice_lost(choice: Json<'_>) -> Result<String, NoMemory> {
    let text = choice.member("text").and_then(Json::text);
    let mut quoted = Writer::default();
    quoted.string(text.unwrap_or_default())?;
    let quoted = String::from_utf8_lossy(quoted.text());
    Ok(alloc::format!(
        "A choice waiting at the saved beat ({quoted}) cannot be placed, and was dropped."
    ))
}

/// What there is to tell of a position that stands after the statement `passed`, which it was inside of.
pub(super) fn passed_by(program: &Program, passed: Passed) -> String {
    let Passed { statement, why } = passed;
    let sequence = statement.sequence();
    let flow = flow_symbol(program, sequence).and_then(|flow| program.symbol_name(flow));
    let place = match flow {
        Some(flow) => alloc::format!("'{}'", String::from_utf8_lossy(flow)),
        None => {
            let script = program.sequence(sequence).map(|body| body.script());
            String::from_utf8_lossy(script.unwrap_or_default()).into_owned()
        }
    };
    let why = match why {
        Why::CodeDiffers => "a frame inside it resumes after it, since its code differs",
        Why::BodyGone => "a body it resumed after is gone, so the frame resumes after it",
        Why::LoopDiffers => {
            "a frame inside the loop resumes after it, since the loop's code differs"
        }
    };
    alloc::format!("In {place}, at statement {}: {why}.", statement.entry())
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Opened, scopes_opened};

    #[test]
    fn a_block_of_which_a_save_says_nothing_opened_what_the_others_leave() {
        let said = |count| Opened {
            was: Some(count),
            now: None,
        };
        let edited = |count| Opened {
            was: None,
            now: Some(count),
        };
        let gone = Opened {
            was: None,
            now: None,
        };
        for (blocks, room, counts) in [
            (&[][..], Some(0), Some(&[][..])),
            (&[said(1), edited(2)], Some(3), Some(&[1, 2])),
            (&[said(1), edited(2)], None, Some(&[1, 2])),
            (&[said(1), edited(2)], Some(2), Some(&[1, 1])),
            (&[gone, said(2)], Some(3), Some(&[1, 2])),
            (&[gone, gone, said(2)], Some(4), None),
            (&[gone, said(2), gone], Some(4), None),
            (&[gone, edited(2)], Some(3), None),
            (&[gone, said(2)], Some(1), None),
            (&[gone, said(2)], None, None),
            (&[said(1), said(2)], Some(4), Some(&[1, 2])),
        ] {
            let found = scopes_opened(blocks, room);
            assert_eq!(found, counts.map(Vec::from), "{blocks:?} {room:?}");
        }
    }
}
