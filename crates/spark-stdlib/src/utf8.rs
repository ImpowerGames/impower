// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions follow VM/src/lutf8lib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's `utf8` library, which reads and writes the characters of a string of bytes.
//!
//! A place in a string is that of a byte, counted from 1, or from the end where it is negative, as in the `string` library. A character is its number in Unicode, and bytes that are no character in UTF-8 are an error or, for `utf8.len`, the place it stops at. The two names Luau's own library does not have, `utf8.nfcnormalize` and `utf8.nfdnormalize`, bring a string to one of Unicode's two canonical forms, and leave the bytes that are no character as they are.

use alloc::vec::Vec;

use spark_vm::heap::{Buffer, NoMemory};
use spark_vm::native::{Builtin, Library, LibraryConstant, NativeContext, NativeFault};
use spark_vm::value::Value;
use unicode_normalization::UnicodeNormalization;

use crate::arguments;
use crate::base::MOST_SLOTS;

/// The step of a walk through the characters of a string, which `utf8.codes` hands out.
const CODES_STEP: &str = "__codes_step";

/// The pattern that matches the bytes of one character, in a string that is UTF-8.
const CHARACTER_PATTERN: &[u8] = b"[\0-\x7F\xC2-\xF4][\x80-\xBF]*";

/// Holds each function and constant of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define_constant(
        "utf8.charpattern",
        LibraryConstant::String(CHARACTER_PATTERN),
    );
    library.define(CODES_STEP, Builtin::new(codes_step));
    library.define("utf8.char", Builtin::new(char));
    library.define("utf8.codepoint", Builtin::new(codepoint));
    library.define("utf8.codes", Builtin::new(codes));
    library.define("utf8.len", Builtin::new(len));
    library.define("utf8.nfcnormalize", Builtin::new(nfcnormalize));
    library.define("utf8.nfdnormalize", Builtin::new(nfdnormalize));
    library.define("utf8.offset", Builtin::new(offset));
}

/// The place that a script writes as `position` in a string of `length` bytes, counted from 1. One before the first byte is 0.
fn placed(position: i32, length: usize) -> i64 {
    let position = i64::from(position);
    let length = i64::try_from(length).unwrap_or(i64::MAX);
    if position >= 0 {
        position
    } else {
        length.saturating_add(position).saturating_add(1).max(0)
    }
}

/// A whole number that stands for a place in a string, or for how many of its characters there are.
fn whole(place: usize) -> Value {
    Value::Number(place as f64)
}

/// Whether the byte at `at`, counted from 0, goes on with a character that began before it. The end of the string does not.
fn goes_on(bytes: &[u8], at: usize) -> bool {
    bytes.get(at).is_some_and(|byte| byte & 0xC0 == 0x80)
}

/// The character that begins at `at`, counted from 0, and where the one after it begins, or `None` where the bytes there are no character in UTF-8.
fn character(bytes: &[u8], at: usize) -> Option<(char, usize)> {
    let first = *bytes.get(at)?;
    let length = match first {
        0..=0x7F => 1,
        0xC2..=0xDF => 2,
        0xE0..=0xEF => 3,
        0xF0..=0xF4 => 4,
        _ => return None,
    };
    let after = at.checked_add(length)?;
    let written = core::str::from_utf8(bytes.get(at..after)?).ok()?;
    Some((written.chars().next()?, after))
}

/// `utf8.char(...)` returns the string of the characters that the arguments are the numbers of. The numbers from 55,296 to 57,343 are no characters, and are written as the three bytes that Luau writes for them.
fn char(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut written = Buffer::default();
    for index in 0..context.arguments() {
        let code = arguments::integer(context, index)?;
        let code = u32::try_from(code).ok().filter(|code| *code <= 0x10_FFFF);
        let code = code.ok_or_else(|| arguments::refused(context, index, "value out of range"))?;
        match char::from_u32(code) {
            Some(character) => {
                written.add(character.encode_utf8(&mut [0; 4]).as_bytes())?;
            }
            None => written.add(&[
                0xED,
                0x80 | (code >> 6 & 0x3F) as u8,
                0x80 | (code & 0x3F) as u8,
            ])?,
        }
    }
    let written = context.string(written.bytes())?;
    context.push(written);
    Ok(1)
}

/// `utf8.codepoint(s, first, last)` returns the number of each character that begins from the place `first`, or 1, to the place `last`, or `first`. Bytes there that are no character raise an error.
fn codepoint(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let text = arguments::string(context, 0)?;
    let first = placed(arguments::integer_or(context, 1, 1)?, text.len());
    let otherwise = i32::try_from(first).unwrap_or(i32::MAX);
    let last = placed(arguments::integer_or(context, 2, otherwise)?, text.len());
    let start = usize::try_from(first).ok();
    let start = start.and_then(|first| first.checked_sub(1));
    let start = start.ok_or_else(|| arguments::refused(context, 1, "out of range"))?;
    let end = usize::try_from(last).unwrap_or(0);
    if end > text.len() {
        return Err(arguments::refused(context, 2, "out of range"));
    }
    let bytes = end.saturating_sub(start);
    if context.slots().saturating_add(bytes) > MOST_SLOTS {
        return Err(context.error("stack overflow (string slice too long)"));
    }
    let mut codes = Vec::new();
    let mut at = start;
    while at < end {
        let (character, after) =
            character(&text, at).ok_or_else(|| context.error("invalid UTF-8 code"))?;
        codes.push(Value::Number(f64::from(u32::from(character))));
        at = after;
    }
    for code in &codes {
        context.push(*code);
    }
    Ok(codes.len())
}

