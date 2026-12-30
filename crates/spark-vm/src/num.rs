// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The conversion of a number to its shortest decimal and the two tables it reads follow VM/src/lnumprint.cpp of Luau, the reading of a number from text follows luaO_str2d of VM/src/lobject.cpp, and the reading of one in another base luaB_tonumber of VM/src/lbaselib.cpp, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's number text: how a number is written, and how one is read.
//!
//! [`number_text`] writes a number as Luau's `tostring` writes it, on every machine alike: the shortest decimal that reads back as the same number, with the digit nearest the number where two are as short, in the layout Luau gives it. It is the one place a number becomes text, so a table key copied out, a number joined to a string and a number shown in a line are all written the same way.
//!
//! [`read_number`] reads a number from text as Luau's `tonumber` reads a string, which is also how an operator reads a string it is given for a number. It reads back every text that [`number_text`] writes as the number written. [`read_whole_number`] reads a whole number written in another base than 10, as `tonumber` does when it is given one.

use alloc::string::{String, ToString};

/// The least power of ten the table of powers has an entry for.
const POWER_MIN: i32 = -292;

/// The powers of five that step from one entry of the table of powers of ten to the fifteen after it.
const POWERS_OF_FIVE: [u64; 16] = [
    0x8000000000000000,
    0xa000000000000000,
    0xc800000000000000,
    0xfa00000000000000,
    0x9c40000000000000,
    0xc350000000000000,
    0xf424000000000000,
    0x9896800000000000,
    0xbebc200000000000,
    0xee6b280000000000,
    0x9502f90000000000,
    0xba43b74000000000,
    0xe8d4a51000000000,
    0x9184e72a00000000,
    0xb5e620f480000000,
    0xe35fa931a0000000,
];

