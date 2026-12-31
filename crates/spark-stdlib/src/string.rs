// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions follow VM/src/lstrlib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's `string` library, which works on bytes.
//!
//! Every function takes strings, or numbers for their text, and counts, cuts and compares them by their bytes, as Luau does: `#"é"` is 2, and a letter outside ASCII has no upper or lower case. The names that Luau does not have, `string.contains`, `string.startswith`, `string.endswith`, `string.trim`, `string.trimstart` and `string.trimend`, are Sparkdown's own.
//!
//! A string is asked for a method of its own, as in `s:upper()`, and finds the function of that name here. The compiler writes such a call as one of a built-in method where the name is one the data file lists, so each of those is held a second time under the built-in method's name, as [`method`] describes.

mod format;
mod pack;
mod pattern;
mod replace;

use alloc::vec::Vec;
use core::ops::Range;

use spark_vm::heap::{Buffer, LONGEST_STRING};
use spark_vm::native::{Builtin, Library, NativeContext, NativeFault, NativeFunction, ScriptError};
use spark_vm::value::Value;

use crate::arguments;
use crate::base::MOST_SLOTS;

use pattern::{Given, Match, Matcher, Work};
use replace::gsub;

/// The step of a walk through the matches of a pattern, which `string.gmatch` hands out.
const GMATCH_STEP: &str = "__gmatch_step";

/// The key under which the iterator of such a walk keeps the place where its next search begins.
const NEXT_START: Value = Value::Number(1.0);

/// Holds each function of this module in `library`, under the names a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define(GMATCH_STEP, Builtin::new(gmatch_step));
    library.define("string.byte", Builtin::new(byte));
    library.define("string.char", Builtin::new(char));
    library.define("string.contains", Builtin::new(contains));
    library.define("string.endswith", Builtin::new(endswith));
    library.define("string.find", Builtin::new(find));
    library.define("string.format", Builtin::new(format::format));
    library.define("string.gmatch", Builtin::new(gmatch));
    library.define("string.gsub", Builtin::new(gsub));
    library.define("string.len", Builtin::new(len));
    library.define("string.lower", Builtin::new(lower));
    library.define("string.match", Builtin::new(match_of));
    library.define("string.pack", Builtin::new(pack::pack));
    library.define("string.packsize", Builtin::new(pack::packsize));
    library.define("string.rep", Builtin::new(rep));
    library.define("string.reverse", Builtin::new(reverse));
    library.define("string.split", Builtin::new(split));
    library.define("string.startswith", Builtin::new(startswith));
    library.define("string.sub", Builtin::new(sub));
    library.define("string.trim", Builtin::new(trim));
    library.define("string.trimend", Builtin::new(trimend));
    library.define("string.trimstart", Builtin::new(trimstart));
    library.define("string.unpack", Builtin::new(pack::unpack));
    library.define("string.upper", Builtin::new(upper));
    define_methods(library);
}

/// Holds the functions that a program also calls as built-in methods.
fn define_methods(library: &mut Library) {
    let mut define = |name, function| library.define(name, Builtin::new(function));
    define("__method_endswith", |context| method(context, endswith));
    define("__method_gsub", |context| method(context, gsub));
    define("__method_lower", |context| method(context, lower));
    define("__method_match", |context| method(context, match_of));
    define("__method_rep", |context| method(context, rep));
    define("__method_split", |context| method(context, split));
    define("__method_startswith", |context| method(context, startswith));
    define("__method_trim", |context| method(context, trim));
    define("__method_trimend", |context| method(context, trimend));
    define("__method_trimstart", |context| method(context, trimstart));
    define("__method_upper", |context| method(context, upper));
}

/// Calls `function` as the method of the string that is the first argument.
///
/// Only a string leads to this library, so any other receiver raises the error of [`missing_method`]. The methods that a table has under the names of four of these are Sparkdown's own, in `crate::methods`.
fn method(context: &mut NativeContext<'_>, function: NativeFunction) -> Result<usize, NativeFault> {
    if matches!(context.value(0), Value::String(_)) {
        function(context)
    } else {
        Err(missing_method(context))
    }
}

/// The error Luau raises for a call of a method that the receiver, the first argument, does not have. A table and a string hold nothing under the name, and a value of another kind has no members at all.
pub(crate) fn missing_method(context: &NativeContext<'_>) -> NativeFault {
    let kind = context.type_name(context.value(0));
    let name = context.name().unwrap_or_default();
    context.error(if matches!(kind, "table" | "string") {
        alloc::format!("attempt to call missing method '{name}' of {kind}")
    } else {
        alloc::format!("attempt to index {kind} with '{name}'")
    })
}

