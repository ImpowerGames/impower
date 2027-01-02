//! The methods Sparkdown gives a table, and those it gives a string beside Luau's.
//!
//! Luau's tables have no methods, so `list:keys()` is a call of nothing there. In a story it reaches one of these where the table itself holds nothing under the name. A method leaves the table it is called on as it is and gives a new one, so `list = list:sort()` is how a script keeps the change. A method that works on a list takes the values under 1, 2 and so on up to the first that holds none, and one that gives the list back changed keeps the entries under other keys. A block of a definition is read with the fields it inherits.
//!
//! An error counts a method's arguments after the table or the string it is called on. Four names, `find`, `len`, `reverse` and `sub`, are methods of a string in Luau too: a string is answered by the function of the string library and a table by the one here.

use alloc::string::String;
use alloc::vec::Vec;
use core::cmp::Ordering;
use core::ops::Range;

use spark_vm::heap::{Buffer, TableId};
use spark_vm::native::{Builtin, Library, NativeContext, NativeFault, NativeFunction};
use spark_vm::value::Value;

use crate::{string, table};

/// Holds each method of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    let mut define = |name, function| library.define(name, Builtin::new(function));
    define("__method_at", at);
    define("__method_clone", |context| of_table(context, clone));
    define("__method_concat", |context| of_table(context, concat));
    define("__method_difference", |context| {
        of_table(context, difference)
    });
    define("__method_every", |context| of_table(context, every));
    define("__method_find", |context| {
        of_either(context, string::find, find)
    });
    define("__method_insert", |context| of_table(context, insert));
    define("__method_intersection", |context| {
        of_table(context, intersection)
    });
    define("__method_ipairs", |context| of_table(context, ipairs));
    define("__method_keys", |context| of_table(context, keys));
    define("__method_len", |context| {
        of_either(context, string::len, len)
    });
    define("__method_max", |context| of_table(context, max));
    define("__method_min", |context| of_table(context, min));
    define("__method_padend", |context| pad(context, Side::End));
    define("__method_padstart", |context| pad(context, Side::Start));
    define("__method_pairs", |context| of_table(context, pairs));
    define("__method_random", |context| of_table(context, random));
    define("__method_remove", |context| of_table(context, remove));
    define("__method_reverse", |context| {
        of_either(context, string::reverse, reverse)
    });
    define("__method_some", |context| of_table(context, some));
    define("__method_sort", |context| of_table(context, sort));
    define("__method_sortby", |context| of_table(context, sortby));
    define("__method_sub", |context| {
        of_either(context, string::sub, sub)
    });
    define("__method_union", |context| of_table(context, union));
    define("__method_values", |context| of_table(context, values));
}

