//! What a load leaves alone, and what a save says of what is easily lost: constants, the host's fields, zeros, cleared fields and keys, and the lists a caller takes changes from.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;
use core::time::Duration;
use std::time::Instant;

use spark_corpus::{Body, BodyKind, Code, CorpusHost, Function, Packed, Statement, program};
use spark_program::Program;
use spark_vm::{
    HostField, LoadError, OnError, RunOptions, Save, SaveHistory, SnapshotKind, SurfaceValue,
    Tracking, Vm, VmOptions,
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
