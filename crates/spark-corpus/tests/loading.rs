//! Saves over the programs of the corpus that the VM plays, one in fifteen of them: a story that is loaded plays on as the story that was saved.
//!
//! Each story is played in steps that stop inside its lines and between them. Before each step a snapshot is captured, and a save is written of it. Each save is then loaded into a story of its own, which has to stand where the saved one stood and to do in its next steps what that one did. A step that read something no save holds, as the identity that a table is written as is, may answer otherwise, so its result is not compared. Neither is the instruction that was executed last, which a loaded story does not know.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;

use spark_corpus::{Area, CorpusHost, areas, program};
use spark_program::{Address, Program};
use spark_vm::{
    RunOptions, RunResult, Save, SaveHistory, SnapshotKind, Standing, Status, Stop, Vm, VmOptions,
};

/// How many steps a story is played for.
const STEPS: usize = 16;

/// How many steps a story takes again from each save.
const AGAIN: usize = 3;

/// How many instructions each step may execute, in turn.
const LENGTHS: [Option<u64>; 4] = [Some(2), Some(9), None, Some(40)];

/// What a step did, and where it left the story.
#[derive(Debug, PartialEq)]
struct Outcome {
    /// What the step returned, or `None` where it read something a save does not hold.
    returned: Option<String>,
    standing: Standing,
    stack: Vec<Address>,
}

/// `standing` without the instruction that was executed last.
fn known(standing: Standing) -> Standing {
    Standing {
        previous: None,
        ..standing
    }
}

/// `ran` without the instruction that was executed last.
fn shown(mut ran: RunResult) -> String {
    ran.standing = known(ran.standing);
    match &mut ran.stop {
        Stop::Choices { menu } => menu.site = None,
        Stop::Ended { address, .. } => *address = None,
        Stop::Beat { .. } | Stop::StepLimit | Stop::DepthLimit => {}
    }
    format!("{ran:?}")
}

/// Takes the step numbered `step`: a choice where the story shows a menu, and otherwise a run.
fn take_step(vm: &mut Vm<CorpusHost>, step: usize) -> Outcome {
    let returned = if vm.standing().status == Status::Choosing {
        let shown = [step % 3, 0].map(|index| vm.choose(index));
        Some(format!("{shown:?}"))
    } else {
        let mut options = RunOptions::default();
        options.steps = LENGTHS[step % LENGTHS.len()];
        options.record_beat_addresses = true;
        let ran = vm.run(&options);
        (ran.ambient_reads == 0).then(|| shown(ran))
    };
    Outcome {
        returned,
        standing: known(vm.standing()),
        stack: vm.stack(),
    }
}

/// Plays the program `packed` and loads a save of each snapshot on the way. `false` for a program the VM does not run.
fn plays_on_from_every_save(packed: &[u8], case: &str) -> bool {
    let program = Arc::new(Program::from_bytes(packed).unwrap());
    let library = Arc::new(spark_stdlib::library());
    let options = VmOptions::default();
    let Ok((mut vm, _)) = Vm::new(program, library, CorpusHost::new(), options) else {
        return false;
    };
    let mut saves: Vec<String> = Vec::new();
    let mut first: Vec<Outcome> = Vec::new();
    for step in 0..STEPS {
        let snapshot = vm.capture(SnapshotKind::Delta);
        let save = vm.to_save_at(snapshot, "", SaveHistory::History);
        saves.push(save.unwrap());
        first.push(take_step(&mut vm, step));
    }
    let (mut loaded, _) = vm.sibling(CorpusHost::new(), options);
    for (from, text) in saves.iter().enumerate() {
        let save = Save::parse(text).unwrap();
        let load = loaded.load_save(&save);
        let load = load.unwrap_or_else(|error| panic!("{case}, save {from}: {error}\n{text}"));
        assert!(load.report.exact, "{case}, save {from}: {load:?}");
        let mut warnings = load.report.warnings.iter();
        let is_of_a_value = |warning: &String| warning.contains("names nothing in this program");
        assert!(warnings.all(is_of_a_value), "{case}, save {from}: {load:?}");
        for (step, before) in first.iter().enumerate().skip(from).take(AGAIN) {
            let again = take_step(&mut loaded, step);
            let same = again.returned.is_none()
                || before.returned.is_none()
                || again.returned == before.returned;
            assert!(
                same && again.standing == before.standing && again.stack == before.stack,
                "{case}, save {from}, step {step}:\n{before:#?}\n{again:#?}\n{text}"
            );
        }
    }
    true
}

#[test]
fn a_loaded_story_plays_on_as_the_story_that_was_saved() {
    let mut played = 0;
    for area in areas().unwrap() {
        let area = Area::read(&area).unwrap();
        for name in area.case_names().step_by(15) {
            let packed = program(area.name(), name).unwrap();
            let case = format!("{}/{name}", area.name());
            played += usize::from(plays_on_from_every_save(&packed, &case));
        }
    }
    assert!(played > 400, "only {played} programs were played");
}
