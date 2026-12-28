//! The JSON texts that a program writes its tags and directives as.
//!
//! [`read`] takes a text only where it is the one JavaScript's `JSON.stringify` writes of the value it reads as, so a value has one text and two texts that differ are two values. That leaves no space between tokens, one spelling of each number and of each character of a string, and one order of an object's keys, which [`Builder`] holds. The reader keeps the arrays and objects it is inside on a list of its own and makes no call for a level of them.

use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use crate::data::{Builder, Data};

/// The largest power of ten at which a number is written without an exponent.
const PLAIN_DIGITS: i32 = 21;

/// The most zeros a number below 1 is written with after its point.
const LEADING_ZEROS: i32 = 6;

/// The value that `text` writes, or `None` where `text` is not what `JSON.stringify` writes of any value.
pub(crate) fn read(text: &[u8]) -> Option<Data> {
    let mut scan = Scan { rest: text };
    let mut built = Builder::default();
    let mut open: Vec<Holder> = Vec::new();
    loop {
        if let Some(opened) = value(&mut scan, &mut built)? {
            if scan.take(opened.end()) {
                built.close();
            } else {
                opened.next(&mut scan, &mut built)?;
                open.push(opened);
                continue;
            }
        }
        while let Some(holder) = open.last() {
            if scan.take(b',') {
                holder.next(&mut scan, &mut built)?;
                break;
            }
            scan.take(holder.end()).then_some(())?;
            built.close();
            open.pop();
        }
        if open.is_empty() {
            return scan.rest.is_empty().then(|| built.finish());
        }
    }
}

/// What the reader is inside.
#[derive(Clone, Copy, Debug)]
enum Holder {
    Array,
    Object,
}

impl Holder {
    /// The byte that ends it.
    const fn end(self) -> u8 {
        match self {
            Self::Array => b']',
            Self::Object => b'}',
        }
    }

    /// Reads what stands before its next value: the value's key, in an object.
    fn next(self, scan: &mut Scan<'_>, built: &mut Builder) -> Option<()> {
        match self {
            Self::Array => Some(()),
            Self::Object => {
                let key = scan.string()?;
                built.key(&key).ok()?;
                scan.take(b':').then_some(())
            }
        }
    }
}

/// Reads a scalar, or the start of an array or an object, which it gives.
fn value(scan: &mut Scan<'_>, built: &mut Builder) -> Option<Option<Holder>> {
    let opened = match scan.rest.first()? {
        b'[' => {
            scan.take(b'[');
            built.open_list();
            Some(Holder::Array)
        }
        b'{' => {
            scan.take(b'{');
            built.open_map();
            Some(Holder::Object)
        }
        b'"' => {
            built.text(&scan.string()?);
            None
        }
        b'n' => {
            scan.word(b"null")?;
            built.nil();
            None
        }
        b't' => {
            scan.word(b"true")?;
            built.bool(true);
            None
        }
        b'f' => {
            scan.word(b"false")?;
            built.bool(false);
            None
        }
        _ => {
            built.number(scan.number()?);
            None
        }
    };
    Some(opened)
}

/// The part of a text that is not read yet.
struct Scan<'text> {
    rest: &'text [u8],
}

impl Scan<'_> {
    /// Takes `byte` when it comes next.
    fn take(&mut self, byte: u8) -> bool {
        match self.rest.split_first() {
            Some((first, rest)) if *first == byte => {
                self.rest = rest;
                true
            }
            _ => false,
        }
    }

    fn byte(&mut self) -> Option<u8> {
        let (first, rest) = self.rest.split_first()?;
        self.rest = rest;
        Some(*first)
    }

    fn word(&mut self, word: &[u8]) -> Option<()> {
        self.rest = self.rest.strip_prefix(word)?;
        Some(())
    }

    /// Takes a number, which is written as JavaScript writes it.
    fn number(&mut self) -> Option<f64> {
        let part = |byte: &u8| byte.is_ascii_digit() || b"+-.e".contains(byte);
        let len = self.rest.iter().take_while(|byte| part(byte)).count();
        let (written, rest) = self.rest.split_at_checked(len)?;
        let written = core::str::from_utf8(written).ok()?;
        let number: f64 = written.parse().ok()?;
        self.rest = rest;
        (number.is_finite() && number_text(number) == written).then_some(number)
    }

    /// Takes a string, each of whose characters is written as itself unless JSON has to escape it.
    fn string(&mut self) -> Option<Vec<u8>> {
        self.take(b'"').then_some(())?;
        let mut text = Vec::new();
        let mut after_high = false;
        loop {
            let mut escaped_high = false;
            match self.byte()? {
                b'"' => return Some(text),
                b'\\' => match self.escape()? {
                    Escaped::Byte(byte) => text.push(byte),
                    Escaped::Surrogate(point) => {
                        let is_low = point >= 0xdc00;
                        if is_low && after_high {
                            return None;
                        }
                        escaped_high = !is_low;
                        let [high, low] = point.to_be_bytes();
                        text.push(0xe0 | high >> 4);
                        text.push(0x80 | (high & 0x0f) << 2 | low >> 6);
                        text.push(0x80 | low & 0x3f);
                    }
                },
                0x00..=0x1f => return None,
                0xed if matches!(self.rest.first(), Some(0xa0..=0xbf)) => return None,
                byte => text.push(byte),
            }
            after_high = escaped_high;
        }
    }

    /// Takes what follows a backslash.
    fn escape(&mut self) -> Option<Escaped> {
        Some(Escaped::Byte(match self.byte()? {
            b'"' => b'"',
            b'\\' => b'\\',
            b'b' => 0x08,
            b't' => b'\t',
            b'n' => b'\n',
            b'f' => 0x0c,
            b'r' => b'\r',
            b'u' => return self.unit(),
            _ => return None,
        }))
    }

    /// Takes the four digits of an escaped unit: a control character with no escape of its own, or a lone surrogate.
    fn unit(&mut self) -> Option<Escaped> {
        let (digits, rest) = self.rest.split_at_checked(4)?;
        self.rest = rest;
        let mut unit: u16 = 0;
        for digit in digits {
            let digit = match digit {
                b'0'..=b'9' => digit.checked_sub(b'0')?,
                b'a'..=b'f' => digit.checked_sub(b'a')?.checked_add(10)?,
                _ => return None,
            };
            unit = unit << 4 | u16::from(digit);
        }
        match unit {
            0x08 | 0x09 | 0x0a | 0x0c | 0x0d => None,
            0x00..=0x1f => u8::try_from(unit).ok().map(Escaped::Byte),
            0xd800..=0xdfff => Some(Escaped::Surrogate(unit)),
            _ => None,
        }
    }
}

