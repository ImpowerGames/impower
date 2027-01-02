//! What was around the place a frame stood at, and which of it is around the one it goes on at.
//!
//! A frame holds the variables of the scene, the branch and the blocks that it is inside of, each in scopes of its own. [`Surroundings`] says what those were, by nothing but what a save says of them as well, so a frame of a snapshot and one of a save are taken to another program by one set of rules. [`same_as`] says which block now is which of those before. It decides both whether a frame goes on in a loop and which variables each block has there, so that no loop runs without the variables it was given.

use alloc::boxed::Box;
use alloc::collections::BTreeSet;
use alloc::vec;
use alloc::vec::Vec;
use core::iter::repeat_n;
use core::mem;

use spark_program::{Chunk, Instruction, Program, Sequence, SequenceId, SymbolId};

use crate::vm::flow::Position;
use crate::vm::frame::{BlockEntry, LocalSlot};
use crate::vm::land::{blocks_around, row_of, scopes_in, scopes_of_flows};
use crate::vm::placement::Print;

/// What the compiler begins the name of a variable with that a `for` loop declares once, where it begins, and reads at each pass.
pub(crate) const LOOP_VARIABLE: &[u8] = b"__for";

/// The blocks that a place is inside of, and the scene and the branch it is in, the scene first.
pub(super) type Inside<'place> = (&'place [BlockEntry], &'place [SymbolId]);

/// The names of variables that loops run by.
pub(crate) type LoopVariables = BTreeSet<Box<[u8]>>;

/// A scene or a branch that a frame was in, which gave it a scope.
#[derive(Clone, Debug)]
pub(crate) struct FlowWas {
    /// What it is in the program now, or `None` where the program has it no longer.
    pub(crate) now: Option<SymbolId>,
    /// The names of the parameters that it bound where it was entered, in the order its header writes them.
    pub(crate) bound: Vec<Box<[u8]>>,
}

/// One of the blocks around a place, by what tells it from another.
#[derive(Clone, Debug)]
pub(crate) struct Block {
    pub(crate) is_loop: bool,
    /// The source of its statement.
    pub(crate) source: Print,
    /// The code of its statement, which statements that read otherwise can have in common, as `for i = 1, 3` and `for i = 1, 3, 1` do. `None` where it is not known.
    pub(crate) layout: Option<Print>,
    /// How many scopes its statement has open around its body, or `None` where that is not known.
    pub(crate) scopes: Option<usize>,
    /// The variables that a loop runs by.
    pub(crate) variables: LoopVariables,
}

/// What a frame was inside of.
#[derive(Clone, Debug, Default)]
pub(crate) struct Surroundings {
    /// Its scene and its branch, the scene first.
    pub(crate) flows: Vec<FlowWas>,
    /// The blocks, the outermost first.
    pub(crate) blocks: Vec<Block>,
    /// How many scopes the statement it stood in had opened itself, or `None` where that is what is left of the frame's.
    pub(crate) opened: Option<usize>,
    /// The variables that statement ran by as a loop.
    pub(crate) variables: LoopVariables,
}

impl Surroundings {
    /// What is around `position` in `program`, whose scene and branch are in the other program what `flow` says.
    pub(crate) fn of(
        program: &Program,
        position: Position,
        flow: impl Fn(SymbolId) -> Option<SymbolId>,
    ) -> Self {
        let sequence = position.sequence();
        let chunk = program.sequence(sequence).map(Sequence::chunks);
        let chunk = chunk.and_then(|chunks| chunks.get(position.entry()));
        let flows = flows_around(program, sequence).into_iter().map(|symbol| {
            let bound = super::stack::parameters_of(program, symbol).into_iter();
            FlowWas {
                now: flow(symbol),
                bound: bound.map(|parameter| parameter.name).collect(),
            }
        });
        let opened = chunk.map_or(0, |chunk| {
            crate::vm::land::opened_before(chunk, position.instruction())
        });
        Self {
            flows: flows.collect(),
            blocks: blocks_of(program, sequence),
            opened: Some(opened),
            variables: chunk.map_or_else(LoopVariables::new, |chunk| {
                loop_variables(program, chunk, position.instruction())
            }),
        }
    }

