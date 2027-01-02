// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions follow VM/src/lbaselib.cpp of Luau, and `unpack` follows tunpack of VM/src/ltablib.cpp, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's global functions: types, tables read past their metatables, metatables, iteration, protected calls and errors, number text, and what the script prints.
//!
//! The functions do what Luau's do, with the errors Luau raises. A few that the data file lists have no meaning in a story, and answer without one: a story's memory is not its own to measure, so `collectgarbage` and `gcinfo` give 0; every function reads the one table of globals, so `getfenv` gives that table and `setfenv` changes none; and a script is compiled before the story starts, so `loadstring` and `require` load nothing.

use alloc::vec::Vec;
use core::iter;

use spark_vm::heap::{Buffer, TableId};
use spark_vm::native::{
    Builtin, IPAIRS_STEP, LOOP_STEP, Library, LibraryConstant, NativeContext, NativeFault,
    PAIRS_STEP, Protected, ScriptError,
};
use spark_vm::num::read_whole_number;
use spark_vm::value::Value;

use crate::arguments;

/// The key under which the iterator of such a loop keeps the place of its next key.
const NEXT_KEY: Value = Value::Number(1.0);

/// The most slots a function of Luau's library fills, its arguments among them.
pub(crate) const MOST_SLOTS: usize = 8_000;

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define_constant("_VERSION", LibraryConstant::String(b"Luau"));
    library.define("__adjust_for", Builtin::new(adjust_for).uncounted());
    library.define("__adjust_iter", Builtin::new(adjust_iter));
    library.define(IPAIRS_STEP, Builtin::new(ipairs_step));
    library.define(LOOP_STEP, Builtin::new(loop_step));
    library.define(PAIRS_STEP, Builtin::new(next));
    library.define("assert", Builtin::new(assert));
    library.define("collectgarbage", Builtin::new(measure_memory));
    library.define("error", Builtin::new(error));
    library.define("gcinfo", Builtin::new(measure_memory));
    library.define("getfenv", Builtin::new(getfenv));
    library.define("getmetatable", Builtin::new(getmetatable));
    library.define("ipairs", Builtin::new(ipairs));
    library.define("loadstring", Builtin::new(loadstring));
    library.define("newproxy", Builtin::new(newproxy));
    library.define("next", Builtin::new(next));
    library.define("pairs", Builtin::new(pairs));
    library.define("pcall", Builtin::new(pcall));
    library.define("print", Builtin::new(print));
    library.define("rawequal", Builtin::new(rawequal));
    library.define("rawget", Builtin::new(rawget));
    library.define("rawlen", Builtin::new(rawlen));
    library.define("rawset", Builtin::new(rawset));
    library.define("require", Builtin::new(require));
    library.define("select", Builtin::new(select));
    library.define("setfenv", Builtin::new(setfenv));
    library.define("setmetatable", Builtin::new(setmetatable));
    library.define("tonumber", Builtin::new(tonumber));
    library.define("tostring", Builtin::new(tostring));
    library.define("type", Builtin::new(type_of));
    library.define("typeof", Builtin::new(type_of));
    library.define("unpack", Builtin::new(unpack));
    library.define("warn", Builtin::new(warn));
    library.define("xpcall", Builtin::new(xpcall));
}

/// `type(value)` and `typeof(value)` return what Luau calls the value's type. The two differ in Luau for a userdata of the host's, and a story has none: `newproxy` makes every userdata.
fn type_of(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let value = arguments::any(context, 0)?;
    let name = context.type_name(value);
    let name = context.string(name.as_bytes())?;
    context.push(name);
    Ok(1)
}

/// `tostring(value)` returns the value's text, as its `__tostring` or the VM writes it.
fn tostring(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let value = arguments::any(context, 0)?;
    let text = context.text(value)?;
    context.push(text);
    Ok(1)
}

