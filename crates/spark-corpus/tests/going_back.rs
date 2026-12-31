//! Snapshots over the programs of the corpus that the VM plays, one in three of them: a story that goes back to a snapshot plays on as it did from there, and comes to states whose digests are those it came to the first time.
//!
//! Each story is played in steps that stop inside its lines and between them, with a snapshot before each step. It then goes back to the snapshots out of order and takes the same steps again, and each has to do what it did the first time. A step that read something the story does not hold, as the identity that a table is written as is, may answer otherwise the second time, so neither its result nor the digest of what follows it is compared.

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
    let mut digests: Vec<Option<u64>> = Vec::new();
    let mut first: Vec<Outcome> = Vec::new();
    for step in 0..STEPS {
        let kind = if step % 5 == 0 {
            SnapshotKind::Keyframe
        } else {
            SnapshotKind::Delta
        };
        taken.push(vm.capture(kind));
        first.push(take_step(&mut vm, step));
        if step % 2 == 0 {
            digests.extend(
                taken[digests.len()..]
                    .iter()
                    .map(|id| vm.snapshot_digest(*id)),
            );
        }
    }
    digests.extend(
        taken[digests.len()..]
            .iter()
            .map(|id| vm.snapshot_digest(*id)),
    );
    assert_told_apart(&digests, &first, case);
    for order in 0..STEPS {
        let from = order * 7 % STEPS;
        let placement = [Placement::Translated, Placement::Exact][order % 2];
        assert_eq!(vm.restore(taken[from], placement), Ok(()), "{case}");
        let mut is_told = true;
        for (step, before) in first.iter().enumerate().skip(from).take(AGAIN) {
            let kinds = [SnapshotKind::Delta, SnapshotKind::Keyframe];
            for kind in kinds.into_iter().take(if step == from { 2 } else { 1 }) {
                let here = vm.capture(kind);
                let digest = vm.snapshot_digest(here);
                assert!(digest.is_some(), "{case}, step {step}");
                if is_told {
                    assert_eq!(digest, digests[step], "{case}, step {step}, {kind:?}");
                }
                vm.release_snapshot(here);
            }
            let again = take_step(&mut vm, step);
            let same = again.returned.is_none()
                || before.returned.is_none()
                || again.returned == before.returned;
            assert!(same, "{case}, step {step}: {before:#?}\n{again:#?}");
            is_told &= again.returned.is_some() && before.returned.is_some();
            assert_eq!(
                (&again.standing, &again.stack),
                (&before.standing, &before.stack),
                "{case}, step {step}"
            );
        }
    }
    true
}

/// Holds `digests`, those of the states that each of `steps` began in, to being those of one state only where the two steps did the same.
fn assert_told_apart(digests: &[Option<u64>], steps: &[Outcome], case: &str) {
    for (index, step) in steps.iter().enumerate() {
        for other in 0..index {
            let like = |step: usize| step % LENGTHS.len();
            if digests[index] == digests[other]
                && like(index) == like(other)
                && index % 3 == other % 3
            {
                let both = [&step.returned, &steps[other].returned];
                let is_same = both.iter().any(|returned| returned.is_none()) || both[0] == both[1];
                assert!(is_same, "{case}, steps {other} and {index}: {both:#?}");
            }
        }
    }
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