    /// The start of the outermost loop around `position`, a place of `program`, that cannot go on with what a frame holds that stood here, or `None` where every one can. A loop goes on with the variables of the loop that it was, which are in the scopes that [`Surroundings::rearrange`] gives it, and one that runs by none needs none.
    pub(super) fn loop_left(&self, program: &Program, position: Position) -> Option<Position> {
        let entered = blocks_around(program, position.sequence());
        let blocks = blocks_of(program, position.sequence());
        let same = same_as(&blocks, &self.blocks);
        let mut around = entered.iter().zip(&blocks).zip(same);
        let ((left, _), _) = around.find(|((_, block), was)| {
            let was = was.and_then(|was| self.blocks.get(was));
            let goes_on = was.is_some_and(|was| {
                let has_variables =
                    was.layout == block.layout || block.variables.is_subset(&was.variables);
                has_variables && was.scopes.is_none_or(|scopes| Some(scopes) == block.scopes)
            });
            block.is_loop && !block.variables.is_empty() && !goes_on
        })?;
        Some(Position::new(left.sequence, left.entry, 0))
    }

    /// How many of `count` scopes, which are those of a frame that stood here past its own and those of its flows, each block opened, where that is known and leaves as many as the statement that the frame stood in had opened.
    fn counts(&self, count: usize) -> Option<Vec<usize>> {
        let counts = self.blocks.iter().map(|block| block.scopes);
        let counts = counts.collect::<Option<Vec<usize>>>()?;
        let of_blocks = counts.iter().copied().fold(0, usize::saturating_add);
        let opened = count.checked_sub(of_blocks)?;
        let is_all = self.opened.is_none_or(|was| was == opened);
        is_all.then_some(counts)
    }

    /// Makes `scopes`, those of a frame that stood here, the frame's own and those of the scene and the branch `flows` alone. The scope of a flow stays with that flow, or with the one that has the place now where its own is not around it. The answer is the scopes past those of the flows.
    pub(super) fn rearrange_flows(
        &self,
        scopes: &mut Vec<Vec<LocalSlot>>,
        flows: &[SymbolId],
    ) -> Vec<Vec<LocalSlot>> {
        let mut held = mem::take(scopes).into_iter();
        scopes.extend(held.next());
        let mut of_flows: Vec<(Option<SymbolId>, Vec<LocalSlot>)> = self
            .flows
            .iter()
            .map(|flow| flow.now)
            .zip(held.by_ref())
            .collect();
        let mut own: Vec<Option<Vec<LocalSlot>>> = Vec::new();
        for flow in flows {
            let same = of_flows.iter().position(|(held, _)| *held == Some(*flow));
            own.push(same.map(|same| of_flows.remove(same).1));
        }
        for own in own.iter_mut().rev().filter(|own| own.is_none()) {
            *own = of_flows.pop().map(|(_, locals)| locals);
        }
        scopes.extend(own.into_iter().map(Option::unwrap_or_default));
        held.collect()
    }