/// `tonumber(value, base)` returns the number that the value is or reads as, or nil. In a base other than 10 the value is the text of a whole number, whose digits past 9 are letters.
fn tonumber(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let base = arguments::integer_or(context, 1, 10)?;
    let read = if base == 10 {
        context.number(arguments::any(context, 0)?)
    } else {
        let text = arguments::string(context, 0)?;
        let base = u32::try_from(base).ok();
        let base = base.filter(|base| (2..=36).contains(base));
        let base = base.ok_or_else(|| arguments::refused(context, 1, "base out of range"))?;
        read_whole_number(&text, base)
    };
    context.push(read.map_or(Value::Nil, Value::Number));
    Ok(1)
}

/// `print(...)` hands the host the text of its arguments, with a tab between them, as one line.
fn print(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let line = joined(context, b'\t')?;
    context.log(line.bytes())?;
    Ok(0)
}

/// `warn(...)` raises a warning that says the text of its arguments, with a space between them. Luau has no such function, so it says what the TypeScript VM's says.
fn warn(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let line = joined(context, b' ')?;
    context.warn(line.bytes())?;
    Ok(0)
}

/// The text of each argument, as `tostring` writes it, with `between` between them.
fn joined(context: &mut NativeContext<'_>, between: u8) -> Result<Buffer, NativeFault> {
    let mut line = Buffer::default();
    for index in 0..context.arguments() {
        if index > 0 {
            line.add(&[between])?;
        }
        let text = context.text(context.value(index))?;
        line.add(context.bytes(text).unwrap_or_default())?;
    }
    Ok(line)
}

/// `error(message, level)` raises its first argument. A string or a number is a message, which begins with the script and the line of the call that `level` counts to, 1 where there is none: the function that called `error`. At level 0 and below it is raised as it is, a number as a number, and so is any other value.
fn error(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let level = arguments::integer_or(context, 1, 1)?;
    let raised = context.value(0);
    let level = usize::try_from(level).unwrap_or(0);
    let message = context.string_bytes(raised).filter(|_| level > 0);
    Err(match message {
        Some(message) => context.error_from(level, &message),
        None => ScriptError::value(raised).into(),
    })
}

/// `assert(value, message, ...)` returns its arguments, or raises `message` where `value` is nil or false.
fn assert(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let held = arguments::any(context, 0)?;
    if !matches!(held, Value::Nil | Value::Bool(false)) {
        return Ok(context.arguments());
    }
    if context.value(1).is_nil() {
        return Err(context.error("assertion failed!"));
    }
    let message = arguments::string(context, 1)?;
    let message = Buffer::of(&message)?.into_bytes();
    Err(ScriptError::message(message).into())
}

/// `pcall(function, ...)` calls the function with the other arguments, and returns true and what it returned, or false and what it raised.
fn pcall(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    arguments::any(context, 0)?;
    let passed = context.arguments().saturating_sub(1);
    let (held, returned) = match context.call_protected(passed)? {
        Protected::Returned(returned) => (true, returned),
        Protected::Raised => (false, 1),
    };
    context.insert(0, Value::Bool(held));
    Ok(returned.saturating_add(1))
}

/// `xpcall(function, handler, ...)` calls the function with the arguments after the handler, and returns true and what it returned, or false and the first value the handler returned for what it raised. The handler runs where the error is raised, with the calls that led there still running.
fn xpcall(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let handler = arguments::function(context, 1)?;
    let function = context.value(0);
    context.set(0, handler);
    context.set(1, function);
    let passed = context.arguments().saturating_sub(2);
    let (held, returned) = match context.call_handled(passed, handler)? {
        Protected::Returned(returned) => (true, returned),
        Protected::Raised => (false, 1),
    };
    context.set(0, Value::Bool(held));
    Ok(returned.saturating_add(1))
}