/// A method of the table it is given, which is the receiver and stands in the call's first slot.
type TableMethod = fn(&mut NativeContext<'_>, TableId) -> Result<usize, NativeFault>;

/// Calls `method` with the table that is the receiver. Any other receiver has no such method.
fn of_table(context: &mut NativeContext<'_>, method: TableMethod) -> Result<usize, NativeFault> {
    match context.table(0) {
        Some(table) => method(context, table),
        None => Err(string::missing_method(context)),
    }
}

/// Calls `of_string` for a string, and `of_a_table` for any other receiver as [`of_table`] does.
fn of_either(
    context: &mut NativeContext<'_>,
    of_string: NativeFunction,
    of_a_table: TableMethod,
) -> Result<usize, NativeFault> {
    if matches!(context.value(0), Value::String(_)) {
        of_string(context)
    } else {
        of_table(context, of_a_table)
    }
}

/// The error for the argument `place`, counted from 1 after the receiver, where a value that `expected` names should be.
fn mistyped(context: &NativeContext<'_>, place: usize, expected: &str) -> NativeFault {
    let name = context.name().unwrap_or_default();
    match context.argument(place) {
        Some(given) => {
            let given = context.type_name(given);
            context.error(format_args!(
                "invalid argument #{place} to '{name}' ({expected} expected, got {given})"
            ))
        }
        None => context.error(format_args!(
            "missing argument #{place} to '{name}' ({expected} expected)"
        )),
    }
}

/// The whole number that is the argument `place`, counted from 1 after the receiver, or `None` for nil and for none.
fn whole_given(context: &NativeContext<'_>, place: usize) -> Result<Option<i32>, NativeFault> {
    let given = context.value(place);
    if given.is_nil() {
        return Ok(None);
    }
    let number = context.number(given).map(|number| Some(number as i32));
    number.ok_or_else(|| mistyped(context, place, "number"))
}

/// The whole number that is the argument `place`, counted from 1 after the receiver.
fn whole(context: &NativeContext<'_>, place: usize) -> Result<i32, NativeFault> {
    whole_given(context, place)?.ok_or_else(|| mistyped(context, place, "number"))
}

/// The table that is the method's one argument.
fn other(context: &NativeContext<'_>) -> Result<TableId, NativeFault> {
    let other = context.table(1);
    other.ok_or_else(|| mistyped(context, 1, "table"))
}

/// The key that the place `index` of a list, counted from 0, has.
fn key_at(index: usize) -> Value {
    Value::Number(index.saturating_add(1) as f64)
}

/// Whether `key` is a whole number that is not below 0, as the places of a list are.
fn is_place(key: Value) -> bool {
    matches!(key, Value::Number(number) if number >= 0.0 && number % 1.0 == 0.0)
}

/// The values of `list` under 1, 2 and so on, up to the first key that holds none.
fn items(context: &mut NativeContext<'_>, list: TableId) -> Vec<Value> {
    let fields = context.entries(list).into_iter();
    let mut placed: Vec<(f64, Value)> = fields
        .filter_map(|(key, value)| {
            let place = context.number(key).filter(|_| is_place(key));
            place
                .filter(|place| *place >= 1.0)
                .map(|place| (place, value))
        })
        .collect();
    placed.sort_by(|(left, _), (right, _)| left.total_cmp(right));
    let in_a_row = placed
        .into_iter()
        .zip(1_u32..)
        .take_while(|((place, _), next)| *place == f64::from(*next));
    in_a_row.map(|((_, value), _)| value).collect()
}

/// A new list of `items`.
fn list_of(context: &mut NativeContext<'_>, items: &[Value]) -> Result<TableId, NativeFault> {
    let made = context.new_table(items.len(), 0)?;
    for (index, value) in items.iter().enumerate() {
        context.raw_set(made, key_at(index), *value)?;
    }
    Ok(made)
}

/// Pushes a new list of `items` as the one result.
fn give_list(context: &mut NativeContext<'_>, items: &[Value]) -> Result<usize, NativeFault> {
    let made = list_of(context, items)?;
    context.push(Value::Table(made));
    Ok(1)
}

/// Pushes a new list of `items` as the one result, which keeps the entries of `list` that are not under a place.
fn give_changed(
    context: &mut NativeContext<'_>,
    list: TableId,
    items: &[Value],
) -> Result<usize, NativeFault> {
    let made = list_of(context, items)?;
    for (key, value) in context.entries(list) {
        if !is_place(key) {
            context.raw_set(made, key, value)?;
        }
    }
    context.push(Value::Table(made));
    Ok(1)
}

/// The run of a list of `length` values from the place `first` to the place `last`, each counted from 1, or from the end where it is negative.
fn run(first: i32, last: Option<i32>, length: usize) -> Range<usize> {
    let before_end = |places: u32| length.saturating_sub(places as usize);
    let start = match usize::try_from(first) {
        Ok(first) => first.saturating_sub(1).min(length),
        Err(_) => before_end(first.unsigned_abs()),
    };
    let last = last.map(|last| match usize::try_from(last) {
        Ok(last) => last.min(length),
        Err(_) => before_end(last.unsigned_abs().saturating_sub(1)),
    });
    start..last.unwrap_or(length).max(start)
}

/// The place that a script writes as `place` among `length` values, counted from 1, or from the end where it is negative, as a place counted from 0.
fn placed(place: i32, length: usize) -> Option<usize> {
    let found = match usize::try_from(place) {
        Ok(place) => place.checked_sub(1),
        Err(_) => length.checked_sub(place.unsigned_abs() as usize),
    };
    found.filter(|place| *place < length)
}

/// `list:at(place)` returns the value at the place, and `s:at(place)` the byte there as a string, counted from the end where the place is negative. It returns nil for a place outside.
fn at(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let receiver = context.value(0);
    if !matches!(receiver, Value::String(_)) {
        return of_table(context, item_at);
    }
    let place = whole(context, 1)?;
    let bytes = context.bytes(receiver).unwrap_or_default();
    let byte = placed(place, bytes.len()).and_then(|place| bytes.get(place).copied());
    let given = byte.map(|byte| context.string(&[byte])).transpose()?;
    context.push(given.unwrap_or(Value::Nil));
    Ok(1)
}

/// What [`at`] returns for a list.
fn item_at(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let place = whole(context, 1)?;
    let items = items(context, list);
    let held = placed(place, items.len()).and_then(|place| items.get(place).copied());
    context.push(held.unwrap_or(Value::Nil));
    Ok(1)
}

/// Which side of a string is filled.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Side {
    /// The side before its first byte.
    Start,
    /// The side after its last.
    End,
}

