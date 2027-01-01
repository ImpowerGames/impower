//! The mark a name carries of the declaration it means.
//!
//! The compiler numbers the declarations of one name that a frame can hold at once: the first is plain `a`, the next `a~1`, the one after that `a~2`. A write that declares a local binds the declaration its name is written with. The name of every other instruction ends its first segment in the declarations it may mean: `a~2` means the second, then the first, then plain `a`; `a~2,0` lists them, the second and then plain `a`; `a~1,` means the first numbered one alone; `a~global` means none of the frame's, which is the global `a`; and a name with no mark means plain `a`. A dotted name carries the mark in its first segment, as `a~1.b.c` does. `docs/engine/binary-program.md` gives the format.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::heap::{Heap, StringId};

/// The declarations of a name that an instruction may mean, which is what the mark on its name lists.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Mark {
    /// The name carries no mark: the declaration that is written with none.
    Unmarked,
    /// None of the frame's: the global.
    Global,
    /// The declaration of this number and every one before it, the highest first, down to the one written with no mark.
    Deepest(u32),
    /// The declarations of these numbers, in this order, where 0 is the one written with no mark.
    Listed(Box<[u32]>),
}

/// A name as an instruction writes it, taken apart.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Placed<'name> {
    /// The first segment, without its mark.
    pub(crate) first: &'name [u8],
    /// The segments after the first, each with the dot before it, or nothing.
    pub(crate) members: &'name [u8],
    /// What the mark lists.
    pub(crate) mark: Mark,
}

impl Placed<'_> {
    /// The name without its mark, which is the name of the global and of what the name falls back to.
    pub(crate) fn path(&self) -> Vec<u8> {
        [self.first, self.members].concat()
    }
}

/// A name that carries a mark, as one story's heap holds it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Marked {
    /// The name without its mark.
    pub(crate) name: StringId,
    /// What the mark lists.
    pub(crate) mark: Mark,
}

impl Marked {
    /// What the string `written` of a program names where it carries a mark, with its name interned in `heap`. `None` for a string that carries none.
    pub(crate) fn of(written: &[u8], heap: &mut Heap) -> Option<Self> {
        let placed = parse(written);
        if placed.mark == Mark::Unmarked {
            return None;
        }
        Some(Self {
            name: heap.intern(&placed.path()),
            mark: placed.mark,
        })
    }
}

/// The local that a write of `written` declares, as `Story::declared` gives it: the name without its number, and the number.
pub(crate) fn declaration(written: &[u8]) -> (&[u8], u32) {
    let placed = parse(written);
    match placed.mark {
        Mark::Deepest(number) if placed.members.is_empty() => (placed.first, number),
        Mark::Deepest(_) | Mark::Unmarked | Mark::Global | Mark::Listed(_) => (written, 0),
    }
}

/// Takes `name` apart. Text after a `~` that is no mark the format defines leaves the name as it is written, with no mark.
pub(crate) fn parse(name: &[u8]) -> Placed<'_> {
    let dot = name.iter().position(|byte| *byte == b'.');
    let parts = name.split_at_checked(dot.unwrap_or(name.len()));
    let (segment, members) = parts.unwrap_or((name, &[]));
    let unmarked = Placed {
        first: segment,
        members,
        mark: Mark::Unmarked,
    };
    let tilde = segment.iter().position(|byte| *byte == b'~');
    let Some((first, written)) = tilde.and_then(|tilde| segment.split_at_checked(tilde)) else {
        return unmarked;
    };
    let mark = written.get(1..).and_then(mark_of);
    match mark {
        Some(mark) if !first.is_empty() => Placed {
            first,
            members,
            mark,
        },
        Some(_) | None => unmarked,
    }
}

/// The mark that `written` spells after its `~`, or `None` for text that is none.
fn mark_of(written: &[u8]) -> Option<Mark> {
    if written == b"global" {
        return Some(Mark::Global);
    }
    let (lead, rest) = written.split_first()?;
    let digits = rest
        .iter()
        .all(|byte| byte.is_ascii_digit() || *byte == b',');
    if !(b'1'..=b'9').contains(lead) || !digits {
        return None;
    }
    if written.contains(&b',') {
        let numbers = written.split(|byte| *byte == b',');
        let numbers = numbers.filter(|number| !number.is_empty()).map(number_of);
        let numbers: Option<Vec<u32>> = numbers.collect();
        numbers.map(|numbers| Mark::Listed(numbers.into_boxed_slice()))
    } else {
        number_of(written).map(Mark::Deepest)
    }
}

/// The number that the digits `digits` write, or `None` for one too large to be a declaration's.
fn number_of(digits: &[u8]) -> Option<u32> {
    digits.iter().try_fold(0_u32, |number, digit| {
        let digit = u32::from(digit.checked_sub(b'0')?);
        number.checked_mul(10)?.checked_add(digit)
    })
}

#[cfg(test)]
mod tests {
    use alloc::boxed::Box;

    use super::{Mark, Placed, parse};

    fn placed<'name>(first: &'name [u8], members: &'name [u8], mark: Mark) -> Placed<'name> {
        Placed {
            first,
            members,
            mark,
        }
    }

    #[test]
    fn a_name_with_no_mark_is_its_first_segment_and_the_segments_after_it() {
        assert_eq!(parse(b"a"), placed(b"a", b"", Mark::Unmarked));
        assert_eq!(parse(b"a.b.c"), placed(b"a", b".b.c", Mark::Unmarked));
        assert_eq!(parse(b""), placed(b"", b"", Mark::Unmarked));
        assert_eq!(parse(b"a.b.c").path(), b"a.b.c");
    }

    #[test]
    fn a_mark_names_the_declarations_its_name_may_mean() {
        let listed = |numbers: &[u32]| Mark::Listed(Box::from(numbers));

        assert_eq!(parse(b"a~1"), placed(b"a", b"", Mark::Deepest(1)));
        assert_eq!(parse(b"a~12"), placed(b"a", b"", Mark::Deepest(12)));
        assert_eq!(parse(b"a~2,0"), placed(b"a", b"", listed(&[2, 0])));
        assert_eq!(parse(b"a~1,"), placed(b"a", b"", listed(&[1])));
        assert_eq!(parse(b"a~global"), placed(b"a", b"", Mark::Global));
        assert_eq!(parse(b"a~1.b.c"), placed(b"a", b".b.c", Mark::Deepest(1)));
        assert_eq!(parse(b"a~global.b"), placed(b"a", b".b", Mark::Global));
        assert_eq!(parse(b"a~1.b.c").path(), b"a.b.c");
    }

    #[test]
    fn text_after_a_tilde_that_is_no_mark_leaves_the_name_as_written() {
        for name in [
            &b"a~"[..],
            b"a~0",
            b"a~x",
            b"a~1x",
            b"a~globals",
            b"~1",
            b"a~1~2",
            b"a~99999999999",
            b"a~1,99999999999",
        ] {
            assert_eq!(parse(name), placed(name, b"", Mark::Unmarked), "{name:?}");
        }
        assert_eq!(parse(b"a.b~1"), placed(b"a", b".b~1", Mark::Unmarked));
    }
}