/// `select(n, ...)` returns its arguments from the one numbered `n` after the first, counted from the end where `n` is negative, and `select("#", ...)` how many there are.
fn select(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let given = context.arguments();
    let counts = context.bytes(context.value(0));
    if counts.is_some_and(|text| text.starts_with(b"#")) {
        let rest = given.saturating_sub(1);
        context.push(Value::Number(rest as f64));
        return Ok(1);
    }
    let first = arguments::integer(context, 0)?;
    let held = i32::try_from(given).unwrap_or(i32::MAX);
    let first = if first < 0 {
        held.saturating_add(first)
    } else {
        first.min(held)
    };
    if first < 1 {
        return Err(arguments::refused(context, 0, "index out of range"));
    }
    Ok(usize::try_from(held.saturating_sub(first)).unwrap_or(0))
}

/// `unpack(list, first, last)` returns the values the table itself holds under the whole numbers from `first`, or 1, to `last`, or the table's length. More than the function's slots have room for raise an error.
pub(crate) fn unpack(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let list = arguments::table(context, 0)?;
    let first = arguments::integer_or(context, 1, 1)?;
    let length = context.length(list);
    let last = arguments::integer_or(context, 2, i32::try_from(length).unwrap_or(i32::MAX))?;
    if first > last {
        return Ok(0);
    }
    let given = last.abs_diff(first) as usize;
    if context.slots().saturating_add(given) >= MOST_SLOTS {
        return Err(context.error("too many results to unpack"));
    }
    for key in first..=last {
        let held = context.raw_get(list, Value::Number(f64::from(key)));
        context.push(held);
    }
    Ok(given.saturating_add(1))
}

/// `rawequal(a, b)` returns whether the two are the same value, and asks no `__eq`. Two story texts are where `==` holds them equal.
fn rawequal(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let left = arguments::any(context, 0)?;
    let right = arguments::any(context, 1)?;
    let equal = context.raw_equal(left, right)?;
    context.push(Value::Bool(equal));
    Ok(1)
}

/// `rawget(table, key)` returns what the table itself holds under the key, and asks no `__index`.
fn rawget(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    let key = arguments::any(context, 1)?;
    let key = context.key(key)?;
    let held = context.raw_get(table, key);
    context.push(held);
    Ok(1)
}

/// `rawset(table, key, value)` puts the value under the key of the table itself, asks no `__newindex`, and returns the table.
fn rawset(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    let key = arguments::any(context, 1)?;
    let value = arguments::any(context, 2)?;
    context.raw_set(table, key, value)?;
    context.push(Value::Table(table));
    Ok(1)
}

/// `rawlen(value)` returns the length of a table or a string, and asks no `__len`.
fn rawlen(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let length = match context.table(0) {
        Some(table) => Some(context.length(table)),
        None => context.bytes(context.value(0)).map(<[u8]>::len),
    };
    let length =
        length.ok_or_else(|| arguments::refused(context, 0, "table or string expected"))?;
    context.push(Value::Number(length as f64));
    Ok(1)
}

/// `getmetatable(value)` returns the value's metatable, or what that metatable holds under `__metatable` where it holds something there.
fn getmetatable(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let value = arguments::any(context, 0)?;
    let metatable = context.metatable(value);
    let shown = metatable
        .map(|metatable| protection(context, metatable))
        .transpose()?;
    let given = match (metatable, shown) {
        (Some(metatable), Some(Value::Nil)) => Value::Table(metatable),
        (_, shown) => shown.unwrap_or(Value::Nil),
    };
    context.push(given);
    Ok(1)
}

/// `setmetatable(table, metatable)` gives the table the metatable, or none for nil, and returns the table. A metatable that holds something under `__metatable` is there for good.
fn setmetatable(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    context.overlook(table);
    let metatable = match context.argument(1) {
        Some(Value::Nil) => None,
        Some(Value::Table(metatable)) => Some(metatable),
        _ => return Err(arguments::mistyped(context, 1, "nil or table")),
    };
    if let Some(held) = context.metatable(Value::Table(table))
        && !protection(context, held)?.is_nil()
    {
        return Err(context.error("cannot change a protected metatable"));
    }
    context.set_metatable(table, metatable)?;
    context.push(Value::Table(table));
    Ok(1)
}

