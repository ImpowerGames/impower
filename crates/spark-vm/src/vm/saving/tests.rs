//! What a save of a story keeps of it, shown by loading the save into another VM of the same program.

use alloc::boxed::Box;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;
use core::mem;

use spark_corpus::{Code, Packed, Scene, Statement};
use spark_program::IntrinsicOp;

use super::{LoadError, WriteSaveError};
use crate::debug::VariableScope;
use crate::fixture::{Silent, library, number, run, vm_with};
use crate::heap::{BlockPlace, Closure, NativeIterator, Role, Table, TableId, Tracking, Userdata};
use crate::native::{Builtin, LOOP_STEP, Library, NativeContext, NativeFault};
use crate::save::Save;
use crate::search::WriteSummary;
use crate::snapshot::{BeatRecord, History, Placement, SaveHistory, SnapshotId, SnapshotKind};
use crate::story_part::StoryPart;
use crate::value::Value;
use crate::vm::{Answer, Frames, Position, RunOptions, Status, Stop, Vm, VmOptions};

/// A library function that a test only names.
fn does_nothing(_context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    Ok(0)
}

/// The tests' library, with a namespace and the step of a loop.
fn with_namespace() -> Library {
    let mut library = library();
    library.define("math.floor", Builtin::new(does_nothing));
    library.define("string.len", Builtin::new(does_nothing));
    library.define(LOOP_STEP, Builtin::new(does_nothing));
    library
}

/// A story of three lines, which names the globals `t` and `u` and the function `f`.
fn story() -> Vm<Silent> {
    let line = |words: &str| Statement::new(&[Code::text(words), Code::Newline]);
    let names = Statement::new(&[
        Code::Nil,
        Code::global("t"),
        Code::Nil,
        Code::global("u"),
        Code::text("one"),
        Code::Newline,
    ]);
    let mut packed = Packed::new();
    packed.function(spark_corpus::Function::named("f").body(&[Code::Void, Code::Return]));
    packed.scene(&[names, line("two"), line("three")]);
    vm_with(&packed, with_namespace())
}

/// [`story`] once its first line was played.
fn begun() -> Vm<Silent> {
    let mut vm = story();
    run(&mut vm);
    vm
}

fn give(vm: &mut Vm<Silent>, name: &str, value: Value) {
    let story = &mut vm.story;
    let name = story.heap.find(name.as_bytes()).unwrap();
    let slot = story.globals.slot_of(name).unwrap();
    story.globals.set(slot, value, &mut story.heap);
}

fn held(vm: &Vm<Silent>, name: &str) -> Value {
    let story = &vm.story;
    let name = story.heap.find(name.as_bytes()).unwrap();
    let slot = story.globals.slot_of(name).unwrap();
    story.globals.get(slot, &story.heap).unwrap()
}

/// The table that the global `name` holds.
fn table_in<'vm>(vm: &'vm Vm<Silent>, name: &str) -> &'vm Table {
    let table = table_id(held(vm, name));
    vm.story.heap.table(table).unwrap()
}

fn table_id(value: Value) -> TableId {
    value_table(value).unwrap_or_else(|| panic!("{value:?} is no table"))
}

fn value_table(value: Value) -> Option<TableId> {
    if let Value::Table(table) = value {
        Some(table)
    } else {
        None
    }
}

fn string(vm: &mut Vm<Silent>, bytes: &[u8]) -> Value {
    Value::String(vm.story.heap.intern(bytes))
}

fn loaded_into(text: &str, vm: &mut Vm<Silent>) {
    let save = Save::parse(text).unwrap();
    vm.check_save(&save).unwrap();
    let loaded = vm.load_save(&save).unwrap();
    assert!(loaded.report.exact, "{loaded:?}");
    assert_eq!(loaded.report.warnings, Vec::<String>::new());
}

/// Another VM of the program of `vm`, with a save of `vm` loaded.
fn again(vm: &mut Vm<Silent>) -> Vm<Silent> {
    let text = vm.to_save("").unwrap();
    let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
    loaded_into(&text, &mut other);
    other
}

/// `value` as a test compares it: a string by its bytes, and any other object by its kind.
fn shown(vm: &Vm<Silent>, value: Value) -> String {
    if let Value::String(string) = value {
        return alloc::format!("{:?}", vm.story.heap.string(string).unwrap());
    }
    if let Value::Number(number) = value {
        return alloc::format!("{:x}", number.to_bits());
    }
    let shown = alloc::format!("{value:?}");
    shown.split('(').next().unwrap().to_string()
}