/// Every sixteenth power of ten from `POWER_MIN`, each as the two halves of a 128-bit overestimate and the corrections for the fifteen powers after it, four bits each.
const POWERS_OF_TEN: [[u64; 3]; 39] = [
    [0xff77b1fcbebcdc4f, 0x25e8e89c13bb0f7b, 0x333443443333443b],
    [0x8dd01fad907ffc3b, 0xae3da7d97f6792e4, 0xbbb3ab3cb3ba3cbc],
    [0x9d71ac8fada6c9b5, 0x6f773fc3603db4aa, 0x4ba4bc4bb4bb4bcc],
    [0xaecc49914078536d, 0x58fae9f773886e19, 0x3ba3bc33b43b43bb],
    [0xc21094364dfb5636, 0x985915fc12f542e5, 0x33b43b43a33b33cb],
    [0xd77485cb25823ac7, 0x7d633293366b828c, 0x34b44c444343443c],
    [0xef340a98172aace4, 0x86fb897116c87c35, 0x333343333343334b],
    [0x84c8d4dfd2c63f3b, 0x29ecd9f40041e074, 0xccaccbbcbcbb4bbc],
    [0x936b9fcebb25c995, 0xcab10dd900beec35, 0x3ab3ab3ab3bb3bbb],
    [0xa3ab66580d5fdaf5, 0xc13e60d0d2e0ebbb, 0x4cc3dc4db4db4dbb],
    [0xb5b5ada8aaff80b8, 0x0d819992132456bb, 0x33b33a34c33b34ab],
    [0xc9bcff6034c13052, 0xfc89b393dd02f0b6, 0x33c33b44b43c34bc],
    [0xdff9772470297ebd, 0x59787e2b93bc56f8, 0x43b444444443434c],
    [0xf8a95fcf88747d94, 0x75a44c6397ce912b, 0x443334343443343b],
    [0x8a08f0f8bf0f156b, 0x1b8e9ecb641b5900, 0xbbabab3aa3ab4ccc],
    [0x993fe2c6d07b7fab, 0xe546a8038efe402a, 0x4cb4bc4db4db4bcc],
    [0xaa242499697392d2, 0xdde50bd1d5d0b9ea, 0x3ba3ba3bb33b33bc],
    [0xbce5086492111aea, 0x88f4bb1ca6bcf585, 0x44b44c44c44c43cb],
    [0xd1b71758e219652b, 0xd3c36113404ea4a9, 0x44c44c44c444443b],
    [0xe8d4a51000000000, 0x0000000000000000, 0x444444444444444c],
    [0x813f3978f8940984, 0x4000000000000000, 0xcccccccccccccccc],
    [0x8f7e32ce7bea5c6f, 0xe4820023a2000000, 0xbba3bc4cc4cc4ccc],
    [0x9f4f2726179a2245, 0x01d762422c946591, 0x4aa3bb3aa3ba3bab],
    [0xb0de65388cc8ada8, 0x3b25a55f43294bcc, 0x3ca33b33b44b43bc],
    [0xc45d1df942711d9a, 0x3ba5d0bd324f8395, 0x44c44c34c44b44cb],
    [0xda01ee641a708de9, 0xe80e6f4820cc9496, 0x33b33b343333333c],
    [0xf209787bb47d6b84, 0xc0678c5dbd23a49b, 0x443444444443443b],
    [0x865b86925b9bc5c2, 0x0b8a2392ba45a9b3, 0xdbccbcccb4cb3bbb],
    [0x952ab45cfa97a0b2, 0xdd945a747bf26184, 0x3bc4bb4ab3ca3cbc],
    [0xa59bc234db398c25, 0x43fab9837e699096, 0x3bb3ac3ab3bb33ac],
    [0xb7dcbf5354e9bece, 0x0c11ed6d538aeb30, 0x33b43b43b34c34dc],
    [0xcc20ce9bd35c78a5, 0x31ec038df7b441f5, 0x34c44c43c44b44cb],
    [0xe2a0b5dc971f303a, 0x2e44ae64840fd61e, 0x333333333333333c],
    [0xfb9b7cd9a4a7443c, 0x169840ef017da3b2, 0x433344443333344c],
    [0x8bab8eefb6409c1a, 0x1ad089b6c2f7548f, 0xdcbdcc3cc4cc4bcb],
    [0x9b10a4e5e9913128, 0xca7cf2b4191c8327, 0x3ab3cb3bc3bb4bbb],
    [0xac2820d9623bf429, 0x546345fa9fbdcd45, 0x3bb3cc43c43c43cb],
    [0xbf21e44003acdd2c, 0xe0470a63e6bd56c4, 0x44b34a43b44c44bc],
    [0xd433179d9c8cb841, 0x5fa60692a46151ec, 0x43a33a33a333333c],
];

/// A number above zero as a decimal: `digits` times ten to the power `exponent`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Decimal {
    digits: u64,
    exponent: i32,
}

/// The text Luau writes for `number`.
///
/// A whole number is written without a point, and any other with the fewest digits that read back as the same number. A number from 0.000001 up to 21 digits before the point is written in full, and a smaller or larger one with an exponent of at least two digits. Negative zero keeps its sign, and a NaN is `nan` whatever its sign.
///
/// ```
/// use spark_vm::num::number_text;
///
/// assert_eq!(number_text(3.0), "3");
/// assert_eq!(number_text(-0.0), "-0");
/// assert_eq!(number_text(0.1 + 0.2), "0.30000000000000004");
/// assert_eq!(number_text(1e20), "100000000000000000000");
/// assert_eq!(number_text(1e21), "1e+21");
/// assert_eq!(number_text(0.000001), "0.000001");
/// assert_eq!(number_text(1.25e-7), "1.25e-07");
/// assert_eq!(number_text(f64::NEG_INFINITY), "-inf");
/// assert_eq!(number_text(f64::NAN), "nan");
/// ```
#[must_use]
pub fn number_text(number: f64) -> String {
    let bits = number.to_bits();
    let negative = bits >> 63 != 0;
    let exponent = (bits >> 52) & 0x7ff;
    let fraction = bits & ((1 << 52) - 1);
    if exponent == 0x7ff {
        let special = match (fraction, negative) {
            (0, false) => "inf",
            (0, true) => "-inf",
            _ => "nan",
        };
        return special.to_string();
    }
    let mut text = String::new();
    if negative {
        text.push('-');
    }
    if exponent == 0 && fraction == 0 {
        text.push('0');
        return text;
    }
    let decimal = shortest(exponent as i32, fraction);
    let digits = decimal.digits.to_string();
    let point = i32::try_from(digits.len()).unwrap_or(i32::MAX);
    let point = point.saturating_add(decimal.exponent);
    if (-5..=21).contains(&point) {
        write_plain(&mut text, &digits, point);
    } else {
        write_with_exponent(&mut text, &digits, point.saturating_sub(1));
    }
    text
}

