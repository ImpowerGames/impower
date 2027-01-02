//! How often a story visited each of its counted symbols, and how many turns ago.
//!
//! A [`Counts`] holds one count for each symbol the program counts, by the symbol's count id, and how many turns the story has begun. A visit adds one to its symbol's count and notes the turn it was made in, so how old a visit is follows from the turns begun since. A story that was only made, or made anew, has begun no turn, and starting one begins a turn.
//!
//! The counts note which of them a visit changed, so a snapshot keeps those alone and going back to one looks at those alone.
//!
//! While a write summary is tracked, the counts list each visit too, in order. That list is as long as the script makes it, so a visit that there is no memory to list ends the story as any other want of memory does.
//!
//! A label and a choice's body are counted by an instruction of their own, wherever the flow passes it. A scene and a branch are counted when the flow enters them from outside, wherever it lands in them, and a function when it is called, except by itself.

use alloc::vec;
use alloc::vec::Vec;
use core::mem;

use spark_program::{CountForm, SequenceId, SymbolId};

use super::Story;
use super::flow::Position;
use super::land::flow_symbol;
use crate::entries::{Entries, Layered};
use crate::error::{Fault, Raised};
use crate::heap::{Tracking, mix};
use crate::value::Value;

/// The visits of one symbol.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Visits {
    /// How many there were.
    pub(crate) count: u32,
    /// How many turns the story had begun at the last of them.
    pub(crate) turn: u32,
}

impl Visits {
    /// What the visits of the symbol with the count id `id` come to in a digest, which is nothing where there were none.
    const fn digest(self, id: u32) -> u64 {
        if self.count == 0 {
            return 0;
        }
        let made = ((self.count as u64) << 32) | self.turn as u64;
        mix(mix((id as u64).wrapping_add(1)) ^ made)
    }
}

/// The visits a story made, and the turns it began.
#[derive(Debug, Default)]
pub(crate) struct Counts {
    visits: Vec<Visits>,
    turns: u32,
    /// The count ids that were visited since the counts were last kept or went back, each once.
    changed: Vec<u32>,
    /// Whether the count id at each place is on that list.
    noted: Vec<bool>,
    /// The count id of each visit, while visits are tracked.
    visited: Option<Vec<u32>>,
    /// Whether there was no memory to list a visit.
    is_refused: bool,
}

/// What the counts held at one time: the visits of every symbol that had any, or of those visited since the counts were last kept.
#[derive(Debug)]
pub(super) struct KeptCounts {
    visits: Entries<u32, Visits>,
    turns: u32,
}

impl KeptCounts {
    /// How many turns the story had begun.
    pub(super) const fn turns(&self) -> u32 {
        self.turns
    }

    /// The visits of each symbol it holds, by the symbol's count id.
    pub(super) fn visits(&self) -> impl Iterator<Item = (u32, Visits)> + '_ {
        self.visits.iter()
    }

    /// How many bytes it holds.
    pub(super) const fn bytes(&self) -> usize {
        self.visits.bytes()
    }

    /// The same visits, each under the id that `renumbered` gives for its own, without those it gives none for.
    pub(super) fn renumbered(&self, renumbered: impl Fn(u32) -> Option<u32>) -> Self {
        let visits = self.visits.iter();
        let visits = visits.filter_map(|(id, visits)| Some((renumbered(id)?, visits)));
        Self {
            visits: visits.collect(),
            turns: self.turns,
        }
    }

    /// What the visits it holds come to in a digest.
    pub(super) fn digest(&self) -> u64 {
        let visits = self.visits.iter();
        visits.fold(0, |sum, (id, visits)| sum.wrapping_add(visits.digest(id)))
    }

    /// What the counts at the time of the newest of `layers`, the first of them, add to the digest of a story, where the visits of the last of them, which keeps every visit, come to `whole`.
    pub(super) fn digest_with(layers: &[&Self], whole: u64) -> u64 {
        let visits = Layered::of(layers.iter().map(|kept| &kept.visits));
        let lowest = layers.last().map(|kept| &kept.visits);
        let changed = visits.changed(|now, before| now == before);
        let sum = changed.fold(whole, |sum, id| {
            let now = visits.get(id).unwrap_or_default();
            let before = lowest.and_then(|lowest| lowest.get(id)).unwrap_or_default();
            sum.wrapping_add(now.digest(id))
                .wrapping_sub(before.digest(id))
        });
        let turns = layers.first().map_or(0, |kept| kept.turns);
        mix(sum ^ mix(u64::from(turns).wrapping_add(1)))
    }
}