fn entries(vm: &Vm<Silent>, name: &str) -> Vec<(String, String)> {
    let places = table_in(vm, name).keyed_places();
    places
        .map(|(key, value)| (shown(vm, key), shown(vm, value)))
        .collect()
}

#[test]
fn a_key_comes_back_as_the_number_the_boolean_or_the_bytes_it_was() {
    let mut vm = begun();
    let strings: [&[u8]; 12] = [
        b"1",
        b"true",
        b"false",
        b"-0",
        b"inf",
        b"1e+21",
        b"\"",
        b"\"1",
        b"01",
        b"",
        b"\xFF\x00",
        "é".as_bytes(),
    ];
    let mut table = Table::new();
    for (place, bytes) in strings.into_iter().enumerate() {
        let key = string(&mut vm, bytes);
        table.set(key, Value::Number(place as f64)).unwrap();
        table.set(Value::Number(-1.0 - place as f64), key).unwrap();
    }
    let numbers = [1.0, 0.5, 1e21, 1e-7, f64::INFINITY, f64::NEG_INFINITY, -7.0];
    for number in numbers {
        table.set(Value::Number(number), Value::Bool(true)).unwrap();
    }
    for boolean in [true, false] {
        table
            .set(Value::Bool(boolean), Value::Number(-0.0))
            .unwrap();
    }
    let nan = Value::Number(f64::NAN);
    table.set(Value::Number(2.0), nan).unwrap();
    let id = vm.story.heap.new_table(table);
    give(&mut vm, "t", Value::Table(id));

    let other = again(&mut vm);

    assert_eq!(entries(&other, "t"), entries(&vm, "t"));
    let (then, now) = (table_in(&vm, "t"), table_in(&other, "t"));
    let sizes = |table: &Table| (table.array_size(), table.hash_size());
    assert_eq!(sizes(now), sizes(then));
}

#[test]
fn an_entry_under_an_object_comes_back_in_its_place_with_the_object_it_was() {
    let mut vm = begun();
    let inner = Value::Table(vm.story.heap.new_table(Table::new()));
    let proxy = Value::Userdata(
        vm.story
            .heap
            .new_userdata(Userdata::new(value_table(inner))),
    );
    let gone = Value::Table(vm.story.heap.new_table(Table::new()));
    let name = string(&mut vm, b"name");
    let mut table = Table::new();
    for (key, value) in [
        (inner, Value::Number(1.0)),
        (name, inner),
        (gone, Value::Number(2.0)),
        (proxy, proxy),
        (Value::Bool(true), inner),
    ] {
        table.set(key, value).unwrap();
    }
    table.set(gone, Value::Nil).unwrap();
    let id = vm.story.heap.new_table(table);
    give(&mut vm, "t", Value::Table(id));
    give(&mut vm, "u", inner);

    let other = again(&mut vm);

    assert_eq!(entries(&other, "t"), entries(&vm, "t"));
    let inner = held(&other, "u");
    let places: Vec<(Value, Value)> = table_in(&other, "t").keyed_places().collect();
    assert_eq!(places[0], (inner, Value::Number(1.0)));
    assert_eq!((places[1].1, places[4].1), (inner, inner));
    let (Value::Userdata(proxy), Value::Userdata(same)) = places[3] else {
        panic!("{places:?}")
    };
    assert_eq!(proxy, same);
    let proxy = other.story.heap.userdata(proxy).unwrap();
    assert_eq!(proxy.metatable().map(Value::Table), Some(inner));
}

#[test]
fn a_table_keeps_the_length_that_its_holes_give_it() {
    for cleared in [2, 4, 7] {
        let mut vm = begun();
        let mut table = Table::with_capacity(8, 0).unwrap();
        for key in 1..=8 {
            table
                .set(Value::Number(f64::from(key)), Value::Bool(true))
                .unwrap();
        }
        table.set(Value::Number(8.0), Value::Nil).unwrap();
        table
            .set(Value::Number(f64::from(cleared)), Value::Nil)
            .unwrap();
        let id = vm.story.heap.new_table(table);
        vm.story.heap.length(id);
        give(&mut vm, "t", Value::Table(id));

        let mut other = again(&mut vm);

        let same = table_id(held(&other, "t"));
        let length = other.story.heap.length(same);
        assert_eq!(length, vm.story.heap.length(id), "{cleared}");
        assert!(length.is_some_and(|length| length < 8));
    }
}