/// The error that says `message`, for a function that has no context to make it with.
fn raised(message: impl Into<Vec<u8>>) -> NativeFault {
    ScriptError::message(message).into()
}

/// Pushes the string of `bytes` as the one result.
fn give(context: &mut NativeContext<'_>, bytes: &[u8]) -> Result<usize, NativeFault> {
    let string = context.string(bytes)?;
    context.push(string);
    Ok(1)
}

/// The place in a string of `length` bytes that a script writes as `position`, counted from 1, or from the end of the string where it is negative. 0 is the place before the first byte, and every place further back is 0 as well.
fn placed(position: i32, length: usize) -> usize {
    if let Ok(place) = usize::try_from(position) {
        return place;
    }
    let back = position.unsigned_abs() as usize;
    length.saturating_add(1).saturating_sub(back)
}

/// The bytes from the place `first` to the place `last` of a string of `length` bytes, each as [`placed`] gives it, cut to the string.
fn between(first: usize, last: usize, length: usize) -> Range<usize> {
    let start = first.saturating_sub(1).min(length);
    start..last.min(length).max(start)
}

/// `string.len(s)` returns how many bytes the string has.
pub(crate) fn len(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let length = arguments::string(context, 0)?.len();
    context.push(Value::Number(length as f64));
    Ok(1)
}

/// `string.sub(s, first, last)` returns the bytes from the place `first` to the place `last`, which is the end where none is given.
pub(crate) fn sub(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let string = arguments::string(context, 0)?;
    let first = placed(arguments::integer(context, 1)?, string.len());
    let last = placed(arguments::integer_or(context, 2, -1)?, string.len());
    let part = string.get(between(first, last, string.len()));
    let part = part.unwrap_or_default();
    let part = Buffer::of(part)?;
    give(context, part.bytes())
}

/// `string.reverse(s)` returns the bytes of the string from the last to the first.
pub(crate) fn reverse(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut string = Buffer::of(&arguments::string(context, 0)?)?;
    string.bytes_mut().reverse();
    give(context, string.bytes())
}

/// `string.lower(s)` returns the string with each upper-case letter of ASCII as its lower-case one.
fn lower(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut string = Buffer::of(&arguments::string(context, 0)?)?;
    string.bytes_mut().make_ascii_lowercase();
    give(context, string.bytes())
}

/// `string.upper(s)` returns the string with each lower-case letter of ASCII as its upper-case one.
fn upper(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut string = Buffer::of(&arguments::string(context, 0)?)?;
    string.bytes_mut().make_ascii_uppercase();
    give(context, string.bytes())
}

/// `string.rep(s, n)` returns the string `n` times in a row, which is the empty string for 0 and below. More bytes than a string can have raise an error.
fn rep(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let string = arguments::string(context, 0)?;
    let times = usize::try_from(arguments::integer(context, 1)?).unwrap_or(0);
    if string.len().saturating_mul(times) > LONGEST_STRING {
        return Err(context.error("resulting string too large"));
    }
    let mut repeated = Buffer::default();
    repeated.add_times(&string, times)?;
    give(context, repeated.bytes())
}

/// `string.byte(s, first, last)` returns the bytes from the place `first`, which is 1 where none is given, to the place `last`, which is `first`, each as a number. More than the function's slots have room for raise an error.
fn byte(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let string = arguments::string(context, 0)?;
    let first = arguments::integer_or(context, 1, 1)?;
    let first = placed(first, string.len());
    let last = arguments::integer_or(context, 2, i32::try_from(first).unwrap_or(i32::MAX))?;
    let last = placed(last, string.len());
    let part = string.get(between(first, last, string.len()));
    let part = part.unwrap_or_default();
    if context.slots().saturating_add(part.len()) > MOST_SLOTS {
        return Err(context.error("stack overflow (string slice too long)"));
    }
    let part = part.to_vec();
    for byte in &part {
        context.push(Value::Number(f64::from(*byte)));
    }
    Ok(part.len())
}

/// `string.char(...)` returns the string of the bytes that its arguments give as numbers from 0 to 255.
fn char(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut string = Vec::with_capacity(context.arguments());
    for index in 0..context.arguments() {
        let byte = u8::try_from(arguments::integer(context, index)?);
        string.push(byte.map_err(|_| arguments::refused(context, index, "invalid value"))?);
    }
    give(context, &string)
}

