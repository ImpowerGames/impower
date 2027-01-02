//! Lining up a list of sources with another version of it.
//!
//! Statements and the parts of a statement are told apart by their [`Print`]s, the hashes of their sources. [`matching`] lines up two versions of a body, in the runs of statements that read the same in both and stand in the same order, and [`pairs`] lines up two versions of the parts of one statement, as the compiler does when it writes a statement again, so what belonged to a part goes on belonging to it. Two that read the same are told apart by their place alone. Either takes as long as the two lists multiplied at the worst, so whoever asks says how many times one source may be held to another.

use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;
use core::ops::Range;

/// The hash of a source, as its two words.
pub(crate) type Print = [i32; 2];

/// The multiplier of the hash's first word.
const PRIME: u32 = 0x0100_0193;

/// The print of the part whose source has the hash that a program writes as `text`.
pub(in crate::vm) fn print_of(text: &[u8]) -> Print {
    let text = String::from_utf8_lossy(text);
    let mut words = [0x811c_9dc5, PRIME ^ 0x9e37_79b9];
    let mut length: u32 = 0;
    for unit in text.encode_utf16() {
        let [first, second] = words.map(|word| word ^ u32::from(unit));
        words = [
            first.wrapping_mul(PRIME),
            second.wrapping_mul(PRIME.wrapping_add(0x100)),
        ];
        length = length.wrapping_add(1);
    }
    let [first, second] = words;
    [first ^ length, second].map(|word| spread(word).cast_signed())
}

/// Spreads the bits of a word over all of it.
const fn spread(mut word: u32) -> u32 {
    word ^= word >> 16;
    word = word.wrapping_mul(0x85eb_ca6b);
    word ^= word >> 13;
    word = word.wrapping_mul(0xc2b2_ae35);
    word ^ (word >> 16)
}

/// A run of sources that both versions of a list hold.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(in crate::vm) struct Match {
    /// Where the run begins in the list as it was.
    pub(in crate::vm) was: usize,
    /// Where it begins in the list as it is now.
    pub(in crate::vm) now: usize,
    /// How many sources it is.
    pub(in crate::vm) length: usize,
}

/// The runs that `was` and `now` have in common, in the order both hold them: the longest one there is, the first of several as long, and then the longest ones on each side of it, and so on. Every two sources that are held to each other take one from `spare`, and the answer is `None` once nothing is left of it.
pub(in crate::vm) fn matching(
    was: &[Print],
    now: &[Print],
    spare: &mut usize,
) -> Option<Vec<Match>> {
    let mut places: BTreeMap<Print, Vec<usize>> = BTreeMap::new();
    for (place, print) in now.iter().enumerate() {
        places.entry(*print).or_default().push(place);
    }
    let mut left = vec![(0..was.len(), 0..now.len())];
    let mut matches = Vec::new();
    while let Some((of_was, of_now)) = left.pop() {
        let found = longest(was, &places, &of_was, &of_now, spare)?;
        if found.length > 0 {
            matches.push(found);
            left.push((of_was.start..found.was, of_now.start..found.now));
            let [after_was, after_now] =
                [found.was, found.now].map(|start| start.saturating_add(found.length));
            left.push((after_was..of_was.end, after_now..of_now.end));
        }
    }
    matches.sort_unstable_by_key(|found| found.was);
    Some(matches)
}

/// The longest run that the stretch `of_was` of `was` has in common with the stretch `of_now` of the other list, whose sources stand at `places`. The first in `was` where several are as long, and the first in the other list among those. `None` where `spare` runs out.
fn longest(
    was: &[Print],
    places: &BTreeMap<Print, Vec<usize>>,
    of_was: &Range<usize>,
    of_now: &Range<usize>,
    spare: &mut usize,
) -> Option<Match> {
    let mut best = Match::default();
    let mut runs: BTreeMap<usize, usize> = BTreeMap::new();
    let sources = was.iter().enumerate().take(of_was.end).skip(of_was.start);
    for (at, print) in sources {
        let mut longer = BTreeMap::new();
        let places = places.get(print).map_or(&[][..], Vec::as_slice);
        *spare = spare.checked_sub(places.len().saturating_add(1))?;
        for place in places.iter().filter(|place| of_now.contains(place)) {
            let before = place.checked_sub(1).and_then(|before| runs.get(&before));
            let length = before.map_or(1, |before| before.saturating_add(1));
            longer.insert(*place, length);
            if length > best.length {
                let start = |end: usize| end.saturating_add(1).saturating_sub(length);
                best = Match {
                    was: start(at),
                    now: start(*place),
                    length,
                };
            }
        }
        runs = longer;
    }
    Some(best)
}

