//! What the cases of the corpus do not show of a story's values: what a start goes on from, what hears of a change, and what a load that is refused leaves.

use alloc::borrow::ToOwned;
use alloc::string::ToString;
use alloc::vec;
use alloc::vec::Vec;

use spark_corpus::{Code, Packed, Statement};

use super::{ReseedError, SaveValue, SaveValues, SkipReason, SkippedValue, StartPreset};
use crate::fixture::{Silent, declared, draw, library, number, run, vm, vm_with};
use crate::heap::{Table, Tracking};
use crate::literal::{Literal, LiteralEntry, LiteralTable};
use crate::native::Builtin;
use crate::save::Save;
use crate::snapshot::SnapshotKind;
use crate::value::SurfaceValue;
use crate::vm::{RunOptions, StartTarget, Status, Vm, VmOptions};

/// A story that declares `rolled` as what `rolls` computes, and whose scene `start` shows two lines and then draws a number into `drawn`.
fn story(rolls: Code) -> Packed {
    let line = |words: &str| Statement::new(&[Code::text(words), Code::Newline]);
    let mut packed = Packed::new();
    packed.declare(Statement::new(&[rolls, Code::global("rolled")]));
    let draws = Statement::new(&[
        Code::call_std("draw", 0),
        Code::global("drawn"),
        Code::text("three"),
        Code::Newline,
    ]);
    packed.scene(&[line("one"), line("two"), draws]);
    packed
}

fn value(key: &str, value: Literal) -> SaveValue {
    SaveValue {
        key: key.to_owned(),
        value,
    }
}

fn held(values: &SaveValues, key: &str) -> Option<Literal> {
    let held = values.values.iter().find(|held| held.key == key);
    held.map(|held| held.value.clone())
}

fn from(preset: &StartPreset, vm: &mut Vm<Silent>) -> Vec<SkippedValue> {
    let started = vm.start(&StartTarget::Beginning, Some(preset)).unwrap();
    assert!(started.declared.diagnostics.is_empty());
    started.skipped
}

#[test]
fn a_start_goes_on_from_the_draw_the_turn_and_the_visits_that_the_values_of_a_run_hold() {
    let mut played = vm(&story(Code::Int(1)));
    played.start(&StartTarget::Beginning, None).unwrap();
    played.start(&StartTarget::Beginning, None).unwrap();
    for _ in 0..3 {
        run(&mut played);
    }
    let values = played.save_values();
    assert_ne!(values.draw, 0);
    assert_eq!(
        (values.turn, values.visited_at.get("visits:start")),
        (1, Some(&1))
    );
    let Some(Literal::Number(seed)) = held(&values, "seed") else {
        panic!("a seed is a number")
    };
    let of_run = values.values.iter().filter(|held| held.key != "seed");

    let preset = StartPreset {
        seed: seed as i64,
        values: of_run.cloned().collect(),
        draw: Some(values.draw),
        turn: Some(5),
        visited_at: values.visited_at.clone(),
    };
    let mut started = vm(&story(Code::Int(1)));
    assert_eq!(from(&preset, &mut started), []);

    let begun = started.save_values();
    assert_eq!((begun.draw, begun.turn), (values.draw, 5));
    assert_eq!(held(&begun, "visits:start"), Some(Literal::Number(3.0)));
    assert_eq!(begun.visited_at.get("visits:start"), Some(&5));
    for vm in [&mut played, &mut started] {
        vm.start(&StartTarget::Beginning, None).unwrap();
        for _ in 0..3 {
            run(vm);
        }
    }
    assert_eq!(started.global("drawn"), played.global("drawn"));
}

#[test]
fn a_count_that_a_preset_sets_was_visited_on_the_turn_it_says_or_on_the_one_before_the_start() {
    let preset = |visited_at: &[(&str, i64)]| StartPreset {
        values: vec![value("visits:start.side", Literal::Number(2.0))],
        turn: Some(7),
        visited_at: visited_at
            .iter()
            .map(|(key, turn)| ((*key).to_owned(), *turn))
            .collect(),
        ..StartPreset::default()
    };
    let mut packed = Packed::new();
    let side = Statement::label("start.side");
    packed.scene(&[Statement::new(&[Code::Done]), side]);
    let mut vm = vm(&packed);

    for (visited_at, turn) in [(&[("visits:start.side", 3)][..], 3), (&[], 6)] {
        assert_eq!(from(&preset(visited_at), &mut vm), []);
        let begun = vm.save_values();
        assert_eq!(begun.turn, 7);
        assert_eq!(begun.visited_at.get("visits:start.side"), Some(&turn));
    }
}

