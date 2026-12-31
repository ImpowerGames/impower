//! The `table` library held to what the official Luau VM does with a list: what it returns and raises, what the list then holds, and which calls it makes of a function it is given.
//!
//! `packages/sparkdown/test/rust-vm/luau/listRules.txt` holds one call on each line, and `docs/engine/rust-vm.md` describes the file. Each call is made from a script through `pcall`, as the recorder makes it in Luau, so an error reads without a place.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;
use core::cell::Cell;

use spark_corpus::{Code, CorpusHost, Function, Packed};
use spark_program::Program;
use spark_vm::heap::TableId;
use spark_vm::native::{Builtin, Library, NativeContext, NativeFault, NativeFunction};
use spark_vm::num::{number_text, read_number};
use spark_vm::value::{SurfaceValue, Value};
use spark_vm::{Vm, VmOptions};

/// The recorded calls.
const LIST_RULES: &str =
    include_str!("../../../packages/sparkdown/test/rust-vm/luau/listRules.txt");

/// What the functions of a case were called with: how often one was called, and a sum of the numbers each call passed that depends on their order.
#[derive(Clone, Copy, Default)]
struct Heard {
    calls: u32,
    sum: f64,
}

thread_local! {
    static HEARD: Cell<Heard> = const { Cell::new(Heard { calls: 0, sum: 0.0 }) };
    static FIRST: Cell<Option<TableId>> = const { Cell::new(None) };
}

/// Notes a call, and gives the two numbers it passed, where nil is 0.
fn heard(context: &NativeContext<'_>) -> [f64; 2] {
    let given = [0, 1].map(|index| context.number(context.value(index)));
    let mut heard = HEARD.get();
    heard.calls += 1;
    for number in given {
        heard.sum = (heard.sum * 31.0 + number.unwrap_or(7.0)) % 4_294_967_296.0;
    }
    HEARD.set(heard);
    given.map(|number| number.unwrap_or(0.0))
}

/// Answers whether the first number of the call is before the second, as `before` says.
fn ordered(context: &mut NativeContext<'_>, before: fn(f64, f64) -> bool) -> usize {
    let [left, right] = heard(context);
    context.push(Value::Bool(before(left, right)));
    1
}

/// The case's first list, once the third call has come.
fn list_at_the_third_call() -> Option<TableId> {
    FIRST.get().filter(|_| HEARD.get().calls == 3)
}

/// A function that a case names after `o:`, and what a script calls it by.
const FUNCTIONS: [(&str, NativeFunction); 13] = [
    ("order_lt", |context| Ok(ordered(context, |a, b| a < b))),
    ("order_gt", |context| Ok(ordered(context, |a, b| a > b))),
    ("order_le", |context| Ok(ordered(context, |a, b| a <= b))),
    ("order_tens", |context| {
        Ok(ordered(context, |a, b| {
            (a / 10.0).floor() < (b / 10.0).floor()
        }))
    }),
    ("order_always", |context| Ok(ordered(context, |_, _| true))),
    ("order_never", |context| Ok(ordered(context, |_, _| false))),
    ("order_number", |context| {
        heard(context);
        context.push(Value::Number(0.0));
        Ok(1)
    }),
    ("order_odd", |context| {
        Ok(ordered(context, |a, b| (a * 7.0 + b * 3.0) % 5.0 < 2.0))
    }),
    ("order_grow", |context| {
        let ordered = ordered(context, |a, b| a < b);
        if let Some(list) = list_at_the_third_call() {
            let after = context.length(list) + 1;
            context.raw_set(list, Value::Number(after as f64), Value::Number(0.0))?;
        }
        Ok(ordered)
    }),
    ("order_empty", |context| {
        let ordered = ordered(context, |a, b| a < b);
        if let Some(list) = list_at_the_third_call() {
            context.clear_table(list)?;
        }
        Ok(ordered)
    }),
    ("order_visit", |context| {
        heard(context);
        Ok(0)
    }),
    ("order_stop", |context| {
        let [_, value] = heard(context);
        Ok(if value == 2.0 { 2 } else { 0 })
    }),
    ("order_drop", |context| {
        heard(context);
        if let Some(list) = FIRST.get() {
            context.raw_set(list, context.value(0), Value::Nil)?;
        }
        Ok(0)
    }),
];

/// `list(...)`: a table with as many slots in its array part as there are arguments, which holds each under its place.
fn list(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let made = context.new_table(context.arguments(), 0)?;
    for index in 0..context.arguments() {
        let value = context.value(index);
        if value != Value::Nil {
            context.raw_set(made, Value::Number((index + 1) as f64), value)?;
        }
    }
    FIRST.set(FIRST.get().or(Some(made)));
    context.push(Value::Table(made));
    Ok(1)
}

/// How a case writes the value `value` of a list or of a call.
fn token(context: &NativeContext<'_>, value: Value) -> String {
    if let Value::Number(number) = value {
        number_text(number)
    } else if let Value::Bool(boolean) = value {
        boolean.to_string()
    } else if let Some(bytes) = context.bytes(value) {
        format!("s:{}", str::from_utf8(bytes).unwrap())
    } else {
        context.type_name(value).to_owned()
    }
}