/// Writes `digits` with the decimal point after the first `point` of them, where a point at or before the first digit is written after a zero.
fn write_plain(text: &mut String, digits: &str, point: i32) {
    let before = usize::try_from(point).unwrap_or(0);
    if before == 0 {
        text.push_str("0.");
        text.extend((point..0).map(|_| '0'));
        text.push_str(digits);
        trim_zeros(text);
        return;
    }
    match digits.split_at_checked(before) {
        Some((whole, "")) => text.push_str(whole),
        Some((whole, part)) => {
            text.push_str(whole);
            text.push('.');
            text.push_str(part);
            trim_zeros(text);
        }
        None => {
            text.push_str(digits);
            text.extend((digits.len()..before).map(|_| '0'));
        }
    }
}

/// Writes `digits` with the decimal point after the first of them, and the power of ten `exponent` after an `e`.
fn write_with_exponent(text: &mut String, digits: &str, exponent: i32) {
    let (first, rest) = digits.split_at_checked(1).unwrap_or((digits, ""));
    text.push_str(first);
    text.push('.');
    text.push_str(rest);
    trim_zeros(text);
    if text.ends_with('.') {
        text.pop();
    }
    text.push('e');
    text.push(if exponent < 0 { '-' } else { '+' });
    let size = exponent.unsigned_abs();
    if size < 10 {
        text.push('0');
    }
    text.push_str(&size.to_string());
}

/// Drops the zeros `text` ends with.
fn trim_zeros(text: &mut String) {
    while text.ends_with('0') {
        text.pop();
    }
}

/// The shortest decimal that reads back as the number with the bits `exponent` and `fraction`, which is above zero and finite: Schubfach, as Raffaello Giulietti's "The Schubfach way to render doubles" gives it.
fn shortest(exponent: i32, fraction: u64) -> Decimal {
    let mut c = fraction;
    let mut q = exponent - 1023 - 51;
    if exponent != 0 {
        c |= 1 << 52;
        q -= 1;
    }
    if let Ok(shift) = u32::try_from(-q)
        && shift < 53
        && c & ((1 << shift) - 1) == 0
    {
        return Decimal {
            digits: c >> shift,
            exponent: 0,
        };
    }
    let irregular = c == 1 << 52 && q != -1074;
    let odd = c & 1;
    let left = (4 * c - 2).wrapping_add(u64::from(irregular));
    let middle = 4 * c;
    let right = 4 * c + 2;
    let k = (q * 315_652 + if irregular { -131_008 } else { 0 }) >> 20;
    let h = (q + ((-k * 3_483_294) >> 20) + 1).unsigned_abs();
    let (high, low) = power_of_ten(-k);
    let lower = round_to_odd(high, low, left.wrapping_shl(h));
    let value = round_to_odd(high, low, middle.wrapping_shl(h));
    let upper = round_to_odd(high, low, right.wrapping_shl(h));
    let s = value / 4;
    if s >= 10 {
        let shorter = s / 10;
        let below_in = lower.wrapping_add(odd) <= 40 * shorter;
        let above_in = upper >= (40 * shorter + 40).wrapping_add(odd);
        if below_in != above_in {
            return Decimal {
                digits: shorter + u64::from(above_in),
                exponent: k + 1,
            };
        }
    }
    let below_in = lower.wrapping_add(odd) <= 4 * s;
    let above_in = (4 * s + 4).wrapping_add(odd) <= upper;
    let nearer_above = value >= 4 * s + 2 + 1 - (s & 1);
    let up = if below_in == above_in {
        nearer_above
    } else {
        above_in
    };
    Decimal {
        digits: s + u64::from(up),
        exponent: k,
    }
}