    /// Makes `scopes`, those of a frame that stood here, the ones of a place inside `blocks` and in the scene and the branch `flows`, which has `depth` of them. The scopes of the flows are those that [`Surroundings::rearrange_flows`] gives them. The scopes that a block opened stay with the block that is the same one now, whose statement reads the same or is the edited one in its place: one that an edit wrote around the place opens scopes of its own, and those of one that is no longer around it are closed. The scopes that the statement the frame stood in had opened come after them.
    ///
    /// Where it is not known whose the scopes past those of the flows are, the frame keeps every variable. As many of the innermost as the statement at the place has open there are that statement's. The innermost of the others are the blocks', and what there is no block for goes to the scope around them.
    pub(super) fn rearrange(
        &self,
        program: &Program,
        scopes: &mut Vec<Vec<LocalSlot>>,
        (blocks, flows): Inside<'_>,
        depth: usize,
    ) {
        let mut held = self.rearrange_flows(scopes, flows).into_iter();
        let Some(counts) = self.counts(held.len()) else {
            let around = blocks.iter().map(|entered| scopes_in(program, *entered));
            let room = around.fold(0, usize::saturating_add);
            let of_statement = depth.saturating_sub(scopes.len()).saturating_sub(room);
            let of_blocks = held.len().saturating_sub(of_statement);
            let beyond = of_blocks.saturating_sub(room);
            let missing = room.saturating_sub(of_blocks);
            let beyond: Vec<LocalSlot> = held.by_ref().take(beyond).flatten().collect();
            if let Some(around) = scopes.last_mut() {
                around.extend(beyond);
            }
            scopes.extend(held.by_ref().take(of_blocks.min(room)));
            scopes.extend(repeat_n(Vec::new(), missing));
            scopes.extend(held);
            return;
        };
        let of_blocks = counts
            .into_iter()
            .map(|count| held.by_ref().take(count).collect());
        let mut of_blocks: Vec<Vec<Vec<LocalSlot>>> = of_blocks.collect();
        let now: Vec<Block> = blocks
            .iter()
            .map(|entered| block_of(program, *entered))
            .collect();
        for (entered, was) in blocks.iter().zip(same_as(&now, &self.blocks)) {
            let own = was.and_then(|was| of_blocks.get_mut(was)).map(mem::take);
            let mut own = own.unwrap_or_default();
            let count = scopes_in(program, *entered);
            let mut opened = vec![Vec::new(); count.saturating_sub(own.len())];
            opened.extend(own.split_off(own.len().saturating_sub(count)));
            scopes.extend(opened);
        }
        scopes.extend(held);
    }
}

/// The scene and the branch that give a frame which stands in the body `sequence` a scope each, the scene first.
pub(super) fn flows_around(program: &Program, sequence: SequenceId) -> Vec<SymbolId> {
    let flows = scopes_of_flows(program, sequence);
    flows.into_iter().flatten().collect()
}

/// The blocks around the body `sequence` of `program`, the outermost first.
fn blocks_of(program: &Program, sequence: SequenceId) -> Vec<Block> {
    let blocks = blocks_around(program, sequence).into_iter();
    blocks.map(|entered| block_of(program, entered)).collect()
}

/// What tells the block `entered` of `program` from another.
fn block_of(program: &Program, entered: BlockEntry) -> Block {
    let chunks = program.sequence(entered.sequence).map(Sequence::chunks);
    let chunk = chunks.and_then(|chunks| chunks.get(entered.entry));
    let enters = chunk.and_then(|chunk| {
        let mut code = chunk.code().iter();
        code.position(
            |instruction| matches!(instruction, Instruction::EnterBlock(block) if *block == entered.block),
        )
    });
    let enters = enters.and_then(|at| u32::try_from(at).ok());
    Block {
        is_loop: row_of(program, entered).is_some_and(|row| row.form.is_loop()),
        source: chunk.map_or([0; 2], |chunk| chunk.fingerprint()),
        layout: chunk.map(|chunk| chunk.layout_hash()),
        scopes: Some(scopes_in(program, entered)),
        variables: chunk
            .zip(enters)
            .map_or_else(LoopVariables::new, |(chunk, enters)| {
                loop_variables(program, chunk, enters)
            }),
    }
}

/// The names of the variables that the statement `chunk` of `program` runs by as a loop at its instruction `instruction`: those that the compiler made up and that the code before it declares in a scope which is still open there. None at the statement's start and past its end.
pub(super) fn loop_variables(program: &Program, chunk: &Chunk, instruction: u32) -> LoopVariables {
    let mut scopes: Vec<Vec<&[u8]>> = vec![Vec::new()];
    for instruction in chunk.code().iter().take(instruction as usize) {
        if matches!(instruction, Instruction::BeginScope) {
            scopes.push(Vec::new());
        } else if matches!(instruction, Instruction::EndScope) {
            scopes.pop();
        } else if let Instruction::SetVar { name, assignment } = instruction
            && assignment.declares()
            && let Some(name) = program.strings().get(*name)
            && name.starts_with(LOOP_VARIABLE)
            && let Some(scope) = scopes.last_mut()
        {
            scope.push(name);
        }
    }
    scopes.into_iter().flatten().map(Box::from).collect()
}

