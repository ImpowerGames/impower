// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The reading of a format follows str_format of VM/src/lstrlib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! `string.format`: the text of values, each laid out as one directive of a format says.
//!
//! A [`Directive`] is what stands after a `%`: its flags, its width, its precision and the letter that says what the value is written as. Luau hands each directive to the C library, whose standard says how the text comes out, and the functions here write that text themselves, so it is the same on every machine. A number is rounded from its exact value, to the even digit where two are as near.

use alloc::format;
use alloc::string::{String, ToString};

use spark_vm::heap::Buffer;
use spark_vm::native::{NativeContext, NativeFault};
use spark_vm::value::Value;

use super::pattern::ESCAPE;
use super::{give, raised, take_string};
use crate::arguments;

/// The most flags a directive has, which is one of each kind.
const MOST_FLAGS: usize = 5;

/// How many digits a width or a precision has at most.
const MOST_DIGITS: usize = 2;

/// The length from which `%s` writes a string without a precision as it is, whatever the width.
const LONG: usize = 100;

/// How many digits a directive writes after the point where it says no precision.
const DEFAULT_PRECISION: usize = 6;

/// `string.format(format, ...)` returns the format with each directive in it as the text of the next argument.
///
/// `%d` and `%i` write a whole number, `%u`, `%o`, `%x` and `%X` one of 64 bits without a sign, in base 10, 8 or 16, `%c` the byte of a number, `%e`, `%f` and `%g` a number with an exponent, without one, or the shorter of the two, `%q` a string as a script writes it, `%s` a string or a number, `%*` any value as `tostring` writes it, and `%%` a `%`.
pub(super) fn format(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut writing = Writing::default();
    take_string(context, TEMPLATE)?;
    while let Some(argument) = writing.next(context)? {
        let text = context.text(context.value(argument))?;
        writing.add_text(context, text)?;
    }
    give(context, writing.written.bytes())
}

/// The place of the format among the arguments.
const TEMPLATE: usize = 0;

/// A walk through a format, which stays in the slot of its argument.
///
/// The text of a value can run script, whose own call of `string.format` is one more walk above this one, on the machine's own stack. So [`format`] alone waits for it, and everything else a walk does is done and off that stack.
#[derive(Debug, Default)]
struct Writing {
    /// The text of the format's bytes before `at`.
    written: Buffer,
    /// How many bytes of the format the walk has passed.
    at: usize,
    /// The place of the last argument that was written.
    argument: usize,
}

impl Writing {
    /// Writes the format up to its next `%*`, and gives the place of the argument it stands for, or `None` at the end of the format.
    fn next(&mut self, context: &mut NativeContext<'_>) -> Result<Option<usize>, NativeFault> {
        loop {
            let template = context.bytes(context.value(TEMPLATE)).unwrap_or_default();
            let rest = template.get(self.at..).unwrap_or_default();
            let plain = rest.iter().position(|byte| *byte == ESCAPE);
            let end = plain.unwrap_or(rest.len());
            self.written.add(rest.get(..end).unwrap_or_default())?;
            self.at = self.at.saturating_add(end).saturating_add(1);
            if plain.is_none() {
                return Ok(None);
            }
            let rest = template.get(self.at..).unwrap_or_default();
            if rest.starts_with(&[ESCAPE]) {
                self.written.add(&[ESCAPE])?;
                self.at = self.at.saturating_add(1);
                continue;
            }
            self.argument = self.argument.saturating_add(1);
            if self.argument >= context.arguments() {
                let place = self.argument.saturating_add(1);
                return Err(context.error(format_args!("missing argument #{place}")));
            }
            if rest.starts_with(b"*") {
                self.at = self.at.saturating_add(1);
                return Ok(Some(self.argument));
            }
            let (directive, length) = Directive::read(rest)?;
            self.at = self.at.saturating_add(length);
            directive.write(context, self.argument, &mut self.written)?;
        }
    }

