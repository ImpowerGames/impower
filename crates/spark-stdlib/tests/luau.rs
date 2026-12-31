//! The library's functions held to what the official Luau VM returns and raises for the same calls.
//!
//! `packages/sparkdown/test/rust-vm/luau/libraryRules.txt` holds one call on each line: a function, its arguments, and after ` = ` the values Luau returns, after ` ! ` the message it raises, or after ` !! ` any other value it raises. `docs/engine/rust-vm.md` describes the file. Each call is made from a script through `pcall`, as the recorder makes it in Luau, so an error reads without a place.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;
use core::fmt::Write;

use spark_corpus::{Code, CorpusHost, Function, Packed};
use spark_program::Program;
use spark_vm::native::{Builtin, NativeContext, NativeFault};
use spark_vm::num::{number_text, read_number};
use spark_vm::value::{SurfaceValue, Value};
use spark_vm::{Vm, VmOptions};

/// The recorded calls.
const LIBRARY_RULES: &str =
    include_str!("../../../packages/sparkdown/test/rust-vm/luau/libraryRules.txt");

/// The functions that compute a curve, whose results two correct math libraries can round differently in the last place.
const CURVES: [&str; 14] = [
    "math.acos",
    "math.asin",
    "math.atan",
    "math.atan2",
    "math.cos",
    "math.cosh",
    "math.exp",
    "math.log",
    "math.log10",
    "math.pow",
    "math.sin",
    "math.sinh",
    "math.tan",
    "math.tanh",
];

/// The bytes that `digits` write in hexadecimal.
fn bytes_of(digits: &str) -> Vec<u8> {
    let digits = digits.as_bytes().chunks(2);
    let bytes = digits.map(|pair| u8::from_str_radix(str::from_utf8(pair).unwrap(), 16));
    bytes.collect::<Result<_, _>>().unwrap()
}

/// The code that pushes the value a case writes as `token`, where `d:` and fields with commas between them is a table of those.
fn operand(token: &str) -> Vec<Code> {
    let Some(fields) = token.strip_prefix("d:") else {
        return vec![constant(token)];
    };
    let fields = fields
        .split(',')
        .map(|field| field.split_once('=').unwrap());
    let mut code: Vec<Code> = fields
        .flat_map(|(key, value)| [Code::str(key), constant(value)])
        .collect();
    let pairs = u32::try_from(code.len() / 2).unwrap();
    code.push(Code::MakeTable { pairs });
    code
}

/// The instruction that pushes the value a case writes as `token`, which is no table of fields.
fn constant(token: &str) -> Code {
    match token {
        "nil" => Code::Nil,
        "true" => Code::True,
        "false" => Code::False,
        "t:" => Code::MakeTable { pairs: 0 },
        _ => {
            if let Some(text) = token.strip_prefix("s:") {
                Code::str(text)
            } else if let Some(digits) = token.strip_prefix("x:") {
                Code::Str(bytes_of(digits))
            } else if let Some(name) = token.strip_prefix("f:") {
                Code::get(name)
            } else {
                Code::Num(read_number(token.as_bytes()).unwrap())
            }
        }
    }
}

/// How a case writes the value `value`.
fn token(context: &NativeContext<'_>, value: Value) -> String {
    if let Value::Number(number) = value {
        return number_text(number);
    }
    if let Value::Bool(boolean) = value {
        return boolean.to_string();
    }
    let Some(bytes) = context.bytes(value) else {
        return context.type_name(value).to_owned();
    };
    let is_plain = |byte: &u8| byte.is_ascii_alphanumeric() || b"_.+-".contains(byte);
    if bytes.iter().all(is_plain) {
        return format!("s:{}", String::from_utf8_lossy(bytes));
    }
    bytes.iter().fold("x:".to_owned(), |mut text, byte| {
        write!(text, "{byte:02x}").unwrap();
        text
    })
}

/// `shown(...)`: what a case writes for the values that `pcall` returned.
fn shown(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let held = context.value(0) == Value::Bool(true);
    let is_message = |bytes: &&[u8]| !held && bytes.iter().all(|byte| (b' '..=b'~').contains(byte));
    let message = context.bytes(context.value(1)).filter(is_message);
    let line = match message {
        Some(message) => format!("! {}", str::from_utf8(message).unwrap()),
        None => {
            let values = (1..context.arguments()).map(|index| token(context, context.value(index)));
            let mark = if held { "=" } else { "!!" };
            let shown: Vec<String> = [mark.to_owned()].into_iter().chain(values).collect();
            shown.join(" ")
        }
    };
    let line = context.string(line.as_bytes())?;
    context.push(line);
    Ok(1)
}

/// What the library gives for each of the calls `calls`, as a case writes it.
fn answers(calls: &[&str]) -> Vec<String> {
    let mut story = Packed::new();
    for (index, call) in calls.iter().enumerate() {
        let mut tokens = call.split(' ');
        let name = tokens.next().unwrap();
        let mut code = vec![Code::get(name)];
        let operands: Vec<Vec<Code>> = tokens.map(operand).collect();
        let passed = u16::try_from(operands.len() + 1).unwrap();
        code.extend(operands.into_iter().flatten());
        code.extend([
            Code::call_std("pcall", passed),
            Code::call_std("shown", 1),
            Code::Return,
        ]);
        story.function(Function::named(&format!("call{index}")).body(&code));
    }
    let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
    let mut library = spark_stdlib::library();
    library.define("shown", Builtin::new(shown));
    let options = VmOptions::default();
    let (mut vm, _) = Vm::new(program, Arc::new(library), CorpusHost::new(), options).unwrap();
    let answers = (0..calls.len()).map(|index| {
        let called = vm.call(&format!("call{index}"), &[]).unwrap();
        match called.values.as_slice() {
            [SurfaceValue::String(line)] => String::from_utf8_lossy(line).into_owned(),
            other => panic!("{other:?}"),
        }
    });
    answers.collect()
}

/// Whether two answers are each one finite number, with no double between them.
fn is_within_one_place(given: &str, recorded: &str) -> bool {
    let number = |answer: &str| read_number(answer.strip_prefix("= ")?.as_bytes());
    match (number(given), number(recorded)) {
        (Some(given), Some(recorded)) => {
            let are_finite = given.is_finite() && recorded.is_finite();
            are_finite && given.to_bits().abs_diff(recorded.to_bits()) == 1
        }
        _ => false,
    }
}

#[test]
fn a_library_function_gives_what_the_official_luau_vm_gives_for_every_recorded_call() {
    let cases: Vec<(&str, &str)> = LIBRARY_RULES
        .lines()
        .map(|line| {
            let marks = [" = ", " !! ", " ! ", " ="];
            let at = marks.iter().find_map(|mark| line.find(mark)).unwrap();
            let (call, recorded) = line.split_at(at);
            (call, recorded.trim_start())
        })
        .collect();
    let calls: Vec<&str> = cases.iter().map(|(call, _)| *call).collect();

    let given = answers(&calls);

    let differences = cases
        .iter()
        .zip(&given)
        .filter(|((call, recorded), given)| {
            let near = CURVES.contains(&call.split(' ').next().unwrap())
                && is_within_one_place(given, recorded);
            given != recorded && !near
        });
    let differences: Vec<String> = differences
        .map(|((call, recorded), given)| format!("{call} {given}, and Luau {recorded}"))
        .collect();
    assert_eq!(differences, Vec::<String>::new());
    assert!(cases.len() > 10_800, "{} cases", cases.len());
}
