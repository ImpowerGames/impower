// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The matcher follows the pattern matching of VM/src/lstrlib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's patterns: what a pattern matches in a string, and the search for one string in another.
//!
//! A [`Matcher`] tries a pattern at one place of a subject and gives the [`Match`] it found there. It goes back over what it matched to try something shorter or longer, as Luau's matcher does, so it finds what Luau finds. Luau's matcher calls itself for each part of a pattern that it may have to go back to. This one keeps a list of those parts, each a [`Choice`], so no pattern grows the machine's stack, and it raises Luau's error where the list grows as long as Luau's calls may nest.
//!
//! How often it goes back can grow far past the length of the subject. So everything here counts the bytes it looks at in a [`Work`], which tells the story of them, and a story that limits its instructions ends a search that would go on for too long.

use alloc::vec::Vec;
use core::mem;
use core::ops::Range;

use spark_vm::Meter;
use spark_vm::native::{NativeFault, ScriptError};

/// The most choices the matcher keeps at once. Luau's matcher may be in 200 calls of itself (`LUAI_MAXCCALLS`), the first of which goes back to nothing.
const MOST_CHOICES: usize = 199;

/// The most captures a pattern has, which is Luau's limit (`LUA_MAXCAPTURES`).
const MOST_CAPTURES: usize = 32;

/// How many steps of work are told to the story at once.
const STEPS_TOLD: u64 = 1024;

/// The character that begins an escape of a pattern, and of a replacement.
pub(super) const ESCAPE: u8 = b'%';

/// The characters that mean something else than themselves in a pattern.
const SPECIALS: &[u8] = b"^$*+?.([%-";

/// The error that says `message`.
pub(super) fn raised(message: impl Into<Vec<u8>>) -> NativeFault {
    ScriptError::message(message).into()
}

/// The steps of work one call of a library function has taken, a step for each byte it looked at.
///
/// The story is told of them 1,024 at a time, each as one instruction, so a call that looks at fewer bytes than that costs the story nothing beside the call, and one that goes on for long uses up what the story may take.
#[derive(Debug, Default)]
pub(super) struct Work {
    untold: u64,
}

impl Work {
    /// Counts `steps` more, and tells `meter` of them where there are enough.
    ///
    /// # Errors
    ///
    /// The one that ends a story whose library function did more work than it may.
    pub(super) fn count(&mut self, steps: usize, meter: &mut Meter<'_>) -> Result<(), NativeFault> {
        self.untold = self.untold.saturating_add(steps as u64);
        while let Some(untold) = self.untold.checked_sub(STEPS_TOLD) {
            self.untold = untold;
            meter.count(STEPS_TOLD)?;
        }
        Ok(())
    }
}

/// What a pair of parentheses of the pattern has matched.
#[derive(Clone, Copy, Debug)]
enum Captured {
    /// Nothing yet: its end is still to come.
    Open,
    /// The place where a pair with nothing between them stands.
    Place,
    /// This many bytes.
    Bytes(usize),
}

/// A capture: where it begins in the subject, and what it holds.
#[derive(Clone, Copy, Debug)]
struct Capture {
    start: usize,
    held: Captured,
}

/// What a script is given for a capture.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Given {
    /// These bytes of the subject.
    Bytes(Range<usize>),
    /// The place after this many bytes of the subject.
    Place(usize),
}

/// What a pattern matched, with its captures in the order their parentheses open.
#[derive(Clone, Debug)]
pub(super) struct Match {
    /// Where the match begins.
    pub(super) start: usize,
    /// Where it ends.
    pub(super) end: usize,
    captures: Vec<Capture>,
}

impl Match {
    /// How many captures the pattern has.
    pub(super) const fn captures(&self) -> usize {
        self.captures.len()
    }

    /// The bytes of the whole match.
    pub(super) const fn whole(&self) -> Range<usize> {
        self.start..self.end
    }