/// For each part of `now`, the place in `was` of the part it was, or `None` for a new one.
///
/// Three passes pair them. Parts that read the same and stand in the same order are paired first, each with the nearest. A part that is left is then paired with one that reads the same wherever that stands. Last, those left between two that were paired are paired in their order, which is how an edited part keeps what it had. Every two sources that are held to each other take one from `spare`, and the answer is `None` once nothing is left of it.
pub(in crate::vm) fn pairs(
    now: &[Print],
    was: &[Print],
    spare: &mut usize,
) -> Option<Vec<Option<usize>>> {
    let mut pairs = vec![None; now.len()];
    let mut taken = vec![false; was.len()];
    let mut from = 0;
    for (pair, print) in pairs.iter_mut().zip(now) {
        let after = was.get(from..).unwrap_or_default();
        let same = after.iter().position(|held| held == print);
        let held_to = same.map_or(after.len(), |same| same.saturating_add(1));
        *spare = spare.checked_sub(held_to)?;
        if let Some(same) = same {
            let place = from.saturating_add(same);
            take(pair, &mut taken, place);
            from = place.saturating_add(1);
        }
    }
    let unpaired = pairs.iter_mut().zip(now).filter(|(pair, _)| pair.is_none());
    for (pair, print) in unpaired {
        let mut left = was.iter().zip(&taken);
        let same = left.position(|(held, taken)| held == print && !taken);
        let held_to = same.map_or(was.len(), |same| same.saturating_add(1));
        *spare = spare.checked_sub(held_to)?;
        if let Some(place) = same {
            take(pair, &mut taken, place);
        }
    }
    let mut next = 0;
    for pair in &mut pairs {
        if let Some(place) = pair {
            next = next.max(place.saturating_add(1));
        } else if taken.get(next) == Some(&false) {
            take(pair, &mut taken, next);
            next = next.saturating_add(1);
        }
    }
    Some(pairs)
}

/// Pairs a part with the one that stood at `place`, which no other is paired with from then on.
fn take(pair: &mut Option<usize>, taken: &mut [bool], place: usize) {
    *pair = Some(place);
    if let Some(taken) = taken.get_mut(place) {
        *taken = true;
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Match, Print, matching, pairs, print_of};

    /// One print for each letter of `letters`.
    fn prints(letters: &str) -> Vec<Print> {
        letters
            .bytes()
            .map(|letter| [i32::from(letter), 0])
            .collect()
    }

    fn matched(was: &str, now: &str) -> Vec<(usize, usize, usize)> {
        let mut spare = usize::MAX;
        let matches = matching(&prints(was), &prints(now), &mut spare);
        let matches = matches.unwrap().into_iter();
        matches
            .map(|Match { was, now, length }| (was, now, length))
            .collect()
    }

    fn paired(now: &str, was: &str) -> Vec<Option<usize>> {
        pairs(&prints(now), &prints(was), &mut 100).unwrap()
    }

    #[test]
    fn a_print_is_the_hash_the_compiler_side_gives_the_same_text() {
        assert_eq!(print_of(b""), [-1_421_968_373, -1_487_728_713]);
        assert_eq!(print_of(b"1f"), [-1_384_177_323, 1_450_510_920]);
        let past_ascii = "é𝄞x";
        assert_eq!(
            print_of(past_ascii.as_bytes()),
            [-2_000_109_254, 287_380_714]
        );
    }

    #[test]
    fn two_versions_have_their_longest_runs_in_common_in_order() {
        assert_eq!(matched("abcdef", "abcdef"), [(0, 0, 6)]);
        assert_eq!(matched("abcdef", "abxdef"), [(0, 0, 2), (3, 3, 3)]);
        assert_eq!(matched("abcdef", "abcxdef"), [(0, 0, 3), (3, 4, 3)]);
        assert_eq!(matched("abcdef", "defabc"), [(0, 3, 3)]);
        assert_eq!(matched("aab", "ab"), [(1, 0, 2)]);
        assert_eq!(matched("abc", ""), []);
        assert_eq!(matched("", "abc"), []);
    }

    #[test]
    fn two_versions_are_lined_up_only_as_far_as_there_is_work_to_spare() {
        let (was, now) = (prints("aaaa"), prints("aaaa"));
        assert!(matching(&was, &now, &mut 20).is_some());
        assert_eq!(matching(&was, &now, &mut 19), None);
        assert!(pairs(&now, &was, &mut 4).is_some());
        assert_eq!(pairs(&now, &was, &mut 3), None);
        let others = prints("bbbb");
        assert!(pairs(&others, &was, &mut 32).is_some());
        assert_eq!(pairs(&others, &was, &mut 31), None);
    }

    #[test]
    fn of_two_runs_as_long_the_first_is_taken() {
        assert_eq!(matched("a", "aa"), [(0, 0, 1)]);
        assert_eq!(matched("aa", "a"), [(0, 0, 1)]);
        assert_eq!(matched("abxab", "ab"), [(0, 0, 2)]);
    }

    #[test]
    fn a_part_is_paired_with_the_one_that_read_the_same_and_an_edited_one_with_its_place() {
        assert_eq!(paired("abc", "abc"), [Some(0), Some(1), Some(2)]);
        assert_eq!(paired("xabc", "abc"), [None, Some(0), Some(1), Some(2)]);
        assert_eq!(paired("ba", "ab"), [Some(1), Some(0)]);
        assert_eq!(paired("axc", "abc"), [Some(0), Some(1), Some(2)]);
        assert_eq!(paired("x", "a"), [Some(0)]);
        assert_eq!(paired("ac", "abc"), [Some(0), Some(2)]);
        assert_eq!(paired("abx", "ab"), [Some(0), Some(1), None]);
        assert_eq!(paired("aa", "a"), [Some(0), None]);
        assert_eq!(paired("xya", "abc"), [None, None, Some(0)]);
    }
}