#[test]
fn a_field_that_the_host_wrote_is_in_no_save() {
    let mut vm = begun();
    let [loading, score] = [&b"loading"[..], b"score"].map(|name| string(&mut vm, name));
    let mut table = Table::new();
    table.set(score, Value::Number(1.0)).unwrap();
    let id = vm.story.heap.new_table(table);
    let field = vm.story.heap.set_host_field(id, loading, Value::Bool(true));
    field.unwrap();
    give(&mut vm, "t", Value::Table(id));

    let text = vm.to_save("").unwrap();
    let other = again(&mut vm);

    assert!(!text.contains("loading") && text.contains("score"));
    assert_eq!(table_in(&other, "t").entries().count(), 1);
    assert_eq!(table_in(&vm, "t").get(loading), Value::Bool(true));
}

#[test]
fn closures_that_share_a_variable_share_it_after_a_load_and_so_does_a_global() {
    let mut vm = begun();
    let story = &mut vm.story;
    let program = story.program.clone();
    let function = (0..)
        .map(|number| program.symbol(number).unwrap())
        .find(|symbol| program.symbol_name(*symbol) == Some(b"f"))
        .unwrap();
    let function = crate::value::SymbolRef::new(function.get(), program.generation());
    let slot = story.globals.slot_of(story.heap.find(b"u").unwrap());
    let global = story.globals.cell(slot.unwrap(), &mut story.heap).unwrap();
    let local = story.heap.new_cell(Value::Number(3.0));
    let closures = [(1, vec![local, global]), (2, vec![global, local])];
    let mut table = Table::new();
    for (key, captures) in closures {
        let closure = Closure::new(function, key, captures);
        let closure = Value::Closure(story.heap.new_closure(closure));
        table.set(Value::Number(f64::from(key)), closure).unwrap();
    }
    let id = story.heap.new_table(table);
    give(&mut vm, "t", Value::Table(id));
    give(&mut vm, "u", Value::Number(5.0));

    let mut other = again(&mut vm);

    let closures = [1.0, 2.0].map(|key| {
        let Value::Closure(closure) = table_in(&other, "t").get(Value::Number(key)) else {
            panic!("no closure under {key}")
        };
        other.story.heap.closure(closure).unwrap().clone()
    });
    let [first, second] = &closures;
    assert_eq!((first.arity(), second.arity()), (1, 2));
    assert_eq!(first.function(), function);
    let [local, global] = *first.captures() else {
        panic!("{first:?}")
    };
    assert_eq!(second.captures(), [global, local]);
    assert_eq!(other.story.heap.cell(local), Some(Value::Number(3.0)));
    other.story.heap.set_cell(global, Value::Number(6.0));
    assert_eq!(other.global("u"), Ok(number(6.0)));
}

#[test]
fn the_tables_of_the_library_and_the_table_of_globals_are_those_of_the_loaded_story() {
    let mut vm = begun();
    let globals = vm.story.globals_table();
    let key = string(&mut vm, b"math");
    let name = vm.story.heap.find(b"math").unwrap();
    let math = vm.story.library_value(name);
    let strings = Value::Table(vm.story.string_metatable().unwrap());
    let own = Value::Bool(true);
    let entry = Value::Number(4.0);
    let written = vm.story.heap.table_mut(globals).unwrap().set(own, entry);
    written.unwrap();
    let mut table = Table::new();
    for (key, value) in [
        (key, math),
        (Value::Number(1.0), Value::Table(globals)),
        (Value::Number(2.0), strings),
    ] {
        table.set(key, value).unwrap();
    }
    let id = vm.story.heap.new_table(table);
    give(&mut vm, "t", Value::Table(id));

    let mut other = again(&mut vm);

    let key = string(&mut other, b"math");
    let name = other.story.heap.find(b"math").unwrap();
    let loaded = [key, Value::Number(1.0), Value::Number(2.0)];
    let loaded = loaded.map(|key| table_in(&other, "t").get(key));
    let globals = other.story.globals_table();
    let own_tables = [
        other.story.library_value(name),
        Value::Table(globals),
        Value::Table(other.story.string_metatable().unwrap()),
    ];
    assert_eq!(loaded, own_tables);
    let globals = other.story.heap.table(globals).unwrap();
    assert_eq!(globals.get(own), entry);
    assert!(globals.metatable().is_some());
}

