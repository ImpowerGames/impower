//! Decisions that a caller takes in a story's place, and the scene a run stays in.
//!
//! A decision is a condition that the compiler marked as one, or a menu. The story asks its [`Script`] at each: a verdict that waits there is taken in the place of the condition's own value, wherever the condition is evaluated, and one that waits at a menu takes the menu's choice. A run that pauses, and one that stays within a scene, look at the next instruction before it is executed: [`Story::halt_before`] is what the instrumented loop asks, and nothing it does moves the story on.
//!
//! What a run asks before an instruction costs the same however large the story is. The call stack is looked through only where the story stands in another scene than the run stays in, and then again only once the story has moved to another body or another frame.

use alloc::string::String;

use spark_program::{Address, Decision, Instruction, SequenceId, SymbolId, SymbolKind, Truth};

use super::choice::Menu;
use super::land::flow_symbol;
use super::step::{Stop, is_true};
use super::{Story, Vm};
use crate::host::Host;
use crate::search::{DecisionCursors, Decisions, Script, Verdict};
use crate::value::Value;

/// What a run asks to be told of before an instruction is executed.
#[derive(Clone, Copy, Debug)]
pub(super) struct Watched {
    decisions: Decisions,
    within: Within,
    /// Where the story stands, where it was found before the instruction it executed last to be within the scene through a frame of its call stack.
    found: Option<Stood>,
}

/// The scene that a run stays in.
#[derive(Clone, Copy, Debug)]
enum Within {
    /// The run may go anywhere.
    Anywhere,
    /// The run stops where the story leaves the scene, which is `None` where the program has none of the name.
    Scene(Option<SymbolId>),
}

/// The body a story stands in, how deep its call stack and its threads are, and how many choices wait. One instruction that changes which scenes the call stack stands in changes one of them, so where they are what they were before it, the call stack still stands in the same ones.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Stood {
    sequence: SequenceId,
    depth: usize,
    waiting: usize,
    raised: usize,
}

impl<H: Host> Vm<H> {
    /// Gives the story `verdicts` to decide by, in the place of any it was given before, and counts those it takes from none again. None at all has the story decide for itself.
    ///
    /// The verdicts are no part of the story. They stay through a reset and through going back to a snapshot, and a reset takes those that wait at the decisions of the declarations it runs.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Beats, Decisions, RunOptions, Stop, Verdict, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("route-search", "counts-the-verdicts-taken-at-each-site")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// let mut options = RunOptions::default();
    /// options.decisions = Decisions::Pause;
    /// options.beats = Beats::Pass;
    ///
    /// let paused = vm.run(&options);
    /// let Stop::Decision { site, value, .. } = paused.stop else { panic!("the story's condition") };
    /// assert_eq!(value, Some(true));
    /// assert_eq!(vm.run(&options).steps, 0);
    ///
    /// vm.set_decisions(&[Verdict::Condition { site, value: false }]);
    /// let next = vm.run(&options);
    /// assert!(!next.conditions[0].value);
    /// assert_eq!(vm.decision_cursors().taken, 1);
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn set_decisions(&mut self, verdicts: &[Verdict]) {
        self.story.script = Script::default();
        self.extend_decisions(verdicts);
    }

    /// Gives the story `verdicts` to decide by after those that wait.
    pub fn extend_decisions(&mut self, verdicts: &[Verdict]) {
        self.story.script.extend(verdicts);
    }

    /// How many verdicts the story took since they were last set, in all and at each site.
    #[must_use]
    pub fn decision_cursors(&self) -> DecisionCursors {
        self.story.script.cursors()
    }
}

impl Watched {
    /// Whether the run asks for anything.
    pub(super) const fn is_nothing(&self) -> bool {
        matches!(
            (self.decisions, self.within),
            (Decisions::Take, Within::Anywhere)
        )
    }
}

impl Story {
    /// What a run asks for that decides as `decisions` says and stays within the scene named `within`, where it names one.
    pub(super) fn watched(&self, decisions: Decisions, within: Option<&str>) -> Watched {
        let scene = |name: &str| {
            let symbol = self.linked.function(name.as_bytes());
            Within::Scene(symbol.filter(|symbol| self.is_scene(*symbol)))
        };
        Watched {
            decisions,
            within: within.map_or(Within::Anywhere, scene),
            found: None,
        }
    }