/// What an escape writes.
enum Escaped {
    Byte(u8),
    Surrogate(u16),
}

/// The text JavaScript gives a finite number: the fewest digits that read as it, with an exponent where the point would stand far from them.
fn number_text(number: f64) -> String {
    if number == 0.0 {
        return String::from("0");
    }
    let scientific = format!("{:e}", number.abs());
    let sign = if number < 0.0 { "-" } else { "" };
    let (digits, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
    let digits: String = digits.chars().filter(char::is_ascii_digit).collect();
    let count = i32::try_from(digits.len()).unwrap_or(i32::MAX);
    let point = exponent.parse::<i32>().unwrap_or(0).saturating_add(1);
    let zeros = |count: i32| "0".repeat(usize::try_from(count).unwrap_or(0));
    if point > 0 && point <= PLAIN_DIGITS {
        if count <= point {
            return format!("{sign}{digits}{}", zeros(point.saturating_sub(count)));
        }
        let (whole, fraction) = usize::try_from(point)
            .ok()
            .and_then(|point| digits.split_at_checked(point))
            .unwrap_or((&digits, ""));
        return format!("{sign}{whole}.{fraction}");
    }
    if point <= 0 && point > LEADING_ZEROS.saturating_neg() {
        return format!("{sign}0.{}{digits}", zeros(point.saturating_neg()));
    }
    let (first, rest) = digits.split_at_checked(1).unwrap_or((&digits, ""));
    let dot = if rest.is_empty() { "" } else { "." };
    let exponent = point.saturating_sub(1);
    format!("{sign}{first}{dot}{rest}e{exponent:+}")
}

#[cfg(test)]
mod tests {
    use super::{number_text, read};
    use crate::data::Datum;

    #[test]
    fn a_number_is_written_as_javascript_writes_it() {
        for (number, text) in [
            (0.0, "0"),
            (-0.0, "0"),
            (12.0, "12"),
            (-0.5, "-0.5"),
            (100.0, "100"),
            (123.456, "123.456"),
            (1e21, "1e+21"),
            (123_456_789_012_345_680_000.0, "123456789012345680000"),
            (0.000_001, "0.000001"),
            (0.000_000_1, "1e-7"),
            (1.5e-9, "1.5e-9"),
            (1.797_693_134_862_315_7e308, "1.7976931348623157e+308"),
            (5e-324, "5e-324"),
        ] {
            assert_eq!(number_text(number), text);
        }
    }

    #[test]
    fn the_text_of_a_value_reads_as_the_value() {
        let data =
            read(br#"{"1":[],"a":[1,-2.5,true,false,null,{}],"b":"x\n\"\\\u0001"}"#).unwrap();

        let Datum::Map(entries) = data.get() else {
            panic!("an object")
        };
        assert_eq!(entries.count(), 3);
        assert!(matches!(
            entries.get(b"b"),
            Some(Datum::Text(b"x\n\"\\\x01"))
        ));
    }

    #[test]
    fn a_lone_surrogate_is_escaped_and_a_pair_is_not() {
        let lone = read(br#""\ud83d""#).unwrap();
        assert!(matches!(lone.get(), Datum::Text(b"\xed\xa0\xbd")));
        assert!(read(br#""\ude00\ud83d""#).is_some());
        assert!(read("\"\u{1f600}\"".as_bytes()).is_some());

        assert!(read(br#""\ud83d\ude00""#).is_none());
        assert!(read(b"\"\xed\xa0\xbd\"").is_none());
    }

    #[test]
    fn a_text_that_is_not_the_one_a_value_is_written_as_is_refused() {
        for text in [
            &b""[..],
            b" 1",
            b"1 ",
            b"01",
            b"1.0",
            b"1e3",
            b"-0",
            b"+1",
            b".5",
            b"1e999",
            b"nul",
            b"[1,]",
            b"[1 ,2]",
            b"[,1]",
            b"[1",
            b"[1}",
            b"1]",
            b"{\"a\"}",
            b"{\"a\":}",
            b"{a:1}",
            b"{\"a\":1,\"a\":2}",
            b"{\"a\":1,\"1\":2}",
            b"\"a",
            b"\"\n\"",
            b"\"\\/\"",
            b"\"\\u0041\"",
            b"\"\\u000a\"",
            b"\"\\u001F\"",
            b"\"\\u00\"",
        ] {
            assert!(read(text).is_none(), "{}", text.escape_ascii());
        }
    }

    #[test]
    fn arrays_nested_a_hundred_thousand_deep_are_read() {
        let mut text = alloc::vec![b'['; 100_000];
        text.extend(alloc::vec![b']'; 100_000]);

        assert!(read(&text).is_some());
    }
}