#[test]
fn an_iterator_goes_on_from_its_place() {
    let mut vm = begun();
    let step = vm.story.library.find(LOOP_STEP.as_bytes()).unwrap();
    let mut place = Table::new();
    place.set(Value::Number(1.0), Value::Number(2.0)).unwrap();
    let place = Value::Table(vm.story.heap.new_table(place));
    let state = vec![place, Value::Number(1.0), Value::Bool(true)];
    let iterator = NativeIterator::new(step, state);
    let iterator = Value::Iterator(vm.story.heap.new_iterator(iterator));
    give(&mut vm, "t", iterator);
    run(&mut vm);
    let place = table_id(place);
    let mut table = vm.story.heap.own_table_mut(place).unwrap();
    table.set(Value::Number(1.0), Value::Number(3.0)).unwrap();
    drop(table);

    let other = again(&mut vm);

    let Value::Iterator(iterator) = held(&other, "t") else {
        panic!("no iterator")
    };
    let heap = &other.story.heap;
    let iterator = heap.iterator(iterator).unwrap();
    assert_eq!(iterator.step(), step);
    let [Value::Table(place), rest @ ..] = iterator.state() else {
        panic!("{iterator:?}")
    };
    assert_eq!(rest, [Value::Number(1.0), Value::Bool(true)]);
    let place = heap.table(*place).unwrap();
    assert_eq!(place.get(Value::Number(1.0)), Value::Number(3.0));
}

#[test]
fn a_story_that_was_loaded_goes_back_to_each_beat_of_the_save() {
    let mut vm = story();
    let id = vm.story.heap.new_table(Table::new());
    for count in 0..3 {
        run(&mut vm);
        let mut table = vm.story.heap.table_mut(id).unwrap();
        let key = Value::Number(f64::from(count));
        table.set(key, Value::Bool(true)).unwrap();
        drop(table);
        give(&mut vm, "t", Value::Table(id));
        give(&mut vm, "u", Value::Number(f64::from(count)));
    }
    let mut other = again(&mut vm);
    let was = vm.history();

    let records = other.history();
    assert_eq!(records.len(), was.len());
    let waited: Vec<bool> = records.iter().map(|record| record.waited).collect();
    let before: Vec<bool> = was.iter().map(|record| record.waited).collect();
    assert_eq!(waited, before);
    for (record, was) in records.iter().zip(&was).rev() {
        other
            .restore(record.snapshot, Placement::Translated)
            .unwrap();
        vm.restore(was.snapshot, Placement::Translated).unwrap();
        assert_eq!(other.global("t"), vm.global("t"));
        assert_eq!(other.global("u"), vm.global("u"));
        let (now, then) = (run(&mut other), run(&mut vm));
        assert!(now == then || matches!(then, Stop::Ended { .. }), "{now:?}");
    }
}

#[test]
fn a_global_that_is_assigned_no_longer_is_gone_from_the_beat_that_lost_it() {
    let mut vm = story();
    let beginning = vm.capture(SnapshotKind::Keyframe);
    run(&mut vm);
    let after = vm.to_save("").unwrap();
    vm.restore(beginning, Placement::Translated).unwrap();
    let before = vm.to_save("").unwrap();

    let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
    loaded_into(&after, &mut other);
    assert!(other.global("t").is_ok());
    loaded_into(&before, &mut other);
    assert!(other.global("t").is_err());
}

#[test]
fn writing_a_save_leaves_the_story_and_its_history_as_they_were() {
    let mut vm = begun();
    let caught = vm.capture(SnapshotKind::Keyframe);
    let (standing, history) = (vm.standing(), vm.history());

    let first = vm.to_save("1").unwrap();
    let second = vm.to_save("1").unwrap();
    let at = vm.to_save_at(caught, "1", SaveHistory::History).unwrap();

    assert_eq!((&first, &first), (&second, &at));
    assert_eq!(
        (vm.standing(), vm.history().len()),
        (standing, history.len())
    );
    assert_eq!(vm.capture_beat(SnapshotKind::Delta), caught);
}

#[test]
fn a_story_inside_a_beat_that_kept_no_start_is_not_saved_and_one_that_kept_it_is_saved_from_there()
{
    let steps = |history| RunOptions {
        steps: Some(1),
        history,
        ..RunOptions::default()
    };
    let mut vm = begun();
    let saved = vm.to_save("").unwrap();
    vm.run(&steps(History::Record));
    assert_eq!(vm.standing().status, Status::Paused);
    assert_eq!(vm.to_save("").as_ref(), Ok(&saved));

    let mut vm = begun();
    vm.run(&steps(History::Skip));
    assert_eq!(vm.to_save(""), Err(WriteSaveError::NoBeatStart));
    let inside = vm.capture(SnapshotKind::Delta);
    let text = vm.to_save_at(inside, "", SaveHistory::Beat).unwrap();
    let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
    loaded_into(&text, &mut other);
    assert_eq!(other.standing().status, Status::Paused);
    assert_eq!(run(&mut other), run(&mut vm));
}

