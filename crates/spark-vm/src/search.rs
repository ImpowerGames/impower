//! What a caller that explores a story gives a VM and learns from it: verdicts on the story's decisions, and what a stretch of the story wrote.
//!
//! A [`Script`] holds the verdicts that wait, each under its decision site. The verdicts of one site are taken in the order they were given, whatever happens at other sites, and a verdict that was taken is gone. The script is the caller's and no part of the story: a snapshot does not hold it, and going back to one gives no verdict back.

use alloc::boxed::Box;
use alloc::collections::{BTreeMap, VecDeque};
use alloc::vec::Vec;

use spark_program::Address;

use crate::refs::TableRefId;

/// What a caller has a story decide at one site, in the place of what the story or its player would.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    /// The condition at a site holds, or does not.
    Condition {
        /// The decision site: the address of the condition's conditional jump, as [`ConditionTaken::site`](crate::ConditionTaken::site) and a decision stop give it.
        site: Address,
        /// Whether the condition holds.
        value: bool,
    },
    /// A choice of the menu at a site is taken.
    Choice {
        /// The menu's site, as [`Menu::site`](crate::Menu::site) gives it.
        site: Option<Address>,
        /// The address of the instruction that raised the choice.
        choice: Address,
    },
}

/// How many verdicts were taken at one site.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SiteCursor<S> {
    /// The site.
    pub site: S,
    /// How many of its verdicts were taken.
    pub taken: u32,
}

/// How much of the verdicts a caller gave was taken since they were last set.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DecisionCursors {
    /// How many verdicts were taken in all.
    pub taken: u32,
    /// Each site at which a verdict on a condition was taken, in the order of the sites.
    pub conditions: Vec<SiteCursor<Address>>,
    /// Each menu's site at which a verdict on a choice was taken, in the order of the sites.
    pub choices: Vec<SiteCursor<Option<Address>>>,
}

/// What a run does at a decision site at which no verdict on a condition waits.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Decisions {
    /// The condition takes the value it has.
    #[default]
    Take,
    /// The run stops before the site, so that its caller can decide.
    Pause,
}

/// What a run does at the end of a line.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Beats {
    /// It stops, and hands its caller the line's beat.
    #[default]
    Stop,
    /// It goes on with the next line. What the line showed is dropped, and copied for nobody.
    Pass,
}

/// What a story did in a stretch of running.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct WriteSummary {
    /// The name of each global that was assigned, once.
    pub globals: Vec<Box<[u8]>>,
    /// Each table that was written, once.
    pub tables: Vec<TableRefId>,
    /// How many captured variables were written.
    pub captures: u32,
    /// The count id of the symbol of each visit that was counted, in the order they were.
    pub visits: Vec<u32>,
    /// How many calls the story made, of functions of the script and of those of the library that are neither an operator nor a part of how a line is written.
    pub calls: u64,
    /// Whether the state of the random generator changed, by a draw or by a new seed.
    pub random: bool,
}

/// The verdicts of one site.
#[derive(Clone, Debug)]
struct Queue<V> {
    waiting: VecDeque<V>,
    taken: u32,
}

/// Verdicts of one kind, by their sites.
#[derive(Clone, Debug)]
pub(crate) struct Queues<S, V>(BTreeMap<S, Queue<V>>);

impl<S, V> Default for Queues<S, V> {
    fn default() -> Self {
        Self(BTreeMap::new())
    }
}

impl<S: Copy + Ord, V: Copy> Queues<S, V> {
    /// Adds a verdict after those that wait at `site`.
    fn add(&mut self, site: S, verdict: V) {
        let queue = self.0.entry(site).or_insert_with(|| Queue {
            waiting: VecDeque::new(),
            taken: 0,
        });
        queue.waiting.push_back(verdict);
    }

    /// Takes the verdict that waits first at `site`.
    fn take(&mut self, site: S) -> Option<V> {
        let queue = self.0.get_mut(&site)?;
        let verdict = queue.waiting.pop_front()?;
        queue.taken = queue.taken.saturating_add(1);
        Some(verdict)
    }

    fn cursors(&self) -> Vec<SiteCursor<S>> {
        let sites = self.0.iter().filter(|(_, queue)| queue.taken > 0);
        let cursors = sites.map(|(site, queue)| SiteCursor {
            site: *site,
            taken: queue.taken,
        });
        cursors.collect()
    }
}