/// What a metatable shows in its own place: what it holds under `__metatable`. Asking a table for its metatable is what reads the metatable, so this is no reading of its own.
pub(crate) fn protection(
    context: &mut NativeContext<'_>,
    metatable: TableId,
) -> Result<Value, NativeFault> {
    context.overlook(metatable);
    let key = context.string(b"__metatable")?;
    Ok(context.raw_get(metatable, key))
}

/// `newproxy(withMetatable)` returns a userdata of its own, with an empty metatable where the argument is true.
fn newproxy(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let metatable = match context.argument(0) {
        None | Some(Value::Nil | Value::Bool(false)) => None,
        Some(Value::Bool(true)) => Some(context.new_table(0, 0)?),
        _ => return Err(arguments::mistyped(context, 0, "nil or boolean")),
    };
    let proxy = context.new_userdata(metatable);
    context.push(proxy);
    Ok(1)
}

/// `next(table, key)` returns the entry after the one under the key, or the first for nil, and nil when no entry is left. It is also the step of the walk that `pairs` hands out.
fn next(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    let Some((key, value)) = context.next_entry(table, context.value(1))? else {
        context.push(Value::Nil);
        return Ok(1);
    };
    context.push(key);
    context.push(value);
    Ok(2)
}

/// `pairs(table)` returns what a `for` loop needs to go through every entry of the table: the step of the walk, the table, and nil to begin from.
fn pairs(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    walk_entries(context, table)
}

/// Pushes the three values that take a `for` loop through every entry of `table`, as [`pairs`] returns them.
pub(crate) fn walk_entries(
    context: &mut NativeContext<'_>,
    table: TableId,
) -> Result<usize, NativeFault> {
    walk(context, PAIRS_STEP, table, Value::Nil)
}

/// `ipairs(table)` returns what a `for` loop needs to go through the values under 1, 2 and so on, up to the first key that holds none: the step of the walk, the table, and 0 to begin from.
fn ipairs(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    walk(context, IPAIRS_STEP, table, Value::Number(0.0))
}

/// Pushes the three values a `for` loop calls its iterator with: the library's function `step`, `table` and `first`.
fn walk(
    context: &mut NativeContext<'_>,
    step: &str,
    table: TableId,
    first: Value,
) -> Result<usize, NativeFault> {
    let step = context.function(step);
    context.push(step.unwrap_or(Value::Nil));
    context.push(Value::Table(table));
    context.push(first);
    Ok(3)
}

/// The step of the walk that `ipairs` hands out: returns the key after its second argument with the value the table itself holds under it, or nothing where it holds none. The key after the last whole number of 32 bits is the first.
fn ipairs_step(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let after = arguments::integer(context, 1)?;
    let table = arguments::table(context, 0)?;
    let key = Value::Number(f64::from(after.wrapping_add(1)));
    let value = context.raw_get(table, key);
    if value.is_nil() {
        return Ok(0);
    }
    context.push(key);
    context.push(value);
    Ok(2)
}

/// `__adjust_for(initial, limit, step)` returns the three bounds of a numeric `for` loop as numbers, a string that reads as one among them. The first that is no number raises the error that names it.
fn adjust_for(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    context.truncate(3);
    for (index, bound) in ["initial value", "limit", "step"].into_iter().enumerate() {
        let given = context.value(index);
        let Some(number) = context.number(given) else {
            let kind = context.type_name(given);
            return Err(context.error(format_args!(
                "invalid 'for' {bound} (number expected, got {kind})"
            )));
        };
        context.set(index, Value::Number(number));
    }
    Ok(3)
}