    /// The capture `index`, counted from 0. A pattern without captures has the whole match as its first.
    ///
    /// # Errors
    ///
    /// Luau's error for a capture the pattern does not have, and for one whose closing parenthesis it lacks.
    pub(super) fn capture(&self, index: usize) -> Result<Given, NativeFault> {
        let Some(capture) = self.captures.get(index) else {
            return if index == 0 {
                Ok(Given::Bytes(self.whole()))
            } else {
                Err(raised("invalid capture index"))
            };
        };
        let start = capture.start;
        match capture.held {
            Captured::Open => Err(raised("unfinished capture")),
            Captured::Place => Ok(Given::Place(start)),
            Captured::Bytes(length) => Ok(Given::Bytes(start..start.saturating_add(length))),
        }
    }
}

/// A part of the pattern that has matched and can match something else, which the matcher tries where the rest of the pattern matches nothing.
#[derive(Clone, Debug)]
enum Choice {
    /// The last capture that was begun is taken back, and nothing else is tried.
    Begun,
    /// The capture of this index is open again, and nothing else is tried.
    Ended(usize),
    /// An item with a `?` matches nothing at the place `at`, and the pattern goes on at `rest`.
    None { at: usize, rest: usize },
    /// An item with a `*` or a `+` gives one byte back, down to the place `first`. It has taken the ones up to `last`.
    Fewer {
        first: usize,
        last: usize,
        rest: usize,
    },
    /// The item `single`, which has a `-`, takes the byte at `last` as well.
    More { last: usize, single: Range<usize> },
}

/// Where the matcher goes after one item of a pattern.
enum Next {
    /// On to the item at `item`, at the place `at` of the subject.
    On { at: usize, item: usize },
    /// On as well, with a choice to go back to where the rest of the pattern matches nothing.
    Kept {
        at: usize,
        item: usize,
        choice: Choice,
    },
    /// No further: the pattern matched up to this place.
    Matched(usize),
    /// Back to the last choice: the item matches nothing here.
    Back,
}

/// A pattern at work on a subject.
pub(super) struct Matcher<'call, 'vm> {
    subject: &'call [u8],
    pattern: &'call [u8],
    captures: Vec<Capture>,
    choices: Vec<Choice>,
    work: &'call mut Work,
    meter: Meter<'vm>,
}

impl<'call, 'vm> Matcher<'call, 'vm> {
    /// The matcher of `pattern`, which begins with no `^`, on `subject`, which counts what it does in `work` and `meter`.
    pub(super) const fn new(
        subject: &'call [u8],
        pattern: &'call [u8],
        work: &'call mut Work,
        meter: Meter<'vm>,
    ) -> Self {
        Self {
            subject,
            pattern,
            captures: Vec::new(),
            choices: Vec::new(),
            work,
            meter,
        }
    }

    /// What the pattern matches at the place `start` of the subject.
    ///
    /// # Errors
    ///
    /// Luau's error for a pattern that is not well formed, where the match comes to what is wrong with it, and for one that nests too deep, and the error that ends a story whose library function did more work than it may.
    pub(super) fn at(&mut self, start: usize) -> Result<Option<Match>, NativeFault> {
        self.captures.clear();
        let end = self.end_from(start)?;
        Ok(end.map(|end| Match {
            start,
            end,
            captures: mem::take(&mut self.captures),
        }))
    }

    /// What the pattern matches at the first place from `start` on where it matches.
    ///
    /// # Errors
    ///
    /// Those of [`Matcher::at`].
    pub(super) fn from(&mut self, start: usize) -> Result<Option<Match>, NativeFault> {
        for start in start..=self.subject.len() {
            if let Some(found) = self.at(start)? {
                return Ok(Some(found));
            }
        }
        Ok(None)
    }

    fn count(&mut self, steps: usize) -> Result<(), NativeFault> {
        self.work.count(steps, &mut self.meter)
    }

    /// The byte of the pattern at `item`, which is 0 at its end.
    fn item(&self, item: usize) -> u8 {
        self.pattern.get(item).copied().unwrap_or(0)
    }

    /// The byte of the subject at `at`, which is 0 at its end.
    fn byte(&self, at: usize) -> u8 {
        self.subject.get(at).copied().unwrap_or(0)
    }

