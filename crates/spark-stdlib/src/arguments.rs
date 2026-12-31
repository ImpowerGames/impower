//! What a library function takes its arguments for, and the errors Luau raises for the ones it cannot.
//!
//! Each function here reads the argument at one place, counted from 0, as the function of Luau's `laux.cpp` that its documentation names does. An argument that is not there or is of another kind raises Luau's error, which counts the argument from 1 and calls the library function by its name, so a library function says what it takes and nothing about errors. A function reads its arguments in the order Luau's reads them, because the first one that is wrong is the one the error names.

use alloc::borrow::Cow;
use alloc::format;
use core::fmt;

use spark_vm::heap::TableId;
use spark_vm::native::{NativeContext, NativeFault};
use spark_vm::value::Value;

/// A number, or a string that reads as one, as `luaL_checknumber` takes it.
pub(crate) fn number(context: &NativeContext<'_>, index: usize) -> Result<f64, NativeFault> {
    let number = context.argument(index);
    let number = number.and_then(|value| context.number(value));
    number.ok_or_else(|| mistyped(context, index, "number"))
}

/// The whole part of a number, as `luaL_checkinteger` takes it: a whole number of 32 bits. NaN is 0, and a number past what 32 bits hold is the last one on its side.
pub(crate) fn integer(context: &NativeContext<'_>, index: usize) -> Result<i32, NativeFault> {
    number(context, index).map(|number| number as i32)
}

/// The whole part of a number as [`integer`] takes it, or `otherwise` for no argument and for nil, as `luaL_optinteger` takes it.
pub(crate) fn integer_or(
    context: &NativeContext<'_>,
    index: usize,
    otherwise: i32,
) -> Result<i32, NativeFault> {
    match context.argument(index) {
        None | Some(Value::Nil) => Ok(otherwise),
        Some(_) => integer(context, index),
    }
}

/// A number as `luaL_checkunsigned` takes it: the low 32 bits of its whole part, which is a whole number of 64 bits. NaN is 0, and a number past what 64 bits hold is the last one on its side.
pub(crate) fn unsigned(context: &NativeContext<'_>, index: usize) -> Result<u32, NativeFault> {
    number(context, index).map(|number| number as i64 as u32)
}

/// The bytes of a string, or the text of a number, as `luaL_checklstring` takes them.
pub(crate) fn string<'context>(
    context: &'context NativeContext<'_>,
    index: usize,
) -> Result<Cow<'context, [u8]>, NativeFault> {
    let bytes = context.argument(index);
    let bytes = bytes.and_then(|value| context.string_bytes(value));
    bytes.ok_or_else(|| mistyped(context, index, "string"))
}

/// The bytes that [`string`] takes, or `otherwise` for no argument and for nil, as `luaL_optlstring` takes them.
pub(crate) fn string_or<'context>(
    context: &'context NativeContext<'_>,
    index: usize,
    otherwise: &'static [u8],
) -> Result<Cow<'context, [u8]>, NativeFault> {
    match context.argument(index) {
        None | Some(Value::Nil) => Ok(Cow::Borrowed(otherwise)),
        Some(_) => string(context, index),
    }
}

/// The number that [`number`] takes, or `None` for no argument and for nil, as `luaL_opt` takes it.
pub(crate) fn number_given(
    context: &NativeContext<'_>,
    index: usize,
) -> Result<Option<f64>, NativeFault> {
    match context.argument(index) {
        None | Some(Value::Nil) => Ok(None),
        Some(_) => number(context, index).map(Some),
    }
}

/// A table, as `luaL_checktype` takes one.
pub(crate) fn table(context: &NativeContext<'_>, index: usize) -> Result<TableId, NativeFault> {
    let table = context.table(index);
    table.ok_or_else(|| mistyped(context, index, "table"))
}

/// A function, as `luaL_checktype` takes one. A table with a `__call` is none.
pub(crate) fn function(context: &NativeContext<'_>, index: usize) -> Result<Value, NativeFault> {
    let function = context.argument(index);
    let function = function.filter(|value| context.type_name(*value) == "function");
    function.ok_or_else(|| mistyped(context, index, "function"))
}

/// Any value, nil among them, as `luaL_checkany` takes it: the argument only has to be there.
pub(crate) fn any(context: &NativeContext<'_>, index: usize) -> Result<Value, NativeFault> {
    let value = context.argument(index);
    value.ok_or_else(|| {
        let place = index.saturating_add(1);
        context.error(format_args!("missing argument #{place}"))
    })
}

/// The error for the argument at `index` where a value that `expected` describes should be, as `luaL_typeerror` words it: what stands there, or that nothing does.
pub(crate) fn mistyped(
    context: &NativeContext<'_>,
    index: usize,
    expected: impl fmt::Display,
) -> NativeFault {
    let place = index.saturating_add(1);
    let function = called(context);
    match context.argument(index) {
        Some(value) => {
            let given = kind(context, value);
            context.error(format_args!(
                "invalid argument #{place}{function} ({expected} expected, got {given})"
            ))
        }
        None => context.error(format_args!(
            "missing argument #{place}{function} ({expected} expected)"
        )),
    }
}

/// The error that says `problem` of the argument at `index`, as `luaL_argerror` words it.
pub(crate) fn refused(
    context: &NativeContext<'_>,
    index: usize,
    problem: impl fmt::Display,
) -> NativeFault {
    let place = index.saturating_add(1);
    let function = called(context);
    context.error(format_args!(
        "invalid argument #{place}{function} ({problem})"
    ))
}

/// What an error says of a value's kind: its type, except that story text, which `type` calls a table and no table function takes, is called what it is.
fn kind(context: &NativeContext<'_>, value: Value) -> &'static str {
    if matches!(value, Value::Text(_)) {
        "story text"
    } else {
        context.type_name(value)
    }
}

/// How an error names the function that is running: ` to 'floor'`, or nothing for a function that no script names.
fn called(context: &NativeContext<'_>) -> alloc::string::String {
    let name = context.name();
    name.map(|name| format!(" to '{name}'")).unwrap_or_default()
}