    /// Adds the string `text`.
    fn add_text(&mut self, context: &NativeContext<'_>, text: Value) -> Result<(), NativeFault> {
        Ok(self.written.add(context.bytes(text).unwrap_or_default())?)
    }
}

/// How one value is written: what stands between a `%` and the letter that ends it, and the letter.
#[derive(Clone, Copy, Debug, Default)]
struct Directive {
    /// `-`: the text stands at the left of its width.
    left: bool,
    /// `+`: a number above zero has a sign.
    plus: bool,
    /// A space: a number above zero has a space where its sign would be.
    space: bool,
    /// `#`: the other form of the letter, which has a base before it, or a point and every digit.
    other_form: bool,
    /// `0`: zeros fill the width between a number's sign and its digits.
    zeros: bool,
    /// How many bytes the text has at least.
    width: usize,
    /// How many digits or bytes the letter is asked for.
    precision: Option<usize>,
    /// The letter.
    letter: u8,
}

/// The number that up to two digits at the start of `text` write, and what stands after them. No digit is 0.
fn read_digits(text: &[u8]) -> (usize, &[u8]) {
    let is_digit = |byte: &&u8| byte.is_ascii_digit();
    let digits = text.iter().take(MOST_DIGITS).take_while(is_digit).count();
    let (digits, rest) = text.split_at_checked(digits).unwrap_or((&[], text));
    let number = digits.iter().fold(0, |number: usize, digit| {
        let digit = usize::from(digit.saturating_sub(b'0'));
        number.saturating_mul(10).saturating_add(digit)
    });
    (number, rest)
}

impl Directive {
    /// The directive at the start of `text`, which stands after its `%`, and how many bytes it takes with its letter. A format that ends first has a zero byte for the letter.
    ///
    /// # Errors
    ///
    /// Luau's error for more flags than there are, and for a width or a precision of more than two digits.
    fn read(text: &[u8]) -> Result<(Self, usize), NativeFault> {
        let flags = text.iter().take_while(|byte| b"-+ #0".contains(byte));
        let flags = flags.count();
        let (flags, rest) = text.split_at_checked(flags).unwrap_or((&[], text));
        if flags.len() > MOST_FLAGS {
            return Err(raised("invalid format (repeated flags)"));
        }
        let (width, mut rest) = read_digits(rest);
        let mut precision = None;
        if let Some(after) = rest.strip_prefix(b".") {
            let (digits, after) = read_digits(after);
            precision = Some(digits);
            rest = after;
        }
        if rest.first().is_some_and(u8::is_ascii_digit) {
            return Err(raised("invalid format (width or precision too long)"));
        }
        let directive = Self {
            left: flags.contains(&b'-'),
            plus: flags.contains(&b'+'),
            space: flags.contains(&b' '),
            other_form: flags.contains(&b'#'),
            zeros: flags.contains(&b'0'),
            width,
            precision,
            letter: rest.first().copied().unwrap_or(0),
        };
        let length = text.len().saturating_sub(rest.len()).saturating_add(1);
        Ok((directive, length))
    }

    /// Adds the argument at `index` to `written` as the directive says.
    fn write(
        self,
        context: &mut NativeContext<'_>,
        index: usize,
        written: &mut Buffer,
    ) -> Result<(), NativeFault> {
        match self.letter {
            b'c' => {
                let byte = arguments::number(context, index)? as i32 as u8;
                self.pad(&[byte], written)
            }
            b'd' | b'i' => {
                let number = arguments::number(context, index)? as i64;
                let digits = self.digits(number.unsigned_abs().to_string());
                self.lay_out(self.sign(number < 0), &digits, self.precision, written)
            }
            b'o' | b'u' | b'x' | b'X' => {
                let number = without_sign(arguments::number(context, index)?);
                self.write_without_sign(number, written)
            }
            b'e' | b'E' | b'f' | b'g' | b'G' => {
                let number = arguments::number(context, index)?;
                self.write_float(number, written)
            }
            b'q' => add_quoted(&arguments::string(context, index)?, written),
            b's' => self.write_string(context, index, written),
            b'*' => Err(raised("'%*' does not take a form")),
            0 => Err(raised("invalid option '%")),
            letter => {
                let message = [b"invalid option '%", &[letter][..], b"' to 'format'"];
                Err(raised(message.concat()))
            }
        }
    }