impl Counts {
    /// No visit of any of `counted` symbols, and no turn begun.
    pub(crate) fn new(counted: u32) -> Self {
        let counted = counted as usize;
        Self {
            visits: vec![Visits::default(); counted],
            turns: 0,
            changed: Vec::new(),
            noted: vec![false; counted],
            visited: None,
            is_refused: false,
        }
    }

    /// Whether no symbol was visited since the counts were last kept or went back.
    pub(super) const fn is_unchanged(&self) -> bool {
        self.changed.is_empty()
    }

    /// Notes the count id `id` as one whose visits changed.
    fn note(&mut self, id: u32) {
        if let Some(noted) = self.noted.get_mut(id as usize)
            && !mem::replace(noted, true)
        {
            self.changed.push(id);
        }
    }

    /// Lists each symbol of `kept` as one that was visited since the counts were last kept, as it was before `kept` was taken.
    pub(super) fn list_again(&mut self, kept: &KeptCounts) {
        for id in kept.visits.keys() {
            self.note(id);
        }
    }

    /// Empties the list of the ids that were visited, and gives it.
    fn take_changed(&mut self) -> Vec<u32> {
        for id in &self.changed {
            if let Some(noted) = self.noted.get_mut(*id as usize) {
                *noted = false;
            }
        }
        mem::take(&mut self.changed)
    }

    /// Keeps the visits of every symbol that has any.
    pub(super) fn keep_all(&mut self) -> KeptCounts {
        self.take_changed();
        let visits = (0..).zip(self.visits.iter().copied());
        KeptCounts {
            visits: visits.filter(|(_, visits)| visits.count > 0).collect(),
            turns: self.turns,
        }
    }

    /// Keeps the visits of each symbol that was visited since the counts were last kept or went back.
    pub(super) fn keep_changed(&mut self) -> KeptCounts {
        let changed = self.take_changed().into_iter();
        let held = |id: u32| Some((id, *self.visits.get(id as usize)?));
        KeptCounts {
            visits: changed.filter_map(held).collect(),
            turns: self.turns,
        }
    }

    /// Goes back to what the counts held at the time of the newest of `layers`, which is the first of them, where the last keeps every visit. `between` is what was kept on the way there from what the counts were last kept as or went back to, and `None` where they share nothing.
    pub(super) fn go_back(&mut self, layers: &[&KeptCounts], between: Option<&[&KeptCounts]>) {
        let mut changed = self.take_changed();
        match between {
            Some(between) => {
                changed.extend(between.iter().flat_map(|kept| kept.visits.keys()));
            }
            None => changed = (0..).zip(&self.visits).map(|(id, _)| id).collect(),
        }
        let held = Layered::of(layers.iter().map(|kept| &kept.visits));
        for id in changed {
            if let Some(visits) = self.visits.get_mut(id as usize) {
                *visits = held.get(id).unwrap_or_default();
            }
        }
        self.turns = layers.first().map_or(0, |kept| kept.turns);
    }

    /// Keeps on its own what `layers`, the newest first, keep together.
    pub(super) fn keep_again(layers: &[&KeptCounts]) -> KeptCounts {
        KeptCounts {
            visits: Layered::of(layers.iter().map(|kept| &kept.visits)).gathered(),
            turns: layers.first().map_or(0, |kept| kept.turns),
        }
    }

    /// Holds the visits `visits`, each by its symbol's count id, in the place of those it holds of the same symbols, with `turns` turns begun. An id the program does not count is passed over.
    pub(super) fn take(&mut self, turns: u32, visits: impl IntoIterator<Item = (u32, Visits)>) {
        self.turns = turns;
        for (id, visits) in visits {
            if let Some(held) = self.visits.get_mut(id as usize) {
                *held = visits;
                self.note(id);
            }
        }
    }

    /// Holds no visit of any symbol.
    pub(super) fn forget(&mut self) {
        let counted = u32::try_from(self.visits.len()).unwrap_or(u32::MAX);
        let turns = self.turns;
        self.take(turns, (0..counted).map(|id| (id, Visits::default())));
    }

    /// Begins a turn.
    pub(crate) const fn begin_turn(&mut self) {
        self.turns = self.turns.saturating_add(1);
    }

    /// Counts a visit of the symbol with the count id `id`.
    fn visit(&mut self, id: u32) {
        let turn = self.turns;
        if let Some(visits) = self.visits.get_mut(id as usize) {
            visits.count = visits.count.saturating_add(1);
            visits.turn = turn;
        }
        self.note(id);
        if let Some(visited) = &mut self.visited {
            if visited.try_reserve(1).is_ok() {
                visited.push(id);
            } else {
                self.is_refused = true;
            }
        }
    }

