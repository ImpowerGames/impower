// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions follow VM/src/lbitlib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's `bit32` library, which works on whole numbers of 32 bits.
//!
//! Each function takes the low 32 bits of the whole part of a number and gives a number without a sign, so `bit32.bnot(0)` is 4,294,967,295 and -1 is taken for the same number. A shift or a field that no 32 bits hold is what Luau makes of it: a shift by 32 places or more leaves no bit, and a field that reaches past the last bit raises an error.

use spark_vm::native::{Builtin, Library, NativeContext, NativeFault};
use spark_vm::value::Value;

use crate::arguments;

/// How many bits a number of this library has.
const BITS: u32 = u32::BITS;

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("bit32.arshift", Builtin::new(arshift));
    library.define("bit32.band", Builtin::new(band));
    library.define("bit32.bnot", Builtin::new(bnot));
    library.define("bit32.bor", Builtin::new(bor));
    library.define("bit32.btest", Builtin::new(btest));
    library.define("bit32.bxor", Builtin::new(bxor));
    library.define("bit32.byteswap", Builtin::new(byteswap));
    library.define("bit32.countlz", Builtin::new(countlz));
    library.define("bit32.countrz", Builtin::new(countrz));
    library.define("bit32.extract", Builtin::new(extract));
    library.define("bit32.lrotate", Builtin::new(lrotate));
    library.define("bit32.lshift", Builtin::new(lshift));
    library.define("bit32.replace", Builtin::new(replace));
    library.define("bit32.rrotate", Builtin::new(rrotate));
    library.define("bit32.rshift", Builtin::new(rshift));
}

/// Pushes `number` as the one result.
fn give(context: &mut NativeContext<'_>, number: u32) -> usize {
    context.push(Value::Number(f64::from(number)));
    1
}

/// What `join` makes of every argument in turn, from `first` on.
fn joined(
    context: &NativeContext<'_>,
    first: u32,
    join: fn(u32, u32) -> u32,
) -> Result<u32, NativeFault> {
    let mut arguments = 0..context.arguments();
    arguments.try_fold(first, |held, index| {
        Ok(join(held, arguments::unsigned(context, index)?))
    })
}

/// `bit32.band(...)` returns the bits that every argument has, which for no argument are all 32.
fn band(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let shared = joined(context, u32::MAX, |held, given| held & given)?;
    Ok(give(context, shared))
}

/// `bit32.btest(...)` returns whether the arguments have a bit that every one of them has.
fn btest(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let shared = joined(context, u32::MAX, |held, given| held & given)?;
    context.push(Value::Bool(shared != 0));
    Ok(1)
}

/// `bit32.bor(...)` returns the bits that any argument has.
fn bor(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let any = joined(context, 0, |held, given| held | given)?;
    Ok(give(context, any))
}

/// `bit32.bxor(...)` returns the bits that an odd number of the arguments have.
fn bxor(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let odd = joined(context, 0, |held, given| held ^ given)?;
    Ok(give(context, odd))
}

/// `bit32.bnot(number)` returns the bits that the number does not have.
fn bnot(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    Ok(give(context, !number))
}

/// `number` with its bits moved `places` places up, or down where `places` is negative. A bit that is moved past either end is gone, and 0 takes the places that are left.
fn shifted(number: u32, places: i64) -> u32 {
    let by = u32::try_from(places.unsigned_abs()).unwrap_or(BITS);
    let moved = if places < 0 {
        number.checked_shr(by)
    } else {
        number.checked_shl(by)
    };
    moved.unwrap_or(0)
}

/// `bit32.lshift(number, places)` returns the number with its bits moved up, or down where `places` is negative.
fn lshift(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    let places = arguments::integer(context, 1)?;
    Ok(give(context, shifted(number, i64::from(places))))
}

/// `bit32.rshift(number, places)` returns the number with its bits moved down, or up where `places` is negative.
fn rshift(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    let places = arguments::integer(context, 1)?;
    Ok(give(context, shifted(number, -i64::from(places))))
}

/// `bit32.arshift(number, places)` returns the number with its bits moved down, where a copy of its highest bit takes each place that is left, or up where `places` is negative.
fn arshift(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    let places = arguments::integer(context, 1)?;
    let moved = match u32::try_from(places) {
        Ok(places) => (number.cast_signed() >> places.min(BITS - 1)).cast_unsigned(),
        Err(_) => shifted(number, -i64::from(places)),
    };
    Ok(give(context, moved))
}

/// `bit32.lrotate(number, places)` returns the number with its bits moved up, where a bit moved past the end comes in at the start.
fn lrotate(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let places = arguments::integer(context, 1)?;
    let number = arguments::unsigned(context, 0)?;
    let by = places.cast_unsigned() % BITS;
    Ok(give(context, number.rotate_left(by)))
}

/// `bit32.rrotate(number, places)` returns the number with its bits moved down, where a bit moved past the start comes in at the end.
fn rrotate(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let places = arguments::integer(context, 1)?;
    let number = arguments::unsigned(context, 0)?;
    let by = places.cast_unsigned() % BITS;
    Ok(give(context, number.rotate_right(by)))
}

/// A run of bits of a number: the place of its first, counted from 0, and as many ones as it is wide.
struct Field {
    first: u32,
    ones: u32,
}

/// The field that the arguments at `index` and after it name: its first bit, and its width, which is 1 where it is left out.
fn field(context: &NativeContext<'_>, index: usize) -> Result<Field, NativeFault> {
    let first = arguments::integer(context, index)?;
    let after = index.saturating_add(1);
    let width = arguments::integer_or(context, after, 1)?;
    let first = u32::try_from(first)
        .map_err(|_| arguments::refused(context, index, "field cannot be negative"))?;
    let width = u32::try_from(width).ok().filter(|width| *width > 0);
    let width =
        width.ok_or_else(|| arguments::refused(context, after, "width must be positive"))?;
    if first.saturating_add(width) > BITS {
        return Err(context.error("trying to access non-existent bits"));
    }
    Ok(Field {
        first,
        ones: u32::MAX >> (BITS - width),
    })
}

/// `bit32.extract(number, first, width)` returns the field of the number that begins at the bit `first`, as a number of its own.
fn extract(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    let field = field(context, 1)?;
    Ok(give(context, (number >> field.first) & field.ones))
}

/// `bit32.replace(number, value, first, width)` returns the number with the low bits of the value in the place of the field that begins at the bit `first`.
fn replace(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    let value = arguments::unsigned(context, 1)?;
    let field = field(context, 2)?;
    let kept = number & !(field.ones << field.first);
    let placed = (value & field.ones) << field.first;
    Ok(give(context, kept | placed))
}

/// `bit32.countlz(number)` returns how many bits stand above the number's highest one, which for 0 is 32.
fn countlz(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    Ok(give(context, number.leading_zeros()))
}

/// `bit32.countrz(number)` returns how many bits stand below the number's lowest one, which for 0 is 32.
fn countrz(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    Ok(give(context, number.trailing_zeros()))
}

/// `bit32.byteswap(number)` returns the number with its four bytes in the other order.
fn byteswap(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::unsigned(context, 0)?;
    Ok(give(context, number.swap_bytes()))
}