/// How a case writes what the table `table` holds: its length, and each entry, the numbers among the keys first and in order.
fn contents(context: &mut NativeContext<'_>, table: TableId) -> String {
    let mut entries = context.entries(table);
    entries.sort_by(|(left, _), (right, _)| {
        let place = |key: &Value| context.number(*key).unwrap_or(f64::INFINITY);
        place(left).total_cmp(&place(right))
    });
    let mut shown = format!("#{}", context.length(table));
    for (key, value) in entries {
        let key = token(context, key);
        let key = key.strip_prefix("s:").unwrap_or(&key);
        shown.push_str(&format!(",{key}={}", token(context, value)));
    }
    shown
}

/// `played(count, lists..., held, ...)`: what a case writes for a call that `pcall` returned `held, ...` for and that was given `count` lists.
fn played(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let lists = context.number(context.value(0)).unwrap() as usize;
    let held = context.value(lists + 1) == Value::Bool(true);
    let mut shown = vec![if held { "=" } else { "!" }.to_owned()];
    for index in lists + 2..context.arguments() {
        let value = context.value(index);
        let returned = match context.table(index) {
            Some(table) => contents(context, table),
            None => token(context, value),
        };
        let raised = returned.strip_prefix("s:").filter(|_| !held);
        shown.push(raised.unwrap_or(&returned).to_owned());
    }
    for index in 1..=lists {
        let table = context.table(index).unwrap();
        shown.push(format!("| {}", contents(context, table)));
    }
    let heard = HEARD.get();
    if heard.calls > 0 {
        shown.push(format!("| {} {}", heard.calls, heard.sum));
    }
    let line = context.string(shown.join(" ").as_bytes())?;
    context.push(line);
    Ok(1)
}

/// The code that pushes a value a case writes as `token`, which is no list.
fn operand(token: &str) -> Code {
    match token {
        "nil" => Code::Nil,
        "true" => Code::True,
        "false" => Code::False,
        _ => {
            if let Some(text) = token.strip_prefix("s:") {
                Code::str(text)
            } else if let Some(name) = token.strip_prefix("f:") {
                Code::get(name)
            } else if let Some(name) = token.strip_prefix("o:") {
                Code::get(&format!("order_{name}"))
            } else {
                Code::Num(read_number(token.as_bytes()).unwrap())
            }
        }
    }
}

/// The function `name`, which makes the call `call` and returns what a case writes for it.
fn calling(name: &str, call: &str) -> Function {
    let mut tokens = call.split(' ');
    let called = tokens.next().unwrap();
    let mut code = Vec::new();
    let mut passing = vec![Code::get(called)];
    let mut lists = Vec::new();
    for token in tokens {
        let Some(values) = token.strip_prefix("l:").or(token.strip_prefix("t:")) else {
            passing.push(operand(token));
            continue;
        };
        let values: Vec<Code> = values
            .split(',')
            .filter(|value| !value.is_empty())
            .map(operand)
            .collect();
        let held = format!("list{}", lists.len());
        let count = u16::try_from(values.len()).unwrap();
        code.extend(values);
        code.extend([Code::call_std("list", count), Code::local(&held)]);
        passing.push(Code::get(&held));
        lists.push(Code::get(&held));
    }
    let count = lists.len();
    code.push(Code::Num(count as f64));
    code.extend(lists);
    let passed = u16::try_from(passing.len()).unwrap();
    code.extend(passing);
    code.extend([
        Code::call_std("pcall", passed),
        Code::call_std("played", u16::try_from(count + 2).unwrap()),
        Code::Return,
    ]);
    Function::named(name).body(&code)
}

fn library() -> Library {
    let mut library = spark_stdlib::library();
    library.define("list", Builtin::new(list));
    library.define("played", Builtin::new(played));
    for (name, function) in FUNCTIONS {
        library.define(name, Builtin::new(function));
    }
    library
}

#[test]
fn a_function_of_the_table_library_does_with_a_list_what_the_official_luau_vm_does() {
    let cases: Vec<(&str, &str)> = LIST_RULES
        .lines()
        .map(|line| {
            let at = [" = ", " ! ", " ="].iter().find_map(|mark| line.find(mark));
            let (call, recorded) = line.split_at(at.unwrap());
            (call, recorded.trim_start())
        })
        .collect();
    let mut story = Packed::new();
    for (index, (call, _)) in cases.iter().enumerate() {
        story.function(calling(&format!("call{index}"), call));
    }
    let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
    let options = VmOptions::default();
    let made = Vm::new(program, Arc::new(library()), CorpusHost::new(), options);
    let (mut vm, _) = made.unwrap();

    let mut differences = Vec::new();
    for (index, (call, recorded)) in cases.iter().enumerate() {
        HEARD.set(Heard::default());
        FIRST.set(None);
        let called = vm.call(&format!("call{index}"), &[]).unwrap();
        let [SurfaceValue::String(given)] = called.values.as_slice() else {
            panic!("{call}: {called:?}");
        };
        let given = String::from_utf8_lossy(given);
        if given != *recorded {
            differences.push(format!("{call} {given}, and Luau {recorded}"));
        }
    }

    assert_eq!(differences, Vec::<String>::new());
    assert!(cases.len() > 800, "{} cases", cases.len());
}