    /// Begins or stops listing each visit.
    pub(super) fn track_visits(&mut self, tracking: Tracking) {
        self.visited = match tracking {
            Tracking::On => Some(Vec::new()),
            Tracking::Off => None,
        };
    }

    /// The count id of each visit since visits began to be tracked or this was last called, in the order they were made.
    pub(super) fn take_visited(&mut self) -> Vec<u32> {
        self.visited.as_mut().map(mem::take).unwrap_or_default()
    }

    /// Whether there was no memory to list a visit since this was last asked, which is an error of the instruction that made it.
    pub(super) const fn take_refused(&mut self) -> bool {
        mem::replace(&mut self.is_refused, false)
    }

    /// The visits of the symbol with the count id `id`.
    pub(super) fn visits_of(&self, id: u32) -> Visits {
        self.visits.get(id as usize).copied().unwrap_or_default()
    }

    /// How many visits there were of the symbol with the count id `id`.
    fn count(&self, id: u32) -> u32 {
        self.visits_of(id).count
    }

    /// How many turns began since the last visit of the symbol with the count id `id`, or `None` when there was no visit.
    fn turns_since(&self, id: u32) -> Option<u32> {
        let visits = self.visits.get(id as usize);
        let visits = visits.filter(|visits| visits.count > 0)?;
        Some(self.turns.saturating_sub(visits.turn))
    }
}

/// How a script calls the function that gives a count, which an error and a warning about its argument name.
const fn call_of(form: CountForm) -> &'static str {
    match form {
        CountForm::Visits => "count.visits",
        CountForm::TurnsSince => "count.turns",
        CountForm::Visited => "count.visited",
    }
}

impl Story {
    /// `Visit`: counts a visit of `symbol`. A symbol the program does not count is passed over.
    pub(super) fn visit(&mut self, symbol: SymbolId) {
        if let Some(id) = self.program.count_id(symbol) {
            self.counts.visit(id);
        }
    }

    /// How many turns the story has begun.
    pub(crate) const fn turns(&self) -> u32 {
        self.counts.turns
    }

    /// How many times the story visited `symbol`.
    pub(super) fn visits(&self, symbol: SymbolId) -> u32 {
        let id = self.program.count_id(symbol);
        id.map_or(0, |id| self.counts.count(id))
    }

    /// `GetCount`: pushes how many times the story visited `symbol`.
    pub(super) fn push_visits(&mut self, symbol: SymbolId) {
        let visits = self.visits(symbol);
        self.stack.push(Value::Number(f64::from(visits)));
    }

    /// `CountOf`: pops the value that names a symbol and pushes how many times the story visited it, or how many turns began since it last did, which is -1 for one it never visited. A symbol the program defines nowhere was never visited, and the story warns of it.
    ///
    /// # Errors
    ///
    /// [`Raised::CountTarget`] for a value that names no symbol.
    pub(super) fn count_of(&mut self, form: CountForm) -> Result<(), Fault> {
        let target = self.pop_one()?;
        let count = self.count_of_value(form, target)?;
        self.stack.push(Value::Number(count));
        Ok(())
    }

    /// The count that `CountOf` gives for the value `target`.
    pub(crate) fn count_of_value(&mut self, form: CountForm, target: Value) -> Result<f64, Fault> {
        let target = self.heap.single(target);
        let Value::Symbol(reference) = target else {
            return Err(Raised::CountTarget {
                call: call_of(form),
                shown: self.shown(target)?,
            }
            .into());
        };
        let symbol = self.symbol_of(reference);
        let defined = symbol.filter(|symbol| {
            let definition = self.program.definition(*symbol);
            definition.is_some_and(|definition| definition.kind.is_some())
        });
        let id = defined.and_then(|symbol| self.program.count_id(symbol));
        if defined.is_none() {
            let label = self.symbol_label(reference);
            let warning = alloc::format!(
                "'{}' cannot find a scene, branch or label at '{label}'.",
                call_of(form)
            );
            self.warn(warning.as_bytes())?;
        }
        Ok(match form {
            CountForm::Visits | CountForm::Visited => {
                f64::from(id.map_or(0, |id| self.counts.count(id)))
            }
            CountForm::TurnsSince => {
                let turns = id.and_then(|id| self.counts.turns_since(id));
                turns.map_or(-1.0, f64::from)
            }
        })
    }

    /// Counts each flow that the story enters by going to `target` from the flow `left`, or from outside every flow: the scene or the branch, or the function, that `target` is in, and the scene of a branch, where `left` is not in it already.
    pub(super) fn count_entered(&mut self, target: SequenceId, left: Option<SymbolId>) {
        let Some(entered) = flow_symbol(&self.program, target) else {
            return;
        };
        let parent = |flow: SymbolId| self.program.definition(flow)?.parent;
        let was = [left, left.and_then(parent)];
        let scene = parent(entered);
        for flow in [Some(entered), scene].into_iter().flatten() {
            if !was.contains(&Some(flow)) {
                self.visit(flow);
            }
        }
    }

