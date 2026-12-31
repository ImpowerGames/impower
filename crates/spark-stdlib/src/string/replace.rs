// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The replacement follows str_gsub of VM/src/lstrlib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! `string.gsub`: a string with each match of a pattern replaced.
//!
//! A [`Replacing`] walks through the matches of a call and holds the new string so far. A replacement that is a table or a function can run script, so the walk holds no value of the script's: the subject, the pattern and the replacement stay in the slots of the call's arguments, and what the script is given and what it returns in slots above them. A replacement that calls `string.gsub` again is one more walk above this one, on the machine's own stack. So [`gsub`], [`ask`] and [`ask_table`] alone wait for the script, and everything else a walk does is done and off that stack before the script runs or after it.

use core::ops::Range;

use spark_vm::heap::Buffer;
use spark_vm::native::{NativeContext, NativeFault};
use spark_vm::value::Value;

use super::pattern::{ESCAPE, Given, Match, Work};
use super::{Search, give, is_anchored, matched, push_captures, raised, take_string};
use crate::arguments;

/// The place of the subject among the arguments.
const SUBJECT: usize = 0;

/// The place of the pattern among the arguments.
const PATTERN: usize = 1;

/// The place of the replacement among the arguments.
const REPLACEMENT: usize = 2;

/// `string.gsub(s, pattern, replacement, most)` returns the string with each match of the pattern replaced, or the first `most` of them, and how many there were.
///
/// A string is the replacement itself, in which `%0` is the whole match, `%1` to `%9` a capture and `%%` a `%`. A table is asked for its entry under the first capture, as a script that indexes it asks, and a function is called with the captures. Where either gives nil or false the match stays as it is, and what else they give is a string or a number.
pub(super) fn gsub(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut replacing = Replacing::default();
    replacing.begin(context)?;
    while let Some(question) = replacing.next(context)? {
        let given = ask(context, question)?;
        replacing.replace(context, given)?;
    }
    replacing.finish(context)
}

/// What the replacement is asked for one match.
#[derive(Clone, Copy, Debug)]
enum Question {
    /// Nothing: it is a string.
    Nothing,
    /// The entry of a table under this key.
    Entry(Value),
    /// A call of the function in the slot below the last slots, which are this many arguments.
    Call(usize),
}

impl Question {
    /// What the replacement is asked for the match `found`, with a function and its arguments in the slots that a call takes them from.
    fn new(context: &mut NativeContext<'_>, found: &Match) -> Result<Self, NativeFault> {
        let (subject, replacement) = (context.value(SUBJECT), context.value(REPLACEMENT));
        if matches!(replacement, Value::String(_)) {
            return Ok(Self::Nothing);
        }
        if matches!(replacement, Value::Table(_)) {
            push_captures(context, subject, found, 1)?;
            return Ok(Self::Entry(context.pop()));
        }
        context.push(replacement);
        let captures = found.captures().max(1);
        Ok(Self::Call(push_captures(
            context, subject, found, captures,
        )?))
    }
}

/// What the replacement answers, which stays in a slot, or `None` for a string.
fn ask(context: &mut NativeContext<'_>, question: Question) -> Result<Option<Value>, NativeFault> {
    let returned = match question {
        Question::Nothing => return Ok(None),
        Question::Entry(key) => return ask_table(context, key).map(Some),
        Question::Call(captures) => context.call(captures)?,
    };
    if returned == 0 {
        return Ok(Some(Value::Nil));
    }
    context.truncate(context.slots().saturating_sub(returned).saturating_add(1));
    let last = context.slots().saturating_sub(1);
    Ok(Some(context.value(last)))
}

/// The entry of the replacement, a table, under `key`, which stays in a slot.
fn ask_table(context: &mut NativeContext<'_>, key: Value) -> Result<Value, NativeFault> {
    let given = context.index(context.value(REPLACEMENT), key)?;
    context.push(given);
    Ok(given)
}

/// The bytes `range` of the string in `slot`.
fn bytes_in<'context>(
    context: &'context NativeContext<'_>,
    slot: usize,
    range: Range<usize>,
) -> &'context [u8] {
    let held = context.bytes(context.value(slot)).unwrap_or_default();
    held.get(range).unwrap_or_default()
}

/// A walk through the matches of one call.
#[derive(Debug, Default)]
struct Replacing {
    /// The string so far, for the subject's bytes before `at`.
    replaced: Buffer,
    /// How many bytes of the subject the walk has passed.
    at: usize,
    /// How many bytes the subject has.
    length: usize,
    /// How many matches were replaced.
    count: i32,
    /// How many matches are replaced at most.
    most: i32,
    /// Whether the subject has no place left to look at.
    is_over: bool,
    /// How many slots the call holds between two matches.
    slots: usize,
    /// The match that is being replaced.
    found: Option<Match>,
    work: Work,
}