/// `s:padstart(length, fill)` and `s:padend(length, fill)` return the string with `fill`, or spaces, repeated on one side until it has `length` bytes. A string that is as long already is returned as it is.
fn pad(context: &mut NativeContext<'_>, side: Side) -> Result<usize, NativeFault> {
    let receiver = context.value(0);
    if !matches!(receiver, Value::String(_)) {
        return Err(string::missing_method(context));
    }
    let length = usize::try_from(whole(context, 1)?).unwrap_or(0);
    let bytes = context.bytes(receiver).unwrap_or_default();
    let fill = context.bytes(context.value(2)).unwrap_or_default();
    let fill = if fill.is_empty() { b" " } else { fill };
    let lacking = length.saturating_sub(bytes.len());
    let mut filled = Buffer::default();
    let whole = lacking / fill.len().max(1);
    filled.add_times(fill, whole)?;
    let rest = lacking.saturating_sub(filled.len());
    filled.add(fill.get(..rest).unwrap_or_default())?;
    let mut padded = Buffer::default();
    match side {
        Side::Start => {
            padded.add(filled.bytes())?;
            padded.add(bytes)?;
        }
        Side::End => {
            padded.add(bytes)?;
            padded.add(filled.bytes())?;
        }
    }
    let padded = context.string(padded.bytes())?;
    context.push(padded);
    Ok(1)
}

/// `table:clone()` returns a table of the same entries, with no metatable.
fn clone(context: &mut NativeContext<'_>, table: TableId) -> Result<usize, NativeFault> {
    let fields = context.entries(table);
    let made = context.new_table(0, fields.len())?;
    for (key, value) in fields {
        context.raw_set(made, key, value)?;
    }
    context.push(Value::Table(made));
    Ok(1)
}

/// `list:concat(separator, first, last)` returns what `table.concat` returns for the list and the same arguments.
fn concat(context: &mut NativeContext<'_>, _: TableId) -> Result<usize, NativeFault> {
    let separator = context.value(1);
    let is_text = matches!(separator, Value::Nil | Value::Text(_));
    if !is_text && context.string_bytes(separator).is_none() {
        return Err(mistyped(context, 1, "string"));
    }
    whole_given(context, 2)?;
    whole_given(context, 3)?;
    table::concat(context)
}

/// `list:insert(value)` returns the list with the value after its last, and `list:insert(place, value)` with the value at the place. A place outside the list is the nearest one in it.
fn insert(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let (place, value) = match context.arguments() {
        2 => (None, context.value(1)),
        3 => (Some(whole(context, 1)?), context.value(2)),
        _ => return Err(context.error("wrong number of arguments to 'insert'")),
    };
    let mut items = items(context, list);
    let before = place.map(|place| usize::try_from(place.saturating_sub(1)).unwrap_or(0));
    let before = before.unwrap_or(items.len()).min(items.len());
    items.insert(before, value);
    give_changed(context, list, &items)
}

/// `list:remove(place)` returns the list without the value at the place, or without its last. An empty list has none to remove, and any other place outside the list raises an error.
fn remove(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let mut items = items(context, list);
    let place = whole_given(context, 1)?;
    if let Some(last) = items.len().checked_sub(1) {
        let place = place.map(|place| usize::try_from(place).unwrap_or(0));
        let taken = place.map_or(Some(last), |place| place.checked_sub(1));
        let taken = taken.filter(|taken| *taken <= last);
        let taken = taken
            .ok_or_else(|| context.error("invalid argument #1 to 'remove' (index out of range)"))?;
        items.remove(taken);
    }
    give_changed(context, list, &items)
}

/// `list:reverse()` returns the list with its values in the other order.
fn reverse(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let mut items = items(context, list);
    items.reverse();
    give_changed(context, list, &items)
}