#[test]
fn a_preset_s_values_are_skipped_in_their_order_and_one_of_another_key_is_unknown() {
    let preset = StartPreset {
        values: vec![
            value("visits:start", Literal::Number(-1.0)),
            value("store:rolled.a", Literal::Nil),
            value("store:rolled", Literal::Number(4.0)),
            value("seed", Literal::Number(4.0)),
            value("visits:nowhere", Literal::Number(4.0)),
        ],
        ..StartPreset::default()
    };
    let mut vm = vm(&story(Code::Int(1)));

    let skipped = from(&preset, &mut vm);

    let skipped: Vec<_> = skipped
        .iter()
        .map(|skipped| (skipped.key.as_str(), skipped.reason))
        .collect();
    assert_eq!(
        skipped,
        [
            ("visits:start", SkipReason::WrongType),
            ("store:rolled.a", SkipReason::UnknownKey),
            ("seed", SkipReason::UnknownKey),
            ("visits:nowhere", SkipReason::UnknownKey),
        ]
    );
    assert_eq!(vm.global("rolled"), Ok(number(4.0)));
}

#[test]
fn a_story_that_was_updated_or_written_to_takes_no_seed_and_one_made_anew_takes_its_own() {
    let (mut vm, _) = declared(&story(Code::call_std("draw", 0)));
    assert_eq!(vm.reseed(7), Err(ReseedError::Drawn));
    vm.reset(Some(7));
    let rolled = vm.global("rolled");

    assert_eq!(vm.reseed(7), Ok(()));

    assert_eq!(
        (vm.global("rolled"), vm.standing().untouched),
        (rolled, true)
    );
    vm.set_global("rolled", &number(1.0)).unwrap();
    assert_eq!(vm.reseed(7), Err(ReseedError::Touched));
}

#[test]
fn a_change_is_a_write_of_the_story_s_and_one_that_is_skipped_is_none() {
    let mut vm = vm(&story(Code::Int(1)));
    vm.track_writes(Tracking::On);
    let still = vm.capture_beat(SnapshotKind::Keyframe);

    let skipped = vm.apply_save_values(&[value("store:none", Literal::Nil)]);

    assert_eq!(skipped.len(), 1);
    assert!(vm.standing().untouched);
    assert_eq!(vm.capture_beat(SnapshotKind::Delta), still);

    let seed = value("seed", Literal::Number(3.0));
    let changes = [value("store:rolled", Literal::Number(3.0)), seed];
    assert_eq!(vm.apply_save_values(&changes), []);

    assert!(!vm.standing().untouched);
    assert_ne!(vm.capture_beat(SnapshotKind::Delta), still);
    let summary = vm.take_write_summary();
    assert_eq!(summary.globals, [b"rolled"[..].into()]);
    assert!(summary.random);
}

#[test]
fn a_change_of_a_local_that_a_global_is_bound_to_changes_the_global() {
    let mut vm = vm(&Packed::of_scene(&[
        Code::Int(1),
        Code::local("x"),
        Code::var_ptr("x"),
        Code::global("bound"),
        Code::text("Line."),
        Code::Newline,
        Code::Done,
    ]));
    vm.run(&RunOptions::default());
    vm.track_changes(Tracking::On);

    let change = value("local:0:x", Literal::Number(5.0));
    assert_eq!(vm.apply_save_values(&[change]), []);

    assert_eq!(vm.global("bound"), Ok(number(5.0)));
    let changed: Vec<_> = vm.take_changes().globals.into_iter().collect();
    assert_eq!(changed, [b"bound".to_vec().into_boxed_slice()]);
}