    /// Counts the labels that stand right above the one at `position` in the same body, as a jump to a label does: nothing stands between them, so the story passes each of them too. It counts nothing where `position` is no label.
    pub(super) fn count_labels_above(&mut self, position: Position) {
        if position.instruction() != 0 || self.label_at(position).is_none() {
            return;
        }
        let sequence = position.sequence();
        for entry in (0..position.entry()).rev() {
            let chunk = self.chunk(sequence, entry);
            if chunk.is_some_and(|chunk| chunk.code().is_empty() && chunk.exports().is_empty()) {
                continue;
            }
            let Some(label) = self.label_at(Position::new(sequence, entry, 0)) else {
                return;
            };
            self.visit(label);
        }
    }

    /// Counts the scene the story begins in when the story stands at its top and never visited it, as the first instruction of a story that nothing started does.
    pub(super) fn count_beginning(&mut self) {
        if let Some(beginning) = self.beginning
            && self.position == Some(beginning.position)
            && self.visits(beginning.symbol) == 0
        {
            self.count_entered(beginning.position.sequence(), None);
        }
    }
}

#[cfg(test)]
mod tests {
    use spark_corpus::{Code, Function, Packed, Statement};
    use spark_program::IntrinsicOp;

    use super::Counts;
    use crate::fixture::{called, number, run, table_with_metatable, vm};

    #[test]
    fn a_visit_is_as_old_as_the_turns_begun_since_it() {
        let mut counts = Counts::new(2);
        assert_eq!((counts.count(0), counts.turns_since(0)), (0, None));

        counts.visit(0);
        counts.begin_turn();
        assert_eq!((counts.count(0), counts.turns_since(0)), (1, Some(1)));

        counts.visit(0);
        assert_eq!((counts.count(0), counts.turns_since(0)), (2, Some(0)));
        counts.begin_turn();
        counts.begin_turn();
        assert_eq!((counts.count(0), counts.turns_since(0)), (2, Some(2)));
        assert_eq!((counts.count(1), counts.turns_since(1)), (0, None));
    }

    #[test]
    fn a_symbol_with_no_count_has_no_visit() {
        let mut counts = Counts::new(1);

        counts.visit(7);

        assert_eq!((counts.count(7), counts.turns_since(7)), (0, None));
    }

    #[test]
    fn a_metamethod_counts_a_visit_in_a_run_and_none_while_a_call_from_outside_runs() {
        let visits = [Code::GetCount("\0handler0".into()), Code::Return];
        let handler: [(&str, &[&str], &[Code]); 1] = [("__add", &["a", "b"], &visits)];
        let adding = |last: &[Code]| {
            let add = [
                Code::get("t"),
                Code::Int(1),
                Code::Intrinsic(IntrinsicOp::Add),
            ];
            let mut statements = table_with_metatable(&handler);
            statements.push(Statement::new(&[&add[..], last].concat()));
            statements
        };
        let mut in_a_run = Packed::new();
        in_a_run.scene(&adding(&[Code::global("visits"), Code::Done]));
        let mut in_a_run = vm(&in_a_run);
        let main = Function::named("main").statements(&adding(&[Code::Return]));
        let mut from_outside = Packed::new();
        from_outside.function(main);
        let mut from_outside = vm(&from_outside);

        run(&mut in_a_run);

        assert_eq!(in_a_run.global("visits"), Ok(number(1.0)));
        assert_eq!(called(&mut from_outside, "main"), Ok([number(0.0)].into()));
    }

    #[test]
    fn a_handler_that_the_library_calls_for_an_error_is_counted_as_its_callbacks_are() {
        let fails = Function::named("fails").body(&[
            Code::str("no"),
            Code::call_std("error", 1),
            Code::Return,
        ]);
        let answers = Function::named("answers").body(&[Code::Nil, Code::Return]);
        let main = Function::named("main").body(&[
            Code::get("fails"),
            Code::get("answers"),
            Code::call_std("handles", 2),
            Code::Pop,
            Code::GetCount("fails".into()),
            Code::GetCount("answers".into()),
            Code::Pack(2),
            Code::Return,
        ]);
        let mut packed = Packed::new();
        for function in [fails, answers, main] {
            packed.function(function);
        }

        assert_eq!(
            called(&mut vm(&packed), "main"),
            Ok([number(1.0), number(1.0)].into())
        );
    }
}
