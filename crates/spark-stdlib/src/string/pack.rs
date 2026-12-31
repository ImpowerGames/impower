// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions follow the packing of VM/src/lstrlib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! `string.pack`, `string.unpack` and `string.packsize`: values as the bytes that a format lays them out in, and back.
//!
//! A [`Layout`] reads a format one option at a time and gives each as an [`Item`]: what it holds, how many bytes it takes, and how many zero bytes stand before it so that it begins where its alignment asks. A format has the byte order and the largest alignment that its last `<`, `>`, `=` and `!` gave. A number begins with its lowest byte where the format says nothing, on every machine.

use alloc::format;
use alloc::vec::Vec;

use spark_vm::heap::{Buffer, LONGEST_STRING};
use spark_vm::native::{NativeContext, NativeFault};
use spark_vm::value::Value;

use super::{give, placed, raised};
use crate::arguments;

/// The most bytes a whole number takes.
const LONGEST_INTEGER: usize = 16;

/// How many bytes hold every whole number a script packs or unpacks. A longer one repeats the sign.
const INTEGER_BYTES: usize = 8;

/// How many bytes a whole number, or the length of a string, takes where the format gives no number.
const DEFAULT_BYTES: usize = 4;

/// The largest alignment where a `!` gives no number.
const DEFAULT_ALIGNMENT: usize = 8;

/// The number that is the last one a size can go on from with another digit.
const LAST_SIZE: usize = (i32::MAX as usize - 9) / 10;

/// What an option of a format stands for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    /// A whole number with a sign.
    Signed,
    /// A whole number without a sign.
    Unsigned,
    /// A number of 4 or 8 bytes with a fraction.
    Float,
    /// A string cut or filled to a number of bytes.
    Characters,
    /// A string after its length.
    Counted,
    /// A string before a zero byte.
    Ended,
    /// One zero byte.
    Padding,
    /// The zero bytes that align what the option after it stands for.
    Alignment,
    /// Nothing: the option says how the ones after it are read.
    Nothing,
}

/// The order of the bytes of a number.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Order {
    /// The lowest byte first.
    Little,
    /// The highest byte first.
    Big,
}

/// One option of a format.
#[derive(Clone, Copy, Debug)]
struct Item {
    kind: Kind,
    /// How many bytes it takes, or how many the length of a counted string takes.
    size: usize,
    /// How many zero bytes stand before it.
    skipped: usize,
    order: Order,
}

/// A format that is being read.
#[derive(Clone, Copy, Debug)]
struct Layout<'format> {
    rest: &'format [u8],
    order: Order,
    alignment: usize,
}

impl<'format> Layout<'format> {
    /// The layout that `format` gives. It ends at its first zero byte.
    fn new(format: &'format [u8]) -> Self {
        Self {
            rest: format.split(|byte| *byte == 0).next().unwrap_or_default(),
            order: Order::Little,
            alignment: 1,
        }
    }

    /// The next item of the format, which begins after `before` bytes, or `None` at its end.
    ///
    /// # Errors
    ///
    /// Luau's error for an option that is none, one whose size is missing or out of range, and an alignment that is no power of 2.
    fn next(
        &mut self,
        context: &NativeContext<'_>,
        before: usize,
    ) -> Result<Option<Item>, NativeFault> {
        if self.rest.is_empty() {
            return Ok(None);
        }
        let (kind, size) = self.option()?;
        let mut aligned = size;
        if kind == Kind::Alignment {
            let next = if self.rest.is_empty() {
                None
            } else {
                let (kind, size) = self.option()?;
                (kind != Kind::Characters && size > 0).then_some(size)
            };
            aligned = next.ok_or_else(|| {
                arguments::refused(context, 0, "invalid next option for option 'X'")
            })?;
        }
        let mut skipped = 0;
        if aligned > 1 && kind != Kind::Characters {
            let aligned = aligned.min(self.alignment);
            if !aligned.is_power_of_two() {
                let problem = "format asks for alignment not power of 2";
                return Err(arguments::refused(context, 0, problem));
            }
            skipped = before.next_multiple_of(aligned).saturating_sub(before);
        }
        Ok(Some(Item {
            kind,
            size,
            skipped,
            order: self.order,
        }))
    }