/// `string.contains(s, part)` returns whether the string holds the bytes of `part` in a row somewhere.
fn contains(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    take_string(context, 0)?;
    take_string(context, 1)?;
    let found = plainly_found(context, 0)?;
    context.push(Value::Bool(found.is_some()));
    Ok(1)
}

/// `string.startswith(s, start)` returns whether the string begins with the bytes of `start`.
fn startswith(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let string = arguments::string(context, 0)?;
    let starts = string.starts_with(&arguments::string(context, 1)?);
    context.push(Value::Bool(starts));
    Ok(1)
}

/// `string.endswith(s, end)` returns whether the string ends with the bytes of `end`.
fn endswith(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let string = arguments::string(context, 0)?;
    let ends = string.ends_with(&arguments::string(context, 1)?);
    context.push(Value::Bool(ends));
    Ok(1)
}

/// `string.trim(s)` returns the string without the white space at its start and at its end.
fn trim(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    trimmed(context, |inner, _| inner)
}

/// `string.trimstart(s)` returns the string without the white space at its start.
fn trimstart(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    trimmed(context, |inner, length| inner.start..length)
}

/// `string.trimend(s)` returns the string without the white space at its end.
fn trimend(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    trimmed(context, |inner, _| 0..inner.end)
}

/// Returns the part of the first argument that `kept` chooses, which is given the part between the white space at both ends, as [`inner`] finds it, and the length of the string.
fn trimmed(
    context: &mut NativeContext<'_>,
    kept: fn(Range<usize>, usize) -> Range<usize>,
) -> Result<usize, NativeFault> {
    let string = arguments::string(context, 0)?;
    let part = string.get(kept(inner(&string), string.len()));
    let part = part.unwrap_or_default();
    let part = Buffer::of(part)?;
    give(context, part.bytes())
}

/// What is left of `string` between the white space at its start and at its end, where white space is each character that Unicode calls so, as Rust's `str::trim` takes it. A byte that is no part of UTF-8 is none. A string of nothing but white space leaves nothing, at its end for its start and at its start for its end.
fn inner(string: &[u8]) -> Range<usize> {
    let mut found: Option<Range<usize>> = None;
    let mut at = 0_usize;
    for chunk in string.utf8_chunks() {
        let valid = chunk.valid();
        let end = at.saturating_add(valid.len());
        let shown = valid.trim_start();
        if !shown.is_empty() {
            let start = end.saturating_sub(shown.len());
            let last = at.saturating_add(valid.trim_end().len());
            found = Some(found.map_or(start, |found| found.start)..last);
        }
        at = end.saturating_add(chunk.invalid().len());
        if !chunk.invalid().is_empty() {
            found = Some(found.map_or(end, |found| found.start)..at);
        }
    }
    found.unwrap_or(string.len()..0)
}

/// Holds the argument at `index` to a string, or a number, whose text then takes its place, so that the function reads the string in its slot from then on.
fn take_string(context: &mut NativeContext<'_>, index: usize) -> Result<(), NativeFault> {
    if context.argument(index).is_some() && context.bytes(context.value(index)).is_some() {
        return Ok(());
    }
    let string = arguments::string(context, index)?.into_owned();
    let string = context.string(&string)?;
    context.set(index, string);
    Ok(())
}

/// Where the second argument's bytes first stand in the first argument's from `start` on. Both are strings that [`take_string`] took.
fn plainly_found(
    context: &mut NativeContext<'_>,
    start: usize,
) -> Result<Option<usize>, NativeFault> {
    let (subject, sought) = (context.value(0), context.value(1));
    let (strings, mut meter) = context.meter();
    let subject = strings.bytes(subject).unwrap_or_default();
    let sought = strings.bytes(sought).unwrap_or_default();
    pattern::find(subject, sought, start, &mut Work::default(), &mut meter)
}

/// Where a search of a subject begins.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Search {
    /// At this place, and at each one after it until the pattern matches.
    From(usize),
    /// At this place alone.
    At(usize),
}

/// What the string `pattern` matches in the string `subject`, where the search begins as `search` says. A `^` at the start of the pattern is passed over where `search` is of one place, and is what makes it so in the functions that give one a meaning.
fn matched(
    context: &mut NativeContext<'_>,
    subject: Value,
    pattern: Value,
    search: Search,
    work: &mut Work,
) -> Result<Option<Match>, NativeFault> {
    let (strings, meter) = context.meter();
    let subject = strings.bytes(subject).unwrap_or_default();
    let pattern = strings.bytes(pattern).unwrap_or_default();
    match search {
        Search::From(start) => Matcher::new(subject, pattern, work, meter).from(start),
        Search::At(start) => Matcher::new(subject, unanchored(pattern), work, meter).at(start),
    }
}

