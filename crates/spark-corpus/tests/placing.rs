//! Saves over the edits that the corpus makes to its programs: a save that is loaded into the edited program stands where the story goes back to there.
//!
//! Each program that a case edits is played in steps that stop inside its lines and between them, and the case's first update is applied to a story that stands at each such place. A save that was written before the update and the snapshot it was written of are the same place. The two ways there share the rules for it and little else: one reads what was around the place from the save's text, and the other from the program the snapshot was captured in. So the two stories have to stand at the same place, with as many calls and in the same state.
//!
//! Three kinds of place are another matter, and the test passes over them. A snapshot whose statements the program still holds stays in them, where a save looks for each. So does one inside a loop that the program still holds, whatever its code is now, and a save goes on after a loop whose code is another. And a save follows a flow to its new name, where a snapshot's frame of it is dropped.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;

use spark_corpus::{Area, CorpusHost, areas, program, updates};
use spark_program::{Address, Program};
use spark_vm::{
    Placement, RunOptions, Save, SaveHistory, SnapshotKind, Standing, Status, Vm, VmOptions,
};

/// How many steps a story is played for.
const STEPS: usize = 24;

/// The case whose first update renames the flow that a tunnel entered.
const RENAMED: &str =
    "save-placement/returns-from-a-tunnel-into-the-scene-to-where-the-tunnel-was-entered";

/// How many instructions each step may execute, in turn.
const LENGTHS: [Option<u64>; 4] = [Some(3), None, Some(7), Some(20)];

/// Takes the step numbered `step`: a choice where the story shows a menu, and otherwise a run.
fn take_step(vm: &mut Vm<CorpusHost>, step: usize) {
    if vm.standing().status == Status::Choosing {
        let _ = vm.choose(step % 3).or_else(|_| vm.choose(0));
        return;
    }
    let mut options = RunOptions::default();
    options.steps = LENGTHS[step % LENGTHS.len()];
    vm.run(&options);
}

/// Where the story of `vm` stands, without the instruction that was executed last, which no save says.
fn place(vm: &Vm<CorpusHost>) -> (Standing, Vec<Address>) {
    let standing = Standing {
        previous: None,
        ..vm.standing()
    };
    (standing, vm.stack())
}

/// A VM of the program `packed`, or `None` where the VM does not run it.
fn vm_of(packed: &[u8]) -> Option<Vm<CorpusHost>> {
    let program = Arc::new(Program::from_bytes(packed).unwrap());
    let library = Arc::new(spark_stdlib::library());
    let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
    made.ok().map(|(vm, _)| vm)
}

#[test]
fn a_save_stands_in_an_edited_program_where_its_snapshot_does() {
    let (mut exact, mut warned, mut unplaced) = (0, 0, 0);
    for area in areas().unwrap() {
        let area = Area::read(&area).unwrap();
        for name in area.case_names() {
            let case = format!("{}/{name}", area.name());
            let edits = updates(area.name(), name).unwrap();
            let Some(edit) = edits.first().filter(|_| case != RENAMED) else {
                continue;
            };
            let packed = program(area.name(), name).unwrap();
            for length in 0..STEPS {
                let Some(mut vm) = vm_of(&packed) else {
                    continue;
                };
                for step in 0..length {
                    take_step(&mut vm, step);
                }
                let snapshot = vm.capture(SnapshotKind::Keyframe);
                let save = vm.to_save_at(snapshot, "", SaveHistory::Beat).unwrap();
                let save = Save::parse(&save).unwrap();
                let is_taken = vm.set_program(&edit.update).is_ok();
                if !is_taken || vm.can_restore(snapshot, Placement::Exact) {
                    continue;
                }
                let restored = vm.restore(snapshot, Placement::Translated);
                let there = restored.is_ok().then(|| place(&vm));
                let loaded = vm.load_save(&save);
                let here = loaded.is_ok().then(|| place(&vm));
                let warnings = loaded.map(|loaded| loaded.report.warnings);
                let warnings = warnings.unwrap_or_else(|_| {
                    unplaced += 1;
                    Vec::new()
                });
                if warnings.iter().any(|told| told.contains("the loop's code")) {
                    continue;
                }
                assert_eq!(here, there, "{case}, step {length}: {warnings:?}");
                if here.is_some() && warnings.is_empty() {
                    exact += 1;
                } else if here.is_some() {
                    warned += 1;
                }
            }
        }
    }
    let counted = format!("{exact} exact, {warned} warned, {unplaced} unplaced");
    assert!(exact > 50 && warned > 20 && unplaced > 20, "{counted}");
}