    /// Where the match ends that begins at the place `start`.
    fn end_from(&mut self, start: usize) -> Result<Option<usize>, NativeFault> {
        self.choices.clear();
        let mut next = Next::On { at: start, item: 0 };
        loop {
            next = match next {
                Next::On { at, item } => {
                    self.count(1)?;
                    self.step(at, item)?
                }
                Next::Kept { at, item, choice } => {
                    if self.choices.len() >= MOST_CHOICES {
                        return Err(raised("pattern too complex"));
                    }
                    self.choices.push(choice);
                    Next::On { at, item }
                }
                Next::Matched(end) => return Ok(Some(end)),
                Next::Back => match self.choices.pop() {
                    Some(choice) => self.choose(choice)?,
                    None => return Ok(None),
                },
            };
        }
    }

    /// Tries what `choice` leaves to try.
    fn choose(&mut self, choice: Choice) -> Result<Next, NativeFault> {
        Ok(match choice {
            Choice::Begun => {
                self.captures.pop();
                Next::Back
            }
            Choice::Ended(index) => {
                self.hold(index, Captured::Open);
                Next::Back
            }
            Choice::None { at, rest } => Next::On { at, item: rest },
            Choice::Fewer { first, last, rest } if last > first => {
                fewer(first, last.saturating_sub(1), rest)
            }
            Choice::Fewer { .. } => Next::Back,
            Choice::More { last, single } => {
                if self.is_matched(last, single.clone())? {
                    more(last.saturating_add(1), single)
                } else {
                    Next::Back
                }
            }
        })
    }

    /// Matches the item of the pattern at `item` at the place `at`.
    fn step(&mut self, at: usize, item: usize) -> Result<Next, NativeFault> {
        let (after, second) = (item.saturating_add(1), item.saturating_add(2));
        if item >= self.pattern.len() {
            return Ok(Next::Matched(at));
        }
        match self.item(item) {
            b'(' if self.item(after) == b')' => self.begin(at, second, Captured::Place),
            b'(' => self.begin(at, after, Captured::Open),
            b')' => self.end(at, after),
            b'$' if after == self.pattern.len() => Ok(if at == self.subject.len() {
                Next::Matched(at)
            } else {
                Next::Back
            }),
            ESCAPE => match self.item(after) {
                b'b' => self.balanced(at, second),
                b'f' => self.frontier(at, second),
                digit @ b'0'..=b'9' => Ok(self
                    .again(at, digit)?
                    .map_or(Next::Back, |at| Next::On { at, item: second })),
                _ => self.single(at, item),
            },
            _ => self.single(at, item),
        }
    }

    /// Begins a capture at the place `at`, before the item at `item`.
    fn begin(&mut self, at: usize, item: usize, held: Captured) -> Result<Next, NativeFault> {
        if self.captures.len() >= MOST_CAPTURES {
            return Err(raised("too many captures"));
        }
        self.captures.push(Capture { start: at, held });
        let choice = Choice::Begun;
        Ok(Next::Kept { at, item, choice })
    }

    /// Ends the last capture that is open at the place `at`, before the item at `item`.
    fn end(&mut self, at: usize, item: usize) -> Result<Next, NativeFault> {
        let begun = self.captures.iter();
        let open = begun
            .enumerate()
            .rfind(|(_, capture)| matches!(capture.held, Captured::Open));
        let (index, start) = open
            .map(|(index, capture)| (index, capture.start))
            .ok_or_else(|| raised("invalid pattern capture"))?;
        let length = at.saturating_sub(start);
        self.hold(index, Captured::Bytes(length));
        let choice = Choice::Ended(index);
        Ok(Next::Kept { at, item, choice })
    }

    /// Gives the capture of this index what it holds.
    fn hold(&mut self, index: usize, held: Captured) {
        if let Some(capture) = self.captures.get_mut(index) {
            capture.held = held;
        }
    }

    /// `%bxy`: matches from an `x` at the place `at` to the `y` that balances it. `item` is the place of the `x` in the pattern.
    fn balanced(&mut self, at: usize, item: usize) -> Result<Next, NativeFault> {
        let last = item.saturating_add(1);
        if last >= self.pattern.len() {
            return Err(raised("malformed pattern (missing arguments to '%b')"));
        }
        let (opens, closes) = (self.item(item), self.item(last));
        if self.byte(at) != opens {
            return Ok(Next::Back);
        }
        let mut open = 1_usize;
        for at in at.saturating_add(1)..self.subject.len() {
            self.count(1)?;
            let byte = self.byte(at);
            if byte == closes {
                open = open.saturating_sub(1);
                if open == 0 {
                    return Ok(Next::On {
                        at: at.saturating_add(1),
                        item: last.saturating_add(1),
                    });
                }
            } else if byte == opens {
                open = open.saturating_add(1);
            }
        }
        Ok(Next::Back)
    }

