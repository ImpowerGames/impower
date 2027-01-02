//! Which arm an alternator is at.
//!
//! An alternator is code like any other. It counts a visit of its own symbol, takes the visits before that one for its place, which the code after it cuts to the last arm or counts round the arms, and tests the arms for that place in turn. One that shuffles asks for the arm that is dealt at its place instead: a shuffle deals every arm out once in each round, in an order that follows from the alternator's name, the round and the story's seed ([`Random::deal`](super::random::Random::deal)). The name is the alternator's flow and its own source, and where the flow holds the same alternator more than once, the second and each later one has its place among them in its name too. So a story under one seed plays the same each time, two alternators with the same arms are shuffled apart wherever they are written, and the story keeps nothing of an order beside the count of the visits.

use alloc::string::String;

use spark_program::SymbolId;

use super::Story;
use super::random::Random;
use crate::error::Fault;
use crate::native::VmAbort;
use crate::value::Value;

impl Story {
    /// `VisitIndex`: pushes how many times the story visited `symbol` before the visit it is in.
    pub(super) fn push_visit_index(&mut self, symbol: SymbolId) {
        let visits = self.visits(symbol);
        self.stack.push(Value::Number(f64::from(visits) - 1.0));
    }

    /// `ShuffleIndex`: pops how many arms the alternator `symbol` shuffles and its place beneath that, both counted from 0 on, and pushes the arm dealt at that place.
    ///
    /// # Errors
    ///
    /// [`VmAbort::Unlinked`] for a place that is no whole number from 0, and for a number of arms that is none from 1 up to the instructions of the statement, each arm of which has one at least.
    pub(super) fn push_shuffled(&mut self, symbol: SymbolId) -> Result<(), Fault> {
        let arms = whole(self.pop_one()?).and_then(|arms| usize::try_from(arms).ok());
        let place = whole(self.pop_one()?).ok_or(VmAbort::Unlinked)?;
        let at = self.executing.ok_or(VmAbort::Unlinked)?;
        let statement = self.chunk(at.sequence(), at.entry());
        let most = statement.map_or(0, |chunk| chunk.code().len());
        let arms = arms.filter(|arms| (1..=most).contains(arms));
        let arms = arms.ok_or(VmAbort::Unlinked)?;
        let name = self.program.symbol_label(symbol).unwrap_or_default();
        let name = String::from_utf8_lossy(&name);
        let name = Random::name_number(name.encode_utf16());
        let arm = self.random.deal(name, place, arms);
        self.stack.push(Value::Number(arm as f64));
        Ok(())
    }
}

/// The whole number from 0 that `value` is, or `None` for any other value.
fn whole(value: Value) -> Option<u64> {
    let Value::Number(number) = value else {
        return None;
    };
    let is_whole = number >= 0.0 && number % 1.0 == 0.0;
    is_whole.then_some(number as u64)
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{Code, Packed, Scene, Statement};

    use crate::fixture::{Silent, run, vm};
    use crate::value::SurfaceValue;
    use crate::vm::{Ending, RunOptions, Stop, Vm};

    /// The statement that visits the alternator `name` and adds the arm it is at, of `arms` that it shuffles, to the text of the global `dealt`.
    fn deals(name: &str, arms: i32) -> Statement {
        let code = [
            Code::Visit(name.into()),
            Code::VisitIndex(name.into()),
            Code::Int(arms),
            Code::ShuffleIndex(name.into()),
            Code::set("arm"),
            Code::get("dealt"),
            Code::get("arm"),
            Code::Intrinsic(spark_program::IntrinsicOp::Concat),
            Code::set("dealt"),
        ];
        Statement::new(&code)
    }

    /// The arms that the story of `vm` deals in its first run when it is made anew with `seed`, in the order it deals them.
    fn dealt(vm: &mut Vm<Silent>, seed: i64) -> Vec<u8> {
        vm.reset(Some(seed));
        let ran = vm.run(&RunOptions::default());
        assert_eq!(ran.diagnostics, []);
        let Ok(SurfaceValue::String(dealt)) = vm.global("dealt") else {
            panic!("the story dealt nothing");
        };
        assert_eq!(ran.draws as usize, dealt.len());
        dealt.to_vec()
    }

    fn story(statements: &[Statement]) -> Vm<Silent> {
        let mut packed = Packed::new();
        packed.declare(Statement::new(&[Code::str(""), Code::global("dealt")]));
        packed.add_scene(Scene::named("start", statements));
        vm(&packed)
    }

    fn sorted(arms: &[u8]) -> Vec<u8> {
        let mut arms = arms.to_vec();
        arms.sort_unstable();
        arms
    }

    #[test]
    fn a_shuffle_deals_every_arm_once_in_each_round_and_the_same_way_under_one_seed() {
        let turns: Vec<Statement> = (0..15).map(|_| deals("start.alt", 5)).collect();
        let mut vm = story(&turns);

        let first = dealt(&mut vm, 7);

        let rounds: Vec<&[u8]> = first.chunks(5).collect();
        for round in &rounds {
            assert_eq!(sorted(round), b"01234");
        }
        assert!(rounds[0] != rounds[1] || rounds[1] != rounds[2]);
        assert_ne!(dealt(&mut vm, 8), first);
        assert_eq!(dealt(&mut vm, 7), first);
    }

    #[test]
    fn a_shuffle_is_dealt_by_the_alternator_s_name_and_changes_no_other_draw() {
        let turns = |name: &str| (0..12).map(|_| deals(name, 6)).collect::<Vec<_>>();
        let own = dealt(&mut story(&turns("start.one")), 3);
        let other = dealt(&mut story(&turns("start.two")), 3);
        assert_ne!(own, other);
        let turned_round = dealt(&mut story(&turns("start.eno")), 3);
        assert_ne!(own, turned_round);

        let mixed = turns("start.one").into_iter().zip(turns("start.two"));
        let mixed: Vec<Statement> = mixed.flat_map(|(one, two)| [one, two]).collect();
        let mixed = dealt(&mut story(&mixed), 3);

        let taken = |from: usize| mixed.iter().copied().skip(from).step_by(2);
        assert!(taken(0).eq(own));
        assert!(taken(1).eq(other));
    }

    #[test]
    fn a_shuffle_that_no_compiler_writes_ends_the_story_with_an_error() {
        let shuffles = |place: Code, arms: Code| {
            let shuffle = Code::ShuffleIndex("start.alt".into());
            let mut vm = story(&[Statement::new(&[place, arms, shuffle, Code::Done])]);
            let error = Some(Ending::Error);
            matches!(run(&mut vm), Stop::Ended { ending, .. } if ending == error)
        };

        assert!(!shuffles(Code::Int(9), Code::Int(3)));
        assert!(shuffles(Code::Int(0), Code::Int(0)));
        assert!(shuffles(Code::Int(0), Code::Int(i32::MAX)));
        assert!(shuffles(Code::Int(0), Code::Num(1.5)));
        assert!(shuffles(Code::Int(-1), Code::Int(3)));
        assert!(shuffles(Code::Num(f64::NAN), Code::Int(3)));
        assert!(shuffles(Code::Nil, Code::Int(3)));
    }
}