/// `__adjust_iter(iterator, state, first)` returns the three values a `for` loop goes on with, for the ones its `in` gave. A function is its own iterator, and so is a table or a userdata with a `__call`. A value with an `__iter` gives the three values that returns, and any other table is walked from its first entry, as is the table that `pairs` or `next` was given.
fn adjust_iter(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let iterated = context.value(0);
    context.truncate(3);
    if context.type_name(iterated) == "function" {
        let walks = [context.function(PAIRS_STEP), context.function("next")];
        if walks.contains(&Some(iterated))
            && context.value(2).is_nil()
            && let Some(table) = context.table(1)
        {
            return loop_through(context, table);
        }
        return Ok(3);
    }
    if let Some(handler) = metafield(context, iterated, b"__iter")? {
        context.truncate(0);
        context.push(handler);
        context.push(iterated);
        let returned = context.call_metamethod(1)?;
        context.truncate(3);
        for _ in returned..3 {
            context.push(Value::Nil);
        }
        if context.value(0).is_nil() {
            return Err(context.error("attempt to call a nil value"));
        }
        return Ok(3);
    }
    if metafield(context, iterated, b"__call")?.is_some() {
        return Ok(3);
    }
    if let Value::Table(table) = iterated {
        return loop_through(context, table);
    }
    let kind = context.type_name(iterated);
    Err(context.error(format_args!("attempt to iterate over a {kind} value")))
}

/// Pushes the three values that take a `for` loop through each entry `table` holds now: an iterator, the table, and nil to begin from.
///
/// Luau's loop goes through a table by the places of its entries, so a body that gives the table a new key raises no error, as calling `next` can, and may meet the entries it still had to visit in another order. The iterator keeps the keys the table holds as the loop begins, in order, after a table of one entry that says which of them comes next. So the loop comes to each entry it began with that is still there once, whatever its body does to the table, and to none that its body added.
fn loop_through(context: &mut NativeContext<'_>, table: TableId) -> Result<usize, NativeFault> {
    let entries = context.entries(table);
    let next = context.new_table(1, 0)?;
    context.keep(next, NEXT_KEY, Value::Number(1.0))?;
    let keys = entries.iter().map(|(key, _)| *key);
    let state: Vec<Value> = iter::once(Value::Table(next)).chain(keys).collect();
    let step = context.function(LOOP_STEP).unwrap_or(Value::Nil);
    let iterator = context.new_iterator(step, &state);
    context.push(iterator.unwrap_or(Value::Nil));
    context.push(Value::Table(table));
    context.push(Value::Nil);
    Ok(3)
}

/// The step of the iterator that [`loop_through`] makes: returns the next of its keys that still holds a value, with that value, and nil when none is left.
fn loop_step(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    let Value::Table(next) = context.state(0) else {
        return Ok(0);
    };
    context.overlook(next);
    let at = context.raw_get(next, NEXT_KEY);
    let mut at = context.number(at).unwrap_or(0.0) as usize;
    loop {
        let key = context.state(at);
        if key.is_nil() {
            context.push(Value::Nil);
            return Ok(1);
        }
        at = at.saturating_add(1);
        let value = context.raw_get(table, key);
        if !value.is_nil() {
            context.keep(next, NEXT_KEY, Value::Number(at as f64))?;
            context.push(key);
            context.push(value);
            return Ok(2);
        }
    }
}

/// What the metatable of `value` holds under `name`, or `None` where it has no metatable or that holds nil there.
fn metafield(
    context: &mut NativeContext<'_>,
    value: Value,
    name: &[u8],
) -> Result<Option<Value>, NativeFault> {
    let Some(metatable) = context.metatable(value) else {
        return Ok(None);
    };
    let name = context.string(name)?;
    let held = context.raw_get(metatable, name);
    Ok((!held.is_nil()).then_some(held))
}

/// `getfenv(functionOrLevel)` returns the table of globals, which every function reads. A level that counts to no call raises an error. The script reads the library's names through the table from then on, so a value it puts there under one takes the library's place.
fn getfenv(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if !context.value(0).is_nil() {
        environment_holder(context)?;
    }
    let globals = context.environment();
    context.push(Value::Table(globals));
    Ok(1)
}

/// `setfenv(functionOrLevel, table)` raises Luau's error for a function whose globals cannot be changed, which is every function of a story.
fn setfenv(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    arguments::table(context, 1)?;
    environment_holder(context)?;
    Err(context.error("'setfenv' cannot change environment of given object"))
}