/// A 128-bit overestimate of ten to the power `power`, as its high and low halves.
fn power_of_ten(power: i32) -> (u64, u64) {
    let offset = usize::try_from(power.saturating_sub(POWER_MIN)).unwrap_or(0);
    let entry = POWERS_OF_TEN.get(offset >> 4).copied().unwrap_or([0; 3]);
    let [base_high, base_low, corrections] = entry;
    let step = offset & 15;
    let five = POWERS_OF_FIVE.get(step).copied().unwrap_or(0);
    let (_, carried) = multiply(base_low, five);
    let (low, high) = multiply(base_high, five);
    let (low, carry) = low.overflowing_add(carried);
    let high = high.wrapping_add(u64::from(carry));
    let correction = (corrections >> (step * 4)) & 15;
    let scale = correction >> 3;
    let high = (high << scale).wrapping_add((low >> 63) & scale);
    let low = (low << scale).wrapping_sub(correction & 7).wrapping_add(4);
    (high, low)
}

/// The product of the 128-bit `high` and `low` with `by`, without its lowest 64 bits and rounded to odd: its lowest bit is set when the bits below it are not all zero.
fn round_to_odd(high: u64, low: u64, by: u64) -> u64 {
    let (_, low_carried) = multiply(low, by);
    let (middle, top) = multiply(high, by);
    let (sum, carry) = middle.overflowing_add(low_carried);
    top.wrapping_add(u64::from(carry)) | u64::from(sum > 1)
}

/// The product of two 64-bit numbers, as its low and high halves.
const fn multiply(left: u64, right: u64) -> (u64, u64) {
    let product = left as u128 * right as u128;
    (product as u64, (product >> 64) as u64)
}

/// How many bits of a number's significand a 64-bit float holds.
const SIGNIFICAND_BITS: i64 = 53;

/// The power of two of the least number a 64-bit float holds with every bit of its significand.
const LEAST_NORMAL_POWER: i64 = -1022;

/// The power of two of the greatest number a 64-bit float holds.
const GREATEST_POWER: i64 = 1023;

/// The number that `text` reads as, or `None` when it is no number.
///
/// The text is read as Luau's `tonumber` reads a string: spaces before and after the number are passed over, and so is everything from the first zero byte on. A number is a decimal with an optional point and exponent, a hexadecimal number after `0x` with an optional point and an exponent of two after `p`, or `inf`, `infinity` or `nan` in letters of either case, each after an optional sign. The digits read as the nearest number a 64-bit float holds, and as the even one of two as near.
///
/// ```
/// use spark_vm::num::read_number;
///
/// assert_eq!(read_number(b" 10 "), Some(10.0));
/// assert_eq!(read_number(b"-.5e1"), Some(-5.0));
/// assert_eq!(read_number(b"0x10"), Some(16.0));
/// assert_eq!(read_number(b"0x.8p1"), Some(1.0));
/// assert_eq!(read_number(b"-inf"), Some(f64::NEG_INFINITY));
/// assert!(read_number(b"nan").is_some_and(f64::is_nan));
/// assert_eq!(read_number(b"1e"), None);
/// assert_eq!(read_number(b"1 2"), None);
/// assert_eq!(read_number(b""), None);
/// ```
#[must_use]
pub fn read_number(text: &[u8]) -> Option<f64> {
    let text = text.split(|byte| *byte == 0).next().unwrap_or_default();
    let start = text.iter().position(|byte| !is_space(*byte))?;
    let body = text.get(start..)?;
    let (sign, unsigned) = match body.split_first() {
        Some((b'-', rest)) => (Sign::Minus, rest),
        Some((b'+', rest)) => (Sign::Plus, rest),
        _ => (Sign::Plus, body),
    };
    let named = read_named(unsigned).map(|(number, rest)| (sign.of(number), rest));
    let read = named.or_else(|| {
        let (digits, rest) = read_hexadecimal(unsigned)?;
        let number = match digits {
            Hexadecimal::NoDigit => 0.0,
            Hexadecimal::Number(number) => sign.of(number),
        };
        Some((number, rest))
    });
    let decimal = || read_decimal(unsigned).map(|(number, rest)| (sign.of(number), rest));
    let (number, rest) = read.or_else(decimal)?;
    rest.iter().all(|byte| is_space(*byte)).then_some(number)
}