/// The verdicts that a caller gave a story and that it has not taken yet, and how many it took.
#[derive(Clone, Debug, Default)]
pub(crate) struct Script {
    conditions: Queues<Address, bool>,
    choices: Queues<Option<Address>, Address>,
    taken: u32,
}

impl Script {
    /// Adds `verdicts` after those that wait.
    pub(crate) fn extend(&mut self, verdicts: &[Verdict]) {
        for verdict in verdicts {
            match *verdict {
                Verdict::Condition { site, value } => self.conditions.add(site, value),
                Verdict::Choice { site, choice } => self.choices.add(site, choice),
            }
        }
    }

    /// Whether a verdict on the condition at `site` waits.
    pub(crate) fn decides(&self, site: Address) -> bool {
        let queue = self.conditions.0.get(&site);
        queue.is_some_and(|queue| !queue.waiting.is_empty())
    }

    /// Takes the verdict that waits first for the condition at `site`.
    pub(crate) fn take_condition(&mut self, site: Address) -> Option<bool> {
        let verdict = self.conditions.take(site)?;
        self.taken = self.taken.saturating_add(1);
        Some(verdict)
    }

    /// Takes the verdict that waits first for the menu at `site`: the instruction that raised the choice to take.
    pub(crate) fn take_choice(&mut self, site: Option<Address>) -> Option<Address> {
        let verdict = self.choices.take(site)?;
        self.taken = self.taken.saturating_add(1);
        Some(verdict)
    }

    /// Takes out the verdicts on menus, so that no menu is decided until [`Script::put_choices_back`] has them again.
    pub(crate) fn set_choices_aside(&mut self) -> Queues<Option<Address>, Address> {
        core::mem::take(&mut self.choices)
    }

    /// Has the verdicts on menus be `choices`, which were set aside.
    pub(crate) fn put_choices_back(&mut self, choices: Queues<Option<Address>, Address>) {
        self.choices = choices;
    }

    /// How much of the script was taken.
    pub(crate) fn cursors(&self) -> DecisionCursors {
        DecisionCursors {
            taken: self.taken,
            conditions: self.conditions.cursors(),
            choices: self.choices.cursors(),
        }
    }
}

#[cfg(test)]
mod tests {
    use spark_program::{Address, ChunkId};

    use super::{DecisionCursors, Script, SiteCursor, Verdict};

    fn at(offset: u32) -> Address {
        Address::new(ChunkId::new(1), offset)
    }

    fn condition(site: u32, value: bool) -> Verdict {
        Verdict::Condition {
            site: at(site),
            value,
        }
    }

    #[test]
    fn the_verdicts_of_a_site_are_taken_in_order_whatever_waits_at_other_sites() {
        let mut script = Script::default();
        script.extend(&[condition(4, true), condition(2, false), condition(4, false)]);
        assert_eq!(script.cursors(), DecisionCursors::default());

        assert!(script.decides(at(4)));
        assert_eq!(script.take_condition(at(4)), Some(true));
        assert_eq!(script.take_condition(at(4)), Some(false));
        assert!(!script.decides(at(4)));
        assert_eq!(script.take_condition(at(4)), None);
        script.extend(&[condition(4, true)]);
        assert_eq!(script.take_condition(at(4)), Some(true));
        assert_eq!(script.take_condition(at(9)), None);

        let taken = SiteCursor {
            site: at(4),
            taken: 3,
        };
        let cursors = DecisionCursors {
            taken: 3,
            conditions: [taken].into(),
            choices: [].into(),
        };
        assert_eq!(script.cursors(), cursors);
    }

    #[test]
    fn a_verdict_on_a_menu_waits_apart_from_one_on_a_condition_at_the_same_site() {
        let mut script = Script::default();
        let choice = |site| Verdict::Choice {
            site,
            choice: at(7),
        };
        script.extend(&[choice(Some(at(4))), choice(None)]);

        assert!(!script.decides(at(4)));
        assert_eq!(script.take_condition(at(4)), None);
        assert_eq!(script.take_choice(None), Some(at(7)));
        assert_eq!(script.take_choice(Some(at(4))), Some(at(7)));
        assert_eq!(script.take_choice(None), None);

        let taken = [None, Some(at(4))].map(|site| SiteCursor { site, taken: 1 });
        assert_eq!(script.cursors().choices, taken);
        assert_eq!(script.cursors().taken, 2);
    }
}
