// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions follow VM/src/ltablib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's `table` library.
//!
//! Every function reads and writes the entries a table itself holds, and asks no metatable for one. `table.sort` and `table.find` compare values as `<` and `==` do, which can ask a metamethod, and `table.sort`, `table.foreach` and `table.foreachi` call a function of the script's. The table stands in the call's first slot all the while, and an entry is read from it again after each such call, so nothing here holds a value that a collection could free.
//!
//! `table.concat` joins story text as well, which Luau does not have: where an element or the separator is story text, so is what it returns.

use alloc::borrow::Cow;
use alloc::vec::Vec;
use core::ops::RangeInclusive;

use spark_vm::heap::{Buffer, TableId};
use spark_vm::native::{Builtin, Library, NativeContext, NativeFault};
use spark_vm::value::Value;

use crate::{arguments, base};

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("__method_insert", Builtin::new(with_inserted));
    library.define("table.clear", Builtin::new(clear));
    library.define("table.clone", Builtin::new(clone));
    library.define("table.concat", Builtin::new(concat));
    library.define("table.create", Builtin::new(create));
    library.define("table.find", Builtin::new(find));
    library.define("table.foreach", Builtin::new(foreach));
    library.define("table.foreachi", Builtin::new(foreachi));
    library.define("table.freeze", Builtin::new(freeze));
    library.define("table.getn", Builtin::new(getn));
    library.define("table.insert", Builtin::new(insert));
    library.define("table.isfrozen", Builtin::new(isfrozen));
    library.define("table.maxn", Builtin::new(maxn));
    library.define("table.move", Builtin::new(move_entries));
    library.define("table.pack", Builtin::new(pack));
    library.define("table.remove", Builtin::new(remove));
    library.define("table.sort", Builtin::new(sort));
    library.define("table.unpack", Builtin::new(base::unpack));
}

/// The key that the whole number `place` is.
fn key(place: i32) -> Value {
    Value::Number(f64::from(place))
}

/// The length of `table` as a whole number of 32 bits, which every table's is.
fn length(context: &mut NativeContext<'_>, table: TableId) -> i32 {
    i32::try_from(context.length(table)).unwrap_or(i32::MAX)
}

/// `table.insert(list, value)` puts the value after the last of the list, and `table.insert(list, place, value)` puts it at the place and moves what stood there, and everything after it, one place up. Any other number of arguments raises an error.
fn insert(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let list = arguments::table(context, 0)?;
    let last = length(context, list);
    let (place, value) = match context.arguments() {
        2 => (last.saturating_add(1), context.value(1)),
        3 => (arguments::integer(context, 1)?, context.value(2)),
        _ => return Err(context.error("wrong number of arguments to 'insert'")),
    };
    if (1..=last).contains(&place) {
        copy_run(context, list, list, place..=last, place.saturating_add(1))?;
    }
    context.raw_set(list, key(place), value)?;
    Ok(0)
}

/// `list:insert(value)` and `list:insert(place, value)` return a table of what the list holds with the value after its last or at the place, and leave the list as it is. A place outside the list is the nearest one in it. This is the method Sparkdown gives a table that holds nothing under `insert`, which Luau has none for. The new table keeps the entries that are not under a place.
fn with_inserted(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let list = arguments::table(context, 0)?;
    let (place, value) = match context.arguments() {
        2 => (None, context.value(1)),
        3 => (Some(arguments::integer(context, 1)?), context.value(2)),
        _ => return Err(context.error("wrong number of arguments to 'insert'")),
    };
    let held = (1..=i32::MAX).map(|place| context.raw_get(list, key(place)));
    let mut values: Vec<Value> = held.take_while(|value| !value.is_nil()).collect();
    let before = place.map(|place| usize::try_from(place.saturating_sub(1)).unwrap_or(0));
    let before = before.unwrap_or(values.len()).min(values.len());
    values.insert(before, value);
    let entries = context.entries(list).into_iter();
    let others: Vec<(Value, Value)> = entries.filter(|(key, _)| !is_place(*key)).collect();
    let made = context.new_table(values.len(), others.len())?;
    for (place, value) in (1..=i32::MAX).zip(values) {
        context.raw_set(made, key(place), value)?;
    }
    for (key, value) in others {
        context.raw_set(made, key, value)?;
    }
    context.push(Value::Table(made));
    Ok(1)
}

/// Whether `key` is a whole number that is not below 0, as the places of a list are.
fn is_place(key: Value) -> bool {
    matches!(key, Value::Number(number) if number >= 0.0 && number % 1.0 == 0.0)
}

