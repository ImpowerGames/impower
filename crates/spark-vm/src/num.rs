// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The conversion of a number to its shortest decimal and the two tables it reads follow VM/src/lnumprint.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's number text: how a number is written.
//!
//! [`number_text`] writes a number as Luau's `tostring` writes it, on every machine alike: the shortest decimal that reads back as the same number, with the digit nearest the number where two are as short, in the layout Luau gives it. It is the one place a number becomes text, so a table key copied out, a number joined to a string and a number shown in a line are all written the same way.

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

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::number_text;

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