/// Holds the first argument to what `getfenv` and `setfenv` take there: a function, or the level of a call that is running.
fn environment_holder(context: &NativeContext<'_>) -> Result<(), NativeFault> {
    if context.type_name(context.value(0)) == "function" {
        return Ok(());
    }
    let level = arguments::integer(context, 0)?;
    let Ok(level) = usize::try_from(level) else {
        return Err(arguments::refused(context, 0, "level must be non-negative"));
    };
    if context.running(level).is_none() {
        return Err(arguments::refused(context, 0, "invalid level"));
    }
    Ok(())
}

/// `collectgarbage(option)` and `gcinfo()` return 0: what a story's heap holds, and when it frees what nothing reaches, is nothing a script can tell.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn measure_memory(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    context.push(Value::Number(0.0));
    Ok(1)
}

/// `loadstring(source)` returns nil and a message that says a story compiles no source, in the form of a message of Luau's compiler.
fn loadstring(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let source = arguments::string(context, 0)?;
    let line = source.split(|byte| *byte == b'\n').next();
    let mut message = Buffer::default();
    message.add(b"[string \"")?;
    message.add(line.unwrap_or_default())?;
    message.add(b"\"]:1: loadstring is not supported in sparkdown")?;
    let message = context.string(message.bytes())?;
    context.push(Value::Nil);
    context.push(message);
    Ok(2)
}