    /// Adds `text` with spaces around it up to the width.
    fn pad(self, text: &[u8], written: &mut Buffer) -> Result<(), NativeFault> {
        let spaces = self.width.saturating_sub(text.len());
        if self.left {
            written.add(text)?;
            Ok(written.add_times(b" ", spaces)?)
        } else {
            written.add_times(b" ", spaces)?;
            Ok(written.add(text)?)
        }
    }

    /// Adds a number's sign or base and its digits up to the width. Zeros fill the width where the flag asks for them and `exact`, a number of digits the directive gives, does not say otherwise.
    fn lay_out(
        self,
        before: &str,
        digits: &str,
        exact: Option<usize>,
        written: &mut Buffer,
    ) -> Result<(), NativeFault> {
        if self.zeros && !self.left && exact.is_none() {
            let length = before.len().saturating_add(digits.len());
            written.add(before.as_bytes())?;
            written.add_times(b"0", self.width.saturating_sub(length))?;
            Ok(written.add(digits.as_bytes())?)
        } else {
            self.pad([before, digits].concat().as_bytes(), written)
        }
    }

    /// What stands before a number: `-` for one below zero, and otherwise what the flags ask for.
    const fn sign(self, is_negative: bool) -> &'static str {
        if is_negative {
            "-"
        } else if self.plus {
            "+"
        } else if self.space {
            " "
        } else {
            ""
        }
    }

    /// The digits of a whole number, with zeros before them up to the precision. A 0 has no digit at a precision of 0.
    fn digits(self, digits: String) -> String {
        match self.precision {
            Some(0) if digits == "0" => String::new(),
            Some(precision) => format!("{digits:0>precision$}"),
            None => digits,
        }
    }

    /// Adds a whole number that has no sign, in the base the letter says.
    fn write_without_sign(self, number: u64, written: &mut Buffer) -> Result<(), NativeFault> {
        let mut digits = self.digits(match self.letter {
            b'o' => format!("{number:o}"),
            b'x' => format!("{number:x}"),
            b'X' => format!("{number:X}"),
            _ => number.to_string(),
        });
        let before = match self.letter {
            b'x' if self.other_form && number != 0 => "0x",
            b'X' if self.other_form && number != 0 => "0X",
            _ => "",
        };
        if self.letter == b'o' && self.other_form && !digits.starts_with('0') {
            digits.insert(0, '0');
        }
        self.lay_out(before, &digits, self.precision, written)
    }

    /// Adds a number with a point or an exponent.
    fn write_float(self, number: f64, written: &mut Buffer) -> Result<(), NativeFault> {
        let is_negative = number.is_sign_negative() && !number.is_nan();
        let sign = self.sign(is_negative);
        let precision = self.precision.unwrap_or(DEFAULT_PRECISION);
        let size = number.abs();
        let mut digits = if size.is_nan() {
            "nan".to_string()
        } else if size.is_infinite() {
            "inf".to_string()
        } else {
            match self.letter {
                b'e' | b'E' => self.with_exponent(size, precision),
                b'f' => self.pointed(format!("{size:.precision$}")),
                _ => self.shorter(size, precision.max(1)),
            }
        };
        if self.letter.is_ascii_uppercase() {
            digits.make_ascii_uppercase();
        }
        if size.is_finite() {
            self.lay_out(sign, &digits, None, written)
        } else {
            self.pad([sign, &digits].concat().as_bytes(), written)
        }
    }

    /// `digits` with a point at their end where they have none and the other form asks for one.
    fn pointed(self, mut digits: String) -> String {
        if self.other_form && !digits.contains('.') {
            digits.push('.');
        }
        digits
    }

    /// `size` as one digit, `precision` more after a point, and an exponent of at least two digits.
    fn with_exponent(self, size: f64, precision: usize) -> String {
        let (digits, exponent) = scientific(size, precision);
        with_exponent(self.pointed(digits), exponent)
    }

    /// `size` in `precision` digits, with an exponent where it is below 0.0001 or has more digits before its point than that, and without the zeros at the end of its digits, which the other form keeps.
    fn shorter(self, size: f64, precision: usize) -> String {
        let after = precision.saturating_sub(1);
        let (digits, exponent) = scientific(size, after);
        let whole = usize::try_from(exponent).unwrap_or(0);
        let is_plain = exponent >= -4 && whole < precision;
        let digits = if is_plain {
            let below = usize::try_from(exponent.saturating_neg()).unwrap_or(0);
            let after = after.saturating_sub(whole).saturating_add(below);
            format!("{size:.after$}")
        } else {
            digits
        };
        let digits = if self.other_form {
            self.pointed(digits)
        } else if digits.contains('.') {
            digits.trim_end_matches('0').trim_end_matches('.').into()
        } else {
            digits
        };
        if is_plain {
            digits
        } else {
            with_exponent(digits, exponent)
        }
    }

    /// `%s`: adds a string or the text of a number, or the text that story text shows. A precision cuts it, and a width fills it. Where there is either, the text ends at its first zero byte, as the C library reads it, except that a long one without a precision is written as it is.
    fn write_string(
        self,
        context: &mut NativeContext<'_>,
        index: usize,
        written: &mut Buffer,
    ) -> Result<(), NativeFault> {
        let given = context.value(index);
        let shown = if matches!(given, Value::Text(_)) {
            context.text(given)?
        } else {
            given
        };
        let text = if matches!(shown, Value::String(_)) {
            context.string_bytes(shown).unwrap_or_default()
        } else {
            arguments::string(context, index)?
        };
        let is_formed = self.width > 0 || self.precision.is_some() || self.has_flags();
        if !is_formed || (self.precision.is_none() && text.len() >= LONG) {
            return Ok(written.add(&text)?);
        }
        let ended = text.split(|byte| *byte == 0).next().unwrap_or_default();
        let length = self.precision.unwrap_or(ended.len()).min(ended.len());
        self.pad(ended.get(..length).unwrap_or_default(), written)
    }

    /// Whether any flag was given.
    const fn has_flags(self) -> bool {
        self.left || self.plus || self.space || self.other_form || self.zeros
    }
}

