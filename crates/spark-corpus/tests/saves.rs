//! What a load leaves alone, what the beats of a save are one after another, and what a save says of what is easily lost: constants, the host's fields, zeros, cleared fields and keys, and the lists a caller takes changes from.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;
use core::time::Duration;
use std::time::Instant;

use serde_json::{Value, json};
use spark_corpus::{
    Body, BodyKind, ChoiceMark, Code, CorpusHost, Function, Packed, Scene, Statement, program,
};
use spark_program::{CaptureForm, IntrinsicOp, Program};
use spark_vm::{
    HostField, Literal, LoadError, OnError, Placement, RunOptions, Save, SaveHistory, SaveValue,
    SnapshotKind, Status, Stop, StoryPart, SurfaceValue, Tracking, VariableScope, Vm, VmOptions,
};

fn vm_of(packed: &[u8]) -> Vm<CorpusHost> {
    let program = Arc::new(Program::from_bytes(packed).unwrap());
    let library = Arc::new(spark_stdlib::library());
    let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
    made.unwrap().0
}

/// The VM of the case `name` of the area `area`.
fn case(area: &str, name: &str) -> Vm<CorpusHost> {
    vm_of(&program(area, name).unwrap())
}

fn sibling(vm: &Vm<CorpusHost>) -> Vm<CorpusHost> {
    vm.sibling(CorpusHost::new(), VmOptions::default()).0
}

fn line(words: &str) -> Statement {
    Statement::new(&[Code::text(words), Code::Newline])
}

/// `text` with `from`, which it holds, in the place of `to`.
fn changed(text: &str, from: &str, to: &str) -> String {
    assert!(text.contains(from), "no {from} in {text}");
    text.replacen(from, to, 1)
}

/// The statement that makes the local `name` a function over the locals `captures`, whose code is `body`.
fn local_closure(name: &str, symbol: &str, captures: &[&str], body: &[Code]) -> Statement {
    let mut code = vec![Code::Sym(symbol.into())];
    code.extend(captures.iter().map(|name| Code::VarPtr((*name).into())));
    let captured = u32::try_from(captures.len()).unwrap();
    code.push(Code::MakeClosure {
        captures: captured,
        arity: 0,
    });
    code.push(Code::local(name));
    let entry = u32::try_from(code.len()).unwrap() + 1;
    code.push(Code::Jump {
        to: entry + captured + 3,
    });
    code.extend(captures.iter().rev().map(|name| Code::local(name)));
    code.extend([Code::EnterBlock(0), Code::Void, Code::Return]);
    let body = Body {
        statements: vec![Statement::new(body)],
        resume: entry + captured + 1,
        break_to: None,
        scopes: 0,
        kind: BodyKind::Function,
    };
    Statement::new(&code).block(body).export(symbol, entry)
}

fn unreadable(error: Result<(), LoadError>) -> bool {
    matches!(error, Err(LoadError::Unreadable { .. }))
}