/// `table.remove(list, place)` takes the value at the place, or the last one, out of the list, moves everything after it one place down and returns it. It returns nothing for a place that is none of the list's.
fn remove(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let list = arguments::table(context, 0)?;
    let last = length(context, list);
    let place = arguments::integer_or(context, 1, last)?;
    if !(1..=last).contains(&place) {
        return Ok(0);
    }
    context.push(context.raw_get(list, key(place)));
    copy_run(context, list, list, place.saturating_add(1)..=last, place)?;
    context.raw_set(list, key(last), Value::Nil)?;
    Ok(1)
}

/// `table.move(from, first, last, start, to)` copies what `from` holds under the whole numbers from `first` to `last` to `start` and the keys after it, in `to` or in `from` itself, and returns the table it wrote. A run too long to count, or one that would go past the last whole number, raises an error.
fn move_entries(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let from = arguments::table(context, 0)?;
    let first = arguments::integer(context, 1)?;
    let last = arguments::integer(context, 2)?;
    let start = arguments::integer(context, 3)?;
    let to = if context.value(4).is_nil() {
        from
    } else {
        arguments::table(context, 4)?
    };
    if first <= last {
        let most = i64::from(i32::MAX);
        let run = i64::from(last) - i64::from(first) + 1;
        if run > most {
            return Err(arguments::refused(context, 2, "too many elements to move"));
        }
        if i64::from(start) > most - run + 1 {
            return Err(arguments::refused(context, 3, "destination wrap around"));
        }
        let before = usize::try_from(i64::from(start) - 1).ok();
        let size = context.array_size(to);
        if let Some(before) = before.filter(|before| *before <= size) {
            let needed = before.saturating_add(usize::try_from(run).unwrap_or(usize::MAX));
            if needed > size {
                context.resize_array(to, needed)?;
            }
        }
        copy_run(context, from, to, first..=last, start)?;
    }
    context.push(Value::Table(to));
    Ok(1)
}

/// Copies what `from` holds under each key of `run` to `start` and the keys after it in `to`, in the order that reads each value before it is written over. A frozen `to` raises an error where the run holds a key.
fn copy_run(
    context: &mut NativeContext<'_>,
    from: TableId,
    to: TableId,
    run: RangeInclusive<i32>,
    start: i32,
) -> Result<(), NativeFault> {
    let (first, last) = (*run.start(), *run.end());
    let copy = |context: &mut NativeContext<'_>, place: i32| {
        let value = context.raw_get(from, key(place));
        let reached = f64::from(start) + (f64::from(place) - f64::from(first));
        context.raw_set(to, Value::Number(reached), value)
    };
    if from != to || start > last || start <= first {
        run.into_iter().try_for_each(|place| copy(context, place))
    } else {
        run.rev().try_for_each(|place| copy(context, place))
    }
}

/// `table.concat(list, separator, first, last)` joins the strings and the numbers the list holds from `first`, or 1, to `last`, or its length, with the separator between them. Any other value among them raises an error, except story text, which makes story text of the whole.
fn concat(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let separator = context.value(1);
    let separator = if separator.is_nil() {
        None
    } else if matches!(separator, Value::Text(_) | Value::String(_)) {
        Some(separator)
    } else {
        let separator = arguments::string(context, 1)?.into_owned();
        Some(context.string(&separator)?)
    };
    let list = arguments::table(context, 0)?;
    let first = arguments::integer_or(context, 2, 1)?;
    let length = length(context, list);
    let last = arguments::integer_or(context, 3, length)?;
    let mut joined = Vec::new();
    for place in first..=last {
        if place > first {
            joined.extend(separator);
        }
        let value = context.raw_get(list, key(place));
        if !matches!(value, Value::String(_) | Value::Number(_) | Value::Text(_)) {
            let kind = context.type_name(value);
            return Err(context.error(format_args!(
                "invalid value ({kind}) at index {place} in table for 'concat'"
            )));
        }
        joined.push(value);
    }
    let mut given = separator.iter().chain(&joined);
    let joined = if given.any(|value| matches!(value, Value::Text(_))) {
        join_text(context, &joined)?
    } else {
        join(context, &joined)?
    };
    context.push(joined);
    Ok(1)
}