/// `list:sub(first, last)` returns a list of the values from the place `first` to the place `last`, or to the last. A negative place is counted from the end.
fn sub(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let first = whole(context, 1)?;
    let last = whole_given(context, 2)?;
    let items = items(context, list);
    let run = run(first, last, items.len());
    give_list(context, items.get(run).unwrap_or_default())
}

/// `list:find(value)` returns the first place that holds the value, as `rawequal` holds two the same, or nil. Two tables are the same value only where they are one table.
fn find(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let wanted = context.value(1);
    let items = items(context, list);
    let mut found = Value::Nil;
    for (index, held) in items.into_iter().enumerate() {
        if context.raw_equal(held, wanted)? {
            found = key_at(index);
            break;
        }
    }
    context.push(found);
    Ok(1)
}

/// `table:len()` returns how many entries the table has, under any key.
fn len(context: &mut NativeContext<'_>, table: TableId) -> Result<usize, NativeFault> {
    let count = context.entries(table).len();
    context.push(Value::Number(count as f64));
    Ok(1)
}

/// `table:keys()` returns a list of the keys that hold a value.
fn keys(context: &mut NativeContext<'_>, table: TableId) -> Result<usize, NativeFault> {
    let fields = context.entries(table).into_iter();
    let keys: Vec<Value> = fields.map(|(key, _)| key).collect();
    give_list(context, &keys)
}

/// `table:values()` returns a list of the values, in the order `keys` gives their keys.
fn values(context: &mut NativeContext<'_>, table: TableId) -> Result<usize, NativeFault> {
    let fields = context.entries(table).into_iter();
    let values: Vec<Value> = fields.map(|(_, value)| value).collect();
    give_list(context, &values)
}

/// Pushes a list of the lists `[key, value]` that `entries` are.
fn give_entries(
    context: &mut NativeContext<'_>,
    entries: &[(Value, Value)],
) -> Result<usize, NativeFault> {
    let made = context.new_table(entries.len(), 0)?;
    for (index, (key, value)) in entries.iter().enumerate() {
        let entry = list_of(context, &[*key, *value])?;
        context.raw_set(made, key_at(index), Value::Table(entry))?;
    }
    context.push(Value::Table(made));
    Ok(1)
}

/// `table:pairs()` returns a list of the entries, each a list of its key and its value.
fn pairs(context: &mut NativeContext<'_>, table: TableId) -> Result<usize, NativeFault> {
    let entries = context.entries(table);
    give_entries(context, &entries)
}

/// `list:ipairs()` returns a list of the values, each a list of its place and the value.
fn ipairs(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let items = items(context, list).into_iter().enumerate();
    let entries: Vec<(Value, Value)> = items.map(|(index, value)| (key_at(index), value)).collect();
    give_entries(context, &entries)
}

/// `list:random()` returns one of the values, drawn with the story's generator, or nil for an empty list, which draws nothing.
fn random(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let items = items(context, list);
    let drawn = if items.is_empty() {
        None
    } else {
        let draw = context.draw() as usize;
        items.get(draw % items.len()).copied()
    };
    context.push(drawn.unwrap_or(Value::Nil));
    Ok(1)
}

/// How `left` and `right` stand to one another as `<` orders them. Two values it does not order raise Luau's error.
fn order(
    context: &mut NativeContext<'_>,
    left: Value,
    right: Value,
) -> Result<Ordering, NativeFault> {
    Ok(if context.less(left, right)? {
        Ordering::Less
    } else if context.less(right, left)? {
        Ordering::Greater
    } else {
        Ordering::Equal
    })
}

/// Pushes a list of `values`, which keeps them while a comparison calls the script back.
fn hold(context: &mut NativeContext<'_>, values: &[Value]) -> Result<TableId, NativeFault> {
    let held = list_of(context, values)?;
    context.overlook(held);
    context.push(Value::Table(held));
    Ok(held)
}

/// `list:min()` returns the first of the least values, or nil for an empty list.
fn min(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    furthest(context, list, Ordering::Less)
}

/// `list:max()` returns the first of the greatest values, or nil for an empty list.
fn max(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    furthest(context, list, Ordering::Greater)
}

/// Pushes the first of the values of `list` that no other is on the `side` of, or nil for an empty list.
fn furthest(
    context: &mut NativeContext<'_>,
    list: TableId,
    side: Ordering,
) -> Result<usize, NativeFault> {
    let items = items(context, list);
    let held = hold(context, &items)?;
    let mut furthest: usize = 0;
    for next in 1..items.len() {
        let [best, value] = [furthest, next].map(|index| context.raw_get(held, key_at(index)));
        if order(context, value, best)? == side {
            furthest = next;
        }
    }
    let held = context.raw_get(held, key_at(furthest));
    context.push(held);
    Ok(1)
}