/// A block with its place among those around it.
#[derive(Clone, Copy, Debug)]
struct Around<'block> {
    block: &'block Block,
    /// Its place among them, from the outermost.
    place: usize,
    /// How many they are.
    depth: usize,
    /// Its place among those of them that are loops, or among those that are none.
    number: usize,
    /// How many those are.
    fellows: usize,
}

impl Around<'_> {
    fn reads_as(&self, was: &Self) -> bool {
        self.block.source == was.block.source
    }

    fn has_the_code_of(&self, was: &Self) -> bool {
        self.block.layout.is_some() && self.block.layout == was.block.layout
    }

    /// Whether it is as far out as `was`, around a place with as many blocks around.
    const fn is_as_far_out_as(&self, was: &Self) -> bool {
        self.depth == was.depth && self.place == was.place
    }

    /// Whether it has the number of `was`, among as many loops, or as many blocks that are none.
    const fn is_numbered_as(&self, was: &Self) -> bool {
        self.fellows == was.fellows && self.number == was.number
    }

    /// How well it stands for `was`, or `None` where it reads otherwise and has other code: whether it reads the same comes first, then that it has the same code, and then where it stands.
    fn likeness(&self, was: &Self) -> Option<[usize; 3]> {
        let is_source = self.reads_as(was);
        let is_alike =
            self.block.is_loop == was.block.is_loop && (is_source || self.has_the_code_of(was));
        let place = usize::from(self.is_as_far_out_as(was));
        let number = usize::from(self.is_numbered_as(was));
        is_alike.then(|| [is_source.into(), 1, place.saturating_add(number)])
    }
}

/// Each of `blocks`, which stand inside one another.
fn around(blocks: &[Block]) -> Vec<Around<'_>> {
    let loops = blocks.iter().filter(|block| block.is_loop).count();
    let mut numbers = [0_usize; 2];
    let around = blocks.iter().enumerate().map(|(place, block)| {
        let [of_loops, of_others] = &mut numbers;
        let next = if block.is_loop { of_loops } else { of_others };
        let number = *next;
        *next = next.saturating_add(1);
        Around {
            block,
            place,
            depth: blocks.len(),
            number,
            fellows: if block.is_loop {
                loops
            } else {
                blocks.len().saturating_sub(loops)
            },
        }
    });
    around.collect()
}

/// A way in which a block now can be one that was.
type Rule<'block> = fn(&Around<'block>, &Around<'block>) -> bool;

/// For each of `now`, the blocks around a place, the place in `were` of the block it was before an edit, or `None` for one that is new. A loop was a loop, and any other block was none.
///
/// The blocks that stand inside one another as they did are found first ([`in_order`]). The others changed places or were edited. Each is the block that is left whose statement reads the same, with the same number among the loops or the others where as many of those are around as were, then one of the same code, then the one that was as far out where as many blocks are around as were, and then the next that is left. That last holds for a loop only where as many loops are around as were: where an edit also put a loop around the others or took one away, nothing says which of them an edited loop was, and it counts as new.
fn same_as<'block>(now: &'block [Block], were: &'block [Block]) -> Vec<Option<usize>> {
    let (now, were) = (around(now), around(were));
    let mut same = vec![None; now.len()];
    for (block, was) in in_order(&now, &were) {
        if let Some(same) = same.get_mut(block) {
            *same = Some(was);
        }
    }
    let rules: [Rule<'block>; 5] = [
        |block, was| block.reads_as(was) && block.is_numbered_as(was),
        Around::reads_as,
        Around::has_the_code_of,
        Around::is_as_far_out_as,
        |block, was| !block.block.is_loop || block.fellows == was.fellows,
    ];
    for is_it in rules {
        for block in &now {
            let is_left = |was: &&Around<'_>| {
                was.block.is_loop == block.block.is_loop && !same.contains(&Some(was.place))
            };
            let mut left = were.iter().filter(is_left);
            let found = left.find(|was| is_it(block, was)).map(|was| was.place);
            if let Some(same) = same.get_mut(block.place).filter(|same| same.is_none()) {
                *same = found;
            }
        }
    }
    same
}