/// `utf8.len(s, first, last)` returns how many characters begin from the place `first`, or 1, to the place `last`, or the end, or nil and the place of the first byte that begins no character.
fn len(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let text = arguments::string(context, 0)?;
    let first = placed(arguments::integer_or(context, 1, 1)?, text.len());
    let last = placed(arguments::integer_or(context, 2, -1)?, text.len());
    let start = usize::try_from(first).ok();
    let start = start.and_then(|first| first.checked_sub(1));
    let start = start.filter(|start| *start <= text.len());
    let start =
        start.ok_or_else(|| arguments::refused(context, 1, "initial position out of string"))?;
    let end = usize::try_from(last).unwrap_or(0);
    if end > text.len() {
        return Err(arguments::refused(
            context,
            2,
            "final position out of string",
        ));
    }
    let mut at = start;
    let mut count: usize = 0;
    while at < end {
        let Some((_, after)) = character(&text, at) else {
            let stopped = whole(at.saturating_add(1));
            context.push(Value::Nil);
            context.push(stopped);
            return Ok(2);
        };
        at = after;
        count = count.saturating_add(1);
    }
    context.push(whole(count));
    Ok(1)
}

/// `utf8.offset(s, n, from)` returns the place where the character `n` begins, counted from the one that begins at the place `from`: the start of the string, or its end where `n` is negative. For 0 it is the place where the character that the byte at `from` belongs to begins. It returns nil where the string has no such character.
fn offset(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let text = arguments::string(context, 0)?;
    let count = arguments::integer(context, 1)?;
    let end = i32::try_from(text.len())
        .unwrap_or(i32::MAX)
        .saturating_add(1);
    let otherwise = if count >= 0 { 1 } else { end };
    let from = placed(arguments::integer_or(context, 2, otherwise)?, text.len());
    let from = usize::try_from(from).ok();
    let from = from.and_then(|from| from.checked_sub(1));
    let from = from.filter(|from| *from <= text.len());
    let from = from.ok_or_else(|| arguments::refused(context, 2, "position out of range"))?;
    let begins = |at: usize| (0..=at).rev().find(|at| !goes_on(&text, *at)).unwrap_or(0);
    let mut at = from;
    let mut left = count;
    if count == 0 {
        at = begins(from);
    } else if goes_on(&text, from) {
        return Err(context.error("initial position is a continuation byte"));
    } else if count < 0 {
        while left < 0
            && let Some(before) = at.checked_sub(1)
        {
            at = begins(before);
            left = left.saturating_add(1);
        }
    } else {
        left = left.saturating_sub(1);
        while left > 0 && at < text.len() {
            at = at.saturating_add(1);
            while goes_on(&text, at) {
                at = at.saturating_add(1);
            }
            left = left.saturating_sub(1);
        }
    }
    let place = if left == 0 {
        whole(at.saturating_add(1))
    } else {
        Value::Nil
    };
    context.push(place);
    Ok(1)
}

/// `utf8.codes(s)` returns what a `for` loop needs to go through the characters of the string, each as its place and its number: the step of the walk, the string, and 0 to begin from.
fn codes(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let text = Buffer::of(&arguments::string(context, 0)?)?;
    let text = context.string(text.bytes())?;
    let step = context.function(CODES_STEP);
    context.push(step.unwrap_or(Value::Nil));
    context.push(text);
    context.push(Value::Number(0.0));
    Ok(3)
}

/// The step of the walk that `utf8.codes` hands out: returns the place and the number of the character after the one at its second argument, or nothing where none is left. A second argument that is no number is the place before the first. Bytes that are no character raise an error.
fn codes_step(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let text = arguments::string(context, 0)?;
    let before = context.number(context.value(1)).unwrap_or(0.0);
    let mut at = usize::try_from(before as i32).unwrap_or(0);
    while at > 0 && goes_on(&text, at) {
        at = at.saturating_add(1);
    }
    if at >= text.len() {
        return Ok(0);
    }
    let found = character(&text, at).filter(|(_, after)| !goes_on(&text, *after));
    let (character, _) = found.ok_or_else(|| context.error("invalid UTF-8 code"))?;
    context.push(whole(at.saturating_add(1)));
    context.push(Value::Number(f64::from(u32::from(character))));
    Ok(2)
}

/// `utf8.nfcnormalize(s)` returns the string with each character and the marks on it as one character, wherever Unicode has one.
fn nfcnormalize(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    normalized(context, |text, written| add_all(text.nfc(), written))
}

/// `utf8.nfdnormalize(s)` returns the string with each character that has marks as the plain character and its marks.
fn nfdnormalize(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    normalized(context, |text, written| add_all(text.nfd(), written))
}

/// Adds `characters` to `written`.
fn add_all(characters: impl Iterator<Item = char>, written: &mut Buffer) -> Result<(), NoMemory> {
    for character in characters {
        written.add(character.encode_utf8(&mut [0; 4]).as_bytes())?;
    }
    Ok(())
}

/// Pushes the first argument with each run of it that is UTF-8 as `form` writes it, and with every other byte as it is.
fn normalized(
    context: &mut NativeContext<'_>,
    form: fn(&str, &mut Buffer) -> Result<(), NoMemory>,
) -> Result<usize, NativeFault> {
    let text = arguments::string(context, 0)?;
    let mut written = Buffer::default();
    for run in text.utf8_chunks() {
        form(run.valid(), &mut written)?;
        written.add(run.invalid())?;
    }
    let written = context.string(written.bytes())?;
    context.push(written);
    Ok(1)
}