/// The places of the list `keys` of `count` values, counted from 0, in the order that puts the values in order. Two that are equal stay in the order they are in. Each pass merges two runs that are in order already, so an order that contradicts itself ends the sort as any other does.
fn sorted_places(
    context: &mut NativeContext<'_>,
    keys: TableId,
    count: usize,
) -> Result<Vec<usize>, NativeFault> {
    let mut runs: Vec<Vec<usize>> = (0..count).map(|place| Vec::from([place])).collect();
    while runs.len() > 1 {
        let mut merged = Vec::with_capacity(runs.len().div_ceil(2));
        let mut left = runs.into_iter();
        while let Some(first) = left.next() {
            let second = left.next().unwrap_or_default();
            merged.push(merge(context, keys, first, second)?);
        }
        runs = merged;
    }
    Ok(runs.pop().unwrap_or_default())
}

/// One run of the places of both `first` and `second`, each in the order of the values of `keys` there, where a place of `first` stands before an equal one of `second`.
fn merge(
    context: &mut NativeContext<'_>,
    keys: TableId,
    first: Vec<usize>,
    second: Vec<usize>,
) -> Result<Vec<usize>, NativeFault> {
    let mut merged = Vec::with_capacity(first.len().saturating_add(second.len()));
    let mut second = second.into_iter().peekable();
    for place in first {
        while let Some(next) = second.peek().copied() {
            let [held, other] = [place, next].map(|index| context.raw_get(keys, key_at(index)));
            if order(context, other, held)? != Ordering::Less {
                break;
            }
            merged.push(next);
            second.next();
        }
        merged.push(place);
    }
    merged.extend(second);
    Ok(merged)
}

/// Pushes `list` with its `count` items, which the list `held` holds, in the order of `keys`, a list with one for each.
fn give_sorted(
    context: &mut NativeContext<'_>,
    list: TableId,
    held: TableId,
    keys: TableId,
    count: usize,
) -> Result<usize, NativeFault> {
    let places = sorted_places(context, keys, count)?.into_iter();
    let sorted: Vec<Value> = places
        .map(|place| context.raw_get(held, key_at(place)))
        .collect();
    give_changed(context, list, &sorted)
}

/// `list:sort()` returns the list with its values in order, as `<` orders them, where two that neither is before the other keep their order.
fn sort(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let items = items(context, list);
    let held = hold(context, &items)?;
    give_sorted(context, list, held, held, items.len())
}

/// `list:sortby(key)` returns the list of tables in the order of what a script reads from each under the key. A value that is no table, and one that gives nothing there, raises an error.
fn sortby(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let name = context.value(1);
    if !matches!(name, Value::String(_)) {
        return Err(mistyped(context, 1, "string"));
    }
    let items = items(context, list);
    let held = hold(context, &items)?;
    let keys = hold(context, &[])?;
    for index in 0..items.len() {
        let record = context.raw_get(held, key_at(index));
        if context.type_name(record) != "table" {
            let kind = context.type_name(record);
            return Err(context.error(format_args!(
                "invalid value ({kind}) in table for 'sortby' (table expected)"
            )));
        }
        let key = context.index(record, name)?;
        if key.is_nil() {
            let name = String::from_utf8_lossy(context.bytes(name).unwrap_or_default());
            return Err(context.error(format_args!(
                "field '{name}' missing in a table for 'sortby'"
            )));
        }
        context.raw_set(keys, key_at(index), key)?;
    }
    give_sorted(context, list, held, keys, items.len())
}

/// Whether `value` is NaN, which no value equals and which is no key.
const fn is_nan(value: Value) -> bool {
    matches!(value, Value::Number(number) if number.is_nan())
}

/// Values, each once, as `rawequal` holds two the same.
#[derive(Debug)]
struct Distinct {
    /// Each value that is no story text, as a key.
    values: TableId,
    /// Each story text, with the place here of the one before it that shows the same string.
    texts: Vec<(Value, Option<usize>)>,
    /// The place of the last story text that shows a string, under the string.
    last_shown: TableId,
}