/// The story text of `values`, each a string, a number or story text.
fn join_text(context: &mut NativeContext<'_>, values: &[Value]) -> Result<Value, NativeFault> {
    let written = values.iter().map(|value| {
        let number = matches!(value, Value::Number(_));
        let text = context.string_bytes(*value).filter(|_| number);
        let text = text.map(Cow::into_owned);
        text.map_or(Ok(*value), |text| context.string(&text))
    });
    let written: Vec<Value> = written.collect::<Result<_, _>>()?;
    context.story_text(&written)
}

/// The string of the bytes of `values`, each a string or a number.
fn join(context: &mut NativeContext<'_>, values: &[Value]) -> Result<Value, NativeFault> {
    let mut joined = Buffer::default();
    for value in values {
        joined.add(&context.string_bytes(*value).unwrap_or_default())?;
    }
    context.string(joined.bytes())
}

/// `table.pack(...)` returns a table of its arguments under 1, 2 and so on, which holds how many there are under `n`.
fn pack(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let given = context.arguments();
    let packed = context.new_table(given, 1)?;
    for (place, index) in (1..=i32::MAX).zip(0..given) {
        context.raw_set(packed, key(place), context.value(index))?;
    }
    let count = context.string(b"n")?;
    context.raw_set(packed, count, Value::Number(given as f64))?;
    context.push(Value::Table(packed));
    Ok(1)
}

/// `table.create(count, value)` returns a table that has room for as many values, each of them `value` where that is given. A count below 0, or one larger than a table can hold, raises an error.
fn create(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let count = arguments::integer(context, 0)?;
    let room = usize::try_from(count);
    let room = room.map_err(|_| arguments::refused(context, 0, "size out of range"))?;
    let created = context.new_table(room, 0)?;
    let value = context.value(1);
    if !value.is_nil() {
        for place in 1..=count {
            context.raw_set(created, key(place), value)?;
        }
    }
    context.push(Value::Table(created));
    Ok(1)
}

/// `table.find(list, value, first)` returns the first key from `first`, or 1, on whose value equals the one given, as `==` holds them equal, or nil where the list comes to a key that holds nothing. A `first` below 1 raises an error.
fn find(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let list = arguments::table(context, 0)?;
    arguments::any(context, 1)?;
    let first = arguments::integer_or(context, 2, 1)?;
    if first < 1 {
        return Err(arguments::refused(context, 2, "index out of range"));
    }
    let mut found = Value::Nil;
    for place in first..=i32::MAX {
        let held = context.raw_get(list, key(place));
        if held.is_nil() {
            break;
        }
        if context.equal(context.value(1), held)? {
            found = key(place);
            break;
        }
    }
    context.push(found);
    Ok(1)
}

/// `table.clear(table)` removes every entry of the table, which keeps the room it had for them.
fn clear(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    context.clear_table(table)?;
    Ok(0)
}

/// `table.clone(table)` returns a table of the same entries and with the same metatable, which is not frozen. A table whose metatable is protected raises an error.
fn clone(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    refuse_protected(context, table)?;
    let metatable = context.metatable(Value::Table(table));
    let copy = context.copy_table(table)?;
    if metatable.is_some() {
        context.set_metatable(copy, metatable)?;
    }
    context.push(Value::Table(copy));
    Ok(1)
}

/// `table.freeze(table)` freezes the table, so that from then on a write to it raises an error, and returns it. A table that is frozen already, or whose metatable is protected, raises an error.
fn freeze(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    if context.is_frozen(table) {
        return Err(arguments::refused(context, 0, "table is already frozen"));
    }
    refuse_protected(context, table)?;
    context.freeze(table);
    context.push(Value::Table(table));
    Ok(1)
}

/// The error for the first argument, `table`, where its metatable holds something under `__metatable`.
fn refuse_protected(context: &mut NativeContext<'_>, table: TableId) -> Result<(), NativeFault> {
    let metatable = context.metatable(Value::Table(table));
    if let Some(metatable) = metatable
        && !base::protection(context, metatable)?.is_nil()
    {
        let problem = "table has a protected metatable";
        return Err(arguments::refused(context, 0, problem));
    }
    Ok(())
}

/// `table.isfrozen(table)` returns whether the table is frozen.
fn isfrozen(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    context.push(Value::Bool(context.is_frozen(table)));
    Ok(1)
}

/// `table.getn(list)` returns the list's length.
fn getn(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let list = arguments::table(context, 0)?;
    let length = context.length(list);
    context.push(Value::Number(length as f64));
    Ok(1)
}

/// `table.maxn(table)` returns the largest number that is a key of the table, or 0 where none is above it.
fn maxn(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    let keys = context.entries(table).into_iter().map(|(key, _)| key);
    let largest = keys.fold(0.0, |largest, key| {
        if let Value::Number(number) = key
            && number > largest
        {
            number
        } else {
            largest
        }
    });
    context.push(Value::Number(largest));
    Ok(1)
}