    /// `%f[set]`: matches nothing at a place whose byte is in the set and the one before it is not, where a zero byte stands before the subject and after it. `item` is the place of the set in the pattern.
    fn frontier(&mut self, at: usize, item: usize) -> Result<Next, NativeFault> {
        if self.item(item) != b'[' {
            return Err(raised("missing '[' after '%f' in pattern"));
        }
        let end = self.end_of(item)?;
        self.count(end.saturating_sub(item))?;
        let before = at.checked_sub(1).map_or(0, |before| self.byte(before));
        let set = item..end.saturating_sub(1);
        Ok(
            if !self.is_in_set(before, set.clone()) && self.is_in_set(self.byte(at), set) {
                Next::On { at, item: end }
            } else {
                Next::Back
            },
        )
    }

    /// `%1` to `%9`: where the bytes that the capture of the number `digit` holds end when they stand at the place `at` again.
    fn again(&mut self, at: usize, digit: u8) -> Result<Option<usize>, NativeFault> {
        let index = usize::from(digit).checked_sub(usize::from(b'1'));
        let capture = index.and_then(|index| self.captures.get(index));
        let held = capture.map(|capture| (capture.start, capture.held));
        let (start, length) = match held {
            Some((start, Captured::Bytes(length))) => (start, length),
            Some((_, Captured::Place)) => return Ok(None),
            Some((_, Captured::Open)) | None => {
                let digit = char::from(digit);
                return Err(raised(alloc::format!("invalid capture index %{digit}")));
            }
        };
        self.count(length)?;
        let end = at.saturating_add(length);
        let held = self.subject.get(start..start.saturating_add(length));
        let is_again = held.is_some() && held == self.subject.get(at..end);
        Ok(is_again.then_some(end))
    }

    /// Matches a character, a class or a set with the `?`, `*`, `+` or `-` that may stand after it.
    fn single(&mut self, at: usize, item: usize) -> Result<Next, NativeFault> {
        let end = self.end_of(item)?;
        let suffix = self.item(end);
        let rest = end.saturating_add(1);
        if !self.is_matched(at, item..end)? {
            let may_be_none = matches!(suffix, b'*' | b'?' | b'-');
            return Ok(if may_be_none {
                Next::On { at, item: rest }
            } else {
                Next::Back
            });
        }
        let after = at.saturating_add(1);
        Ok(match suffix {
            b'?' => Next::Kept {
                at: after,
                item: rest,
                choice: Choice::None { at, rest },
            },
            b'+' => fewer(after, self.last_of(after, item..end)?, rest),
            b'*' => fewer(at, self.last_of(after, item..end)?, rest),
            b'-' => more(at, item..end),
            _ => Next::On {
                at: after,
                item: end,
            },
        })
    }

    /// The place after the bytes from `at` on that `single` matches in a row.
    fn last_of(&mut self, at: usize, single: Range<usize>) -> Result<usize, NativeFault> {
        let mut last = at;
        while self.is_matched(last, single.clone())? {
            last = last.saturating_add(1);
        }
        Ok(last)
    }

    /// Where the character, class or set at `item` ends in the pattern.
    fn end_of(&self, item: usize) -> Result<usize, NativeFault> {
        let after = item.saturating_add(1);
        match self.item(item) {
            ESCAPE if after >= self.pattern.len() => {
                Err(raised("malformed pattern (ends with '%')"))
            }
            ESCAPE => Ok(after.saturating_add(1)),
            b'[' => {
                let mut at = after;
                if self.item(at) == b'^' {
                    at = at.saturating_add(1);
                }
                loop {
                    if at >= self.pattern.len() {
                        return Err(raised("malformed pattern (missing ']')"));
                    }
                    let is_escape = self.item(at) == ESCAPE;
                    at = at.saturating_add(1);
                    if is_escape && at < self.pattern.len() {
                        at = at.saturating_add(1);
                    }
                    if self.item(at) == b']' {
                        return Ok(at.saturating_add(1));
                    }
                }
            }
            _ => Ok(after),
        }
    }