    /// Reads one option: what it stands for, and how many bytes it takes.
    fn option(&mut self) -> Result<(Kind, usize), NativeFault> {
        let Some((option, rest)) = self.rest.split_first() else {
            return Ok((Kind::Nothing, 0));
        };
        self.rest = rest;
        Ok(match option {
            b'b' => (Kind::Signed, 1),
            b'B' => (Kind::Unsigned, 1),
            b'h' => (Kind::Signed, 2),
            b'H' => (Kind::Unsigned, 2),
            b'l' => (Kind::Signed, 8),
            b'L' => (Kind::Unsigned, 8),
            b'j' => (Kind::Signed, 4),
            b'J' | b'T' => (Kind::Unsigned, 4),
            b'f' => (Kind::Float, 4),
            b'd' | b'n' => (Kind::Float, 8),
            b'i' => (Kind::Signed, self.limited(DEFAULT_BYTES)?),
            b'I' => (Kind::Unsigned, self.limited(DEFAULT_BYTES)?),
            b's' => (Kind::Counted, self.limited(DEFAULT_BYTES)?),
            b'c' => {
                let size = self.number()?;
                let missing = || raised("missing size for format option 'c'");
                (Kind::Characters, size.ok_or_else(missing)?)
            }
            b'z' => (Kind::Ended, 0),
            b'x' => (Kind::Padding, 1),
            b'X' => (Kind::Alignment, 0),
            b' ' => (Kind::Nothing, 0),
            b'<' | b'=' => {
                self.order = Order::Little;
                (Kind::Nothing, 0)
            }
            b'>' => {
                self.order = Order::Big;
                (Kind::Nothing, 0)
            }
            b'!' => {
                self.alignment = self.limited(DEFAULT_ALIGNMENT)?;
                (Kind::Nothing, 0)
            }
            option => {
                let message = [b"invalid format option '", &[*option][..], b"'"];
                return Err(raised(message.concat()));
            }
        })
    }

    /// The number written where the format is read to, or `None` where no digit stands there.
    fn number(&mut self) -> Result<Option<usize>, NativeFault> {
        let mut number = None;
        while let Some((digit, rest)) = self.rest.split_first() {
            if !digit.is_ascii_digit() || number.is_some_and(|number| number > LAST_SIZE) {
                break;
            }
            let digit = usize::from(digit.saturating_sub(b'0'));
            let higher = number.unwrap_or(0_usize).saturating_mul(10);
            number = Some(higher.saturating_add(digit));
            self.rest = rest;
        }
        let goes_on = self.rest.first().is_some_and(u8::is_ascii_digit);
        if number.is_some_and(|number| goes_on || number > LONGEST_STRING) {
            return Err(raised("size specifier is too large"));
        }
        Ok(number)
    }

    /// The number written where the format is read to, or `otherwise`, which is the size of a whole number.
    fn limited(&mut self, otherwise: usize) -> Result<usize, NativeFault> {
        let size = self.number()?.unwrap_or(otherwise);
        if (1..=LONGEST_INTEGER).contains(&size) {
            return Ok(size);
        }
        Err(raised(format!(
            "integral size ({size}) out of limits [1,{LONGEST_INTEGER}]"
        )))
    }
}

/// Adds the last `size` bytes of `number`, with those past [`INTEGER_BYTES`] as `beyond`, in `order`.
fn add_integer(
    number: u64,
    size: usize,
    beyond: u8,
    order: Order,
    packed: &mut Buffer,
) -> Result<(), NativeFault> {
    let bytes = number.to_le_bytes();
    let at = |index| bytes.get(index).copied().unwrap_or(beyond);
    let mut add = |index| packed.add(&[at(index)]);
    match order {
        Order::Little => (0..size).try_for_each(&mut add)?,
        Order::Big => (0..size).rev().try_for_each(&mut add)?,
    }
    Ok(())
}

/// Whether `number` has no more than the bits of `size` bytes.
fn fits(number: u64, size: usize) -> bool {
    let bits = u32::try_from(size.saturating_mul(8)).unwrap_or(u32::MAX);
    number.checked_shr(bits).unwrap_or(0) == 0
}

/// Whether `number` with its sign has no more than the bits of `size` bytes.
fn fits_signed(number: i64, size: usize) -> bool {
    let beside_sign = size.saturating_mul(8).saturating_sub(1);
    let beside_sign = u32::try_from(beside_sign).unwrap_or(u32::MAX);
    let above = number.checked_shr(beside_sign).unwrap_or(number >> 63);
    above == 0 || above == -1
}