#[test]
fn a_constant_keeps_its_value_whatever_a_save_says_of_it() {
    let limit = "a-constant-is-still-an-inspectable-runtime-global";
    let mut vm = case("const-save-isolation", limit);
    let text = vm.to_save("").unwrap();
    let frame = r#""temps":[{"LIMIT":999},{}],"upvalues":[{"^var":"LIMIT","ci":0}]"#;
    let save = Save::parse(&changed(&text, r#""temps":[{},{}]"#, frame)).unwrap();

    assert!(unreadable(vm.check_save(&save)));
    assert!(vm.load_save(&save).is_err());
    assert_eq!(vm.global("LIMIT"), Ok(SurfaceValue::Number(6.0)));
}

#[test]
fn a_check_refuses_what_a_load_refuses_once_the_story_read_the_library() {
    let mut packed = Packed::new();
    let reads = [
        Code::get("math"),
        Code::Pop,
        Code::text("one"),
        Code::Newline,
    ];
    packed.scene(&[Statement::new(&reads), line("two")]);
    let mut vm = vm_of(&packed.pack());
    vm.run(&RunOptions::default());
    vm.run(&RunOptions::default());
    let text = vm.to_save("").unwrap();
    let tables: Vec<String> = (100..140)
        .map(|id| format!(r#"{{"objid":{id},"obj":{{}}}}"#))
        .collect();
    let stack = format!(r#""evalStack":[{}]"#, tables.join(","));
    let text = changed(&text, r#""evalStack":[]"#, &stack);

    for id in 100..140 {
        let damaged = format!(r#""tables":[{{"objid":{id},"obj":{{"bad":"no token"}}}}]"#);
        let save = Save::parse(&changed(&text, r#""tables":[]"#, &damaged)).unwrap();

        assert!(unreadable(vm.check_save(&save)), "{id}");
        assert!(vm.load_save(&save).is_err(), "{id}");
    }
}

#[test]
fn a_check_takes_a_name_of_the_program_s_for_the_kind_of_object_that_a_load_finds() {
    let function = Body {
        statements: vec![Statement::new(&[Code::Int(1), Code::Return])],
        resume: 2,
        break_to: None,
        scopes: 0,
        kind: BodyKind::Function,
    };
    let declares = [
        Code::Jump { to: 4 },
        Code::EnterBlock(0),
        Code::Void,
        Code::Return,
        Code::Sym("\0fn".into()),
        Code::MakeClosure {
            captures: 0,
            arity: 0,
        },
        Code::global("c"),
    ];
    let mut packed = Packed::new();
    packed.declare(Statement::new(&declares).block(function).export("\0fn", 1));
    packed.scene(&[line("one")]);
    let mut vm = vm_of(&packed.pack());
    let text = vm.to_save("").unwrap();
    let named = r#"{"objref":999,"anchor":"[\"c\"]","is":"closure"}"#;
    let says = |member: &str| {
        let text = changed(
            &text,
            &format!(r#""{member}":[]"#),
            &format!(r#""{member}":[{named}]"#),
        );
        Save::parse(&text).unwrap()
    };

    let in_the_line = says("output");
    assert!(unreadable(vm.check_save(&in_the_line)));
    assert!(vm.load_save(&in_the_line).is_err());

    let on_the_stack = says("evalStack");
    assert_eq!(vm.check_save(&on_the_stack), Ok(()));
    assert!(vm.load_save(&on_the_stack).is_ok());
}

#[test]
fn a_zero_that_became_negative_after_the_oldest_beat_is_negative_after_a_load() {
    let mut packed = Packed::new();
    packed.declare(Statement::new(&[Code::Num(0.0), Code::global("x")]));
    let negate = [Code::Num(-0.0), Code::set("y"), Code::Void, Code::Return];
    let read = [Code::get("y"), Code::Return];
    packed.function(Function::named("make").statements(&[
        Statement::new(&[Code::Num(0.0), Code::local("y")]),
        local_closure("negate", "negate_fn", &["y"], &negate),
        local_closure("read", "read_fn", &["y"], &read),
        Statement::new(&[
            Code::get("negate"),
            Code::global("negate"),
            Code::get("read"),
            Code::global("read"),
            Code::Void,
            Code::Return,
        ]),
    ]));
    packed.function(Function::named("captured").body(&[
        Code::get("read"),
        Code::call_value(0),
        Code::Return,
    ]));
    packed.scene(&[
        Statement::new(&[
            Code::call("make", 0),
            Code::Pop,
            Code::text("one"),
            Code::Newline,
        ]),
        Statement::new(&[
            Code::Num(-0.0),
            Code::set("x"),
            Code::get("negate"),
            Code::call_value(0),
            Code::Pop,
            Code::text("two"),
            Code::Newline,
        ]),
        line("three"),
    ]);
    let mut vm = vm_of(&packed.pack());
    vm.run(&RunOptions::default());
    vm.run(&RunOptions::default());
    let save = Save::parse(&vm.to_save("").unwrap()).unwrap();
    let mut other = sibling(&vm);
    other.load_save(&save).unwrap();

    let captured = other.call("captured", &[]).unwrap().values;
    for value in [&other.global("x").unwrap(), &captured[0]] {
        let SurfaceValue::Number(number) = value else {
            panic!("{value:?}")
        };
        assert_eq!(number.to_bits(), (-0.0_f64).to_bits());
    }
}

#[test]
fn a_stored_field_that_the_story_cleared_is_cleared_after_a_load_of_one_beat() {
    let mut packed = Packed::new();
    packed.declare(Statement::new(&[
        Code::str("hp"),
        Code::Int(5),
        Code::str("__storeProps"),
        Code::Int(1),
        Code::str("hp"),
        Code::MakeTable { pairs: 1 },
        Code::MakeTable { pairs: 2 },
        Code::str("foe"),
        Code::str(""),
        Code::str(""),
        Code::call_std("__def", 4),
        Code::global("foe"),
    ]));
    let clears = [
        Code::get("foe"),
        Code::str("hp"),
        Code::Nil,
        Code::StoreIndex,
        Code::text("one"),
        Code::Newline,
    ];
    packed.scene(&[Statement::new(&clears), line("two")]);
    let mut vm = vm_of(&packed.pack());
    vm.run(&RunOptions::default());
    let snapshot = vm.capture(SnapshotKind::Delta);
    let text = vm.to_save_at(snapshot, "", SaveHistory::Beat).unwrap();
    let mut other = sibling(&vm);
    assert_ne!(other.global("foe"), vm.global("foe"));

    other.load_save(&Save::parse(&text).unwrap()).unwrap();

    assert_eq!(other.global("foe"), vm.global("foe"));
}

#[test]
fn a_caller_hears_of_a_changed_field_that_shares_a_definition_s_name_though_the_metatable_is_frozen()
 {
    let told = |is_frozen: bool| {
        let mut packed = Packed::new();
        packed.declare(Statement::new(&[
            Code::str("hp"),
            Code::Int(5),
            Code::str("__storeProps"),
            Code::Int(1),
            Code::str("hp"),
            Code::MakeTable { pairs: 1 },
            Code::MakeTable { pairs: 2 },
            Code::str("foe"),
            Code::str(""),
            Code::str(""),
            Code::call_std("__def", 4),
            Code::global("foe"),
        ]));
        packed.declare(Statement::new(&[
            Code::MakeTable { pairs: 0 },
            Code::str("hp"),
            Code::str("foe"),
            Code::str(""),
            Code::call_std("__def", 4),
            Code::Pop,
        ]));
        let metatable = [Code::get("foe"), Code::call_std("getmetatable", 1)];
        let freezes: &[Code] = if is_frozen {
            &[Code::call_std("table.freeze", 1)]
        } else {
            &[]
        };
        let shows = [Code::Pop, Code::text("one"), Code::Newline];
        let first = Statement::new(&[&metatable, freezes, &shows].concat());
        packed.scene(&[first, line("two")]);
        let mut vm = vm_of(&packed.pack());
        vm.run(&RunOptions::default());
        vm.track_writes(Tracking::On);
        vm.track_changes(Tracking::On);
        let change = |hp| SaveValue {
            key: "store:foe.hp".into(),
            value: Literal::Number(hp),
        };

        assert_eq!(vm.apply_save_values(&[change(9.0)]), []);

        let values = vm.save_values().values;
        assert!(values.contains(&change(9.0)));
        (vm.take_write_summary().tables, vm.take_changes().tables)
    };

    let (written, changed) = told(true);

    assert_eq!((written.len(), changed.len()), (1, 1));
    assert_eq!((written, changed), told(false));
}

#[test]
fn a_cleared_key_that_nothing_can_name_again_is_in_no_save() {
    let mut packed = Packed::new();
    packed.declare(Statement::new(&[
        Code::MakeTable { pairs: 0 },
        Code::global("t"),
    ]));
    let makes_garbage = [
        Code::Str(vec![b'a'; 1024]),
        Code::Int(200),
        Code::call_std("string.rep", 2),
        Code::Pop,
        Code::Void,
        Code::Return,
    ];
    packed.function(Function::named("churn").body(&makes_garbage));
    packed.scene(&[Statement::new(&[
        Code::str("abc"),
        Code::str("."),
        Code::call_std("string.gmatch", 2),
        Code::local("it"),
        Code::get("t"),
        Code::get("it"),
        Code::Int(1),
        Code::StoreIndex,
        Code::get("t"),
        Code::get("it"),
        Code::Nil,
        Code::StoreIndex,
        Code::Nil,
        Code::set("it"),
        Code::call("churn", 0),
        Code::Pop,
        Code::call("churn", 0),
        Code::Pop,
        Code::text("one"),
        Code::Newline,
    ])]);
    let mut vm = vm_of(&packed.pack());
    vm.run(&RunOptions::default());

    let save = Save::parse(&vm.to_save("").unwrap()).unwrap();

    assert_eq!(vm.check_save(&save), Ok(()));
    assert!(vm.load_save(&save).is_ok());
}

#[test]
fn a_save_that_names_one_list_of_variables_many_times_over_is_refused_soon() {
    let mut packed = Packed::new();
    packed.scene(&[line("one")]);
    let mut vm = vm_of(&packed.pack());
    let variables: Vec<String> = (0..4000)
        .map(|place| format!(r#""{place}":{{"^var":"a","ci":0}}"#))
        .collect();
    let function = r#"{"is":"closure","obj":{"__closure_fn":{"^symsave":"{\"n\":\"start\"}"},"__closure_upvals":{"objref":1},"__closure_user_arity":0}}"#;
    let list = format!(r#"{{"objid":1,"obj":{{{}}}}}"#, variables.join(","));
    let stack = [&[&*list][..], &vec![function; 40_000]].concat().join(",");
    let text = vm.to_save("").unwrap();
    let text = changed(
        &text,
        r#""evalStack":[]"#,
        &format!(r#""evalStack":[{stack}]"#),
    );
    let save = Save::parse(&text).unwrap();

    let began = Instant::now();
    assert!(unreadable(vm.check_save(&save)));
    assert!(began.elapsed() < Duration::from_secs(600));
}

#[test]
fn a_load_adds_nothing_to_what_a_caller_is_told_was_written_and_takes_nothing_from_it() {
    let field = "a-save-keeps-a-change-to-the-type-s-stored-field-and-loading-it-b269fb65";
    let mut vm = case("define-named-after-field-saves", field);
    vm.run(&RunOptions::default());
    let save = Save::parse(&vm.to_save("").unwrap()).unwrap();
    vm.track_writes(Tracking::On);
    vm.track_changes(Tracking::On);

    vm.load_save(&save).unwrap();

    let written = vm.take_write_summary();
    assert!(
        written.globals.is_empty() && written.tables.is_empty(),
        "{written:?}"
    );
    let changes = vm.take_changes();
    assert!(
        changes.globals.is_empty() && changes.tables.is_empty(),
        "{changes:?}"
    );
}

#[test]
fn a_change_from_before_a_load_is_still_told_after_it_and_a_first_read_reads_what_was_loaded() {
    let tracked = "a-tracked-call-returns-its-reads-and-passes-a-table-by-id";
    let mut vm = case("reactive", tracked);
    let save = Save::parse(&vm.to_save("").unwrap()).unwrap();
    vm.track_changes(Tracking::On);
    let worth = vm.call_tracked("worth", &[], OnError::Stops).unwrap();
    let was = vm.global("gold").unwrap();
    vm.set_global("gold", &SurfaceValue::Number(900.0)).unwrap();

    vm.load_save(&save).unwrap();

    let changes = vm.take_changes();
    assert!(changes.globals.iter().any(|name| **name == *b"gold"));
    assert_eq!(vm.global("gold"), Ok(was));
    let again = vm.call_tracked("worth", &[], OnError::Stops).unwrap();
    assert_eq!(again.values, worth.values);
    let names = |globals: &[Box<[u8]>]| {
        let mut names = globals.to_vec();
        names.sort();
        names
    };
    assert_eq!(names(&again.reads.globals), names(&worth.reads.globals));
    assert!(vm.take_changes().globals.is_empty());
}

#[test]
fn a_field_that_the_host_wrote_in_a_table_of_the_program_s_is_there_after_a_load() {
    let mut packed = Packed::new();
    packed.declare(Statement::new(&[
        Code::str("gold"),
        Code::Int(5),
        Code::MakeTable { pairs: 1 },
        Code::global("bag"),
    ]));
    packed.scene(&[line("one"), line("two")]);
    let mut vm = vm_of(&packed.pack());
    vm.run(&RunOptions::default());
    let save = Save::parse(&vm.to_save("").unwrap()).unwrap();
    let loading = HostField {
        global: "bag",
        within: &[],
        field: "loading",
    };
    vm.set_host_field(loading, &SurfaceValue::Bool(true))
        .unwrap();
    let held = vm.global("bag");

    vm.load_save(&save).unwrap();

    assert_eq!(vm.global("bag"), held);
}

#[test]
fn an_instruction_of_a_statement_that_reads_otherwise_is_none_that_the_line_came_from() {
    let limit = "a-constant-is-still-an-inspectable-runtime-global";
    let mut vm = case("const-save-isolation", limit);
    let mut one = RunOptions::default();
    one.steps = Some(1);
    one.record_beat_addresses = true;
    vm.run(&one);
    let snapshot = vm.capture(SnapshotKind::Delta);
    let text = vm.to_save_at(snapshot, "", SaveHistory::Beat).unwrap();
    let mut all = RunOptions::default();
    all.record_beat_addresses = true;
    let untouched = {
        let mut other = sibling(&vm);
        other.load_save(&Save::parse(&text).unwrap()).unwrap();
        other.run(&all).beat_addresses
    };

    for place in [
        r#"{\"l\":[[999,0]],\"p\":\"ffffffffffffffff\",\"o\":0,\"f\":\"start\"}"#,
        r#"{\"l\":[[-1,0]],\"p\":\"ffffffffffffffff\",\"o\":0,\"f\":\"start\"}"#,
    ] {
        let held = format!(r#""paused":true,"heldAddresses":["{place}"]"#);
        let save = Save::parse(&changed(&text, r#""paused":true"#, &held)).unwrap();
        let mut other = sibling(&vm);
        other.load_save(&save).unwrap();

        assert_eq!(other.run(&all).beat_addresses, untouched, "{place}");
    }
}

/// The save that `text` is, once `change` changed it.
fn rewritten(text: &str, change: impl FnOnce(&mut Value)) -> Save {
    let mut save: Value = serde_json::from_str(text).unwrap();
    change(&mut save);
    Save::parse(&save.to_string()).unwrap()
}

/// Has the program have no place for the beat numbered `beat` of `save`.
fn displace(save: &mut Value, beat: usize) {
    let levels = save["beats"][beat]["position"]["st"]["levels"].as_array_mut();
    for level in levels.unwrap() {
        level["s"] = json!(9999);
    }
}

fn number_from(vm: &mut Vm<CorpusHost>, function: &str) -> SurfaceValue {
    vm.call(function, &[]).unwrap().values.remove(0)
}

/// A function that gives what the global function `held` gives.
fn asks(name: &str, held: &str) -> Function {
    Function::named(name).body(&[Code::get(held), Code::call_value(0), Code::Return])
}

fn global_names(vm: &mut Vm<CorpusHost>) -> Vec<String> {
    let globals = vm.variables(VariableScope::Globals).into_iter();
    let names = globals.map(|global| String::from_utf8_lossy(&global.name).into_owned());
    names.collect()
}

/// A story whose scene makes a table and a function over a variable, both of which its locals alone lead to, and changes both in each line after the first.
fn changing_locals() -> Packed {
    let read = [Code::get("x"), Code::Return];
    let set = [
        Code::get("x"),
        Code::Int(1),
        Code::Intrinsic(IntrinsicOp::Add),
        Code::set("x"),
        Code::Void,
        Code::Return,
    ];
    let mut packed = Packed::new();
    packed.function(Function::named("pair").statements(&[
        Statement::new(&[Code::Int(1), Code::local("x")]),
        local_closure("read", "read_fn", &["x"], &read),
        local_closure("raise", "raise_fn", &["x"], &set),
        Statement::new(&[
            Code::str("read"),
            Code::get("read"),
            Code::str("raise"),
            Code::get("raise"),
            Code::MakeTable { pairs: 2 },
            Code::Return,
        ]),
    ]));
    let change = |words: &str| {
        Statement::new(&[
            Code::get("outer"),
            Code::str("inner"),
            Code::Index,
            Code::str("n"),
            Code::Int(i32::try_from(words.len()).unwrap()),
            Code::StoreIndex,
            Code::get("both"),
            Code::str("raise"),
            Code::Index,
            Code::call_value(0),
            Code::Pop,
            Code::text(words),
            Code::Newline,
        ])
    };
    packed.scene(&[
        Statement::new(&[
            Code::str("inner"),
            Code::str("n"),
            Code::Int(1),
            Code::MakeTable { pairs: 1 },
            Code::MakeTable { pairs: 1 },
            Code::local("outer"),
            Code::call("pair", 0),
            Code::local("both"),
            Code::text("one"),
            Code::Newline,
        ]),
        change("four"),
        change("seventh"),
        Statement::new(&[
            Code::get("outer"),
            Code::str("inner"),
            Code::Index,
            Code::str("n"),
            Code::Index,
            Code::global("n"),
            Code::get("both"),
            Code::str("read"),
            Code::Index,
            Code::call_value(0),
            Code::global("x"),
            Code::text("last"),
            Code::Newline,
        ]),
    ]);
    packed
}

#[test]
fn what_a_beat_without_a_place_made_and_a_later_one_changed_is_what_the_later_one_says() {
    let mut vm = vm_of(&changing_locals().pack());
    for _ in 0..3 {
        vm.run(&RunOptions::default());
    }
    let text = vm.to_save("").unwrap();
    for displaced in [&[][..], &[0], &[0, 1], &[0, 1, 2]] {
        let save = rewritten(&text, |save| {
            for beat in displaced {
                displace(save, *beat);
            }
        });
        let mut other = sibling(&vm);
        assert_eq!(other.check_save(&save), Ok(()));
        other.load_save(&save).unwrap();
        assert_eq!(other.history().len(), 4 - displaced.len());

        other.run(&RunOptions::default());

        let told = ["n", "x"].map(|name| other.global(name).unwrap());
        let expected = [7.0, 3.0].map(SurfaceValue::Number);
        assert_eq!(told, expected, "{displaced:?}");
    }
}

#[test]
fn a_variable_that_a_fork_took_over_holds_what_the_newest_beat_says() {
    let mut packed = Packed::new();
    let read = [Code::get("x"), Code::Return];
    packed.function(asks("held", "get"));
    let sets = |value: i32, words: &str| {
        Statement::new(&[
            Code::Int(value),
            Code::set("x"),
            Code::text(words),
            Code::Newline,
        ])
    };
    packed.scene(&[
        Statement::new(&[Code::Int(1), Code::local("x")]),
        local_closure("reads", "reads_fn", &["x"], &read),
        Statement::new(&[Code::get("reads"), Code::global("get")]),
        Statement::new(&[
            Code::Thread { to: 2 },
            Code::jump_sym("start.fork"),
            Code::Int(99),
            Code::set("x"),
            Code::text("outer"),
            Code::Newline,
            Code::End,
        ]),
        Statement::label("start.fork"),
        sets(2, "one"),
        sets(3, "two"),
        Statement::new(&[Code::Done]),
    ]);
    let mut vm = vm_of(&packed.pack());
    for value in [2.0, 3.0, 99.0] {
        vm.run(&RunOptions::default());
        assert_eq!(number_from(&mut vm, "held"), SurfaceValue::Number(value));
        let save = Save::parse(&vm.to_save("").unwrap()).unwrap();
        let mut other = sibling(&vm);
        for _ in 0..2 {
            other.load_save(&save).unwrap();
            assert_eq!(number_from(&mut other, "held"), SurfaceValue::Number(value));
        }
    }
}

#[test]
fn the_oldest_beat_that_a_load_keeps_needs_nothing_of_the_story_before_it() {
    let mut packed = Packed::new();
    packed.scene(&[line("one"), line("two"), line("three")]);
    let mut vm = vm_of(&packed.pack());
    vm.run(&RunOptions::default());
    vm.run(&RunOptions::default());
    let save = rewritten(&vm.to_save("").unwrap(), |save| displace(save, 0));

    for _ in 0..3 {
        vm.load_save(&save).unwrap();

        let oldest = vm.history()[0].snapshot;
        assert_eq!(vm.snapshot_needs(oldest), Some(Vec::new()));
    }
}

#[test]
fn a_global_that_was_gone_is_assigned_again_after_those_assigned_meanwhile() {
    let mut packed = Packed::new();
    packed.function(Function::named("keep").statements(&[
        local_closure("reads", "reads_fn", &["a"], &[Code::get("a"), Code::Return]),
        Statement::new(&[Code::Void, Code::Return]),
    ]));
    packed.scene(&[line("one"), line("two"), line("three")]);
    let mut vm = vm_of(&packed.pack());
    for _ in 0..3 {
        vm.run(&RunOptions::default());
    }
    let text = vm.to_save("").unwrap();
    let captured = json!({ "^var": "a", "ci": 0 });
    for stack in [json!([]), json!([captured])] {
        let save = rewritten(&text, |save| {
            let beats = save["beats"].as_array_mut().unwrap();
            beats[0]["variablesState"] = json!({ "a": 1, "b": 2 });
            beats[1]["globals"] = json!({ "c": 3 });
            beats[1]["gone"] = json!(["a", "b"]);
            for beat in &mut *beats {
                beat["evalStack"] = stack.clone();
            }
            let newest = beats.last_mut().unwrap();
            newest["globals"] = json!({ "a": 4 });
        });
        let mut other = sibling(&vm);
        other.load_save(&save).unwrap();
        assert_eq!(global_names(&mut other), ["c", "a"], "{stack}");

        let gone = other.history()[1].snapshot;
        other.restore(gone, Placement::Exact).unwrap();
        assert_eq!(global_names(&mut other), ["c"], "{stack}");
    }
}

#[test]
fn a_choice_that_no_menu_shows_makes_no_menu_of_a_save() {
    let links_back = "once-only-choices-can-link-back-to-self-via-labeled-visit-count";
    let mut vm = case("choices", links_back);
    while !matches!(vm.run(&RunOptions::default()).stop, Stop::Choices { .. }) {}
    let snapshot = vm.capture(SnapshotKind::Keyframe);
    let text = vm.to_save_at(snapshot, "", SaveHistory::Beat).unwrap();
    let save = rewritten(&text, |save| {
        let choices = save["beats"][0]["choices"].as_array_mut().unwrap();
        choices.retain(|choice| choice["isInvisibleDefault"] == json!(true));
        assert_eq!(choices.len(), 1);
    });

    vm.load_save(&save).unwrap();

    assert_eq!(vm.standing().status, Status::Stopped);
}

/// The VM of a program with a kind `item` that stores `uses`, a definition `item.sword` and a store `worn` that its declarations give an instance.
fn with_an_instance() -> Vm<CorpusHost> {
    let name = "an-item-made-in-a-scene-saves-and-loads-its-store-properties-as-829e0479";
    case("new-without-init-4448", name)
}

#[test]
fn a_stored_field_that_the_host_wrote_is_in_no_save_and_is_there_after_a_load() {
    for global in ["item", "$item_sword", "worn"] {
        let mut vm = with_an_instance();
        let before = Save::parse(&vm.to_save("").unwrap()).unwrap();
        let uses = HostField {
            global,
            within: &[],
            field: "uses",
        };
        vm.set_host_field(uses, &SurfaceValue::Number(4242.0))
            .unwrap();
        let held = vm.global(global);

        let text = vm.to_save("").unwrap();
        assert!(!text.contains("4242"), "{global}: {text}");

        for save in [before, Save::parse(&text).unwrap()] {
            vm.load_save(&save).unwrap();
            assert_eq!(vm.global(global), held, "{global}");
        }
    }
}

#[test]
fn a_kind_is_given_to_no_table_of_a_save_that_does_not_say_it_is_the_kind() {
    let mut vm = with_an_instance();
    vm.run(&RunOptions::default());
    let text = vm.to_save("").unwrap();
    let save = rewritten(&text, |save| {
        for beat in save["beats"].as_array_mut().unwrap() {
            let Some(item) = beat
                .pointer_mut("/variablesState/item")
                .and_then(Value::as_object_mut)
            else {
                continue;
            };
            item.remove("defself").unwrap();
            item.insert("obj".into(), json!({ "sharpness": 4242 }));
        }
    });
    let mut other = sibling(&vm);
    let above_the_sword = |vm: &Vm<CorpusHost>| {
        let mut defines = vm.defines().into_iter();
        let sword = defines.find(|define| *define.name == *b"sword");
        sword.unwrap().levels
    };
    let levels = above_the_sword(&other);

    other.load_save(&save).unwrap();

    assert_eq!(above_the_sword(&other), levels);
}

#[test]
fn a_check_and_a_load_read_the_same_of_what_a_constant_s_table_holds() {
    let name = "run-again-where-the-story-wrote-to-a-constant-s-table";
    let mut vm = case("program-updates", name);
    vm.run(&RunOptions::default());
    let text = vm.to_save("").unwrap();
    let limits = json!({ "objid": 900, "anchor": r#"["LIMITS"]"#, "obj": {} });
    let broken = json!("no value of any save");
    let variable = |_| json!({ "^var": "v", "ci": 1, "cell": 1 });
    let captures: serde_json::Map<String, Value> = (0..1000)
        .map(|number| (number.to_string(), variable(number)))
        .collect();
    let function = json!({
        "is": "closure",
        "obj": {
            "__closure_fn": { "^symsave": r#"{"gone":"f"}"# },
            "__closure_upvals": { "objref": 901 },
            "__closure_user_arity": 0,
        },
    });
    let functions = vec![function; 500];
    let entry = |values: &[Value]| {
        let entry = [&[json!(0), json!(1)], values].concat();
        json!([entry])
    };
    let members = [
        json!({ "unnamed": entry(&[json!(2), broken.clone()]) }),
        json!({ "unnamed": entry(core::slice::from_ref(&broken)) }),
        json!({ "defself": "item", "mt": broken }),
        json!({ "mt": broken }),
        json!({ "obj": { "n": broken } }),
        json!({ "unnamed": entry(&[&[json!(2)], &*functions].concat()) }),
        json!({ "obj": { "n": { "objid": 902, "obj": { "1": functions[0] } } } }),
        json!({ "obj": { "n": { "tuple": functions } } }),
    ];

    for (number, members) in members.into_iter().enumerate() {
        let save = rewritten(&text, |save| {
            let globals = &mut save["beats"][0]["variablesState"];
            globals["oil"] = json!({ "objid": 901, "obj": captures });
            globals["lit"] = limits.clone();
            let said = members.as_object().unwrap().clone();
            globals["lit"].as_object_mut().unwrap().extend(said);
        });
        let mut other = sibling(&vm);
        let checked = other.check_save(&save).is_ok();
        assert_eq!(other.load_save(&save).is_ok(), checked, "{number}");
    }
}

#[test]
fn a_save_that_lists_one_line_or_one_option_many_times_over_is_read_soon() {
    const MANY: usize = 40_000;
    const LINES: usize = 2_000;
    let form = vec![ChoiceMark::Start];
    let option = Statement::new(&[
        Code::text("one"),
        Code::Choice { to: 2, form },
        Code::text("one"),
        Code::Newline,
    ]);
    let mut packed = Packed::new();
    packed.scene(&vec![option; LINES]);
    let mut vm = vm_of(&packed.pack());
    let text = vm.to_save("").unwrap();
    let listed = serde_json::from_str::<Value>(&text).unwrap()["listings"][0]["windows"][0].clone();
    let print = &listed[1];
    let count = |listing: usize, at: usize| {
        let flow = json!({ "s": listing, "at": at, "flow": "start" });
        json!([{ "st": { "levels": [flow] }, "k": "choices", "i": 0, "pl": 0 }, 1, 0])
    };
    let equal = [vec![json!(0)], vec![print.clone(); MANY]].concat();
    let ways = [
        ("one line", json!({ "n": MANY, "windows": [equal] }), MANY),
        (
            "no lines",
            json!({ "n": MANY, "windows": vec![json!([0]); MANY] }),
            MANY,
        ),
        (
            "the scene",
            json!({ "n": LINES, "windows": [listed] }),
            LINES,
        ),
    ];
    for (name, listing, lines) in ways {
        let save = rewritten(&text, |save| {
            let counts = (0..MANY).map(|number| count(1, number % lines));
            save["beats"][0]["counts"] = counts.collect();
            save["listings"].as_array_mut().unwrap().push(listing);
            save["parts"] = json!([{ "k": "choices", "l": vec!["0000000000000000"; MANY] }]);
        });

        let began = Instant::now();
        assert_eq!(vm.check_save(&save), Ok(()), "{name}");
        assert!(began.elapsed() < Duration::from_secs(600));
    }
}

#[test]
fn a_save_that_lists_no_statement_at_its_place_is_not_loaded_into_another_scene() {
    let scene = |words: [&str; 3]| {
        let mut packed = Packed::new();
        packed.scene(&words.map(line));
        vm_of(&packed.pack())
    };
    let text = scene(["One.", "Two.", "Three."]).to_save("").unwrap();
    let vm = scene(["Alpha.", "Beta.", "Gamma."]);
    for windows in [json!([]), json!([[0]])] {
        let save = rewritten(&text, |save| save["listings"][0]["windows"] = windows);

        let flow = "start".into();
        assert_eq!(vm.check_save(&save), Err(LoadError::Unplaced { flow }));
    }
}

#[test]
fn a_place_after_a_body_is_exact_only_while_the_body_is_there_and_otherwise_after_the_statement() {
    let (area, case) = (
        "save-placement",
        "after-an-edit-unwrapped-the-lines-around-it-from-a-loop",
    );
    let mut vm = vm_of(&spark_corpus::program(area, case).unwrap());
    for _ in 0..2 {
        vm.run(&RunOptions::default());
    }
    let here = vm.capture(SnapshotKind::Keyframe);
    let text = vm.to_save_at(here, "", SaveHistory::Beat).unwrap();
    for (part, is_there) in [(0, true), (5, false)] {
        for body in ["after", "brk"] {
            let save = rewritten(&text, |save| {
                let newest = save["beats"].as_array_mut().unwrap().last_mut().unwrap();
                let position = &mut newest["position"];
                let inner = position["st"]["levels"].as_array_mut().unwrap().pop();
                let list = inner.unwrap()["p"].clone();
                position["a"] = json!({ body: [list, "heads", part] });
            });

            let loaded = vm.load_save(&save).unwrap();

            let told = "In 'start', at statement 1: a body it resumed after is gone, so the frame resumes after it.";
            let expected = if is_there { vec![] } else { vec![told] };
            assert_eq!(loaded.report.warnings, expected, "{body} {part}");
            assert_eq!(loaded.report.exact, is_there);
            let at = vm.standing().at.unwrap();
            let statement = vm.program().holder(at.chunk()).unwrap().1;
            assert!(statement == 2 || is_there && statement == 1);
        }
    }
}

/// The statement of a block with a scope of its own, which runs `begin` and then `inside`.
fn block(kind: BodyKind, begin: &[Code], inside: &[Statement]) -> Statement {
    let resume = u32::try_from(begin.len()).unwrap() + 2;
    let mut body = Body::new(kind, &[], resume).of(inside);
    body.scopes = 1;
    let code = [
        &[Code::BeginScope],
        begin,
        &[Code::EnterBlock(0), Code::EndScope],
    ]
    .concat();
    Statement::new(&code).block(body)
}

/// The statement that offers the choice `words` and then runs `taken`. With `is_around` it opens a scope of its own around that.
fn option(words: &str, is_around: bool, taken: &[Code]) -> Statement {
    let begin = [Code::BeginString, Code::text(words)];
    let form = vec![ChoiceMark::Start];
    let to = if is_around { 6 } else { 5 };
    let raise = [
        Code::EndString(CaptureForm::StoryText),
        Code::Choice { to, form },
        Code::DoneForChoices,
    ];
    let code = [&begin[..], &raise, taken].concat();
    if is_around {
        Statement::new(&[&[Code::BeginScope], &*code, &[Code::EndScope]].concat())
    } else {
        Statement::new(&code)
    }
}

/// What the story of `vm` writes next.
fn written(vm: &mut Vm<CorpusHost>) -> String {
    let stop = vm.run(&RunOptions::default()).stop;
    let Stop::Beat { beat } = stop else {
        panic!("{stop:?}");
    };
    let text = beat.parts.into_iter().map(|part| {
        let StoryPart::Text { text } = part else {
            panic!("{part:?}");
        };
        String::from_utf8(text.to_vec()).unwrap()
    });
    text.collect()
}

fn show(name: &str) -> Statement {
    Statement::new(&[Code::get(name), Code::Out, Code::Newline])
}

/// The save `text` as the TypeScript VM writes it, which says of no block how many scopes it has.
fn without_scopes(text: &str) -> Save {
    let text = text.replace(r#","scopes":0"#, "");
    let text = text.replace(r#","scopes":1"#, "");
    assert!(!text.contains("scopes"));
    Save::parse(&text).unwrap()
}

#[test]
fn a_function_keeps_the_variables_of_its_blocks_whatever_heads_its_body_and_however_it_was_entered()
{
    let inner = block(
        BodyKind::Loop,
        &[Code::Int(2), Code::local("__forIdx$")],
        &[line("One."), show("x"), show("__forIdx$")],
    );
    let outer = block(BodyKind::Plain, &[Code::Int(1), Code::local("x")], &[inner]);
    for name in ["f", "helper.f"] {
        for entering in [
            vec![Code::call(name, 0), Code::Pop],
            vec![Code::tunnel(name)],
            vec![Code::jump_sym(name)],
        ] {
            let mut packed = Packed::new();
            packed.scene(&[Statement::new(&entering), line("After.")]);
            packed.function(Function::named(name).statements(core::slice::from_ref(&outer)));
            let mut vm = vm_of(&packed.pack());
            assert_eq!(written(&mut vm), "One.\n");
            let text = vm.to_save("").unwrap();

            for save in [Save::parse(&text).unwrap(), without_scopes(&text)] {
                let loaded = vm.load_save(&save).unwrap();

                assert!(loaded.report.exact);
                let next = [written(&mut vm), written(&mut vm)];
                assert_eq!(next, ["1\n", "2\n"], "{entering:?}");
            }
        }
    }
}

#[test]
fn a_save_that_counts_no_scopes_keeps_the_variables_of_an_edited_block_inside_one_that_is_gone() {
    let local = |name: &str, value: i32| [Code::Int(value), Code::local(name)];
    let inner = block(
        BodyKind::Plain,
        &local("b", 20),
        &[line("One."), show("mid"), show("b")],
    );
    let middle = |more: &[Code]| {
        let begin = [&local("mid", 77), more].concat();
        block(BodyKind::Plain, &begin, core::slice::from_ref(&inner))
    };
    let before = Statement::new(&local("a", 10));
    let outer = block(
        BodyKind::Loop,
        &local("__forIdx$", 1),
        &[before.clone(), middle(&[])],
    );
    let mut packed = Packed::new();
    packed.scene(&[outer, line("After.")]);
    let mut vm = vm_of(&packed.pack());
    assert_eq!(written(&mut vm), "One.\n");
    let text = vm.to_save("").unwrap();
    let edited = middle(&[Code::Int(999), Code::Pop]);
    let mut packed = Packed::new();
    packed.scene(&[before, edited, line("After.")]);
    let mut other = vm_of(&packed.pack());

    for save in [Save::parse(&text).unwrap(), without_scopes(&text)] {
        assert!(other.load_save(&save).unwrap().report.exact);
        let next = [written(&mut other), written(&mut other)];
        assert_eq!(next, ["77\n", "20\n"]);
    }
}

#[test]
fn a_statement_s_own_scope_ends_with_it_where_a_save_leaves_open_what_the_blocks_around_it_opened()
{
    let local = |name: &str, value: i32| [Code::Int(value), Code::local(name)];
    let around = |name: &str, inside: &[Statement]| block(BodyKind::Plain, &local(name, 1), inside);
    let own = [
        &[Code::BeginScope],
        &local("x", 99)[..],
        &[Code::text("One."), Code::Newline, Code::EndScope],
    ];
    let inside = [Statement::new(&own.concat()), show("x"), line("After.")];
    let first = Statement::new(&local("x", 1));
    let pad = |name: &str| Statement::new(&local(name, 0));
    let was = around("a", &[around("b", &[around("c", &inside)])]);
    let now = around(
        "n",
        &[around(
            "m",
            &[pad("p"), around("o", &[around("q", &inside)])],
        )],
    );
    let kept = around("b", &[pad("p"), around("o", &[around("q", &inside)])]);
    let wrapped = around("n", &[around("m", &[kept])]);
    let story = |body: &[Statement]| {
        let mut packed = Packed::new();
        packed.scene(body);
        vm_of(&packed.pack())
    };
    let mut vm = story(&[first.clone(), was]);
    assert_eq!(written(&mut vm), "One.\n");
    let text = vm.to_save("").unwrap();

    for edited in [now, wrapped] {
        let mut other = story(&[first.clone(), pad("r"), edited]);
        for save in [Save::parse(&text).unwrap(), without_scopes(&text)] {
            other.load_save(&save).unwrap();
            assert_eq!(written(&mut other), "1\n");
        }
    }
}

#[test]
fn a_choice_keeps_the_variables_of_its_loop_where_its_menu_opens_another_scope_now() {
    let story = |is_edited: bool| {
        let menu = option("Ask", is_edited, &[Code::text("Asked."), Code::Newline]);
        let begin = [
            Code::Int(1),
            Code::local("__forIdx$"),
            Code::Int(7),
            Code::local("i"),
        ];
        let inside = block(BodyKind::Loop, &begin, &[menu, show("i"), line("After.")]);
        let merchant = if is_edited {
            inside
        } else {
            block(
                BodyKind::Plain,
                &[Code::Int(10), Code::local("outer")],
                &[inside],
            )
        };
        let forks = [
            Code::Thread { to: 2 },
            Code::jump_sym("merchant"),
            Code::Int(0),
            Code::Pop,
        ];
        let stay = option("Stay", false, &[Code::text("Stayed."), Code::Newline]);
        let mut packed = Packed::new();
        packed.scene(&[Statement::new(&forks), line("Main."), stay]);
        packed.add_scene(Scene::named("merchant", &[merchant]));
        vm_of(&packed.pack())
    };
    let mut vm = story(false);
    assert_eq!(written(&mut vm), "Main.\n");
    let save = Save::parse(&vm.to_save("").unwrap()).unwrap();

    let mut other = story(true);
    assert!(other.load_save(&save).unwrap().report.exact);
    let menu = other.run(&RunOptions::default()).stop;
    assert!(matches!(menu, Stop::Choices { .. }), "{menu:?}");
    other.choose(0).unwrap();

    assert_eq!(
        [written(&mut other), written(&mut other)],
        ["Asked.\n", "7\n"]
    );
}

#[test]
fn a_load_tells_nothing_of_a_choice_that_was_taken_at_a_beat_without_a_place() {
    let story = |is_edited: bool| {
        let pad = |value: i32| Statement::new(&[Code::Int(value), Code::Pop]);
        let menu = option("Pick", false, &[Code::jump_sym("later")]);
        let gone = [line("First."), pad(3)];
        let begin = [
            Code::Int(1),
            Code::local("__forIdx$"),
            Code::Int(2),
            Code::Pop,
        ];
        let (begin, gone) = if is_edited {
            (&begin[..], &[][..])
        } else {
            (&begin[..2], &gone[..])
        };
        let inside = [gone, &[pad(1), menu, pad(2)]].concat();
        let mut packed = Packed::new();
        packed.scene(&[block(BodyKind::Loop, begin, &inside)]);
        packed.add_scene(Scene::named("later", &[line("Later."), line("Last.")]));
        vm_of(&packed.pack())
    };
    let mut vm = story(false);
    assert_eq!(written(&mut vm), "First.\n");
    vm.run(&RunOptions::default());
    vm.choose(0).unwrap();
    assert_eq!(written(&mut vm), "Later.\n");
    let save = Save::parse(&vm.to_save("").unwrap()).unwrap();

    let mut other = story(true);
    let report = other.load_save(&save).unwrap().report;

    assert!(report.exact);
    assert_eq!(report.warnings, Vec::<String>::new());
    assert!(other.history().len() < report.beats);
}