#[test]
fn a_table_that_the_library_or_the_globals_are_read_through_has_no_literal_form_and_takes_no_field()
{
    let mut library = library();
    library.define("math.floor", Builtin::new(draw));
    let mut packed = Packed::new();
    for name in ["math", "_G"] {
        let kept = alloc::format!("kept_{name}");
        packed.declare(Statement::new(&[Code::get(name), Code::global(&kept)]));
    }
    let coins = [Code::str("coins"), Code::Int(1)];
    let bag = [Code::MakeTable { pairs: 1 }, Code::global("bag")];
    packed.declare(Statement::new(&[coins, bag].concat()));
    let takes = [Code::get("math"), Code::set("bag")];
    packed.scene(&[Statement::new(&takes), Statement::new(&[Code::Done])]);
    let mut vm = vm_with(&packed, library);
    for name in ["kept_math", "kept__G"] {
        assert!(
            matches!(vm.global(name), Ok(SurfaceValue::Map(_))),
            "{name}"
        );
    }

    let keys = vm.save_values().values.into_iter().map(|held| held.key);

    let listed = ["seed", "store:bag", "store:bag.coins", "visits:start"];
    assert_eq!(keys.collect::<Vec<_>>(), listed);
    run(&mut vm);
    let library = vm.global("bag");
    let skipped = vm.apply_save_values(&[value("store:bag.coins", Literal::Number(2.0))]);
    assert_eq!(skipped[0].reason, SkipReason::UnknownKey);
    assert_eq!(vm.global("bag"), library);
}

#[test]
fn a_save_whose_values_say_what_none_says_is_refused_and_leaves_the_story_as_it_stood() {
    let mut vm = vm(&story(Code::Int(1)));
    run(&mut vm);
    let text = vm.to_save("").unwrap().text;
    run(&mut vm);
    let (standing, values, history) = (vm.standing(), vm.save_values(), vm.history());

    for broken in [
        text.replace("\"storySeed\":", "\"storySeed\":\"\",\"was\":"),
        text.replace("\"rolled\":1", "\"rolled\":{}"),
        text.replace("\"beats\":", "\"were\":"),
    ] {
        assert_ne!(broken, text);
        let save = Save::parse(&broken).unwrap();
        let error = vm.load_save_values(&save).unwrap_err();
        assert!(error.to_string().starts_with("The save holds "), "{error}");
        assert_eq!(vm.standing(), standing);
        assert_eq!(
            (vm.save_values(), vm.history()),
            (values.clone(), history.clone())
        );
    }

    vm.load_save_values(&Save::parse(&text).unwrap()).unwrap();
    assert_eq!(vm.standing().status, Status::Stopped);
    assert_eq!(vm.history(), []);
    assert_eq!(
        held(&vm.save_values(), "store:rolled"),
        Some(Literal::Number(1.0))
    );
}

#[test]
fn the_values_of_a_loaded_save_stay_through_a_collection_and_go_when_the_story_is_placed() {
    let mut packed = Packed::new();
    let holds = Statement::new(&[
        Code::str("kept"),
        Code::str("words"),
        Code::MakeTable { pairs: 1 },
        Code::local("held"),
        Code::text("one"),
        Code::Newline,
    ]);
    packed.scene(&[holds, Statement::new(&[Code::text("two"), Code::Newline])]);
    let mut played = vm(&packed);
    run(&mut played);
    let save = Save::parse(&played.to_save("").unwrap().text).unwrap();
    let (mut vm, _) = played.sibling(Silent::default(), VmOptions::default());
    vm.load_save_values(&save).unwrap();

    while !vm.story.heap.wants_collection() {
        let filler = Table::with_capacity(4096, 0).unwrap();
        vm.story.heap.new_table(filler);
    }
    assert_eq!(vm.apply_save_values(&[]), []);

    let entry = LiteralEntry {
        key: Some(Literal::String(b"kept"[..].into())),
        value: Literal::String(b"words"[..].into()),
    };
    let table = Literal::Table(LiteralTable {
        entries: vec![entry],
        partial: false,
    });
    let locals = vm.save_values().frames.remove(0).scopes.concat();
    assert_eq!(locals.len(), 1);
    assert_eq!(locals[0].value, Some(table));
    let change = value("local:0:held", Literal::Bool(true));
    assert_eq!(vm.apply_save_values(&[change]), []);
    let locals = vm.save_values().frames.remove(0).scopes.concat();
    assert_eq!(locals[0].value, Some(Literal::Bool(true)));

    vm.start(&StartTarget::Beginning, None).unwrap();

    assert_eq!(vm.save_values().frames.remove(0).scopes.concat(), []);
}