/// `string.pack(format, ...)` returns the bytes of the other arguments, each laid out as the next option of the format says.
pub(super) fn pack(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let format = Buffer::of(&arguments::string(context, 0)?)?;
    let mut layout = Layout::new(format.bytes());
    let mut packed = Buffer::default();
    let mut index = 1_usize;
    while let Some(item) = layout.next(context, packed.len())? {
        packed.add_times(&[0], item.skipped)?;
        match item.kind {
            Kind::Padding => packed.add(&[0])?,
            Kind::Alignment | Kind::Nothing => {}
            Kind::Signed
            | Kind::Unsigned
            | Kind::Float
            | Kind::Characters
            | Kind::Counted
            | Kind::Ended => {
                pack_item(context, index, item, &mut packed)?;
                index = index.saturating_add(1);
            }
        }
    }
    give(context, packed.bytes())
}

/// Adds the argument at `index` as `item` lays it out. One that is not there is nil here, as it is in Luau's own function.
fn pack_item(
    context: &NativeContext<'_>,
    index: usize,
    item: Item,
    packed: &mut Buffer,
) -> Result<(), NativeFault> {
    let Item { size, order, .. } = item;
    let refused = |problem| Err(arguments::refused(context, index, problem));
    if index >= context.arguments() {
        return refused(match item.kind {
            Kind::Characters | Kind::Counted | Kind::Ended => "string expected, got nil",
            Kind::Signed
            | Kind::Unsigned
            | Kind::Float
            | Kind::Padding
            | Kind::Alignment
            | Kind::Nothing => "number expected, got nil",
        });
    }
    match item.kind {
        Kind::Signed => {
            let number = arguments::number(context, index)? as i64;
            if !fits_signed(number, size) {
                return refused("integer overflow");
            }
            let beyond = if number < 0 { u8::MAX } else { 0 };
            add_integer(number.cast_unsigned(), size, beyond, order, packed)
        }
        Kind::Unsigned => {
            let number = (arguments::number(context, index)? as i64).cast_unsigned();
            if !fits(number, size) {
                return refused("unsigned overflow");
            }
            add_integer(number, size, 0, order, packed)
        }
        Kind::Float => {
            let number = arguments::number(context, index)?;
            let bits = if size == DEFAULT_BYTES {
                u64::from((number as f32).to_bits())
            } else {
                number.to_bits()
            };
            add_integer(bits, size, 0, order, packed)
        }
        Kind::Characters => {
            let string = arguments::string(context, index)?;
            let Some(left) = size.checked_sub(string.len()) else {
                return refused("string longer than given size");
            };
            packed.add(&string)?;
            Ok(packed.add_times(&[0], left)?)
        }
        Kind::Counted => {
            let string = arguments::string(context, index)?;
            let length = string.len() as u64;
            if !fits(length, size) {
                return refused("string length does not fit in given size");
            }
            add_integer(length, size, 0, order, packed)?;
            Ok(packed.add(&string)?)
        }
        Kind::Ended => {
            let string = arguments::string(context, index)?;
            if string.contains(&0) {
                return refused("string contains zeros");
            }
            packed.add(&string)?;
            Ok(packed.add(&[0])?)
        }
        Kind::Padding | Kind::Alignment | Kind::Nothing => Ok(()),
    }
}

/// `string.packsize(format)` returns how many bytes `string.pack` gives for the format, which holds no string of a length of its own.
pub(super) fn packsize(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let format = Buffer::of(&arguments::string(context, 0)?)?;
    let mut layout = Layout::new(format.bytes());
    let mut total = 0_usize;
    while let Some(item) = layout.next(context, total)? {
        if matches!(item.kind, Kind::Counted | Kind::Ended) {
            return Err(arguments::refused(context, 0, "variable-length format"));
        }
        total = total.saturating_add(item.size).saturating_add(item.skipped);
        if total > LONGEST_STRING {
            return Err(arguments::refused(context, 0, "format result too large"));
        }
    }
    context.push(Value::Number(total as f64));
    Ok(1)
}