    /// Whether the subject has a byte at `at` that the character, class or set `single` of the pattern matches.
    fn is_matched(&mut self, at: usize, single: Range<usize>) -> Result<bool, NativeFault> {
        self.count(single.len())?;
        let Some(byte) = self.subject.get(at).copied() else {
            return Ok(false);
        };
        Ok(match self.item(single.start) {
            b'.' => true,
            ESCAPE => is_in_class(byte, self.item(single.start.saturating_add(1))),
            b'[' => self.is_in_set(byte, single.start..single.end.saturating_sub(1)),
            item => item == byte,
        })
    }

    /// Whether `byte` is in the set of the pattern that begins with the `[` at the start of `set` and ends before the `]` at its end.
    fn is_in_set(&self, byte: u8, set: Range<usize>) -> bool {
        let mut at = set.start.saturating_add(1);
        let is_inverse = self.item(at) == b'^';
        if is_inverse {
            at = at.saturating_add(1);
        }
        while at < set.end {
            let first = self.item(at);
            let (second, third) = (at.saturating_add(1), at.saturating_add(2));
            let is_in = if first == ESCAPE {
                at = second;
                is_in_class(byte, self.item(second))
            } else if self.item(second) == b'-' && third < set.end {
                at = third;
                (first..=self.item(third)).contains(&byte)
            } else {
                first == byte
            };
            if is_in {
                return !is_inverse;
            }
            at = at.saturating_add(1);
        }
        is_inverse
    }
}

/// The way on after an item that took the bytes from `first` to `last` and may give them back.
const fn fewer(first: usize, last: usize, rest: usize) -> Next {
    Next::Kept {
        at: last,
        item: rest,
        choice: Choice::Fewer { first, last, rest },
    }
}

/// The way on after the item `single`, which took the bytes up to `last` and may take more.
const fn more(last: usize, single: Range<usize>) -> Next {
    Next::Kept {
        at: last,
        item: single.end.saturating_add(1),
        choice: Choice::More { last, single },
    }
}

/// Whether `byte` is in the class that `%` and `class` name: a class of ASCII characters by its letter, every other byte by the letter in upper case, and by any other character the character itself.
const fn is_in_class(byte: u8, class: u8) -> bool {
    let is_in = match class.to_ascii_lowercase() {
        b'a' => byte.is_ascii_alphabetic(),
        b'c' => byte.is_ascii_control(),
        b'd' => byte.is_ascii_digit(),
        b'g' => byte.is_ascii_graphic(),
        b'l' => byte.is_ascii_lowercase(),
        b'p' => byte.is_ascii_punctuation(),
        b's' => matches!(byte, b' ' | b'\t'..=b'\r'),
        b'u' => byte.is_ascii_uppercase(),
        b'w' => byte.is_ascii_alphanumeric(),
        b'x' => byte.is_ascii_hexdigit(),
        b'z' => byte == 0,
        _ => return byte == class,
    };
    is_in == class.is_ascii_lowercase()
}

/// Whether `pattern` holds no character that means something else than itself.
pub(super) fn is_plain(pattern: &[u8]) -> bool {
    !pattern.iter().any(|byte| SPECIALS.contains(byte))
}

/// Where `sought` first stands in `subject` from the place `start` on. Nothing stands at every place.
///
/// # Errors
///
/// The one that ends a story whose library function did more work than it may.
pub(super) fn find(
    subject: &[u8],
    sought: &[u8],
    start: usize,
    work: &mut Work,
    meter: &mut Meter<'_>,
) -> Result<Option<usize>, NativeFault> {
    let last = subject.len().checked_sub(sought.len());
    let Some((first, last)) = sought.first().zip(last) else {
        return Ok(sought.is_empty().then_some(start));
    };
    let mut at = start;
    while at <= last {
        let left = subject.get(at..=last).unwrap_or_default();
        let next = left.iter().position(|byte| byte == first);
        work.count(next.unwrap_or(left.len()), meter)?;
        let Some(next) = next else { break };
        at = at.saturating_add(next);
        work.count(sought.len(), meter)?;
        let here = subject.get(at..at.saturating_add(sought.len()));
        if here == Some(sought) {
            return Ok(Some(at));
        }
        at = at.saturating_add(1);
    }
    Ok(None)
}