/// The blocks of `now` that are blocks of `were` and stand inside one another in the same order, each by its place with the place it had: as many as there can be that read the same, then as many as there can be of the same code, then those that stand where they stood, and the outermost ones where that leaves a choice.
fn in_order(now: &[Around<'_>], were: &[Around<'_>]) -> Vec<(usize, usize)> {
    let mut best = vec![([0_usize; 3], Vec::new()); were.len().saturating_add(1)];
    for block in now {
        let mut row = vec![([0; 3], Vec::new())];
        for (was, (without, above)) in were.iter().zip(best.iter().zip(best.iter().skip(1))) {
            let mut most = row.last().cloned().unwrap_or_default();
            if above.0 > most.0 {
                most.clone_from(above);
            }
            if let Some([source, code, place]) = block.likeness(was) {
                let [sources, codes, places] = without.0;
                let likeness = [
                    sources.saturating_add(source),
                    codes.saturating_add(code),
                    places.saturating_add(place),
                ];
                if likeness > most.0 {
                    let mut pairs: Vec<(usize, usize)> = without.1.clone();
                    pairs.push((block.place, was.place));
                    most = (likeness, pairs);
                }
            }
            row.push(most);
        }
        best = row;
    }
    best.pop().map(|(_, pairs)| pairs).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use super::{Block, LoopVariables, same_as};

    /// The blocks of `letters`, the outermost first: a capital letter is a loop, and the letter is its code. One with a prime after it reads otherwise.
    fn blocks_of(letters: &str) -> Vec<Block> {
        let mut blocks: Vec<Block> = Vec::new();
        for letter in letters.bytes() {
            if letter == b'\'' {
                blocks.last_mut().unwrap().source[1] = 1;
                continue;
            }
            let code = [i32::from(letter), 0];
            blocks.push(Block {
                is_loop: letter.is_ascii_uppercase(),
                source: code,
                layout: Some(code),
                scopes: Some(1),
                variables: LoopVariables::new(),
            });
        }
        blocks
    }

    /// For each block of `now`, the place of the block of `were` that it was.
    fn places(were: &[Block], now: &[Block]) -> String {
        let places = same_as(now, were).into_iter();
        let places =
            places.map(|place| place.map_or_else(|| "-".into(), |place| alloc::format!("{place}")));
        places.collect::<Vec<String>>().concat()
    }

    #[test]
    fn a_block_is_taken_for_the_one_it_was() {
        for (were, now, expected) in [
            ("AbC", "AbC", "012"),
            ("AbA", "bA", "12"),
            ("ABA", "BA", "12"),
            ("ABA", "BA'", "12"),
            ("AA", "BA", "01"),
            ("AA", "AB", "01"),
            ("AA", "A", "0"),
            ("A'A", "A", "1"),
            ("AAbc", "CbcA", "0231"),
            ("A'AbcD", "bcA", "231"),
            ("AbcD", "bcA'", "120"),
            ("Ab", "bB", "10"),
            ("AB", "aC", "-1"),
            ("AB", "C", "-"),
            ("aB", "AC", "-1"),
            ("ab", "c", "0"),
        ] {
            let found = places(&blocks_of(were), &blocks_of(now));
            assert_eq!(found, expected, "{were} {now}");
        }
    }

    #[test]
    fn a_block_whose_code_is_not_known_is_taken_for_one_that_reads_the_same_or_stands_there() {
        let unknown = |letters: &str| {
            let mut blocks = blocks_of(letters);
            for block in &mut blocks {
                block.layout = None;
            }
            blocks
        };
        for (were, now, expected) in [("ab", "ab", "01"), ("ab", "b", "1"), ("ab", "a'b", "01")] {
            let found = places(&unknown(were), &blocks_of(now));
            assert_eq!(found, expected, "{were} {now}");
        }
    }
}