/// `pattern` without the `^` it begins with.
fn unanchored(pattern: &[u8]) -> &[u8] {
    pattern.strip_prefix(b"^").unwrap_or(pattern)
}

/// Whether the string `pattern` begins with the `^` that holds a match to the place where the search begins.
fn is_anchored(context: &NativeContext<'_>, pattern: Value) -> bool {
    let pattern = context.bytes(pattern).unwrap_or_default();
    pattern.starts_with(b"^")
}

/// Pushes the first `count` captures of `found` in the string `subject`: the bytes a capture holds, or the place it stands at.
fn push_captures(
    context: &mut NativeContext<'_>,
    subject: Value,
    found: &Match,
    count: usize,
) -> Result<usize, NativeFault> {
    for index in 0..count {
        let captured = match found.capture(index)? {
            Given::Bytes(range) => part_of(context, subject, range)?,
            Given::Place(place) => Value::Number(place.saturating_add(1) as f64),
        };
        context.push(captured);
    }
    Ok(count)
}

/// The string of the bytes `range` of the string `subject`.
fn part_of(
    context: &mut NativeContext<'_>,
    subject: Value,
    range: Range<usize>,
) -> Result<Value, NativeFault> {
    let held = context.bytes(subject).unwrap_or_default();
    let part = Buffer::of(held.get(range).unwrap_or_default())?;
    context.string(part.bytes())
}

/// Takes the subject and the pattern of a search, and the place it begins at, which is the third argument or 1. `None` for a place past the end of the subject, where nothing is found.
fn take_search(context: &mut NativeContext<'_>) -> Result<Option<usize>, NativeFault> {
    take_string(context, 0)?;
    take_string(context, 1)?;
    let length = context.bytes(context.value(0)).map_or(0, <[u8]>::len);
    let first = placed(arguments::integer_or(context, 2, 1)?, length);
    let start = first.saturating_sub(1);
    Ok((start <= length).then_some(start))
}

/// What the pattern of `string.find` and `string.match` matches in the subject, from the place `start` on.
fn searched(context: &mut NativeContext<'_>, start: usize) -> Result<Option<Match>, NativeFault> {
    let (subject, pattern) = (context.value(0), context.value(1));
    let search = if is_anchored(context, pattern) {
        Search::At(start)
    } else {
        Search::From(start)
    };
    matched(context, subject, pattern, search, &mut Work::default())
}

/// `string.find(s, pattern, start, plain)` returns the places of the first and the last byte of the first match of the pattern from the place `start` on, and then the pattern's captures, or nil where it matches nowhere. The pattern is a plain string where `plain` is true.
pub(crate) fn find(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Some(start) = take_search(context)? else {
        context.push(Value::Nil);
        return Ok(1);
    };
    let sought = context.bytes(context.value(1)).unwrap_or_default();
    let asks_plain = !matches!(context.value(3), Value::Nil | Value::Bool(false));
    if asks_plain || pattern::is_plain(sought) {
        let length = sought.len();
        let Some(at) = plainly_found(context, start)? else {
            context.push(Value::Nil);
            return Ok(1);
        };
        context.push(Value::Number(at.saturating_add(1) as f64));
        context.push(Value::Number(at.saturating_add(length) as f64));
        return Ok(2);
    }
    let Some(found) = searched(context, start)? else {
        context.push(Value::Nil);
        return Ok(1);
    };
    context.push(Value::Number(found.start.saturating_add(1) as f64));
    context.push(Value::Number(found.end as f64));
    let captures = push_captures(context, context.value(0), &found, found.captures())?;
    Ok(captures.saturating_add(2))
}

/// `string.match(s, pattern, start)` returns the captures of the first match of the pattern from the place `start` on, or the whole match where the pattern has none, or nil where it matches nowhere.
fn match_of(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let start = take_search(context)?;
    let found = match start {
        Some(start) => searched(context, start)?,
        None => None,
    };
    let Some(found) = found else {
        context.push(Value::Nil);
        return Ok(1);
    };
    push_captures(context, context.value(0), &found, found.captures().max(1))
}

/// `string.gmatch(s, pattern)` returns a function that returns the captures of the next match of the pattern each time it is called, or the whole match where the pattern has none, and nothing when no match is left. A `^` in the pattern stands for itself.
fn gmatch(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    take_string(context, 0)?;
    take_string(context, 1)?;
    let next = context.new_table(1, 0)?;
    context.push(Value::Table(next));
    context.keep(next, NEXT_START, Value::Number(0.0))?;
    let step = context.function(GMATCH_STEP).unwrap_or(Value::Nil);
    let state = [context.value(0), context.value(1), Value::Table(next)];
    let iterator = context.new_iterator(step, &state);
    context.push(iterator.unwrap_or(Value::Nil));
    Ok(1)
}