/// `require(path)` raises an error that says how a script loads another.
fn require(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    Err(context
        .error("require: not yet implemented in sparkdown — use `run \"path\"` for .sdm loading"))
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function};
    use spark_vm::SurfaceValue;

    use crate::fixture::{called, number, returned, text};

    /// The function `three`, which returns the numbers 7, 8 and 9 whatever it is given.
    fn three() -> Function {
        Function::named("three").variadic().body(&[
            Code::Int(7),
            Code::Int(8),
            Code::Int(9),
            Code::Pack(3),
            Code::Return,
        ])
    }

    /// The code that pushes a table whose metatable holds the function `three` under `event`.
    fn table_answering(event: &str) -> [Code; 5] {
        [
            Code::MakeTable { pairs: 0 },
            Code::str(event),
            Code::get("three"),
            Code::MakeTable { pairs: 1 },
            Code::call_std("setmetatable", 2),
        ]
    }

    /// The types of the three values that a `for` loop goes on with for the value that `iterated` pushes.
    fn adjusted(iterated: &[Code]) -> Vec<SurfaceValue> {
        let names = ["first", "second", "third"];
        let mut code = iterated.to_vec();
        code.extend([
            Code::Int(1),
            Code::Int(2),
            Code::call_std("__adjust_iter", 3),
            Code::Unpack(3),
        ]);
        code.extend(names.map(Code::local));
        for name in names {
            code.extend([Code::get(name), Code::call_std("type", 1)]);
        }
        code.extend([Code::Pack(3), Code::Return]);
        returned(&[three()], &code).unwrap()
    }

    #[test]
    fn a_handler_runs_where_the_calls_that_overflowed_the_stack_still_are() {
        let deep =
            Function::named("deep").body(&[Code::call("deep", 0), Code::Unpack(1), Code::Return]);
        let handled_by = |handler: &str| {
            let code = [
                Code::get("deep"),
                Code::get(handler),
                Code::call_std("xpcall", 2),
                Code::Return,
            ];
            returned(&[deep.clone(), three()], &code)
        };
        let failed = SurfaceValue::Bool(false);

        assert_eq!(
            handled_by("three"),
            Ok(Vec::from([failed.clone(), number(7.0)]))
        );
        assert_eq!(
            handled_by("deep"),
            Ok(Vec::from([failed, text("error in error handling")]))
        );
    }

    #[test]
    fn a_for_loop_goes_on_with_a_function_a_callable_table_or_the_walk_of_a_plain_one() {
        let kinds = |kinds: [&str; 3]| kinds.map(text).to_vec();

        assert_eq!(
            adjusted(&[Code::get("three")]),
            kinds(["function", "number", "number"])
        );
        assert_eq!(
            adjusted(&table_answering("__call")),
            kinds(["table", "number", "number"])
        );
        assert_eq!(
            adjusted(&table_answering("__iter")),
            kinds(["number", "number", "number"])
        );
        assert_eq!(
            adjusted(&[Code::MakeTable { pairs: 0 }]),
            kinds(["function", "table", "nil"])
        );
    }

    #[test]
    fn a_for_loop_that_calls_next_or_the_step_of_pairs_from_the_start_goes_through_the_table_itself()
     {
        let goes_on_with = |step: &str, first: Code| {
            let code = [
                Code::get(step),
                Code::MakeTable { pairs: 0 },
                first,
                Code::call_std("__adjust_iter", 3),
                Code::Unpack(1),
                Code::get(step),
                Code::call_std("rawequal", 2),
                Code::Return,
            ];
            returned(&[], &code)
        };
        let kept = |kept| Ok(Vec::from([SurfaceValue::Bool(kept)]));

        for step in ["next", "__pairs_step"] {
            assert_eq!(goes_on_with(step, Code::Nil), kept(false), "{step}");
            assert_eq!(goes_on_with(step, Code::Int(1)), kept(true), "{step}");
        }
        assert_eq!(goes_on_with("__ipairs_step", Code::Nil), kept(true));
    }

    #[test]
    fn a_numeric_for_loop_goes_on_with_its_bounds_as_numbers_or_names_the_first_that_is_none() {
        let adjusted = |bounds: [Code; 3]| {
            let mut code = bounds.to_vec();
            code.extend([Code::call_std("__adjust_for", 3), Code::Return]);
            returned(&[], &code)
        };
        let raised = |bounds| adjusted(bounds).unwrap_err();

        assert_eq!(
            adjusted([Code::str(" 0x10 "), Code::Int(2), Code::str("-1")]),
            Ok([16.0, 2.0, -1.0].map(number).to_vec())
        );
        assert_eq!(
            raised([Code::Nil, Code::str("a"), Code::Int(1)]),
            "invalid 'for' initial value (number expected, got nil)"
        );
        assert_eq!(
            raised([Code::Int(1), Code::str("a"), Code::Nil]),
            "invalid 'for' limit (number expected, got string)"
        );
        assert_eq!(
            raised([Code::Int(1), Code::Int(2), Code::MakeTable { pairs: 0 }]),
            "invalid 'for' step (number expected, got table)"
        );
    }

    #[test]
    fn a_for_loop_over_a_value_that_is_no_iterator_raises_luau_s_error() {
        let raised = |iterated: Code| {
            let code = [
                iterated,
                Code::Nil,
                Code::Nil,
                Code::call_std("__adjust_iter", 3),
                Code::Return,
            ];
            returned(&[], &code).unwrap_err()
        };

        assert_eq!(raised(Code::Nil), "attempt to iterate over a nil value");
        assert_eq!(
            raised(Code::Int(5)),
            "attempt to iterate over a number value"
        );
    }

    #[test]
    fn an_error_of_an_iter_that_is_no_function_of_the_script_names_the_loop_s_place() {
        let raised_by = |iterator: Code| {
            let loops = Function::named("loops").body(&[
                Code::MakeTable { pairs: 0 },
                Code::str("__iter"),
                iterator,
                Code::MakeTable { pairs: 1 },
                Code::call_std("setmetatable", 2),
                Code::call_std("__adjust_iter", 1),
                Code::Return,
            ]);
            let code = [Code::get("loops"), Code::call_std("pcall", 1), Code::Return];
            let caught = returned(&[loops], &code).unwrap();
            let [SurfaceValue::Bool(false), SurfaceValue::String(message)] = &caught[..] else {
                panic!("{caught:?}");
            };
            String::from_utf8_lossy(message).into_owned()
        };

        let called = raised_by(Code::Int(5));
        let given = raised_by(Code::get("math.abs"));

        assert!(
            called.ends_with(": attempt to call a number value"),
            "{called}"
        );
        let refused = ": invalid argument #1 to 'abs' (number expected, got table)";
        assert!(given.ends_with(refused), "{given}");
    }

    #[test]
    fn a_script_that_holds_its_environment_reads_the_library_s_names_through_it() {
        let kind_of_1 = |environment: Code| {
            let code = [
                environment,
                Code::str("type"),
                Code::get("three"),
                Code::StoreIndex,
                Code::get("type"),
                Code::Int(1),
                Code::call_value(1),
                Code::Unpack(1),
                Code::Return,
            ];
            returned(&[three()], &code)
        };

        assert_eq!(kind_of_1(Code::get("_G")), Ok(Vec::from([text("number")])));
        assert_eq!(
            kind_of_1(Code::call_std("getfenv", 0)),
            Ok(Vec::from([number(7.0)]))
        );
    }

    #[test]
    fn story_text_is_the_key_that_the_string_it_shows_is_and_is_raw_equal_to_equal_text() {
        let story_text = |written: &str| Code::StoryText(written.into());
        let holding = [Code::str("a"), Code::Int(1), Code::MakeTable { pairs: 1 }];
        let called = |given: &[Code], rest: &[Code]| {
            let code = [&holding[..], given, rest, &[Code::Return]].concat();
            returned(&[], &code)
        };
        let equal = |left: Code, right: Code| {
            let code = [left, right, Code::call_std("rawequal", 2), Code::Return];
            returned(&[], &code)
        };
        let said = |equal| Ok(Vec::from([SurfaceValue::Bool(equal)]));

        let get = Code::call_std("rawget", 2);
        assert_eq!(
            called(&[story_text("a")], core::slice::from_ref(&get)),
            Ok(Vec::from([number(1.0)]))
        );
        let set = [Code::call_std("rawset", 3), Code::str("b"), get];
        assert_eq!(
            called(&[story_text("b"), Code::Int(2)], &set),
            Ok(Vec::from([number(2.0)]))
        );
        assert_eq!(
            called(&[story_text("a")], &[Code::call_std("next", 2)]),
            Ok(Vec::from([SurfaceValue::Nil]))
        );
        assert_eq!(equal(story_text("a"), story_text(r"\a")), said(true));
        assert_eq!(equal(story_text("a"), story_text("b")), said(false));
        assert_eq!(equal(story_text("a"), Code::str("a")), said(false));
    }

    #[test]
    fn story_text_is_no_table_to_a_function_that_takes_one() {
        let code = [
            Code::StoryText("a".into()),
            Code::call_std("next", 1),
            Code::Return,
        ];

        assert_eq!(
            returned(&[], &code),
            Err("invalid argument #1 to 'next' (table expected, got story text)".into())
        );
    }

    #[test]
    fn what_a_story_has_no_memory_or_source_for_is_answered_all_the_same() {
        let of = |name: &str| {
            let code = [Code::str("x"), Code::call_std(name, 1), Code::Return];
            returned(&[], &code)
        };

        assert_eq!(of("collectgarbage"), Ok(Vec::from([number(0.0)])));
        assert_eq!(of("gcinfo"), Ok(Vec::from([number(0.0)])));
        assert_eq!(
            of("loadstring"),
            Ok(Vec::from([
                SurfaceValue::Nil,
                text(r#"[string "x"]:1: loadstring is not supported in sparkdown"#),
            ]))
        );
        assert!(of("require").unwrap_err().starts_with("require: "));
    }

    #[test]
    fn a_warning_says_the_text_of_each_value() {
        let code = [
            Code::str("a"),
            Code::Num(1e-7),
            Code::call_std("warn", 2),
            Code::Return,
        ];

        let called = called(&[], &code).unwrap();

        assert_eq!(called.diagnostics.len(), 1);
        assert_eq!(called.diagnostics[0].message, "a 1e-07");
    }
}