/// `table.foreach(table, function)` calls the function with each key of the table and its value, and returns the first value it returns that is not nil.
fn foreach(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let table = arguments::table(context, 0)?;
    arguments::function(context, 1)?;
    let reached = context.push(Value::Nil);
    while let Some((key, value)) = context.next_entry(table, context.value(reached))? {
        context.set(reached, key);
        let returned = call_with(context, [key, value])?;
        if !returned.is_nil() {
            context.push(returned);
            return Ok(1);
        }
    }
    Ok(0)
}

/// `table.foreachi(list, function)` calls the function with each place of the list and its value, and returns the first value it returns that is not nil. It goes to the length the list had when it began.
fn foreachi(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let list = arguments::table(context, 0)?;
    arguments::function(context, 1)?;
    for place in 1..=length(context, list) {
        let value = context.raw_get(list, key(place));
        let returned = call_with(context, [key(place), value])?;
        if !returned.is_nil() {
            context.push(returned);
            return Ok(1);
        }
    }
    Ok(0)
}

/// What the function in the second slot returns first for the two values `given`, or nil where it returns nothing.
fn call_with(context: &mut NativeContext<'_>, given: [Value; 2]) -> Result<Value, NativeFault> {
    let floor = context.push(context.value(1));
    for value in given {
        context.push(value);
    }
    context.call(2)?;
    let returned = context.value(floor);
    context.truncate(floor);
    Ok(returned)
}

/// `table.sort(list, before)` puts the values of the list in order, so that none is before one that stands ahead of it. `before` says whether its first argument belongs before its second, and `<` does where it is not given. The values are compared pair by pair in the order Luau compares them, so two that neither is before the other end up where Luau leaves them. A `before` that contradicts itself, so that the search for a place runs off the list, raises an error, and so does one that gives the list a key it has no room for.
///
/// Luau goes on moving the values of a list that `before` froze. A frozen table takes no write here, so the next move raises the error of a write to it.
fn sort(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let list = arguments::table(context, 0)?;
    let length = context.length(list);
    context.check_writable(list)?;
    let order = if context.value(1).is_nil() {
        Order::Less
    } else {
        arguments::function(context, 1)?;
        Order::Function
    };
    let size = context.array_size(list);
    let mut sorting = Sorting {
        context,
        list,
        size,
        order,
    };
    if let Some(last) = length.checked_sub(1) {
        sorting.sort(0, last, length)?;
    }
    Ok(0)
}

/// What says whether one value of a list is before another.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Order {
    /// The operator `<`.
    Less,
    /// The function in the call's second slot.
    Function,
}

/// A list that is being sorted. Its places are counted from 0.
struct Sorting<'sort, 'vm> {
    context: &'sort mut NativeContext<'vm>,
    list: TableId,
    /// How many slots the list's array part had when the sort began.
    size: usize,
    order: Order,
}

impl Sorting<'_, '_> {
    /// The value at `place`.
    fn value(&self, place: usize) -> Value {
        self.context.raw_get(self.list, key_at(place))
    }

    /// Whether the value at `left` is before the one at `right`. Raises an error where asking changed the size of the list's array part.
    fn is_before(&mut self, left: usize, right: usize) -> Result<bool, NativeFault> {
        let (left, right) = (self.value(left), self.value(right));
        let is_before = match self.order {
            Order::Less => self.context.less(left, right)?,
            Order::Function => {
                let answer = call_with(self.context, [left, right])?;
                !matches!(answer, Value::Nil | Value::Bool(false))
            }
        };
        if self.context.array_size(self.list) == self.size {
            Ok(is_before)
        } else {
            Err(self.context.error("table modified during sorting"))
        }
    }

    /// Puts the values at `left` and `right` in each other's place.
    fn swap(&mut self, left: usize, right: usize) -> Result<(), NativeFault> {
        let (at_left, at_right) = (self.value(left), self.value(right));
        self.context.raw_set(self.list, key_at(left), at_right)?;
        self.context.raw_set(self.list, key_at(right), at_left)
    }