/// The whole part of `number` as a number of 64 bits without a sign, where one below zero is 2^64 less its size.
const fn without_sign(number: f64) -> u64 {
    if number < 0.0 {
        (number as i64).cast_unsigned()
    } else {
        number as u64
    }
}

/// `size` as the digits of a number from 1 up to 10, with `after` of them after the point, and the exponent of ten that goes with them.
fn scientific(size: f64, after: usize) -> (String, i32) {
    let written = format!("{size:.after$e}");
    let (digits, exponent) = written.split_once('e').unwrap_or((&written, "0"));
    (digits.into(), exponent.parse().unwrap_or(0))
}

/// `digits` with `exponent` after them, with its sign and at least two digits.
fn with_exponent(digits: String, exponent: i32) -> String {
    let sign = if exponent < 0 { '-' } else { '+' };
    let exponent = exponent.unsigned_abs();
    format!("{digits}e{sign}{exponent:02}")
}

/// `%q`: adds `text` between quotation marks, with what would end it or its line escaped, so that a script that holds the result reads the string back.
fn add_quoted(text: &[u8], written: &mut Buffer) -> Result<(), NativeFault> {
    written.add(b"\"")?;
    for byte in text {
        match byte {
            b'"' | b'\\' | b'\n' => written.add(&[b'\\', *byte])?,
            b'\r' => written.add(br"\r")?,
            0 => written.add(br"\000")?,
            _ => written.add(&[*byte])?,
        }
    }
    Ok(written.add(b"\"")?)
}
