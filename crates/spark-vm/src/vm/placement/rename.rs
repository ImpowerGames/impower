//! What the flows that a set of forms names are called now.
//!
//! A statement that is found in another flow than the one its form names says that the flow was renamed, or that the statement was moved. [`Renames`] tells the two apart once every position was looked for: a name that the program still has is the name of what it was, and one that it lacks is what the flow was called before. The flows inside a flow that was renamed changed their names with it, so the counts and the values that name them follow.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;

/// What stands between the name of a flow and that of one inside it.
const DOT: &[u8] = b".";

/// Names, each with what it is now.
type Renamed = BTreeMap<Box<[u8]>, Box<[u8]>>;

/// The flows that were found under other names, and the names that changed by that.
#[derive(Clone, Debug, Default)]
pub(super) struct Renames {
    /// Each flow that a statement was found outside of, with the first flow that one was found in.
    moved: Vec<[Box<[u8]>; 2]>,
    /// The names of those flows.
    left: BTreeSet<Box<[u8]>>,
    /// Each name that changed with what it is now, by its length.
    settled: BTreeMap<usize, Renamed>,
}

impl Renames {
    /// Notes that a statement of the flow `was` was found in the flow `now`. The first that is noted of a flow counts.
    pub(super) fn note(&mut self, was: &[u8], now: &[u8]) {
        if was != now && !self.left.contains(was) {
            self.left.insert(was.into());
            self.moved.push([was.into(), now.into()]);
        }
    }

    /// Finds the names that changed, by what was noted so far, where `is_known` says whether the program defines a name. The answer is whether there are any.
    ///
    /// The flows around both places that have the same names at their ends are the same ones, so what was renamed is the first flow on the way out whose name differs. Where the program still has that name, the flow that was noted alone can have another.
    pub(super) fn settle(&mut self, is_known: impl Fn(&[u8]) -> bool) -> bool {
        self.settled.clear();
        for [was, now] in &self.moved {
            let is_renamed = |was: &[u8], now: &[u8]| {
                !was.is_empty() && !now.is_empty() && !is_known(was) && is_known(now)
            };
            let (outer_was, outer_now) = without_common_end(was, now);
            let (was, now) = if is_renamed(&outer_was, &outer_now) {
                (outer_was, outer_now)
            } else if is_renamed(was, now) {
                (was.clone(), now.clone())
            } else {
                continue;
            };
            let settled = self.settled.entry(was.len()).or_default();
            settled.entry(was).or_insert(now);
        }
        !self.settled.is_empty()
    }

    /// What is called now what was called `name`, which changes with the innermost of the flows around it that was renamed.
    pub(super) fn name(&self, name: &[u8]) -> Option<Vec<u8>> {
        let mut settled = self.settled.range(..=name.len()).rev();
        settled.find_map(|(length, settled)| {
            let (was, rest) = name.split_at_checked(*length)?;
            let is_inside = rest.is_empty() || rest.starts_with(DOT);
            let now = settled.get(was).filter(|_| is_inside)?;
            Some([&**now, rest].concat())
        })
    }
}

/// The names of the flows `was` and `now` without the names of flows that both end in.
fn without_common_end(was: &[u8], now: &[u8]) -> (Box<[u8]>, Box<[u8]>) {
    let [mut was, mut now] = [was, now].map(|name| {
        let parts = name.split(|byte| *byte == b'.');
        parts.collect::<Vec<_>>()
    });
    while !was.is_empty() && was.last() == now.last() {
        was.pop();
        now.pop();
    }
    (was.join(DOT).into(), now.join(DOT).into())
}

#[cfg(test)]
mod tests {
    use alloc::string::String;

    use super::Renames;

    /// What `names` are called once the moves `moved` were noted, in a program that defines `known`.
    fn called(moved: &[[&str; 2]], known: &[&str], names: &[&str]) -> Vec<String> {
        let mut renames = Renames::default();
        for [was, now] in moved {
            renames.note(was.as_bytes(), now.as_bytes());
        }
        renames.settle(|name| known.iter().any(|known| known.as_bytes() == name));
        let now = names.iter().map(|name| {
            let now = renames.name(name.as_bytes());
            String::from_utf8(now.unwrap_or_else(|| name.as_bytes().to_vec())).unwrap()
        });
        now.collect()
    }

    use alloc::vec::Vec;

    #[test]
    fn the_flows_inside_a_renamed_scene_are_renamed_with_it() {
        let names = ["ACT", "ACT.first", "ACT.first.top", "ACTOR", "other.ACT"];
        assert_eq!(
            called(
                &[["ACT.first", "PLAY.first"]],
                &["PLAY", "PLAY.first"],
                &names
            ),
            ["PLAY", "PLAY.first", "PLAY.first.top", "ACTOR", "other.ACT"]
        );
    }

    #[test]
    fn a_branch_that_moved_out_of_a_scene_that_is_still_there_is_renamed_alone() {
        let names = ["A", "A.b", "A.b.top", "A.c"];
        assert_eq!(
            called(&[["A.b", "C.b"]], &["A", "C", "C.b"], &names),
            ["A", "C.b", "C.b.top", "A.c"]
        );
    }

    #[test]
    fn a_flow_that_is_still_there_keeps_its_name_and_the_first_place_found_counts() {
        assert_eq!(called(&[["a", "b"]], &["a", "b"], &["a"]), ["a"]);
        assert_eq!(called(&[["a", "b"]], &[], &["a"]), ["a"]);
        let moved = [["a", "b"], ["a", "c"], ["a.x", "d"]];
        assert_eq!(
            called(&moved, &["b", "c", "d"], &["a", "a.x", "a.y"]),
            ["b", "d", "b.y"]
        );
    }
}