/// The step of the function that `string.gmatch` hands out, whose state is the subject, the pattern and a table of one entry that says how many bytes of the subject the walk has passed.
fn gmatch_step(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let (subject, pattern) = (context.state(0), context.state(1));
    let Value::Table(next) = context.state(2) else {
        return Ok(0);
    };
    context.overlook(next);
    let start = context.raw_get(next, NEXT_START);
    let start = context.number(start).unwrap_or(0.0) as usize;
    let search = Search::From(start);
    let found = matched(context, subject, pattern, search, &mut Work::default())?;
    let Some(found) = found else {
        return Ok(0);
    };
    let passed = found.end.max(found.start.saturating_add(1));
    context.keep(next, NEXT_START, Value::Number(passed as f64))?;
    push_captures(context, subject, &found, found.captures().max(1))
}

/// `string.split(s, separator)` returns a table of the parts of the string between the places where the separator stands, which is `,` where none is given. An empty separator parts every byte from the next.
fn split(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    take_string(context, 0)?;
    let separator = Buffer::of(&arguments::string_or(context, 1, b",")?)?;
    let subject = context.value(0);
    let parts = parts_between(context, subject, separator.bytes())?;
    let table = context.new_table(parts.len(), 0)?;
    context.push(Value::Table(table));
    for (index, range) in parts.into_iter().enumerate() {
        let part = part_of(context, subject, range)?;
        let key = Value::Number(index.saturating_add(1) as f64);
        context.raw_set(table, key, part)?;
    }
    Ok(1)
}