    /// Sorts the values from `first` to `last` by parting them around a middle one, over and over. `limit` is how much work is left before the parts are taken to be too uneven, and a heap sorts the rest.
    fn sort(&mut self, first: usize, last: usize, limit: usize) -> Result<(), NativeFault> {
        let (mut first, mut last, mut limit) = (first, last, limit);
        while first < last {
            if limit == 0 {
                return self.sort_by_heap(first, last);
            }
            if self.order_ends_and_middle(first, last)? {
                return Ok(());
            }
            let middle = self.part(first, last)?;
            limit = (limit >> 1) + (limit >> 2);
            if middle - first < last - middle {
                self.sort(first, middle - 1, limit)?;
                first = middle + 1;
            } else {
                self.sort(middle + 1, last, limit)?;
                last = middle - 1;
            }
        }
        Ok(())
    }

    /// Puts the first, the middle and the last of the values from `first` to `last` in order, and says whether those are all there are.
    fn order_ends_and_middle(&mut self, first: usize, last: usize) -> Result<bool, NativeFault> {
        if self.is_before(last, first)? {
            self.swap(last, first)?;
        }
        if last - first == 1 {
            return Ok(true);
        }
        let middle = first + (last - first) / 2;
        if self.is_before(middle, first)? {
            self.swap(middle, first)?;
        } else if self.is_before(last, middle)? {
            self.swap(middle, last)?;
        }
        Ok(last - first == 2)
    }

    /// Parts the values from `first` to `last`, more than three whose ends and middle are in order, around the middle one: gives the place it ends up at, with nothing before it that belongs after it and nothing after it that belongs before it.
    fn part(&mut self, first: usize, last: usize) -> Result<usize, NativeFault> {
        let pivot = last - 1;
        self.swap(first + (last - first) / 2, pivot)?;
        let (mut low, mut high) = (first, pivot);
        loop {
            low += 1;
            while self.is_before(low, pivot)? {
                if low >= last {
                    return Err(self.inconsistent());
                }
                low += 1;
            }
            high -= 1;
            while self.is_before(pivot, high)? {
                if high <= first {
                    return Err(self.inconsistent());
                }
                high -= 1;
            }
            if high < low {
                break;
            }
            self.swap(low, high)?;
        }
        self.swap(pivot, low)?;
        Ok(low)
    }

    /// The error for an order that puts a value before itself, or before every value of the list and after it as well.
    fn inconsistent(&self) -> NativeFault {
        let problem = "invalid order function for sorting";
        self.context.error(problem)
    }

    /// Sorts the values from `first` to `last` by making a heap of them, whose top is the one that belongs last, and taking that off until none is left.
    fn sort_by_heap(&mut self, first: usize, last: usize) -> Result<(), NativeFault> {
        let count = last - first + 1;
        for root in (0..count / 2).rev() {
            self.sift(first, count, root)?;
        }
        for left in (1..count).rev() {
            self.swap(first, first + left)?;
            self.sift(first, left, 0)?;
        }
        Ok(())
    }

    /// Moves the value at `root` of the heap of `count` values that begins at `first` down to where neither value under it belongs after it.
    fn sift(&mut self, first: usize, count: usize, root: usize) -> Result<(), NativeFault> {
        let mut root = root;
        while root * 2 + 2 < count {
            let (left, right) = (root * 2 + 1, root * 2 + 2);
            let mut next = root;
            for under in [left, right] {
                if self.is_before(first + next, first + under)? {
                    next = under;
                }
            }
            if next == root {
                break;
            }
            self.swap(first + root, first + next)?;
            root = next;
        }
        let under = root * 2 + 1;
        if under + 1 == count && self.is_before(first + root, first + under)? {
            self.swap(first + root, first + under)?;
        }
        Ok(())
    }
}

/// The key of the place `place`, which is counted from 0.
fn key_at(place: usize) -> Value {
    Value::Number((place + 1) as f64)
}