#[test]
fn a_save_whose_flow_the_program_does_not_have_is_refused_and_the_story_stands_as_it_stood() {
    let mut packed = Packed::new();
    packed.scene(&[Statement::new(&[Code::jump_sym("aside")])]);
    packed.add_scene(Scene::named("aside", &[line("other"), line("another")]));
    let mut other = vm_with(&packed, with_namespace());
    run(&mut other);
    let aside = other.capture(SnapshotKind::Keyframe);
    let save = other.to_save_at(aside, "", SaveHistory::Beat).unwrap();
    let save = Save::parse(&save).unwrap();
    let mut vm = begun();
    let (standing, history) = (vm.standing(), vm.history());

    let refused = LoadError::Unplaced {
        flow: "aside".into(),
    };
    assert_eq!(vm.check_save(&save), Err(refused.clone()));
    assert_eq!(vm.load_save(&save), Err(refused.clone()));

    assert_eq!((vm.standing(), vm.history()), (standing, history));
    assert_eq!(
        refused.to_string(),
        "The save cannot be placed in this program: in 'aside', no beat it holds can be placed."
    );
    assert!(matches!(run(&mut vm), Stop::Beat { .. }));
}

#[test]
fn a_story_in_a_long_body_of_equal_lines_is_placed_at_its_own_and_not_at_one_like_it() {
    let shows = Statement::new(&[
        Code::get("n"),
        Code::Int(1),
        Code::Intrinsic(IntrinsicOp::Add),
        Code::global("n"),
        Code::text("equal"),
        Code::Newline,
    ]);
    let mut packed = Packed::new();
    packed.declare(declares("n", &[Code::Int(0)]));
    packed.scene(&vec![shows; 1_200]);
    let mut vm = vm_with(&packed, with_namespace());
    for _ in 0..600 {
        run(&mut vm);
    }

    let mut other = again(&mut vm);

    assert_eq!(other.standing().at, vm.standing().at);
    while !matches!(run(&mut other), Stop::Ended { .. }) {}
    assert_eq!(held(&other, "n"), Value::Number(1_200.0));
}