/// The sign a number is written with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Sign {
    /// `+`, or no sign.
    Plus,
    /// `-`.
    Minus,
}

impl Sign {
    /// `number` with the sign before it.
    fn of(self, number: f64) -> f64 {
        match self {
            Self::Plus => number,
            Self::Minus => -number,
        }
    }
}

/// What the digits after `0x` are.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Hexadecimal {
    /// There is no digit. The text reads as zero whatever sign stands before it, which is what the C library that Luau reads numbers with makes of it.
    NoDigit,
    /// The number the digits are, before its sign.
    Number(f64),
}

/// Whether C's `isspace` holds for `byte`.
const fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | 0x0b | 0x0c | b'\r')
}

/// `text` without the letters of `word` it begins with, in either case, or `None` when it does not begin with them.
fn after_word<'text>(text: &'text [u8], word: &[u8]) -> Option<&'text [u8]> {
    let (start, rest) = text.split_at_checked(word.len())?;
    start.eq_ignore_ascii_case(word).then_some(rest)
}

/// An infinity or a NaN written in letters, with what follows it.
fn read_named(text: &[u8]) -> Option<(f64, &[u8])> {
    if let Some(rest) = after_word(text, b"inf") {
        let rest = after_word(rest, b"inity").unwrap_or(rest);
        return Some((f64::INFINITY, rest));
    }
    let rest = after_word(text, b"nan")?;
    let payload = rest.strip_prefix(b"(").and_then(|inside| {
        let named = |byte: &u8| byte.is_ascii_alphanumeric() || *byte == b'_';
        let length = inside.iter().take_while(|byte| named(byte)).count();
        inside.get(length..)?.strip_prefix(b")")
    });
    Some((f64::NAN, payload.unwrap_or(rest)))
}

/// A decimal number with what follows it: digits with an optional point, and an exponent where digits follow its `e`.
fn read_decimal(text: &[u8]) -> Option<(f64, &[u8])> {
    let digits = |from: usize| {
        let rest = text.get(from..).unwrap_or_default();
        rest.iter().take_while(|byte| byte.is_ascii_digit()).count()
    };
    let whole = digits(0);
    let mut length = whole;
    let mut fraction = 0;
    if text.get(length) == Some(&b'.') {
        fraction = digits(length.saturating_add(1));
        length = length.saturating_add(1).saturating_add(fraction);
    }
    if whole == 0 && fraction == 0 {
        return None;
    }
    if matches!(text.get(length), Some(b'e' | b'E')) {
        let signed = matches!(text.get(length.saturating_add(1)), Some(b'+' | b'-'));
        let from = length.saturating_add(1).saturating_add(usize::from(signed));
        let exponent = digits(from);
        if exponent > 0 {
            length = from.saturating_add(exponent);
        }
    }
    let (number, rest) = text.split_at_checked(length)?;
    let number = core::str::from_utf8(number).ok()?.parse().ok()?;
    Some((number, rest))
}