    /// The stop of a run that asked for `watched`, where the instruction that comes next is one it stops before.
    pub(super) fn halt_before(&mut self, watched: &mut Watched) -> Option<Stop> {
        let left = match watched.within {
            Within::Anywhere => None,
            Within::Scene(scene) => self.scene_left(scene, &mut watched.found),
        };
        if let Some(scene) = left {
            return Some(Stop::Left { scene });
        }
        match watched.decisions {
            Decisions::Take => None,
            Decisions::Pause => self.decision_ahead(),
        }
    }

    /// The menu the story shows, or the choice of it that was taken where a verdict waits at the menu's site. A verdict that names no choice the menu shows is taken all the same, and the menu waits.
    pub(super) fn decide_menu(&mut self, menu: Menu) -> Stop {
        let chosen = self.script.take_choice(menu.site);
        let is_chosen = |address: Address| chosen == Some(address);
        let mut choices = menu.choices.iter();
        match choices.position(|choice| is_chosen(choice.address)) {
            Some(index) if self.take_shown(index).is_ok() => Stop::Chose { menu, index },
            Some(_) | None => Stop::Choices { menu },
        }
    }

    /// The stop before the instruction that comes next, where that is a decision for which no verdict waits.
    fn decision_ahead(&mut self) -> Option<Stop> {
        self.count_beginning();
        let next = self.fetch()?;
        let truth = if let Instruction::JumpIfFalse {
            truth,
            decision: Decision::Site,
            ..
        } = next.instruction
        {
            truth
        } else if let Instruction::JumpIfKeep {
            decision: Decision::Site,
            ..
        } = next.instruction
        {
            Truth::Luau
        } else {
            return None;
        };
        let is_quiet = truth == Truth::Luau && self.in_function(next.at);
        if is_quiet || self.script.decides(next.address) {
            return None;
        }
        Some(Stop::Decision {
            site: next.address,
            value: self.condition_ahead(truth),
            raised: self.choices.raised_at().collect(),
        })
    }

    /// What the condition on top of the stack holds as `truth` reads it, or `None` for what no jump can test: no value at all in a story's own condition, and the name of a scene.
    fn condition_ahead(&self, truth: Truth) -> Option<bool> {
        let top = self.own().last().copied()?;
        let value = self.heap.single(top);
        match truth {
            Truth::Luau => Some(is_true(value)),
            Truth::Story if matches!(top, Value::Void) => None,
            Truth::Story => self.story_truth(value).ok(),
        }
    }

    /// The name of the scene the story stands in, where that is another than `scene` and nothing on the call stack stands in `scene`. A function stands in no scene.
    fn scene_left(&self, scene: Option<SymbolId>, found: &mut Option<Stood>) -> Option<String> {
        let before = found.take();
        let sequence = self.position?.sequence();
        let stands_in = self.scene_of(sequence)?;
        if scene == Some(stands_in) {
            return None;
        }
        let stood = Stood {
            sequence,
            depth: self.frames.depth(),
            waiting: self.threads.waiting(),
            raised: self.choices.raised(),
        };
        if before == Some(stood) {
            *found = before;
            return None;
        }
        let waiting = self.threads.stacks();
        let waiting = waiting.flat_map(|(frames, resume)| frames.returns().chain(Some(resume)));
        let mut stack = waiting.chain(self.frames.returns());
        let is_inside =
            scene.is_some() && stack.any(|position| self.scene_of(position.sequence()) == scene);
        if is_inside {
            *found = Some(stood);
            return None;
        }
        let name = self.program.symbol_name(stands_in).unwrap_or_default();
        Some(String::from_utf8_lossy(name).into_owned())
    }

    /// The scene that the body `sequence` is in, or `None` for one in no scene.
    fn scene_of(&self, sequence: SequenceId) -> Option<SymbolId> {
        let flow = flow_symbol(&self.program, sequence)?;
        let parent = self.program.definition(flow)?.parent;
        Some(parent.unwrap_or(flow)).filter(|symbol| self.is_scene(*symbol))
    }

    fn is_scene(&self, symbol: SymbolId) -> bool {
        let definition = self.program.definition(symbol);
        definition.is_some_and(|definition| definition.kind == Some(SymbolKind::Scene))
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{ChoiceMark, Code, Function, Packed, Scene, Statement};
    use spark_program::{Address, CaptureForm, Decision, Instruction, Keep, Truth};

    use crate::fixture::{Silent, address_where, called, number, run, vm};
    use crate::search::{Beats, Decisions, Verdict};
    use crate::snapshot::History;
    use crate::value::SurfaceValue;
    use crate::vm::{RunOptions, RunResult, StartTarget, Status, Stop, Vm};

    fn pausing() -> RunOptions<'static> {
        RunOptions {
            decisions: Decisions::Pause,
            ..RunOptions::default()
        }
    }