#[cfg(test)]
mod tests {
    use alloc::string::{String, ToString};
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function};
    use spark_program::IntrinsicOp;
    use spark_vm::SurfaceValue;

    use crate::fixture::{number, returned, text};

    /// The code that makes more tables that nothing holds than the heap lets stand before it collects.
    fn garbage() -> Vec<Code> {
        let table = |_| [Code::MakeTable { pairs: 0 }, Code::Pop];
        (0..4096).flat_map(table).collect()
    }

    /// The function `name`, which makes garbage and then does `code` with its parameters `a` and `b`.
    fn wasting(name: &str, code: &[Code]) -> Function {
        let body = [&garbage()[..], code].concat();
        Function::named(name).parameters(&["a", "b"]).body(&body)
    }

    /// The code that pushes a list of tables, each holding one of `numbers` under 1.
    fn list_of_boxes(numbers: &[i32]) -> Vec<Code> {
        let mut code = Vec::new();
        for (place, number) in (1..).zip(numbers) {
            code.extend([
                Code::Int(place),
                Code::Int(1),
                Code::Int(*number),
                Code::MakeTable { pairs: 1 },
            ]);
        }
        let pairs = u32::try_from(numbers.len()).unwrap();
        code.push(Code::MakeTable { pairs });
        code
    }

    /// The code that pushes the number in the box that the variable `name` holds.
    fn unboxed(name: &str) -> [Code; 3] {
        [Code::get(name), Code::Int(1), Code::Index]
    }

    fn numbers(numbers: &[f64]) -> Vec<SurfaceValue> {
        numbers.iter().copied().map(number).collect()
    }

    #[test]
    fn a_sort_is_whole_though_the_heap_collects_in_the_middle_of_every_comparison() {
        let before = [
            &unboxed("a")[..],
            &unboxed("b"),
            &[Code::Intrinsic(IntrinsicOp::Less), Code::Return],
        ]
        .concat();
        let boxed = [7, 3, 9, 1, 8, 2, 6, 5, 4];
        let mut code = list_of_boxes(&boxed);
        code.extend([
            Code::local("list"),
            Code::get("list"),
            Code::get("before"),
            Code::call_std("table.sort", 2),
            Code::Pop,
        ]);
        for place in 1..=9 {
            code.extend([
                Code::get("list"),
                Code::Int(place),
                Code::Index,
                Code::Int(1),
                Code::Index,
            ]);
        }
        code.extend([Code::Pack(9), Code::Return]);

        assert_eq!(
            returned(&[wasting("before", &before)], &code),
            Ok(numbers(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0]))
        );
    }

    #[test]
    fn a_list_that_only_the_call_holds_is_sorted_to_its_end_though_the_heap_collects() {
        let before = [
            &unboxed("a")[..],
            &unboxed("b"),
            &[Code::Intrinsic(IntrinsicOp::Less), Code::Return],
        ]
        .concat();
        let mut code = Vec::from([Code::get("table.sort")]);
        code.extend(list_of_boxes(&[3, 1, 2, 5, 4]));
        code.extend([
            Code::get("before"),
            Code::call_std("pcall", 3),
            Code::Return,
        ]);

        assert_eq!(
            returned(&[wasting("before", &before)], &code),
            Ok(Vec::from([SurfaceValue::Bool(true)]))
        );
    }

    #[test]
    fn a_walk_goes_on_from_a_key_that_its_function_cleared_and_the_heap_would_have_freed() {
        let clears = wasting(
            "clears",
            &[
                Code::get("held"),
                Code::get("a"),
                Code::Nil,
                Code::StoreIndex,
                Code::get("seen"),
                Code::get("b"),
                Code::Intrinsic(IntrinsicOp::Add),
                Code::set("seen"),
                Code::Nil,
                Code::Return,
            ],
        );
        let mut code = Vec::from([Code::Int(0), Code::set("seen")]);
        for value in [1, 10, 100] {
            code.extend([Code::MakeTable { pairs: 0 }, Code::Int(value)]);
        }
        code.extend([
            Code::MakeTable { pairs: 3 },
            Code::set("held"),
            Code::get("held"),
            Code::get("clears"),
            Code::call_std("table.foreach", 2),
            Code::Pop,
            Code::get("seen"),
            Code::Return,
        ]);

        assert_eq!(returned(&[clears], &code), Ok(numbers(&[111.0])));
    }

    #[test]
    fn a_value_is_found_though_the_heap_collects_in_the_handler_that_compares_it() {
        let equal = [
            &unboxed("a")[..],
            &unboxed("b"),
            &[Code::Intrinsic(IntrinsicOp::Equal), Code::Return],
        ]
        .concat();
        let mut code = Vec::from([
            Code::str("__eq"),
            Code::get("equal"),
            Code::MakeTable { pairs: 1 },
            Code::local("shared"),
        ]);
        let boxed = |held: i32| {
            [
                Code::Int(1),
                Code::Int(held),
                Code::MakeTable { pairs: 1 },
                Code::get("shared"),
                Code::call_std("setmetatable", 2),
            ]
        };
        for held in 1..=3 {
            code.push(Code::Int(held));
            code.extend(boxed(held));
        }
        code.push(Code::MakeTable { pairs: 3 });
        code.extend(boxed(3));
        code.extend([Code::call_std("table.find", 2), Code::Return]);

        assert_eq!(
            returned(&[wasting("equal", &equal)], &code),
            Ok(numbers(&[3.0]))
        );
    }

    #[test]
    fn a_frozen_table_takes_no_write_of_any_function() {
        let one = |code: &[Code], name: &str, arguments: u16| {
            let mut frozen = list_of_boxes(&[2, 1]);
            frozen.push(Code::call_std("table.freeze", 1));
            frozen.extend(code.iter().cloned());
            frozen.extend([Code::call_std(name, arguments), Code::Return]);
            returned(&[], &frozen)
        };
        let refused = Err(String::from("attempt to modify a readonly table"));

        assert_eq!(one(&[Code::Int(5)], "table.insert", 2), refused);
        assert_eq!(
            one(&[Code::Int(1), Code::Int(5)], "table.insert", 3),
            refused
        );
        assert_eq!(one(&[], "table.remove", 1), refused);
        assert_eq!(one(&[Code::Int(1)], "table.remove", 2), refused);
        assert_eq!(one(&[], "table.sort", 1), refused);
        assert_eq!(one(&[], "table.clear", 1), refused);
        let run = [1, 2, 2].map(Code::Int);
        assert_eq!(one(&run, "table.move", 4), refused);
    }

    #[test]
    fn a_list_that_the_comparison_freezes_takes_no_further_move() {
        let freezes = Function::named("freezes").parameters(&["a", "b"]).body(&[
            Code::get("list"),
            Code::call_std("table.isfrozen", 1),
            Code::Return,
        ]);
        let freezing = Function::named("freezing").parameters(&["a", "b"]).body(&[
            Code::get("list"),
            Code::call_std("table.freeze", 1),
            Code::Pop,
            Code::True,
            Code::Return,
        ]);
        let sorted_by = |name: &str| {
            let mut code = list_of_boxes(&[1, 2]);
            code.extend([
                Code::set("list"),
                Code::get("list"),
                Code::get(name),
                Code::call_std("table.sort", 2),
                Code::Return,
            ]);
            returned(&[freezes.clone(), freezing.clone()], &code)
        };

        assert_eq!(sorted_by("freezes"), Ok(Vec::new()));
        assert_eq!(
            sorted_by("freezing"),
            Err("attempt to modify a readonly table".into())
        );
    }

    #[test]
    fn a_clone_is_a_table_of_its_own_with_the_same_metatable_and_is_not_frozen() {
        let code = [
            Code::Int(1),
            Code::str("one"),
            Code::MakeTable { pairs: 1 },
            Code::MakeTable { pairs: 0 },
            Code::call_std("setmetatable", 2),
            Code::call_std("table.freeze", 1),
            Code::local("first"),
            Code::get("first"),
            Code::call_std("table.clone", 1),
            Code::local("second"),
            Code::get("second"),
            Code::Int(2),
            Code::str("two"),
            Code::call_std("rawset", 3),
            Code::Pop,
            Code::get("first"),
            Code::call_std("table.getn", 1),
            Code::get("second"),
            Code::call_std("table.getn", 1),
            Code::get("first"),
            Code::call_std("getmetatable", 1),
            Code::get("second"),
            Code::call_std("getmetatable", 1),
            Code::call_std("rawequal", 2),
            Code::Pack(3),
            Code::Return,
        ];

        assert_eq!(
            returned(&[], &code),
            Ok(Vec::from([
                number(1.0),
                number(2.0),
                SurfaceValue::Bool(true)
            ]))
        );
    }

    #[test]
    fn a_table_whose_metatable_is_protected_is_neither_cloned_nor_frozen() {
        let refused = |name: &str| {
            let code = [
                Code::MakeTable { pairs: 0 },
                Code::str("__metatable"),
                Code::False,
                Code::MakeTable { pairs: 1 },
                Code::call_std("setmetatable", 2),
                Code::call_std(name, 1),
                Code::Return,
            ];
            returned(&[], &code).unwrap_err()
        };

        assert_eq!(
            refused("table.clone"),
            "invalid argument #1 to 'clone' (table has a protected metatable)"
        );
        assert_eq!(
            refused("table.freeze"),
            "invalid argument #1 to 'freeze' (table has a protected metatable)"
        );
    }

    #[test]
    fn the_table_of_globals_is_cloned_and_cleared_with_the_globals_it_holds() {
        let globals = [
            Code::Int(5),
            Code::set("held"),
            Code::get("_G"),
            Code::local("globals"),
            Code::get("globals"),
        ];
        let read = |table: &str| {
            [
                Code::get(table),
                Code::str("held"),
                Code::call_std("rawget", 2),
            ]
        };
        let cloned = [
            &globals[..],
            &[Code::call_std("table.clone", 1), Code::local("copy")],
            &read("copy"),
            &read("globals"),
            &[Code::Pack(2), Code::Return],
        ];
        let cleared = [
            &globals[..],
            &[Code::call_std("table.clear", 1), Code::Pop],
            &read("globals"),
            &[Code::get("held"), Code::Pack(2), Code::Return],
        ];

        assert_eq!(returned(&[], &cloned.concat()), Ok(numbers(&[5.0, 5.0])));
        assert_eq!(
            returned(&[], &cleared.concat()),
            Ok(Vec::from([SurfaceValue::Nil, SurfaceValue::Nil]))
        );
    }

    #[test]
    fn a_list_that_holds_no_insert_gives_a_new_list_for_the_method_and_stays_as_it_is() {
        let inserted = |given: &[i32]| {
            let mut code = Vec::from([
                Code::Int(1),
                Code::Int(7),
                Code::Int(2),
                Code::Int(8),
                Code::str("name"),
                Code::Int(0),
                Code::MakeTable { pairs: 3 },
                Code::local("list"),
                Code::get("list"),
            ]);
            code.extend(given.iter().copied().map(Code::Int));
            let arguments = u16::try_from(given.len()).unwrap() + 1;
            code.extend([
                Code::call_std("__method_insert", arguments),
                Code::Unpack(1),
                Code::get("list"),
                Code::Pack(2),
                Code::Return,
            ]);
            returned(&[], &code)
        };
        let list = |values: &[f64]| {
            let values = (1..).zip(values).map(|(place, value)| {
                let place: i32 = place;
                (place.to_string().into_bytes().into(), number(*value))
            });
            let named = (b"name"[..].into(), number(0.0));
            SurfaceValue::Map(values.chain([named]).collect())
        };
        let gives = |values: &[f64]| Ok(Vec::from([list(values), list(&[7.0, 8.0])]));

        assert_eq!(inserted(&[9]), gives(&[7.0, 8.0, 9.0]));
        assert_eq!(inserted(&[1, 9]), gives(&[9.0, 7.0, 8.0]));
        assert_eq!(inserted(&[2, 9]), gives(&[7.0, 9.0, 8.0]));
        assert_eq!(inserted(&[-5, 9]), gives(&[9.0, 7.0, 8.0]));
        assert_eq!(inserted(&[50, 9]), gives(&[7.0, 8.0, 9.0]));
        let refused = "wrong number of arguments to 'insert'";
        assert_eq!(inserted(&[]), Err(refused.into()));
    }

    #[test]
    fn story_text_among_the_values_or_between_them_makes_story_text_of_the_whole() {
        let joined = |first: Code, separator: Code| {
            let code = [
                Code::Int(1),
                first,
                Code::Int(2),
                Code::Num(1.5),
                Code::MakeTable { pairs: 2 },
                separator,
                Code::call_std("table.concat", 2),
                Code::local("joined"),
                Code::get("joined"),
                Code::call_std("type", 1),
                Code::get("joined"),
                Code::call_std("tostring", 1),
                Code::Pack(2),
                Code::Return,
            ];
            returned(&[], &code)
        };
        let story = |text: &str| Code::StoryText(text.into());
        let read = |kind: &str, shown: &str| Ok(Vec::from([text(kind), text(shown)]));

        let plain = joined(Code::str("a"), Code::str("-"));
        assert_eq!(plain, read("string", "a-1.5"));
        let among = joined(story("a"), Code::str("-"));
        assert_eq!(among, read("table", "a-1.5"));
        assert_eq!(joined(story("a"), Code::Nil), read("table", "a1.5"));
        assert_eq!(joined(story("a"), Code::str("")), read("table", "a1.5"));
        let between = joined(Code::str("a"), story("-"));
        assert_eq!(between, read("table", "a-1.5"));
        for (last, shown) in [(1, "a"), (0, "")] {
            let code = [
                Code::Int(1),
                Code::str("a"),
                Code::MakeTable { pairs: 1 },
                story("-"),
                Code::Int(1),
                Code::Int(last),
                Code::call_std("table.concat", 4),
                Code::local("joined"),
                Code::get("joined"),
                Code::call_std("type", 1),
                Code::get("joined"),
                Code::call_std("tostring", 1),
                Code::Pack(2),
                Code::Return,
            ];
            assert_eq!(returned(&[], &code), read("table", shown), "{last}");
        }
    }
}