/// The parts of the string `subject` between the places where `separator` stands.
fn parts_between(
    context: &mut NativeContext<'_>,
    subject: Value,
    separator: &[u8],
) -> Result<Vec<Range<usize>>, NativeFault> {
    let (strings, mut meter) = context.meter();
    let subject = strings.bytes(subject).unwrap_or_default();
    if separator.is_empty() {
        let bytes = 0..subject.len();
        return Ok(bytes.map(|at| at..at.saturating_add(1)).collect());
    }
    let mut work = Work::default();
    let mut parts = Vec::new();
    let mut start = 0;
    while let Some(at) = pattern::find(subject, separator, start, &mut work, &mut meter)? {
        parts.push(start..at);
        start = at.saturating_add(separator.len());
    }
    parts.push(start..subject.len());
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::sync::Arc;
    use alloc::vec::Vec;

    use spark_corpus::{Code, CorpusHost, Function, Packed};
    use spark_program::{IntrinsicOp, NativeForm, Program};
    use spark_vm::native::VmAbort;
    use spark_vm::{Ending, RunOptions, RunResult, Stop, SurfaceValue, Vm, VmOptions};

    use crate::fixture::{number, returned, text};

    type Returned = Result<Vec<SurfaceValue>, String>;

    fn gives(values: &[SurfaceValue]) -> Returned {
        Ok(values.to_vec())
    }

    /// What `code` returns for a program that holds `functions`.
    fn evaluated(functions: &[Function], code: &[Code]) -> Returned {
        let mut code = code.to_vec();
        code.push(Code::Return);
        returned(functions, &code)
    }

    /// What the library function `name` returns for `arguments`.
    fn call(name: &str, arguments: &[Code]) -> Returned {
        let mut code = arguments.to_vec();
        let passed = u16::try_from(arguments.len()).unwrap();
        code.push(Code::call_std(name, passed));
        evaluated(&[], &code)
    }

    /// What `receiver:name(...)` returns, as the compiler writes the call of a built-in method, for `arguments` that begin with the receiver.
    fn call_method(name: &str, arguments: &[Code]) -> Returned {
        let mut code = arguments.to_vec();
        code.push(Code::Native {
            name: ["__method_", name].concat(),
            arguments: u16::try_from(arguments.len()).unwrap(),
            form: NativeForm::Call,
        });
        evaluated(&[], &code)
    }

    /// The function `shout`, which makes enough tables for the heap to collect while it runs, and then returns its first argument in upper case after its second.
    fn shout() -> Function {
        let garbage = |_| [Code::MakeTable { pairs: 0 }, Code::Pop];
        let mut code: Vec<Code> = (0..4096).flat_map(garbage).collect();
        code.extend([
            Code::get("second"),
            Code::get("first"),
            Code::call_std("string.upper", 1),
            Code::Intrinsic(IntrinsicOp::Concat),
            Code::Return,
        ]);
        let shout = Function::named("shout");
        shout.parameters(&["first", "second"]).body(&code)
    }

    /// The code that pushes the bytes of `text` as a string that nothing but its slot holds.
    fn made(text: &str) -> [Code; 3] {
        let (first, rest) = text.split_at(text.len() / 2);
        [
            Code::str(first),
            Code::str(rest),
            Code::Intrinsic(IntrinsicOp::Concat),
        ]
    }

    #[test]
    fn a_replacement_that_makes_garbage_leaves_the_subject_and_the_captures_as_they_were() {
        let mut code = Vec::new();
        code.extend(made("one=1, two=2, three=3"));
        code.extend(made("(%a+)=(%d)"));
        code.extend([Code::get("shout"), Code::call_std("string.gsub", 3)]);
        let shouted = gives(&[text("1ONE, 2TWO, 3THREE"), number(3.0)]);
        assert_eq!(evaluated(&[shout()], &code), shouted);

        let index = Function::named("index").parameters(&["", "key"]).body(&[
            Code::get("key"),
            Code::str("-"),
            Code::call("shout", 2),
            Code::Return,
        ]);
        let mut code = Vec::new();
        code.extend(made("one two one"));
        code.extend(made("%a+"));
        code.extend([
            Code::str("two"),
            Code::Int(2),
            Code::MakeTable { pairs: 1 },
            Code::str("__index"),
            Code::get("index"),
            Code::MakeTable { pairs: 1 },
            Code::call_std("setmetatable", 2),
            Code::call_std("string.gsub", 3),
        ]);
        let shouted = gives(&[text("-ONE 2 -ONE"), number(3.0)]);
        assert_eq!(evaluated(&[shout(), index], &code), shouted);
    }

    #[test]
    fn a_pattern_that_nests_past_the_limit_is_too_complex_and_one_at_the_limit_is_not() {
        let nested = |times| {
            let pattern = "a?".repeat(times);
            call(
                "string.match",
                &[Code::str(&"a".repeat(300)), Code::str(&pattern)],
            )
        };

        assert_eq!(nested(199), gives(&[text(&"a".repeat(199))]));
        assert_eq!(nested(200), Err("pattern too complex".into()));
        assert_eq!(nested(100_000), Err("pattern too complex".into()));
    }

    /// A run of a story whose one line calls `name` with `arguments`, in a protected call, where library functions may take `limit` steps.
    fn limited(name: &str, arguments: &[Code], limit: u64) -> RunResult {
        let mut code = Vec::from([Code::get(name)]);
        code.extend(arguments.iter().cloned());
        let passed = u16::try_from(code.len()).unwrap();
        code.extend([Code::call_std("pcall", passed), Code::Pop, Code::Done]);
        let program = Program::from_bytes(&Packed::of_scene(&code).pack()).unwrap();
        let library = Arc::new(crate::library());
        let options = VmOptions::default();
        let made = Vm::new(Arc::new(program), library, CorpusHost::new(), options);
        let mut options = RunOptions::default();
        options.callback_steps = Some(limit);
        made.unwrap().0.run(&options)
    }

    #[test]
    fn a_search_that_goes_back_without_end_ends_the_story_at_its_limit_and_a_short_one_costs_nothing()
     {
        let limit = 1_000_000;
        let many = Code::str(&"a".repeat(2_000));
        let searches = [
            (
                "string.find",
                Vec::from([many.clone(), Code::str("a-a-a-a-a-a-b")]),
            ),
            (
                "string.match",
                Vec::from([many.clone(), Code::str(".*.*.*.*.*b")]),
            ),
            (
                "string.gsub",
                Vec::from([
                    many.clone(),
                    Code::str("(a*)(a*)(a*)%1%2%3b"),
                    Code::str(""),
                ]),
            ),
            (
                "string.find",
                Vec::from([Code::str(&"(".repeat(20_000)), Code::str("%b()")]),
            ),
            (
                "string.find",
                Vec::from([
                    Code::str(&"a".repeat(20_000)),
                    Code::Str([&[b'a'; 10_000][..], b"b"].concat()),
                ]),
            ),
            (
                "string.split",
                Vec::from([
                    Code::str(&"a".repeat(20_000)),
                    Code::Str([&[b'a'; 10_000][..], b"b"].concat()),
                ]),
            ),
        ];
        for (name, arguments) in searches {
            let ran = limited(name, &arguments, limit);
            let Stop::Ended { ending, .. } = ran.stop else {
                panic!("{name}: {:?}", ran.stop);
            };
            assert_eq!(ending, Some(Ending::Error), "{name}");
            let message = alloc::string::ToString::to_string(&VmAbort::Work { limit });
            assert_eq!(ran.diagnostics[0].message, message, "{name}");
            assert!(ran.steps <= limit + 10, "{name}: {}", ran.steps);
        }

        let ran = limited(
            "string.gsub",
            &[Code::str("a b"), Code::str("%a"), Code::str("c")],
            0,
        );
        assert_eq!(ran.diagnostics, []);
        assert!(ran.steps < 20, "{}", ran.steps);
    }

    #[test]
    fn a_walk_through_matches_goes_on_from_its_own_place_until_none_is_left() {
        let mut code = Vec::from([
            Code::str("k=v, x=y"),
            Code::str("(%a)=(%a)"),
            Code::call_std("string.gmatch", 2),
            Code::local("pairs"),
            Code::str("ab"),
            Code::str("()"),
            Code::call_std("string.gmatch", 2),
            Code::local("places"),
        ]);
        for name in [
            "pairs", "places", "pairs", "places", "pairs", "places", "places",
        ] {
            code.extend([Code::get(name), Code::call_value(0)]);
        }
        code.push(Code::Pack(7));
        let walked = evaluated(&[], &code).unwrap();

        assert_eq!(
            walked,
            [
                text("k"),
                number(1.0),
                text("x"),
                number(2.0),
                SurfaceValue::Nil,
                number(3.0),
            ]
        );
    }

    #[test]
    fn a_built_in_method_of_a_string_is_the_library_s_function_and_no_other_value_has_it() {
        let find = [Code::str("a1b"), Code::str("%d")];
        assert_eq!(
            call_method("find", &find),
            gives(&[number(2.0), number(2.0)])
        );
        let replace = [Code::str("a1b"), Code::str("%d"), Code::str("X")];
        assert_eq!(
            call_method("gsub", &replace),
            gives(&[text("aXb"), number(1.0)])
        );

        let refused = |receiver: Code| call_method("upper", &[receiver]).unwrap_err();
        assert_eq!(
            refused(Code::MakeTable { pairs: 0 }),
            "attempt to call missing method 'upper' of table"
        );
        assert_eq!(
            refused(Code::Int(5)),
            "attempt to index number with 'upper'"
        );
        assert_eq!(refused(Code::Nil), "attempt to index nil with 'upper'");
        assert_eq!(
            call_method("rep", &[Code::str("a"), Code::str("x")]),
            Err("invalid argument #2 to 'rep' (number expected, got string)".into())
        );
    }

    #[test]
    fn every_string_has_the_read_only_metatable_that_leads_to_the_library() {
        let metatable = |string: &str| [Code::str(string), Code::call_std("getmetatable", 1)];
        let mut code = Vec::new();
        code.extend(metatable("a"));
        code.extend([Code::str("__index"), Code::Index, Code::get("string")]);
        code.push(Code::call_std("rawequal", 2));
        code.extend(metatable("a"));
        code.extend(metatable("b"));
        code.extend([Code::call_std("rawequal", 2), Code::Pack(2)]);
        let same = SurfaceValue::Bool(true);
        assert_eq!(evaluated(&[], &code), gives(&[same.clone(), same]));

        let mut code = Vec::from(metatable("a"));
        code.extend([
            Code::str("__index"),
            Code::Int(1),
            Code::StoreIndex,
            Code::Void,
        ]);
        assert_eq!(
            evaluated(&[], &code),
            Err("attempt to modify a readonly table".into())
        );
    }

    #[test]
    fn a_split_string_is_a_table_of_the_parts_between_the_separators() {
        let parts = |arguments: &[&str]| {
            let arguments: Vec<Code> = arguments.iter().map(|each| Code::str(each)).collect();
            call("string.split", &arguments)
        };
        let list = |parts: &[&str]| {
            let parts = parts.iter().map(|part| text(part)).collect();
            gives(&[SurfaceValue::List(parts)])
        };

        assert_eq!(parts(&["a,b,,c"]), list(&["a", "b", "", "c"]));
        assert_eq!(parts(&["a--b---c", "--"]), list(&["a", "b", "-c"]));
        assert_eq!(parts(&["abc", ""]), list(&["a", "b", "c"]));
        assert_eq!(parts(&["", ","]), list(&[""]));
        assert_eq!(parts(&["a%d", "%d"]), list(&["a", ""]));
    }

    #[test]
    fn white_space_is_what_unicode_calls_so_and_a_byte_outside_utf_8_is_none() {
        let trimmed = |name: &str, given: &[u8]| {
            let returned = call(name, &[Code::Str(given.to_vec())]).unwrap();
            let [SurfaceValue::String(bytes)] = &returned[..] else {
                panic!("{returned:?}");
            };
            bytes.to_vec()
        };
        let given = "\u{3000}\t a \u{a0}b\u{2028} \n".as_bytes();

        assert_eq!(trimmed("string.trim", given), "a \u{a0}b".as_bytes());
        assert_eq!(
            trimmed("string.trimstart", given),
            "a \u{a0}b\u{2028} \n".as_bytes()
        );
        assert_eq!(
            trimmed("string.trimend", given),
            "\u{3000}\t a \u{a0}b".as_bytes()
        );
        assert_eq!(trimmed("string.trim", b" \xff \xa0 "), b"\xff \xa0");
        for name in ["string.trim", "string.trimstart", "string.trimend"] {
            assert_eq!(trimmed(name, b" \n "), b"", "{name}");
            assert_eq!(trimmed(name, b""), b"", "{name}");
        }
    }

    #[test]
    fn a_string_is_asked_for_its_parts_by_their_bytes() {
        let asked = |name: &str, string: &str, part: &str| {
            let returned = call(name, &[Code::str(string), Code::str(part)]);
            returned == gives(&[SurfaceValue::Bool(true)])
        };

        assert!(asked("string.contains", "a.b", ".") && !asked("string.contains", "ab", "."));
        assert!(asked("string.contains", "", "") && !asked("string.contains", "", "a"));
        assert!(asked("string.startswith", "né", "n") && !asked("string.startswith", "né", "é"));
        assert!(asked("string.endswith", "né", "é") && !asked("string.endswith", "né", "n"));
        assert_eq!(
            call("string.contains", &[Code::str("a")]),
            Err("missing argument #2 to 'contains' (string expected)".into())
        );
    }

    #[test]
    fn no_bytes_a_script_gives_make_a_function_panic() {
        let mut state = 3042_u32;
        let mut next = |below: usize| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 8) as usize % below
        };
        let bytes = b"%[](){}^$*+-?.ab01 #sdxgqcfizIXb!<>=\0\xff";
        let names = [
            "string.find",
            "string.match",
            "string.gsub",
            "string.format",
            "string.pack",
            "string.unpack",
            "string.packsize",
            "string.split",
            "string.sub",
            "string.byte",
            "string.trim",
        ];
        for _ in 0..4_000 {
            let mut arguments = Vec::new();
            for _ in 0..=next(4) {
                let length = next(7);
                arguments.push(match next(4) {
                    0 => Code::Int(i32::try_from(next(20)).unwrap() - 9),
                    _ => Code::Str((0..length).map(|_| bytes[next(bytes.len())]).collect()),
                });
            }
            let _ = call(names[next(names.len())], &arguments);
        }
    }

    #[test]
    fn more_bytes_than_a_function_has_slots_for_are_refused() {
        let bytes = |count: i32| {
            let string = Code::str(&"a".repeat(9_000));
            let returned = call("string.byte", &[string, Code::Int(1), Code::Int(count)]);
            returned.map(|values| values.len())
        };

        assert_eq!(bytes(7_997), Ok(7_997));
        assert_eq!(
            bytes(7_998),
            Err("stack overflow (string slice too long)".into())
        );
    }

    #[test]
    fn a_number_that_is_none_is_written_without_a_sign() {
        let written = |format: &str, sign: &[Code]| {
            let mut code = Vec::from([Code::str(format), Code::Int(0), Code::Int(0)]);
            code.push(Code::Intrinsic(IntrinsicOp::Divide));
            code.extend(sign.iter().cloned());
            code.push(Code::call_std("string.format", 2));
            evaluated(&[], &code)
        };

        for sign in [&[][..], &[Code::Intrinsic(IntrinsicOp::Negate)]] {
            assert_eq!(written("%f|", sign), gives(&[text("nan|")]));
            assert_eq!(written("%+06.1G|", sign), gives(&[text("  +NAN|")]));
        }
    }

    #[test]
    fn a_format_shows_story_text_where_it_takes_a_string_and_no_other_function_takes_it() {
        let story_text = Code::StoryText("a b".into());

        assert_eq!(
            call(
                "string.format",
                &[Code::str("%5s|%s"), story_text.clone(), story_text.clone()]
            ),
            gives(&[text("  a b|a b")])
        );
        assert_eq!(
            call("string.len", &[story_text]),
            Err("invalid argument #1 to 'len' (string expected, got story text)".into())
        );
    }
}