    fn within(scene: &str) -> RunOptions<'_> {
        RunOptions {
            within: Some(scene),
            ..RunOptions::default()
        }
    }

    fn line(words: &str) -> [Code; 2] {
        [Code::text(words), Code::Newline]
    }

    /// The jump of a story's own condition that is a decision.
    fn decide(to: u32, truth: Truth) -> Code {
        Code::JumpIfFalse {
            to,
            truth,
            decision: Decision::Site,
        }
    }

    /// The code that raises a choice which goes on at the instruction `to`.
    fn raise(words: &str, to: u32, marks: &[ChoiceMark]) -> [Code; 4] {
        let form = [&[ChoiceMark::Start], marks].concat();
        [
            Code::BeginString,
            Code::text(words),
            Code::EndString(CaptureForm::StoryText),
            Code::Choice { to, form },
        ]
    }

    /// The addresses of the instructions of `vm`'s program that `is` picks, in order.
    fn sites(vm: &Vm<Silent>, is: fn(&Instruction) -> bool) -> Vec<Address> {
        let mut sites = Vec::new();
        for chunk in vm.program().chunks() {
            for (index, code) in (0..).zip(chunk.code()) {
                if is(code) {
                    sites.push(chunk.address(index));
                }
            }
        }
        sites
    }

    fn is_jump(code: &Instruction) -> bool {
        matches!(code, Instruction::JumpIfFalse { .. })
    }

    fn condition(site: Address, value: bool) -> Verdict {
        Verdict::Condition { site, value }
    }

    /// What `ran` decided, each value in order.
    fn values(ran: &RunResult) -> Vec<bool> {
        ran.conditions.iter().map(|taken| taken.value).collect()
    }

    /// A line that says `Yes.` where the value `test` pushes holds, and `No.` otherwise.
    fn told(test: Code, truth: Truth) -> Vm<Silent> {
        let code = [
            &[test, decide(5, truth)][..],
            &line("Yes."),
            &[Code::Done],
            &line("No."),
        ];
        vm(&Packed::of_scene(&code.concat()))
    }

    #[test]
    fn a_run_that_pauses_stops_before_a_decision_and_executes_nothing_until_it_is_decided() {
        let mut vm = told(Code::Int(1), Truth::Story);
        let yes = run(&mut vm);
        vm.reset(Some(1));
        let site = address_where(&vm, is_jump);

        let paused = vm.run(&pausing());
        let expected = Stop::Decision {
            site,
            value: Some(true),
            raised: [].into(),
        };
        assert_eq!((&paused.stop, paused.steps), (&expected, 1));
        assert_eq!(paused.standing.status, Status::Paused);
        assert_eq!(paused.standing.at, Some(site));
        let again = vm.run(&pausing());
        assert_eq!((again.stop, again.steps), (expected, 0));

        vm.extend_decisions(&[condition(site, false)]);
        let no = vm.run(&pausing());
        assert_eq!(values(&no), [false]);
        assert_ne!(no.stop, yes);
        assert_eq!(vm.decision_cursors().taken, 1);

        vm.reset(Some(1));
        vm.run(&pausing());
        assert_eq!(run(&mut vm), yes);
    }

    #[test]
    fn a_decision_says_what_its_condition_holds_as_the_jump_reads_it() {
        let value = |test, truth| {
            let stop = told(test, truth).run(&pausing()).stop;
            let Stop::Decision { value, .. } = stop else {
                panic!("{stop:?}");
            };
            value
        };

        assert_eq!(value(Code::Int(0), Truth::Story), Some(false));
        assert_eq!(value(Code::Int(0), Truth::Luau), Some(true));
        assert_eq!(value(Code::Nil, Truth::Luau), Some(false));
        assert_eq!(value(Code::Void, Truth::Luau), Some(false));
        assert_eq!(value(Code::Void, Truth::Story), None);
        assert_eq!(value(Code::sym("start"), Truth::Story), None);
    }

    #[test]
    fn a_verdict_decides_a_condition_that_no_jump_can_test() {
        let mut vm = told(Code::sym("start"), Truth::Story);
        let site = address_where(&vm, is_jump);
        vm.set_decisions(&[condition(site, true)]);

        let ran = vm.run(&RunOptions::default());

        assert!(matches!(ran.stop, Stop::Beat { .. }));
        assert_eq!(values(&ran), [true]);
        assert_eq!(ran.diagnostics, []);
    }

    /// A scene that keeps in the global `kept` what `left and 7` or `left or 7` gives.
    fn keeping(left: Code, keep: Keep) -> Vm<Silent> {
        let keep = Code::JumpIfKeep {
            to: 3,
            keep,
            decision: Decision::Site,
        };
        let code = [left, keep, Code::Int(7), Code::global("kept"), Code::Done];
        vm(&Packed::of_scene(&code))
    }

    #[test]
    fn a_verdict_on_an_and_or_an_or_keeps_the_left_value_where_it_agrees_and_itself_otherwise() {
        let kept = |left: i32, keep, verdict| {
            let mut vm = keeping(
                if left == 0 {
                    Code::Nil
                } else {
                    Code::Int(left)
                },
                keep,
            );
            let is_keep = |code: &Instruction| matches!(code, Instruction::JumpIfKeep { .. });
            let site = address_where(&vm, is_keep);
            assert!(matches!(vm.run(&pausing()).stop, Stop::Decision { .. }));
            vm.set_decisions(&[condition(site, verdict)]);
            assert_eq!(values(&vm.run(&pausing())), [verdict]);
            vm.global("kept").unwrap()
        };
        let seven = number(7.0);

        assert_eq!(kept(5, Keep::And, true), seven);
        assert_eq!(kept(5, Keep::And, false), SurfaceValue::Bool(false));
        assert_eq!(kept(0, Keep::And, false), SurfaceValue::Nil);
        assert_eq!(kept(5, Keep::Or, true), number(5.0));
        assert_eq!(kept(0, Keep::Or, true), SurfaceValue::Bool(true));
        assert_eq!(kept(5, Keep::Or, false), seven);
    }

    #[test]
    fn in_a_function_only_a_story_s_own_condition_is_a_decision() {
        let test = |truth| {
            let code = [
                Code::Int(1),
                decide(4, truth),
                Code::True,
                Code::Return,
                Code::False,
                Code::Return,
            ];
            let mut packed = Packed::of_scene(&[
                Code::call("test", 0),
                Code::global("told"),
                Code::get("test"),
                Code::call_std("pcall", 1),
                Code::Unpack(2),
                Code::Pop,
                Code::global("caught"),
                Code::Done,
            ]);
            packed.function(Function::named("test").body(&code));
            let mut vm = vm(&packed);
            let site = address_where(&vm, is_jump);
            let verdicts = [condition(site, false); 3];
            vm.set_decisions(&verdicts);
            vm
        };
        let mut story = test(Truth::Story);
        assert_eq!(values(&story.run(&pausing())), [false, false]);
        assert_eq!(
            called(&mut story, "test"),
            Ok([SurfaceValue::Bool(false)].into())
        );
        for global in ["told", "caught"] {
            assert_eq!(story.global(global), Ok(SurfaceValue::Bool(false)));
        }
        assert!(matches!(story.run(&pausing()).stop, Stop::Ended { .. }));

        let mut luau = test(Truth::Luau);
        assert!(values(&luau.run(&pausing())).is_empty());
        assert_eq!(luau.global("told"), Ok(SurfaceValue::Bool(true)));
        assert_eq!(luau.decision_cursors().taken, 0);
    }

    #[test]
    fn a_decision_in_a_callback_pauses_no_run() {
        let code = [
            Code::Int(1),
            decide(4, Truth::Story),
            Code::True,
            Code::Return,
            Code::False,
            Code::Return,
        ];
        let mut packed = Packed::of_scene(&[
            Code::get("test"),
            Code::call_std("pcall", 1),
            Code::Pop,
            Code::Done,
        ]);
        packed.function(Function::named("test").body(&code));

        let ran = vm(&packed).run(&pausing());

        assert!(matches!(ran.stop, Stop::Ended { .. }), "{:?}", ran.stop);
        assert_eq!(values(&ran), [true]);
    }

    #[test]
    fn the_declarations_that_a_reset_runs_take_the_verdicts_that_wait_for_them() {
        let mut packed = Packed::of_scene(&[Code::Done]);
        packed.declare(Statement::new(&[
            Code::Int(1),
            decide(4, Truth::Story),
            Code::Int(10),
            Code::Jump { to: 5 },
            Code::Int(20),
            Code::global("score"),
        ]));
        let mut vm = vm(&packed);
        assert_eq!(vm.global("score"), Ok(number(10.0)));
        let site = address_where(&vm, is_jump);

        vm.set_decisions(&[condition(site, false)]);
        let declared = vm.reset(Some(1));

        assert!(!declared.conditions[0].value);
        assert_eq!(vm.global("score"), Ok(number(20.0)));
        vm.reset(Some(1));
        assert_eq!(vm.global("score"), Ok(number(10.0)));
    }

    /// A menu of two choices and a fallback, each of which writes a line.
    fn menu() -> Vm<Silent> {
        let left = [&line("Left.")[..], &[Code::Done]].concat();
        let right = [&line("Right.")[..], &[Code::Done]].concat();
        let code = [
            &raise("Left", 13, &[])[..],
            &raise("Right", 16, &[]),
            &raise("Neither", 13, &[ChoiceMark::Fallback]),
            &[Code::Done],
            &left,
            &right,
        ];
        vm(&Packed::of_scene(&code.concat()))
    }

    #[test]
    fn a_verdict_on_a_menu_takes_the_choice_and_one_that_names_none_leaves_the_menu() {
        let mut vm = menu();
        let choices = sites(&vm, |code| matches!(code, Instruction::Choice { .. }));
        let shown = run(&mut vm);
        let Stop::Choices { menu } = &shown else {
            panic!("{shown:?}");
        };
        let verdict = |choice| Verdict::Choice {
            site: menu.site,
            choice,
        };

        vm.set_decisions(&[verdict(choices[2]), verdict(choices[1])]);
        assert_eq!(run(&mut vm), shown);
        assert_eq!(vm.decision_cursors().taken, 1);
        assert_eq!(vm.standing().status, Status::Choosing);

        let menu = menu.clone();
        let taken = vm.run(&RunOptions::default());
        assert_eq!(taken.stop, Stop::Chose { menu, index: 1 });
        assert_eq!((taken.steps, taken.standing.status), (0, Status::Ready));
        let mut plain = self::menu();
        run(&mut plain);
        plain.choose(1).unwrap();
        assert_eq!(run(&mut vm), run(&mut plain));
        assert_eq!(vm.history().len(), plain.history().len());
        assert_eq!(vm.history()[0].decisions, [choices[1]]);
    }

    #[test]
    fn a_menu_is_on_the_history_before_a_verdict_takes_its_choice() {
        let records = |takes: fn(&mut Vm<Silent>, Verdict)| {
            let mut vm = menu();
            let choices = sites(&vm, |code| matches!(code, Instruction::Choice { .. }));
            let paused = RunOptions {
                history: History::Skip,
                steps: Some(1),
                ..RunOptions::default()
            };
            vm.run(&paused);
            let site = sites(&vm, |code| matches!(code, Instruction::Done(_)))
                .first()
                .copied();
            let choice = choices[0];
            takes(&mut vm, Verdict::Choice { site, choice });
            let records = vm.history().into_iter();
            records
                .map(|record| (record.waited, record.decisions))
                .collect::<Vec<_>>()
        };

        let by_verdict = records(|vm, verdict| {
            vm.set_decisions(&[verdict]);
            assert!(matches!(run(vm), Stop::Chose { index: 0, .. }));
        });
        let by_hand = records(|vm, _| {
            run(vm);
            vm.choose(0).unwrap();
        });

        assert_eq!(by_verdict.len(), 1);
        assert_eq!(by_verdict, by_hand);
    }

    #[test]
    fn a_decision_lists_the_choices_raised_before_it() {
        let menu = [
            &raise("One", 11, &[])[..],
            &raise("None", 11, &[ChoiceMark::Fallback]),
            &[Code::True, decide(10, Truth::Story), Code::Done, Code::Done],
        ];
        let mut vm = vm(&Packed::of_scene(&menu.concat()));
        let choices = sites(&vm, |code| matches!(code, Instruction::Choice { .. }));

        let stop = vm.run(&pausing()).stop;

        assert!(matches!(stop, Stop::Decision { raised, .. } if raised == choices));
    }

    /// Three scenes: `start` goes on to `other` through a tunnel or a jump, after it called a function.
    fn scenes(leaves: Code) -> Vm<Silent> {
        let mut packed = Packed::new();
        packed.scene(&[
            Statement::new(&[Code::call("quiet", 0), Code::Pop]),
            Statement::new(&line("Here.")),
            Statement::new(&[leaves]),
            Statement::new(&line("Back.")),
        ]);
        packed.function(Function::named("quiet").body(&[Code::Void, Code::Return]));
        packed.add_scene(Scene::named(
            "other",
            &[
                Statement::new(&line("There.")),
                Statement::new(&[Code::Void, Code::TunnelReturn]),
            ],
        ));
        vm(&packed)
    }

    #[test]
    fn a_run_within_a_scene_stops_before_an_instruction_of_another() {
        let mut vm = scenes(Code::jump_sym("other"));
        let here = vm.run(&within("start")).stop;
        assert!(matches!(here, Stop::Beat { .. }), "{here:?}");

        for steps in [1, 0] {
            let left = vm.run(&within("start"));
            let scene = "other".into();
            assert_eq!((left.stop, left.steps), (Stop::Left { scene }, steps));
            assert_eq!(left.standing.status, Status::Paused);
        }
        let there = run(&mut vm);
        assert_ne!(there, here);
        assert!(matches!(there, Stop::Beat { .. }));
    }

    #[test]
    fn a_run_within_a_scene_goes_through_a_tunnel_it_enters_and_a_function_it_calls() {
        let mut vm = scenes(Code::tunnel("other"));
        let options = RunOptions {
            beats: Beats::Pass,
            ..within("start")
        };

        let ran = vm.run(&options);
        assert!(matches!(ran.stop, Stop::Ended { .. }), "{:?}", ran.stop);
        assert_eq!(ran.diagnostics, []);

        vm.reset(Some(1));
        let left = vm.run(&within("nowhere")).stop;
        assert_eq!(
            left,
            Stop::Left {
                scene: "start".into()
            }
        );
    }

    #[test]
    fn a_scene_that_a_tunnel_entered_is_left_where_a_function_enters_it_again_without_the_run_s() {
        let mut packed = Packed::new();
        packed.scene(&[Statement::new(&[
            Code::tunnel("helper"),
            Code::Void,
            Code::TunnelReturn,
        ])]);
        packed.function(Function::named("goes").body(&[
            Code::tunnel("start"),
            Code::call("again", 0),
            Code::Return,
        ]));
        packed.function(Function::named("again").body(&[Code::tunnel("helper"), Code::Return]));
        let helper = [Code::Int(1), Code::Pop, Code::Void, Code::TunnelReturn];
        packed.add_scene(Scene::named("helper", &[Statement::new(&helper)]));
        let mut vm = vm(&packed);
        let goes = StartTarget::Flow {
            name: "goes",
            arguments: &[],
        };
        vm.start(&goes, None).unwrap();

        let left = vm.run(&within("start"));

        let scene = "helper".into();
        assert_eq!((left.stop, left.steps), (Stop::Left { scene }, 12));
    }

    /// A scene of three lines.
    fn lines() -> Vm<Silent> {
        let mut packed = Packed::new();
        packed.scene(&["One.", "Two.", "Three."].map(|words| Statement::new(&line(words))));
        vm(&packed)
    }

    #[test]
    fn a_run_that_passes_lines_goes_on_to_the_end_and_records_what_runs_that_stop_do() {
        let mut stopping = lines();
        while !matches!(run(&mut stopping), Stop::Ended { .. }) {}
        let mut passing = lines();
        let mut options = RunOptions {
            beats: Beats::Pass,
            ..RunOptions::default()
        };

        let ran = passing.run(&options);

        assert!(matches!(ran.stop, Stop::Ended { last: None, .. }));
        let waited = |vm: &Vm<Silent>| -> Vec<bool> {
            vm.history().iter().map(|record| record.waited).collect()
        };
        assert_eq!(waited(&passing), waited(&stopping));

        passing.reset(Some(1));
        options.history = History::Skip;
        passing.run(&options);
        assert!(passing.history().is_empty());
    }

    #[test]
    fn a_limit_reached_with_the_last_instruction_of_a_passed_line_leaves_the_story_ready() {
        let options = |steps| RunOptions {
            beats: Beats::Pass,
            steps: Some(steps),
            ..RunOptions::default()
        };
        for (steps, status) in [(1, Status::Paused), (2, Status::Ready), (3, Status::Paused)] {
            let mut vm = lines();
            let ran = vm.run(&options(steps));
            assert_eq!((ran.stop, ran.steps), (Stop::StepLimit, steps));
            assert_eq!(ran.standing.status, status);
        }
        let mut vm = lines();
        vm.run(&options(2));
        let mut plain = lines();
        run(&mut plain);
        assert_eq!(run(&mut vm), run(&mut plain));
    }
}