impl Replacing {
    /// Takes the call's arguments, and stands before the first match.
    fn begin(&mut self, context: &mut NativeContext<'_>) -> Result<(), NativeFault> {
        take_string(context, SUBJECT)?;
        take_string(context, PATTERN)?;
        let length = context.bytes(context.value(SUBJECT)).map_or(0, <[u8]>::len);
        let most = i32::try_from(length).unwrap_or(i32::MAX).saturating_add(1);
        let most = arguments::integer_or(context, 3, most)?;
        let replacement = context.value(REPLACEMENT);
        let is_replacement = matches!(
            replacement,
            Value::String(_) | Value::Number(_) | Value::Table(_)
        ) || context.type_name(replacement) == "function";
        if !is_replacement {
            let expected = "string/function/table";
            return Err(arguments::mistyped(context, REPLACEMENT, expected));
        }
        if matches!(replacement, Value::Number(_)) {
            take_string(context, REPLACEMENT)?;
        }
        self.length = length;
        self.most = most;
        self.slots = context.slots();
        Ok(())
    }

    /// Finds the next match in the subject and adds what stands before it, and gives what the replacement is asked for it, or `None` where no other match is replaced. A pattern that begins with a `^` has one at the start alone.
    fn next(&mut self, context: &mut NativeContext<'_>) -> Result<Option<Question>, NativeFault> {
        let (subject, pattern) = (context.value(SUBJECT), context.value(PATTERN));
        let is_anchored = is_anchored(context, pattern);
        if self.is_over || self.count >= self.most || (is_anchored && self.count > 0) {
            return Ok(None);
        }
        let search = if is_anchored {
            Search::At(self.at)
        } else {
            Search::From(self.at)
        };
        let found = matched(context, subject, pattern, search, &mut self.work)?;
        let Some(found) = found else {
            return Ok(None);
        };
        self.count = self.count.saturating_add(1);
        let before = self.at..found.start;
        self.replaced.add(bytes_in(context, SUBJECT, before))?;
        let question = Question::new(context, &found)?;
        self.found = Some(found);
        Ok(Some(question))
    }

    /// Adds what replaces the match that was found last, which is `given` or what the replacement string says, and goes past the match, and past the byte after a match of nothing, which stays as it is.
    fn replace(
        &mut self,
        context: &mut NativeContext<'_>,
        given: Option<Value>,
    ) -> Result<(), NativeFault> {
        let Some(found) = self.found.take() else {
            return Ok(());
        };
        match given {
            Some(given) => self.add_given(context, given, &found)?,
            None => self.add_template(context, &found)?,
        }
        context.truncate(self.slots);
        self.at = found.end;
        if found.end == found.start {
            let next = found.end.saturating_add(1);
            self.replaced
                .add(bytes_in(context, SUBJECT, found.end..next))?;
            self.is_over = found.end >= self.length;
            self.at = next.min(self.length);
        }
        Ok(())
    }

    /// Adds what the script gave for the match `found`, or the match itself for nil and false.
    fn add_given(
        &mut self,
        context: &NativeContext<'_>,
        given: Value,
        found: &Match,
    ) -> Result<(), NativeFault> {
        if matches!(given, Value::Nil | Value::Bool(false)) {
            let whole = bytes_in(context, SUBJECT, found.whole());
            return Ok(self.replaced.add(whole)?);
        }
        let Some(given) = context.string_bytes(given) else {
            let kind = context.type_name(given);
            return Err(context.error(format_args!("invalid replacement value (a {kind})")));
        };
        Ok(self.replaced.add(&given)?)
    }

    /// Adds the replacement string, with each `%` and digit in it as the capture of the match `found` that it names.
    fn add_template(
        &mut self,
        context: &NativeContext<'_>,
        found: &Match,
    ) -> Result<(), NativeFault> {
        let template = context.bytes(context.value(REPLACEMENT));
        let mut rest = template.unwrap_or_default();
        while let Some(at) = rest.iter().position(|byte| *byte == ESCAPE) {
            let (plain, escape) = rest.split_at_checked(at).unwrap_or((rest, &[]));
            self.replaced.add(plain)?;
            match escape.get(1).copied() {
                Some(ESCAPE) => self.replaced.add(&[ESCAPE])?,
                Some(b'0') => {
                    let whole = bytes_in(context, SUBJECT, found.whole());
                    self.replaced.add(whole)?;
                }
                Some(digit @ b'1'..=b'9') => {
                    let index = usize::from(digit).saturating_sub(usize::from(b'1'));
                    self.add_capture(context, &found.capture(index)?)?;
                }
                _ => return Err(raised("invalid use of '%' in replacement string")),
            }
            rest = escape.get(2..).unwrap_or_default();
        }
        Ok(self.replaced.add(rest)?)
    }

    /// Adds a capture as text.
    fn add_capture(
        &mut self,
        context: &NativeContext<'_>,
        capture: &Given,
    ) -> Result<(), NativeFault> {
        match capture {
            Given::Bytes(range) => {
                let bytes = bytes_in(context, SUBJECT, range.clone());
                Ok(self.replaced.add(bytes)?)
            }
            Given::Place(place) => {
                let place = alloc::format!("{}", place.saturating_add(1));
                Ok(self.replaced.add(place.as_bytes())?)
            }
        }
    }

    /// Adds what is left of the subject, and returns the new string and how many matches were replaced.
    fn finish(&mut self, context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let rest = bytes_in(context, SUBJECT, self.at..self.length);
        self.replaced.add(rest)?;
        give(context, self.replaced.bytes())?;
        context.push(Value::Number(f64::from(self.count)));
        Ok(2)
    }
}