/// A hexadecimal number after `0x`, with what follows it.
fn read_hexadecimal(text: &[u8]) -> Option<(Hexadecimal, &[u8])> {
    let digits = after_word(text, b"0x")?;
    let mut significand: u64 = 0;
    let mut power: i64 = 0;
    let mut past = Past::Zeros;
    let mut read = 0_usize;
    let mut point = None;
    let mut length = 0_usize;
    for byte in digits {
        let digit = match (*byte as char).to_digit(16) {
            Some(digit) => u64::from(digit),
            None if *byte == b'.' && point.is_none() => {
                point = Some(read);
                length = length.saturating_add(1);
                continue;
            }
            None => break,
        };
        length = length.saturating_add(1);
        read = read.saturating_add(1);
        if significand >> 60 == 0 {
            significand = (significand << 4) | digit;
        } else {
            if digit != 0 {
                past = Past::More;
            }
            power = power.saturating_add(4);
        }
    }
    if read == 0 {
        return Some((Hexadecimal::NoDigit, digits));
    }
    let after_point = read.saturating_sub(point.unwrap_or(read));
    let after_point = i64::try_from(after_point).unwrap_or(i64::MAX);
    power = power.saturating_sub(after_point.saturating_mul(4));
    let mut rest = digits.get(length..).unwrap_or_default();
    if let Some((exponent, after)) = read_binary_exponent(rest) {
        power = power.saturating_add(exponent);
        rest = after;
    }
    let number = binary_float(significand, power, past);
    Some((Hexadecimal::Number(number), rest))
}

/// The exponent of two after a `p`, with what follows it, or `None` when no digit follows the `p` and its sign.
fn read_binary_exponent(text: &[u8]) -> Option<(i64, &[u8])> {
    let (letter, rest) = text.split_first()?;
    if !letter.eq_ignore_ascii_case(&b'p') {
        return None;
    }
    let (negative, rest) = match rest.split_first() {
        Some((b'-', rest)) => (true, rest),
        Some((b'+', rest)) => (false, rest),
        _ => (false, rest),
    };
    let length = rest.iter().take_while(|byte| byte.is_ascii_digit()).count();
    let (digits, rest) = rest.split_at_checked(length).filter(|_| length > 0)?;
    let size = digits.iter().fold(0_i64, |size, digit| {
        size.saturating_mul(10)
            .saturating_add(i64::from(digit.saturating_sub(b'0')))
    });
    Some((
        if negative {
            size.saturating_neg()
        } else {
            size
        },
        rest,
    ))
}

/// What the digits past those a significand holds were.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Past {
    /// All zero, or none: the number is the significand times its power of two.
    Zeros,
    /// Not all zero: the number is a little above that product.
    More,
}

/// The 64-bit float nearest `significand` times two to the power `power`, and the even one of two as near, for a number whose digits past the significand were `past`.
fn binary_float(significand: u64, power: i64, past: Past) -> f64 {
    if significand == 0 {
        return 0.0;
    }
    let lead = significand.leading_zeros();
    let bits = significand << lead;
    let top = power.saturating_add(63).saturating_sub(i64::from(lead));
    if top > GREATEST_POWER {
        return f64::INFINITY;
    }
    let kept = SIGNIFICAND_BITS.saturating_sub(LEAST_NORMAL_POWER.saturating_sub(top).max(0));
    let Ok(kept) = u32::try_from(kept) else {
        return 0.0;
    };
    let half = 1_u64 << 63;
    let (held, dropped) = if kept == 0 {
        (0, bits)
    } else {
        (
            bits >> 64_u32.saturating_sub(kept),
            bits.checked_shl(kept).unwrap_or(0),
        )
    };
    let above_half = dropped > half || (dropped == half && past == Past::More);
    let up = above_half || (dropped == half && held & 1 == 1);
    let exponent = top.saturating_sub(LEAST_NORMAL_POWER).max(0).unsigned_abs();
    f64::from_bits(
        (exponent << 52)
            .wrapping_add(held)
            .wrapping_add(u64::from(up)),
    )
}

