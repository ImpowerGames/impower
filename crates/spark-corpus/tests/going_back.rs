//! Snapshots over the programs of the corpus that the VM plays, one in three of them: a story that goes back to a snapshot plays on as it did from there.
//!
//! Each story is played in steps that stop inside its lines and between them, with a snapshot before each step. It then goes back to the snapshots out of order and takes the same steps again, and each has to do what it did the first time. A step that read something the story does not hold, as the identity that a table is written as is, may answer otherwise the second time, so its result is not compared.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;

use spark_corpus::{Area, CorpusHost, areas, program};
use spark_program::{Address, Program};
use spark_vm::{Placement, RunOptions, SnapshotId, SnapshotKind, Standing, Status, Vm, VmOptions};

/// How many steps a story is played for.
const STEPS: usize = 24;

/// How many steps a story takes again from each snapshot it goes back to.
const AGAIN: usize = 3;

/// How many instructions each step may execute, in turn.
const LENGTHS: [Option<u64>; 4] = [Some(2), Some(9), None, Some(40)];

/// What a step did, and where it left the story.
#[derive(Debug, PartialEq)]
struct Outcome {
    /// What the step returned, or `None` where it read something the story does not hold.
    returned: Option<String>,
    standing: Standing,
    stack: Vec<Address>,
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
        (ran.ambient_reads == 0).then(|| format!("{ran:?}"))
    };
    Outcome {
        returned,
        standing: vm.standing(),
        stack: vm.stack(),
    }
}

/// Plays the program `packed`, goes back to each snapshot on the way and plays on from it. `false` for a program the VM does not run.
fn plays_again_from_every_snapshot(packed: &[u8], case: &str) -> bool {
    let program = Arc::new(Program::from_bytes(packed).unwrap());
    let library = Arc::new(spark_stdlib::library());
    let options = VmOptions::default();
    let Ok((mut vm, _)) = Vm::new(program, library, CorpusHost::new(), options) else {
        return false;
    };
    let mut taken: Vec<SnapshotId> = Vec::new();
    let mut first: Vec<Outcome> = Vec::new();
    for step in 0..STEPS {
        let kind = if step % 5 == 0 {
            SnapshotKind::Keyframe
        } else {
            SnapshotKind::Delta
        };
        taken.push(vm.capture(kind));
        first.push(take_step(&mut vm, step));
    }
    for order in 0..STEPS {
        let from = order * 7 % STEPS;
        let placement = [Placement::Translated, Placement::Exact][order % 2];
        assert_eq!(vm.restore(taken[from], placement), Ok(()), "{case}");
        for (step, before) in first.iter().enumerate().skip(from).take(AGAIN) {
            let again = take_step(&mut vm, step);
            let same = again.returned.is_none()
                || before.returned.is_none()
                || again.returned == before.returned;
            assert!(same, "{case}, step {step}: {before:#?}\n{again:#?}");
            assert_eq!(
                (&again.standing, &again.stack),
                (&before.standing, &before.stack),
                "{case}, step {step}"
            );
        }
    }
    true
}

#[test]
fn a_story_plays_on_from_every_snapshot_as_it_did_the_first_time() {
    let mut cases = Vec::new();
    for area in areas().unwrap() {
        let read = Area::read(&area).unwrap();
        let names = read
            .case_names()
            .map(|case| (area.clone(), case.to_owned()));
        cases.extend(names);
    }
    let sampled = cases.iter().step_by(3);
    let played = sampled.filter(|(area, case)| {
        let packed = program(area, case).unwrap();
        plays_again_from_every_snapshot(&packed, &format!("{area}/{case}"))
    });

    let played = played.count();
    assert!(played > 1000, "{played} programs were played");
}