#[test]
fn the_counts_and_the_values_of_a_renamed_scene_go_to_the_scene_of_its_new_name() {
    let story = |name: &str| {
        let lines = [line("one"), line("two"), line("three"), line("four")];
        let held = Statement::new(&[Code::sym(name), Code::global("t")]);
        let mut packed = Packed::new();
        packed.scene(&[held, Statement::new(&[Code::jump_sym(name)])]);
        packed.add_scene(Scene::named(name, &lines));
        packed.declare(declares("t", &[Code::Nil]));
        packed
    };
    let mut vm = vm_with(&story("before"), with_namespace());
    run(&mut vm);
    run(&mut vm);
    let text = vm.to_save("").unwrap();

    let mut other = vm_with(&story("after"), with_namespace());
    loaded_into(&text, &mut other);

    let program = alloc::sync::Arc::clone(other.program());
    let mut symbols = (0..).map_while(|number| program.symbol(number));
    let after = symbols.find(|symbol| program.symbol_name(*symbol) == Some(b"after"));
    let after = after.unwrap();
    let Value::Symbol(named) = held(&other, "t") else {
        panic!("t holds the scene")
    };
    assert_eq!(named.symbol(), after.get());
    let counted = |name: &str| alloc::format!(r#"[{{"n":"{name}"}},1,-1]"#);
    assert!(text.contains(&counted("before")), "{text}");
    let text = other.to_save("").unwrap();
    assert!(text.contains(&counted("after")), "{text}");
    assert_eq!(run(&mut other), run(&mut vm));
}

#[test]
fn a_loaded_story_lists_its_globals_in_the_order_they_were_assigned() {
    let mut vm = story();
    give(&mut vm, "u", Value::Number(1.0));
    give(&mut vm, "t", Value::Number(2.0));
    let names = |vm: &mut Vm<Silent>| {
        let variables = vm.variables(VariableScope::Globals).into_iter();
        variables
            .map(|variable| variable.name)
            .collect::<Vec<Box<[u8]>>>()
    };
    let listed = names(&mut vm);

    let mut other = again(&mut vm);

    assert_eq!(listed, [&b"u"[..], b"t"].map(Box::from));
    assert_eq!(names(&mut other), listed);
    let text = vm.to_save("").unwrap();
    give(&mut other, "t", Value::Nil);
    loaded_into(&text, &mut other);
    assert_eq!(names(&mut other), listed);
}

#[test]
fn loading_a_save_is_no_write_of_the_story_s_and_leaves_the_state_that_was_saved() {
    let mut vm = begun();
    let table = vm.story.heap.new_table(Table::new());
    give(&mut vm, "t", Value::Table(table));
    let kept = vm.capture(SnapshotKind::Keyframe);
    let state = vm.snapshot_digest(kept);
    let text = vm.to_save("").unwrap();
    give(&mut vm, "u", Value::Number(3.0));
    run(&mut vm);
    let played = vm.capture(SnapshotKind::Delta);
    assert_ne!(vm.snapshot_digest(played), state);
    vm.track_writes(Tracking::On);

    loaded_into(&text, &mut vm);

    assert_eq!(vm.take_write_summary(), WriteSummary::default());
    let loaded = vm.capture(SnapshotKind::Delta);
    assert_eq!(vm.snapshot_digest(loaded), state);
    give(&mut vm, "u", Value::Number(4.0));
    assert_eq!(vm.take_write_summary().globals, [Box::from(&b"u"[..])]);
}

/// A line of `words`.
fn line(words: &str) -> Statement {
    Statement::new(&[Code::text(words), Code::Newline])
}

/// The declaration of the global `name` as what `value` leaves.
fn declares(name: &str, value: &[Code]) -> Statement {
    Statement::new(&[value, &[Code::global(name)]].concat())
}

/// Has `vm` play the program `packed` from now on, and its story go back to `snapshot`.
fn update(vm: &mut Vm<Silent>, packed: &[u8], snapshot: SnapshotId) {
    vm.set_program(packed).unwrap();
    vm.restore(snapshot, Placement::Translated).unwrap();
}

#[test]
fn a_function_that_an_update_removed_is_saved_by_its_name_or_its_label_and_comes_back_as_it_was() {
    let story = |functions: &[&str]| {
        let mut packed = Packed::new();
        for name in functions {
            packed.function(spark_corpus::Function::named(name).body(&[Code::Void, Code::Return]));
        }
        let held = |name: &str| {
            if functions.contains(&name) {
                Code::sym(name)
            } else {
                Code::Nil
            }
        };
        packed.declare(declares("t", &[held("twice")]));
        packed.declare(declares("u", &[held("\0fn")]));
        packed.scene(&[line("one"), line("two")]);
        packed
    };
    let was = story(&["twice", "\0fn"]);
    let mut vm = vm_with(&was, with_namespace());
    run(&mut vm);
    let snapshot = vm.capture(SnapshotKind::Keyframe);
    let labels = |vm: &Vm<Silent>| {
        ["t", "u"].map(|name| {
            let Value::Symbol(symbol) = held(vm, name) else {
                panic!("{name} holds no function")
            };
            let (name, label) = vm.story.lost.written(symbol).unwrap();
            (name.map(<[u8]>::to_vec), label.to_vec())
        })
    };

    update(&mut vm, &story(&[]).pack_anew(&was), snapshot);

    let lost = labels(&vm);
    assert_eq!(lost[0].0.as_deref(), Some(&b"twice"[..]));
    assert_eq!(lost[1].0, None);
    let text = vm.to_save("").unwrap();
    let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
    let loaded = other.load_save(&Save::parse(&text).unwrap()).unwrap();
    assert_eq!(loaded.report.warnings.len(), 2);
    assert_eq!(labels(&other), lost);
    assert_eq!(other.to_save("").unwrap(), text);

    let has_it = story(&["twice"]);
    other.set_program(&has_it.pack_anew(&was)).unwrap();
    let back = other.history().pop().unwrap().snapshot;
    other.restore(back, Placement::Translated).unwrap();
    let Value::Symbol(twice) = held(&other, "t") else {
        panic!("t holds no function")
    };
    assert_eq!(twice.generation(), other.program().generation());
}

#[test]
fn a_save_holds_the_beats_of_earlier_versions_where_the_program_of_now_has_them() {
    let bag = [
        Code::str("gold"),
        Code::Int(1),
        Code::MakeTable { pairs: 1 },
    ];
    let spend = Statement::new(&[
        Code::get("t"),
        Code::str("gold"),
        Code::get("t"),
        Code::str("gold"),
        Code::Index,
        Code::Int(1),
        Code::Intrinsic(IntrinsicOp::Add),
        Code::StoreIndex,
        Code::text("spent"),
        Code::Newline,
    ]);
    let story = |lines: &[&str], more: bool| {
        let mut packed = Packed::new();
        packed.declare(declares("t", &bag));
        if more {
            packed.declare(declares("u", &bag));
        }
        let lines = lines.iter().map(|words| line(words));
        packed.scene(&[vec![spend.clone(), spend.clone()], lines.collect()].concat());
        packed
    };
    let was = story(&["three", "four"], false);
    for anew in [false, true] {
        let mut vm = vm_with(&was, with_namespace());
        run(&mut vm);
        run(&mut vm);
        let snapshot = vm.capture(SnapshotKind::Delta);
        let now = story(&["three", "between", "four"], true);
        let now = if anew {
            now.pack_anew(&was)
        } else {
            now.pack()
        };
        update(&mut vm, &now, snapshot);
        run(&mut vm);
        let (standing, history) = (vm.standing(), vm.history());
        let gold = |vm: &Vm<Silent>, name: &str| {
            let key = Value::String(vm.story.heap.find(b"gold").unwrap());
            table_in(vm, name).get(key)
        };
        assert_eq!(gold(&vm, "t"), Value::Number(3.0));

        let text = vm.to_save("").unwrap();

        assert_eq!(vm.standing(), standing);
        let snapshots = |history: &[BeatRecord]| {
            let snapshots = history.iter().map(|record| record.snapshot);
            snapshots.collect::<Vec<_>>()
        };
        assert_eq!(snapshots(&vm.history()), snapshots(&history));
        let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
        loaded_into(&text, &mut other);
        assert_eq!(other.history().len(), history.len());
        assert_eq!(gold(&other, "t"), Value::Number(3.0));
        assert_eq!(gold(&other, "u"), Value::Number(1.0));
        let table = held(&other, "t");
        let first = other.history()[1].snapshot;
        let second = run(&mut other);
        assert_eq!(second, run(&mut vm));
        other.restore(first, Placement::Exact).unwrap();
        assert_eq!(held(&other, "t"), table);
        assert_eq!(gold(&other, "t"), Value::Number(2.0));
    }
}

#[test]
fn what_an_update_gives_a_story_that_went_back_is_saved_by_where_it_stands_in_the_program_of_now() {
    let table = |value: i32| {
        [
            Code::str("n"),
            Code::Int(value),
            Code::MakeTable { pairs: 1 },
        ]
    };
    let story = |late: bool| {
        let mut packed = Packed::new();
        packed.declare(declares("t", &table(1)));
        if late {
            packed.declare(declares("u", &table(7)));
        }
        packed.scene(&[line("one"), line("two"), line("three")]);
        packed
    };
    let was = story(false);
    let mut vm = vm_with(&was, with_namespace());
    run(&mut vm);
    let snapshot = vm.capture(SnapshotKind::Keyframe);
    let first = held(&vm, "t");

    update(&mut vm, &story(true).pack_anew(&was), snapshot);

    assert_eq!(held(&vm, "t"), first);
    let late = held(&vm, "u");
    give(&mut vm, "t", late);
    give(&mut vm, "u", first);
    let text = vm.to_save("").unwrap();
    for anchor in [r#"["t"]"#, r#"["u"]"#] {
        let anchor = alloc::format!("{anchor:?}");
        assert!(text.contains(&*anchor), "no {anchor} in {text}");
    }
    let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
    let own = ["t", "u"].map(|name| held(&other, name));
    loaded_into(&text, &mut other);
    assert_eq!(["u", "t"].map(|name| held(&other, name)), own);
    loaded_into(&text, &mut vm);
    assert_eq!(["u", "t"].map(|name| held(&vm, name)), [first, late]);
}

#[test]
fn a_call_whose_result_is_dropped_drops_it_after_a_load() {
    let body = [Code::text("in"), Code::Newline, Code::Int(1), Code::Return];
    let mut packed = Packed::new();
    packed.function(spark_corpus::Function::named("f").body(&body));
    let ask = [Code::call("f", 0), Code::Pop, Code::Newline];
    packed.scene(&[Statement::new(&ask), line("after"), line("end")]);
    let mut vm = vm_with(&packed, with_namespace());
    let options = RunOptions {
        steps: Some(2),
        ..RunOptions::default()
    };
    vm.run(&options);
    let mut frames = mem::take(&mut vm.story.frames).into_parts();
    let called = &mut frames.last_mut().unwrap().frame;
    let statement = called.return_to.unwrap();
    let after = Position::new(statement.sequence(), statement.entry() + 1, 0);
    called.return_to = Some(after);
    called.answer = Answer::Dropped;
    vm.story.frames = Frames::of_parts(frames);

    let inside = vm.capture(SnapshotKind::Keyframe);
    let text = vm.to_save_at(inside, "", SaveHistory::Beat).unwrap();

    let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
    loaded_into(&text, &mut other);
    let answer = |vm: &Vm<Silent>| vm.story.frames.top().unwrap().answer;
    assert_eq!(answer(&other), Answer::Dropped);
    for _ in 0..4 {
        assert_eq!(run(&mut other), run(&mut vm));
        assert!(vm.story.stack.is_empty() && other.story.stack.is_empty());
    }
}

#[test]
fn a_story_text_that_a_story_holds_twice_is_one_after_a_load() {
    let mut packed = Packed::new();
    for name in ["t", "u"] {
        packed.declare(declares(name, &[Code::Nil]));
    }
    packed.scene(&[line("one"), line("two")]);
    let mut vm = vm_with(&packed, with_namespace());
    run(&mut vm);
    let part = StoryPart::Text {
        text: b"Ace"[..].into(),
    };
    let text = Value::Text(vm.story.heap.new_text(alloc::vec![part]));
    give(&mut vm, "t", text);
    give(&mut vm, "u", text);
    let text = vm.to_save("").unwrap();

    let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
    loaded_into(&text, &mut other);

    let held = ["t", "u"].map(|name| held(&other, name));
    assert!(matches!(held, [Value::Text(one), Value::Text(two)] if one == two));
}

#[test]
fn what_the_host_wrote_in_a_block_that_no_definition_leads_to_or_above_it_is_in_no_save() {
    let mut vm = begun();
    let names = [&b"a"[..], b"b", b"marks", b"loading", b"__index"];
    let [a, b, marks, loading, index] = names.map(|name| string(&mut vm, name));
    let heap = &mut vm.story.heap;
    let mut table = |entries: &[(Value, Value)]| {
        let mut table = Table::new();
        for (key, value) in entries {
            table.hold(*key, *value);
        }
        heap.new_table(table)
    };
    let above = table(&[(a, Value::Number(5.0)), (b, Value::Number(6.0))]);
    let other = table(&[(marks, Value::Table(above))]);
    let metatable = table(&[(index, Value::Table(other))]);
    let holder = table(&[]);
    let block = table(&[(a, Value::Number(7.0))]);
    let place = BlockPlace {
        holder,
        field: marks,
    };
    let role = heap.role_table(Role::Block(place), None);
    for (table, metatable) in [(holder, metatable), (block, role)] {
        let held = heap.table_mut(table);
        held.unwrap().set_metatable(Some(metatable));
    }
    give(&mut vm, "t", Value::Table(block));
    let text = vm.to_save("").unwrap();
    assert!(text.contains(r#""obj":{"a":7,"b":6}"#), "{text}");

    for (table, key) in [(block, loading), (above, loading), (above, b), (block, a)] {
        let written = vm
            .story
            .heap
            .set_host_field(table, key, Value::Number(4242.0));
        written.unwrap();
        let text = vm.to_save("").unwrap();
        assert!(!text.contains("4242"), "{text}");
    }
}

#[test]
fn a_definition_that_a_save_names_is_no_other_table_that_a_global_holds() {
    let table = [Code::str("n"), Code::Int(1), Code::MakeTable { pairs: 1 }];
    let mut packed = Packed::new();
    packed.declare(declares("t", &table));
    packed.declare(declares("u", &[Code::Nil]));
    packed.scene(&[line("one"), line("two")]);
    let mut vm = vm_with(&packed, with_namespace());
    run(&mut vm);
    let text = vm.to_save("").unwrap();
    let own = held(&vm, "t");

    for said in [
        r#""defref":"t""#,
        r#""defref":"t","changed":[]"#,
        r#""within":["t","n"]"#,
    ] {
        let named = alloc::format!(r#""u":{{"objid":900,"obj":{{}},{said}}}"#);
        assert!(text.contains(r#""u":"nil""#));
        let text = text.replacen(r#""u":"nil""#, &named, 1);
        let save = Save::parse(&text).unwrap();
        let (mut other, _) = vm.sibling(Silent::default(), VmOptions::default());
        other.check_save(&save).unwrap();
        other.load_save(&save).unwrap();

        assert_eq!(table_in(&other, "u").metatable(), None, "{said}");
        assert_eq!(table_in(&other, "t").entries().count(), 1, "{said}");
    }
    assert_eq!(held(&vm, "t"), own);
}