/// The whole number that `text` writes in `base`, which is from 2 to 36, or `None` when the text is no such number.
///
/// The digits past 9 are the letters of either case. Spaces may stand around the number, a sign before it, and in base 16 a `0x` too, and a zero byte ends the text. The number is one of 64 bits, as Luau reads it: one that is larger reads as the largest, and a minus sign takes it from 2^64.
///
/// ```
/// use spark_vm::num::read_whole_number;
///
/// assert_eq!(read_whole_number(b"ff", 16), Some(255.0));
/// assert_eq!(read_whole_number(b" 0xFF ", 16), Some(255.0));
/// assert_eq!(read_whole_number(b"zz", 36), Some(1295.0));
/// assert_eq!(read_whole_number(b"12", 2), None);
/// assert_eq!(read_whole_number(b"-1", 2), Some(18446744073709551615.0));
/// ```
#[must_use]
pub fn read_whole_number(text: &[u8], base: u32) -> Option<f64> {
    let text = text.split(|byte| *byte == 0).next().unwrap_or_default();
    let start = text.iter().position(|byte| !is_space(*byte))?;
    let end = text.iter().rposition(|byte| !is_space(*byte))?;
    let text = text.get(start..=end).unwrap_or_default();
    let (negative, text) = match text.split_first() {
        Some((b'-', rest)) => (true, rest),
        Some((b'+', rest)) => (false, rest),
        _ => (false, text),
    };
    if text.is_empty() {
        return None;
    }
    let digits = match text {
        [b'0', b'x' | b'X', rest @ ..] if base == 16 => rest,
        _ => text,
    };
    let mut number = Some(0_u64);
    for byte in digits {
        let digit = char::from(*byte).to_digit(36);
        let digit = digit.filter(|digit| *digit < base)?;
        number = number
            .and_then(|number| number.checked_mul(u64::from(base)))
            .and_then(|number| number.checked_add(u64::from(digit)));
    }
    let number = match (number, negative) {
        (Some(number), true) => number.wrapping_neg(),
        (Some(number), false) => number,
        (None, _) => u64::MAX,
    };
    Some(number as f64)
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{number_text, read_number};

    fn texts(numbers: &[f64]) -> Vec<alloc::string::String> {
        numbers.iter().map(|number| number_text(*number)).collect()
    }

    #[test]
    fn a_whole_number_is_written_without_a_point() {
        let numbers = [0.0, 1.0, -1.0, 255.0, 1e15, 9_007_199_254_740_992.0];

        assert_eq!(
            texts(&numbers),
            [
                "0",
                "1",
                "-1",
                "255",
                "1000000000000000",
                "9007199254740992"
            ]
        );
    }

    #[test]
    fn a_number_is_written_with_the_fewest_digits_that_read_back_as_it() {
        let numbers = [0.1, 1.0 / 3.0, 0.1 + 0.2, 123_456.789, 5e-324, f64::MAX];

        assert_eq!(
            texts(&numbers),
            [
                "0.1",
                "0.3333333333333333",
                "0.30000000000000004",
                "123456.789",
                "5e-324",
                "1.7976931348623157e+308"
            ]
        );
    }

    #[test]
    fn a_number_past_what_a_float_holds_exactly_is_written_with_zeros_after_its_digits() {
        let numbers = [
            9_223_372_036_854_775_808.0,
            18_446_744_073_709_551_616.0,
            1e20,
        ];

        assert_eq!(
            texts(&numbers),
            [
                "9223372036854776000",
                "18446744073709552000",
                "100000000000000000000"
            ]
        );
    }

    #[test]
    fn a_number_is_written_in_full_from_a_millionth_up_to_21_digits_and_with_an_exponent_past_them()
    {
        let small = [1e-5, 1e-6, 1.25e-6, 1e-7, 1.234e-7];
        let large = [1e20, 1e21, 1.5e21, 1e22, 1e100];

        assert_eq!(
            texts(&small),
            ["0.00001", "0.000001", "0.00000125", "1e-07", "1.234e-07"]
        );
        assert_eq!(
            texts(&large),
            [
                "100000000000000000000",
                "1e+21",
                "1.5e+21",
                "1e+22",
                "1e+100"
            ]
        );
    }

    #[test]
    fn negative_zero_keeps_its_sign_and_what_is_no_number_is_written_by_name() {
        let numbers = [-0.0, f64::INFINITY, f64::NEG_INFINITY, f64::NAN, -f64::NAN];

        assert_eq!(texts(&numbers), ["-0", "inf", "-inf", "nan", "nan"]);
    }

    #[test]
    fn a_number_half_way_between_two_shortest_decimals_takes_the_even_one() {
        let numbers = [9_007_199_254_740_985.0 / 4.0, 9_007_199_254_740_991.0 / 4.0];

        assert_eq!(
            texts(&numbers),
            ["2251799813685246.2", "2251799813685247.8"]
        );
    }

    #[test]
    fn a_text_is_read_as_a_decimal_a_hexadecimal_number_or_a_number_s_name() {
        let bits = |text: &[u8]| read_number(text).map(f64::to_bits);

        assert_eq!(bits(b"  12.5e1\t"), Some(125.0_f64.to_bits()));
        assert_eq!(bits(b"-.5"), Some((-0.5_f64).to_bits()));
        assert_eq!(bits(b"0x1F"), Some(31.0_f64.to_bits()));
        assert_eq!(bits(b"0x.8p1"), Some(1.0_f64.to_bits()));
        assert_eq!(bits(b"-0x0"), Some((-0.0_f64).to_bits()));
        assert_eq!(bits(b"0x"), Some(0.0_f64.to_bits()));
        assert_eq!(bits(b"-0x"), Some(0.0_f64.to_bits()));
        assert_eq!(bits(b"Infinity"), Some(f64::INFINITY.to_bits()));
        assert_eq!(bits(b"-inf"), Some(f64::NEG_INFINITY.to_bits()));
        assert!(read_number(b"NaN(payload)").is_some_and(f64::is_nan));
        assert_eq!(bits(b"7\0junk"), Some(7.0_f64.to_bits()));
    }

    #[test]
    fn a_text_that_is_no_number_or_holds_more_than_one_reads_as_none() {
        let texts: [&[u8]; 12] = [
            b"", b" ", b"-", b".", b"1e", b"1 2", b"1x", b"0x.", b"0xg", b"infi", b"nan(", b"\x001",
        ];

        for text in texts {
            assert_eq!(read_number(text), None, "{text:?}");
        }
    }

    #[test]
    fn digits_read_as_the_nearest_number_and_the_even_one_of_two_as_near() {
        let bits = |text: &[u8]| read_number(text).map(f64::to_bits);
        let two_to_the_53 = 9_007_199_254_740_992.0_f64;

        assert_eq!(bits(b"9007199254740993"), Some(two_to_the_53.to_bits()));
        assert_eq!(bits(b"0x20000000000001"), Some(two_to_the_53.to_bits()));
        assert_eq!(
            bits(b"0x20000000000003"),
            Some((two_to_the_53 + 4.0).to_bits())
        );
        assert_eq!(bits(b"0x1p-1074"), Some(1));
        assert_eq!(bits(b"0x1p-1075"), Some(0));
        assert_eq!(bits(b"0x1.8p-1075"), Some(1));
        assert_eq!(bits(b"0x1p1024"), Some(f64::INFINITY.to_bits()));
        assert_eq!(bits(b"1e309"), Some(f64::INFINITY.to_bits()));
    }

    #[test]
    fn every_text_reads_back_as_its_number() {
        let mut bits: u64 = 0x9e37_79b9_7f4a_7c15;
        for _ in 0..20_000 {
            bits ^= bits << 13;
            bits ^= bits >> 7;
            bits ^= bits << 17;
            let number = f64::from_bits(bits);
            if number.is_finite() {
                let text = number_text(number);
                assert_eq!(text.parse::<f64>().map(f64::to_bits), Ok(bits), "{text}");
            }
        }
    }
}
