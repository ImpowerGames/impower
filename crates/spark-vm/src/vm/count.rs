//! How often a story visited each of its counted symbols, and how many turns ago.
//!
//! A [`Counts`] holds one count for each symbol the program counts, by the symbol's count id, and how many turns the story has begun. A visit adds one to its symbol's count and notes the turn it was made in, so how old a visit is follows from the turns begun since. A story that was only made, or made anew, has begun no turn, and starting one begins a turn.
//!
//! A label and a choice's body are counted by an instruction of their own, wherever the flow passes it. A scene and a branch are counted when the flow enters them from outside, wherever it lands in them, and a function when it is called, except by itself.

use alloc::vec::Vec;

use spark_program::{CountForm, SequenceId, SymbolId};

use super::Story;
use super::flow::Position;
use super::land::flow_symbol;
use crate::error::{Fault, Raised};
use crate::value::Value;

/// The visits of one symbol.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Visits {
    /// How many there were.
    count: u32,
    /// How many turns the story had begun at the last of them.
    turn: u32,
}

/// The visits a story made, and the turns it began.
#[derive(Clone, Debug, Default)]
pub(crate) struct Counts {
    visits: Vec<Visits>,
    turns: u32,
}

impl Counts {
    /// No visit of any of `counted` symbols, and no turn begun.
    pub(crate) fn new(counted: u32) -> Self {
        let mut visits = Vec::new();
        visits.resize(counted as usize, Visits::default());
        Self { visits, turns: 0 }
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
    }

    /// How many visits there were of the symbol with the count id `id`.
    fn count(&self, id: u32) -> u32 {
        self.visits.get(id as usize).map_or(0, |held| held.count)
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
