//! Saves over the programs of the corpus that the VM plays, one in fifteen of them: a story that is loaded plays on as the story that was saved.
//!
//! Each story is played in steps that stop inside its lines and between them. Before each step a snapshot is captured, and a save is written of it. The save is loaded at once where it was written, which has to give the state the story was in, as its digest tells, and the snapshot is restored. Each save is then loaded into a story of its own, which has to stand where the saved one stood and to do in its next steps what that one did. A step that read something no save holds, as the identity that a table is written as is, may answer otherwise, so its result is not compared. Neither is the instruction that was executed last, which a loaded story does not know. The programs that change what no save holds are left out by name, and so are those whose state alone a load says otherwise, of the comparison of states.

#![cfg(test)]

extern crate alloc;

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

/// The programs whose stories write to a field that a definition or an instance does not store, or change a definition's metatable. A save holds neither, whichever VM writes it, so such a story does not play on as the one that was saved.
const LOSE_WHAT_NO_SAVE_HOLDS: [&str; 20] = [
    "define-property-enclosing-locals/keeps-the-fields-that-read-no-local-before-the-function-runs",
    "definition-held-by-property-4443/through-the-property-changes-the-definition",
    "held-block-metatable-4845/a-held-definition-that-no-block-is-written-over-loses-what-its-9bfcc68c",
    "held-block-metatable-4845/while-the-definition-itself-loses-what-its-metatable-gave-and-h-9b62c65f",
    "new-without-init-4448/a-kind-held-by-a-name",
    "new-without-init-4448/a-table-in-braces",
    "new-without-init-4448/an-item-made-in-a-scene-saves-and-loads-its-store-properties-gi-2f553b8e",
    "new-without-init-4448/item-blade",
    "packed-luau-values-3220/emits-make-closure-for-functions-and-define-methods-with-and-wi-e9c5ec7c",
    "partly-written-blocks-4467/in-a-table-that-new-is-given-by-its-name-is-that-table-c9e2218f",
    "partly-written-blocks-4467/in-the-table-that-new-is-given-is-that-table-591f341d",
    "partly-written-blocks-4467/is-a-copy-of-a-variable-s-table-when-an-override-writes-an-empty-block",
    "partly-written-blocks-4467/is-a-copy-of-a-variable-s-table-when-an-override-writes-the-val-50365c18",
    "partly-written-blocks-4467/is-a-copy-without-the-kind-s-fields-when-an-override-writes-int-a02eefd5",
    "partly-written-blocks-4467/keeps-every-field-of-the-blocks-in-it-when-setmetatable-gives-i-3b63141c",
    "partly-written-blocks-4467/reads-a-field-of-a-block-that-the-arguments-replace-when-luau-reads-it",
    "partly-written-blocks-4467/reads-a-method-of-a-block-that-the-arguments-replace-when-luau-reads-it",
    "partly-written-blocks-4467/reads-the-kind-s-field-after-the-scene-changes-it",
    "partly-written-blocks-4467/that-a-definition-writes-reads-the-other-fields-as-they-are-now-5361e850",
    "partly-written-blocks-4467/that-an-override-writes-reads-the-other-fields-as-they-are-now-ad4e9fb3",
];

/// The programs that play on alike after a load, and whose state a load says otherwise. Most write a field of an instance or a definition that it does not store, and do not read it again. Two hold the numbers that an override takes away, which a load notes in the order of their places, and one has the same results twice on the stack, which a load gives each a place of its own. No script can tell those three.
const STAND_OTHERWISE: [&str; 11] = [
    "new-without-init-4448/a-table-a-function-returns",
    "new-without-init-4448/an-init-gets-a-made-object-it-is-given",
    "new-without-init-4448/false",
    "nil-in-override-4299/and-what-a-scene-writes-there-counts-like-any-other-value",
    "nil-in-override-4299/the-items-after-a-gap-3",
    "nil-in-override-4299/the-numbers-beside-a-name-4",
    "partly-written-blocks-4467/is-a-copy-of-a-variable-s-table-when-an-override-writes-a-constant",
    "partly-written-blocks-4467/is-a-copy-with-the-kind-s-fields-over-a-block-that-the-definition-writes",
    "partly-written-blocks-4467/with-numbered-items-is-as-long-as-its-own-and-the-kind-s-items-together",
    "program-call-arguments/indexes-the-instance-new-builds",
    "stdlib-batch-2/integer-inputs-return-0-at-the-lattice-corners",
];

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
            let same = same || STAND_OTHERWISE.contains(&case);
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