impl Distinct {
    /// No value, with room for `count` that are no story text.
    fn new(context: &mut NativeContext<'_>, count: usize) -> Result<Self, NativeFault> {
        let values = context.new_table(0, count)?;
        let last_shown = context.new_table(0, 0)?;
        context.overlook(values);
        context.overlook(last_shown);
        Ok(Self {
            values,
            texts: Vec::new(),
            last_shown,
        })
    }

    /// Each of `values`.
    fn of(context: &mut NativeContext<'_>, values: &[Value]) -> Result<Self, NativeFault> {
        let mut set = Self::new(context, values.len())?;
        for value in values {
            set.add(context, *value)?;
        }
        Ok(set)
    }

    /// The place of the last story text that shows the string `shown`.
    fn last(&self, context: &mut NativeContext<'_>, shown: Value) -> Option<usize> {
        let place = context.raw_get(self.last_shown, shown);
        context.number(place).map(|place| place as usize)
    }

    /// Whether `value` is one of them.
    fn holds(&self, context: &mut NativeContext<'_>, value: Value) -> Result<bool, NativeFault> {
        if !matches!(value, Value::Text(_)) {
            return Ok(!context.raw_get(self.values, value).is_nil());
        }
        let shown = context.key(value)?;
        let mut place = self.last(context, shown);
        while let Some((held, before)) = place.and_then(|place| self.texts.get(place)) {
            if context.raw_equal(*held, value)? {
                return Ok(true);
            }
            place = *before;
        }
        Ok(false)
    }

    /// Takes in `value`, where it is not one of them. NaN, which no value is the same as, is never one.
    fn add(&mut self, context: &mut NativeContext<'_>, value: Value) -> Result<(), NativeFault> {
        if is_nan(value) {
            return Ok(());
        }
        if !matches!(value, Value::Text(_)) {
            return context.raw_set(self.values, value, Value::Bool(true));
        }
        if self.holds(context, value)? {
            return Ok(());
        }
        let shown = context.key(value)?;
        let before = self.last(context, shown);
        let place = Value::Number(self.texts.len() as f64);
        self.texts.push((value, before));
        context.raw_set(self.last_shown, shown, place)
    }
}

/// How many of the values of the other list, which is the argument, `list` holds, and how many the other has.
fn shared(context: &mut NativeContext<'_>, list: TableId) -> Result<(usize, usize), NativeFault> {
    let other = other(context)?;
    let own = items(context, list);
    let own = Distinct::of(context, &own)?;
    let others = items(context, other);
    let mut held = 0_usize;
    for value in &others {
        held = held.saturating_add(usize::from(own.holds(context, *value)?));
    }
    Ok((held, others.len()))
}

/// `list:some(other)` returns whether the list holds any of the values of the other.
fn some(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let (held, _) = shared(context, list)?;
    context.push(Value::Bool(held > 0));
    Ok(1)
}

/// `list:every(other)` returns whether the list holds every one of the values of the other.
fn every(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let (held, all) = shared(context, list)?;
    context.push(Value::Bool(held == all));
    Ok(1)
}

/// Pushes a list of the first of each of `values` that `keeps` holds true for.
fn give_distinct(
    context: &mut NativeContext<'_>,
    values: &[Value],
    keeps: impl Fn(&mut NativeContext<'_>, Value) -> Result<bool, NativeFault>,
) -> Result<usize, NativeFault> {
    let mut seen = Distinct::new(context, values.len())?;
    let mut kept = Vec::new();
    for value in values {
        if keeps(context, *value)? && !seen.holds(context, *value)? {
            kept.push(*value);
            seen.add(context, *value)?;
        }
    }
    give_list(context, &kept)
}

/// `list:union(other)` returns a list of the values that either holds, each once.
fn union(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let other = other(context)?;
    let mut all = items(context, list);
    all.extend(items(context, other));
    give_distinct(context, &all, |_, _| Ok(true))
}

/// `list:intersection(other)` returns a list of the values that both hold, each once.
fn intersection(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let other = other(context)?;
    let own = items(context, list);
    let others = items(context, other);
    let others = Distinct::of(context, &others)?;
    give_distinct(context, &own, |context, value| others.holds(context, value))
}

/// `list:difference(other)` returns a list of the values that the other does not hold, each once.
fn difference(context: &mut NativeContext<'_>, list: TableId) -> Result<usize, NativeFault> {
    let other = other(context)?;
    let own = items(context, list);
    let others = items(context, other);
    let others = Distinct::of(context, &others)?;
    give_distinct(context, &own, |context, value| {
        Ok(!others.holds(context, value)?)
    })
}
