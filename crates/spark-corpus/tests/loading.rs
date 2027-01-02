//! Saves over the programs that `loading.txt` names, some six hundred cases of the corpus: a story that is loaded plays on as the story that was saved.
//!
//! Each story is played in steps that stop inside its lines and between them. Before each step a snapshot is captured, and a save is written of it. The save is loaded at once where it was written, which has to give the state the story was in, as its digest tells, and the snapshot is restored. Each save is then loaded into a story of its own, which has to stand where the saved one stood and to do in its next steps what that one did. A step that read something no save holds, as the identity that a table is written as is, may answer otherwise, so its result is not compared. Neither is the instruction that was executed last, which a loaded story does not know.
//!
//! The list names programs whose states a save holds whole, so a case that is new to the corpus changes nothing here, and a name that the corpus has no case for is passed over. Most of the corpus could be on it. What could not is a program whose story writes to a field that a definition or an instance does not store, changes a definition's metatable or defines a kind as it plays, which no save holds, whichever VM writes it. Nor could one that holds two story texts that are equal, or the same results twice: a load makes one text of the two and two results of the one.

#![cfg(test)]

extern crate alloc;

use alloc::collections::BTreeMap;
use alloc::sync::Arc;

use spark_corpus::{Area, CorpusHost, areas, program};
use spark_program::{Address, Program};
use spark_vm::{
    Placement, RunOptions, RunResult, Save, SaveHistory, SnapshotKind, Standing, Status, Stop, Vm,
    VmOptions,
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
        Stop::Choices { menu } | Stop::Chose { menu, .. } => menu.site = None,
        Stop::Ended { address, .. } => *address = None,
        Stop::Beat { .. }
        | Stop::StepLimit
        | Stop::DepthLimit
        | Stop::Decision { .. }
        | Stop::Left { .. } => {}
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
        if vm.standing().at.is_some() {
            let state = vm.snapshot_digest(snapshot);
            vm.load_save(&Save::parse(&saves[step]).unwrap()).unwrap();
            let loaded = vm.capture(SnapshotKind::Delta);
            let same = vm.snapshot_digest(loaded) == state;
            assert!(same, "{case}, save {step}, another state: {}", saves[step]);
            vm.restore(snapshot, Placement::Exact).unwrap();
        }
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

/// How many lines a story shows for a save of its whole history.
const LINES: usize = 7;

/// The digest of the state that each record of the history of `vm` stands for.
fn states(vm: &mut Vm<CorpusHost>) -> Vec<Option<u64>> {
    let records = vm.history().into_iter();
    let states = records.map(|record| vm.snapshot_digest(record.snapshot));
    states.collect()
}

/// Has the program have no place for the beat numbered `beat` of the text `save`, which stays as it is otherwise: each body that its position is in is one that the save lists nowhere.
fn displace(save: &mut String, beat: usize) {
    const LISTING: &str = r#"{"s":"#;
    let mut beats = save.match_indices(r#"{"flags":"#);
    let (at, _) = beats.nth(beat).unwrap();
    let after = |from: usize, words: &str| {
        let found = save.get(from..).unwrap().find(words);
        from + found.unwrap()
    };
    let start = after(at, r#""position":"#);
    let end = after(start, r#""a":"#);
    let position = save.get(start..end).unwrap();
    let position = position.replace(LISTING, &format!("{LISTING}9999"));
    save.replace_range(start..end, &position);
}

/// Plays the program `packed` line by line, and after each line loads a save of its history into a story of its own, whole and with the program having no place for the oldest beats. Each beat of the loaded history has to have the state that the beat had when it was saved. Not compared is a beat that ended a body of statements: the state names the body the story was in last, and a save the flow.
fn holds_each_beat_of_every_save(packed: &[u8], case: &str) -> bool {
    let program = Arc::new(Program::from_bytes(packed).unwrap());
    let library = Arc::new(spark_stdlib::library());
    let options = VmOptions::default();
    let Ok((mut vm, _)) = Vm::new(program, library, CorpusHost::new(), options) else {
        return false;
    };
    let mut limits = RunOptions::default();
    limits.steps = Some(5000);
    let mut at_ends = Vec::new();
    for line in 0..LINES {
        if vm.standing().status == Status::Choosing {
            assert!(vm.choose(0).is_ok(), "{case}");
        }
        vm.run(&limits);
        if vm.standing().status != Status::Ready {
            continue;
        }
        let text = vm.to_save("").unwrap();
        let saved = states(&mut vm);
        if vm.standing().at.is_none() {
            at_ends.extend(saved.last().copied());
        }
        let mut save = text.clone();
        for (beat, then) in (0..saved.len()).map(|beat| (beat, &saved[beat..])) {
            let (mut other, _) = vm.sibling(CorpusHost::new(), options);
            let load = other.load_save(&Save::parse(&save).unwrap());
            assert!(load.is_ok(), "{case}, line {line}: {load:?}");
            let loaded = states(&mut other);
            let mut both = loaded.iter().zip(then);
            let is_same = both.all(|(now, then)| now == then || at_ends.contains(then));
            assert!(
                is_same && loaded.len() == then.len(),
                "{case}, line {line}, from beat {beat}: {loaded:?} for {then:?} {text}"
            );
            displace(&mut save, beat);
        }
    }
    true
}

/// Has `check` go through each program that the list names and the corpus has.
fn check_each(check: fn(&[u8], &str) -> bool) {
    let areas = areas().unwrap();
    let areas: BTreeMap<String, Area> = areas
        .iter()
        .map(|area| Area::read(area).unwrap())
        .map(|area| (area.name().to_owned(), area))
        .collect();
    let mut played = 0;
    for case in include_str!("loading.txt").lines() {
        let (area, name) = case.split_once('/').unwrap();
        let held = areas.get(area);
        if held.is_some_and(|area| area.case_names().any(|held| held == name)) {
            played += usize::from(check(&program(area, name).unwrap(), case));
        }
    }
    assert!(played > 400, "only {played} programs were played");
}

#[test]
fn each_beat_of_a_loaded_history_has_the_state_it_was_saved_in() {
    check_each(holds_each_beat_of_every_save);
}

#[test]
fn a_loaded_story_plays_on_as_the_story_that_was_saved() {
    check_each(plays_on_from_every_save);
}