/// More programs whose stories define a kind or a definition as they play, or write to a field that one does not store. They play on alike all the same, and a fresh story that loads their save stands otherwise.
const DEFINE_AS_THEY_PLAY: [&str; 10] = [
    "define-property-enclosing-locals/evaluates-a-computed-key-of-a-global-after-a-local-s-property-w-812e5c39",
    "define-property-enclosing-locals/reads-locals-in-a-call-through-the-local",
    "define-property-enclosing-locals/reads-the-function-s-variable-arguments-in-a-list-for-a-define-of-a-kind",
    "define-table-values-4137/in-a-definition-a-function-builds-a-table-with-a-reference-and-f3ea89a3-2",
    "definition-held-by-property-4443/with-a-field-of-the-definition-written",
    "held-block-metatable-saves-4845/a-save-of-a-definition-that-setmetatable-gave-another-metatable-2ad25f0b",
    "partly-written-blocks-4467/asks-the-function-that-setmetatable-gave-the-kind-s-block-for-a-48138ef3",
    "partly-written-blocks-4467/is-the-block-of-the-other-definition",
    "partly-written-blocks-4467/over-a-held-definition-that-overrides-write-is-sorted-by-a-fiel-b9279688",
    "unfinished-field-assignment-3897/above-a-b-read-is-reported-and-the-other-fields-that-read-a-loc-4250f816",
];

/// How many lines a story shows for a save of its whole history.
const LINES: usize = 7;

/// The digest of the state that each record of the history of `vm` stands for.
fn states(vm: &mut Vm<CorpusHost>) -> Vec<Option<u64>> {
    let records = vm.history().into_iter();
    let states = records.map(|record| vm.snapshot_digest(record.snapshot));
    states.collect()
}

/// Has the program have no place for the beat numbered `beat` of the text `save`, which stays as it is otherwise.
fn displace(save: &mut String, beat: usize) {
    const FLOW: &str = r#""flow":""#;
    let mut beats = save.match_indices(r#"{"flags":"#);
    let (at, _) = beats.nth(beat).unwrap();
    let after = |from: usize, words: &str| {
        let mut found = save.match_indices(words).map(|(at, _)| at + words.len());
        found.find(|at| *at > from).unwrap()
    };
    let name = after(after(at, r#""position":"#), FLOW);
    save.insert_str(name, "no ");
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

#[test]
fn each_beat_of_a_loaded_history_has_the_state_it_was_saved_in() {
    let mut played = 0;
    for area in areas().unwrap() {
        let area = Area::read(&area).unwrap();
        for name in area.case_names().step_by(15) {
            let case = format!("{}/{name}", area.name());
            let otherwise = [
                &LOSE_WHAT_NO_SAVE_HOLDS[..],
                &STAND_OTHERWISE,
                &DEFINE_AS_THEY_PLAY,
            ];
            if otherwise.concat().contains(&&*case) {
                continue;
            }
            let packed = program(area.name(), name).unwrap();
            played += usize::from(holds_each_beat_of_every_save(&packed, &case));
        }
    }
    assert!(played > 400, "only {played} programs were played");
}

#[test]
fn a_loaded_story_plays_on_as_the_story_that_was_saved() {
    let mut played = 0;
    for area in areas().unwrap() {
        let area = Area::read(&area).unwrap();
        for name in area.case_names().step_by(15) {
            let packed = program(area.name(), name).unwrap();
            let case = format!("{}/{name}", area.name());
            if LOSE_WHAT_NO_SAVE_HOLDS.contains(&&*case) {
                continue;
            }
            played += usize::from(plays_on_from_every_save(&packed, &case));
        }
    }
    assert!(played > 400, "only {played} programs were played");
}