/// `string.unpack(format, s, start)` returns the values that the bytes of the string from the place `start` on hold, each as the next option of the format lays it out, and then the place after the last of them.
pub(super) fn unpack(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let format = Buffer::of(&arguments::string(context, 0)?)?;
    let packed = Buffer::of(&arguments::string(context, 1)?)?;
    let packed = packed.bytes();
    let start = placed(arguments::integer_or(context, 2, 1)?, packed.len());
    let mut at = start.saturating_sub(1);
    if at > packed.len() {
        let problem = "initial position out of string";
        return Err(arguments::refused(context, 2, problem));
    }
    let mut layout = Layout::new(format.bytes());
    let mut found = 0_usize;
    while let Some(item) = layout.next(context, at)? {
        at = at.saturating_add(item.skipped);
        let end = at.saturating_add(item.size);
        let Some(bytes) = packed.get(at..end) else {
            return Err(arguments::refused(context, 1, "data string too short"));
        };
        let left = packed.get(end..).unwrap_or_default();
        at = end;
        let value = match item.kind {
            Kind::Signed => Value::Number(signed(bytes, item.order)? as f64),
            Kind::Unsigned => Value::Number(unsigned(bytes, item.order)? as f64),
            Kind::Float => Value::Number(float(bytes, item.order)),
            Kind::Characters => context.string(bytes)?,
            Kind::Counted => {
                let length = usize::try_from(unsigned(bytes, item.order)?).ok();
                let Some(held) = length.and_then(|length| left.get(..length)) else {
                    return Err(arguments::refused(context, 1, "data string too short"));
                };
                at = at.saturating_add(held.len());
                context.string(held)?
            }
            Kind::Ended => {
                let Some(length) = left.iter().position(|byte| *byte == 0) else {
                    let problem = "unfinished string for format 'z'";
                    return Err(arguments::refused(context, 1, problem));
                };
                at = at.saturating_add(length).saturating_add(1);
                context.string(left.get(..length).unwrap_or_default())?
            }
            Kind::Padding | Kind::Alignment | Kind::Nothing => continue,
        };
        if context.slots() >= crate::base::MOST_SLOTS.saturating_sub(1) {
            return Err(context.error("stack overflow (too many results)"));
        }
        context.push(value);
        found = found.saturating_add(1);
    }
    context.push(Value::Number(at.saturating_add(1) as f64));
    Ok(found.saturating_add(1))
}

/// The bytes of `bytes` from the lowest of their number to the highest.
fn rising(bytes: &[u8], order: Order) -> Vec<u8> {
    let mut rising = bytes.to_vec();
    if order == Order::Big {
        rising.reverse();
    }
    rising
}

/// The number that the first [`INTEGER_BYTES`] of `rising` hold, where every byte past them has to be `beyond` of that number.
fn low_part(rising: &[u8], beyond: fn(u64) -> u8) -> Result<u64, NativeFault> {
    let (low, high) = rising
        .split_at_checked(INTEGER_BYTES)
        .unwrap_or((rising, &[]));
    let number = low
        .iter()
        .rev()
        .fold(0_u64, |number, byte| (number << 8) | u64::from(*byte));
    if high.iter().any(|byte| *byte != beyond(number)) {
        let size = rising.len();
        return Err(raised(format!(
            "{size}-byte integer does not fit into Lua Integer"
        )));
    }
    Ok(number)
}

/// The whole number without a sign that `bytes` hold.
fn unsigned(bytes: &[u8], order: Order) -> Result<u64, NativeFault> {
    low_part(&rising(bytes, order), |_| 0)
}

/// The whole number with a sign that `bytes` hold.
fn signed(bytes: &[u8], order: Order) -> Result<i64, NativeFault> {
    let number = low_part(&rising(bytes, order), |number| {
        if number.cast_signed() < 0 { u8::MAX } else { 0 }
    })?;
    let unused = INTEGER_BYTES.saturating_sub(bytes.len()).saturating_mul(8);
    let unused = u32::try_from(unused).unwrap_or(0);
    let shifted = number.checked_shl(unused).unwrap_or(0).cast_signed();
    Ok(shifted.checked_shr(unused).unwrap_or(0))
}

/// The number with a fraction that `bytes` hold.
fn float(bytes: &[u8], order: Order) -> f64 {
    let bits = low_part(&rising(bytes, order), |_| 0).unwrap_or(0);
    if bytes.len() == DEFAULT_BYTES {
        f64::from(f32::from_bits(bits as u32))
    } else {
        f64::from_bits(bits)
    }
}
