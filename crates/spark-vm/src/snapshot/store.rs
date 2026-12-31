//! Which snapshots there are, what each of them needs, and letting go of the ones nothing needs.
//!
//! [`Snapshots`] counts who holds a snapshot: its caller, a record of the history, the beat the story is in, a snapshot that builds on it and one that was taken after a choice of its menu. The last hold to end lets the snapshot go, and with it the snapshot's own holds on those it needs. So letting go costs what is let go, however many snapshots there are. A snapshot that was let go waits in [`Snapshots::take_freed`] as a [`Freed`], for whoever has to give up what it held elsewhere.
//!
//! A snapshot can stand for a [`Beat`], which its record in the history and every other snapshot of the same beat share, so each of them knows the choices made at the beat however the history went on. A beat is counted the same way.

use alloc::vec;
use alloc::vec::Vec;
use core::mem;

use spark_program::Address;

use super::SnapshotId;
use crate::heap::{Arena, Key, Marker, Trace};

/// How many deltas can stand between a snapshot and the keyframe it builds on.
const MOST_DELTAS: u32 = 64;

/// The menu that a snapshot was taken after a choice of.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct AfterChoice {
    /// The snapshot of the start of the menu's beat.
    pub(crate) menu: SnapshotId,
    /// The instruction that raised the choice, in the program the snapshot was taken in. `None` for a choice that an update of the program took away before then.
    pub(crate) choice: Option<Address>,
}

/// A beat that a snapshot stands for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct BeatId(Key);

/// What a record of the history says of its beat.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Beat {
    /// Whether the story rested where the beat began.
    pub(crate) waited: bool,
    /// Whether no rewind goes past it.
    pub(crate) rewind_floor: bool,
    /// Whether the choices made at it stay as they are.
    pub(crate) decisions_fixed: bool,
    /// The choices made at it.
    pub(crate) decisions: Vec<Address>,
}

/// One snapshot.
#[derive(Debug)]
struct Held<S> {
    captured: S,
    /// How many snapshots were taken before it.
    order: u64,
    /// The snapshot it is a delta on, or `None` for a keyframe.
    parent: Option<SnapshotId>,
    /// How many deltas stand between it and its keyframe, itself included.
    deltas: u32,
    after: Option<AfterChoice>,
    beat: Option<BeatId>,
    /// Whether its caller holds it.
    owned: bool,
    holds: u32,
}

/// A snapshot that was let go.
#[derive(Debug)]
pub(crate) struct Freed<S> {
    /// Its id, which names nothing any longer.
    pub(crate) snapshot: SnapshotId,
    /// The snapshot it was a delta on.
    pub(crate) parent: Option<SnapshotId>,
    /// What it had captured.
    pub(crate) captured: S,
}

/// The snapshots of one story, each with what it captured, an `S`.
#[derive(Debug)]
pub(crate) struct Snapshots<S> {
    held: Arena<Held<S>>,
    beats: Arena<(Beat, u32)>,
    taken: u64,
    freed: Vec<Freed<S>>,
}

impl<S> Default for Snapshots<S> {
    fn default() -> Self {
        Self {
            held: Arena::default(),
            beats: Arena::default(),
            taken: 0,
            freed: Vec::new(),
        }
    }
}

impl<S> Snapshots<S> {
    /// Adds a snapshot that captured `captured`, over `parent` where it is a delta. The answer holds it, until [`Snapshots::let_go`] ends that.
    pub(crate) fn add(&mut self, captured: S, parent: Option<SnapshotId>) -> SnapshotId {
        let over = parent.and_then(|parent| self.held.get(parent.0));
        let deltas = over.map_or(0, |over| over.deltas.saturating_add(1));
        if let Some(parent) = parent {
            self.hold(parent);
        }
        let order = self.taken;
        self.taken = order.saturating_add(1);
        SnapshotId(self.held.insert(Held {
            captured,
            order,
            parent,
            deltas,
            after: None,
            beat: None,
            owned: false,
            holds: 1,
        }))
    }

    /// What each snapshot that is kept captured, to change.
    pub(crate) fn all_captured_mut(&mut self) -> impl Iterator<Item = &mut S> {
        self.held.items_mut().map(|held| &mut held.captured)
    }

    /// Gives each beat the choices that `now` makes of those made at it, without the ones it makes nothing of.
    pub(crate) fn translate_decisions(&mut self, mut now: impl FnMut(Address) -> Option<Address>) {
        for (beat, _) in self.beats.items_mut() {
            let decisions = beat.decisions.iter();
            beat.decisions = decisions.filter_map(|choice| now(*choice)).collect();
        }
    }

    /// What a snapshot captured, or `None` for one that was let go.
    pub(crate) fn captured(&self, snapshot: SnapshotId) -> Option<&S> {
        self.held.get(snapshot.0).map(|held| &held.captured)
    }

    /// Whether no snapshot is kept.
    pub(crate) const fn is_empty(&self) -> bool {
        self.held.len() == 0
    }

    /// Whether the id names a snapshot that is kept.
    pub(crate) fn contains(&self, snapshot: SnapshotId) -> bool {
        self.held.contains(snapshot.0)
    }

    /// Whether a snapshot holds a whole story by itself.
    pub(crate) fn is_keyframe(&self, snapshot: SnapshotId) -> bool {
        let held = self.held.get(snapshot.0);
        held.is_some_and(|held| held.parent.is_none())
    }

    /// Whether a delta can be taken over a snapshot: it is kept, and the chain it ends is not as long as it gets.
    pub(crate) fn takes_delta(&self, snapshot: SnapshotId) -> bool {
        let held = self.held.get(snapshot.0);
        held.is_some_and(|held| held.deltas < MOST_DELTAS)
    }

    /// Whether `first` was taken before `second`.
    pub(crate) fn is_before(&self, first: SnapshotId, second: SnapshotId) -> bool {
        let order = |snapshot: SnapshotId| self.held.get(snapshot.0).map(|held| held.order);
        order(first) < order(second)
    }

    /// Keeps a snapshot for its caller, until [`Snapshots::release`].
    pub(crate) fn own(&mut self, snapshot: SnapshotId) {
        if let Some(held) = self.held.get_mut(snapshot.0)
            && !held.owned
        {
            held.owned = true;
            held.holds = held.holds.saturating_add(1);
        }
    }

    /// Ends the hold of a snapshot's caller. One that the caller does not hold is left alone.
    pub(crate) fn release(&mut self, snapshot: SnapshotId) {
        if let Some(held) = self.held.get_mut(snapshot.0)
            && held.owned
        {
            held.owned = false;
            self.let_go(snapshot);
        }
    }

    /// Holds a snapshot, until [`Snapshots::let_go`] is called for it once more.
    pub(crate) fn hold(&mut self, snapshot: SnapshotId) {
        if let Some(held) = self.held.get_mut(snapshot.0) {
            held.holds = held.holds.saturating_add(1);
        }
    }

    /// Ends one hold on a snapshot, and lets it go where that was the last, with each it needs that nothing else does.
    pub(crate) fn let_go(&mut self, snapshot: SnapshotId) {
        let mut ending = vec![snapshot];
        while let Some(snapshot) = ending.pop() {
            let Some(held) = self.held.get_mut(snapshot.0) else {
                continue;
            };
            held.holds = held.holds.saturating_sub(1);
            if held.holds > 0 {
                continue;
            }
            if let Some(held) = self.held.remove(snapshot.0) {
                ending.extend(held.parent);
                ending.extend(held.after.map(|after| after.menu));
                if let Some(beat) = held.beat {
                    self.let_beat_go(beat);
                }
                self.freed.push(Freed {
                    snapshot,
                    parent: held.parent,
                    captured: held.captured,
                });
            }
        }
    }

    /// The snapshots that were let go since this was last asked, each before the one it was a delta on.
    pub(crate) fn take_freed(&mut self) -> Vec<Freed<S>> {
        mem::take(&mut self.freed)
    }

    /// Notes the menu that a snapshot was taken after a choice of, in the place of any it was noted for.
    pub(crate) fn set_after(&mut self, snapshot: SnapshotId, after: AfterChoice) {
        let Some(held) = self.held.get_mut(snapshot.0) else {
            return;
        };
        let was = held.after.replace(after);
        self.hold(after.menu);
        if let Some(was) = was {
            self.let_go(was.menu);
        }
    }

    /// The menu that a snapshot was taken after a choice of.
    pub(crate) fn after(&self, snapshot: SnapshotId) -> Option<AfterChoice> {
        self.held.get(snapshot.0)?.after
    }

    /// The snapshots that a snapshot builds on, the newest first and its keyframe last. It is itself the first of them.
    pub(crate) fn chain(&self, snapshot: SnapshotId) -> Vec<SnapshotId> {
        let mut chain = Vec::new();
        let mut next = Some(snapshot).filter(|snapshot| self.contains(*snapshot));
        while let Some(snapshot) = next {
            chain.push(snapshot);
            next = self.held.get(snapshot.0).and_then(|held| held.parent);
        }
        chain
    }

    /// The snapshots on the way from `from` to `to`: those that either is built on, itself included, and the other is not. `None` where the two share no keyframe.
    pub(crate) fn between(&self, from: SnapshotId, to: SnapshotId) -> Option<Vec<SnapshotId>> {
        let [mut from, mut to] = [from, to].map(|snapshot| self.chain(snapshot));
        if from.is_empty() || from.last() != to.last() {
            return None;
        }
        while let (Some(last), Some(other)) = (from.last(), to.last())
            && last == other
        {
            from.pop();
            to.pop();
        }
        from.extend(to);
        Some(from)
    }

    /// The snapshots that a snapshot cannot do without: those it builds on, its keyframe first, and the menu's where it is one after a choice. `None` for one that was let go.
    pub(crate) fn needs(&self, snapshot: SnapshotId) -> Option<Vec<SnapshotId>> {
        let after = self.held.get(snapshot.0)?.after;
        let mut needs = self.chain(snapshot);
        needs.reverse();
        needs.pop();
        let menu = after.map(|after| after.menu);
        needs.extend(menu.filter(|menu| !needs.contains(menu)));
        Some(needs)
    }

    /// Adds a beat that nothing stands for yet. The answer holds it, until [`Snapshots::let_beat_go`] ends that.
    pub(crate) fn add_beat(&mut self, beat: Beat) -> BeatId {
        BeatId(self.beats.insert((beat, 1)))
    }

    /// A beat that a snapshot or a record stands for.
    pub(crate) fn beat(&self, beat: BeatId) -> Option<&Beat> {
        self.beats.get(beat.0).map(|(beat, _)| beat)
    }

    /// A beat, to note what was decided at it.
    pub(crate) fn beat_mut(&mut self, beat: BeatId) -> Option<&mut Beat> {
        self.beats.get_mut(beat.0).map(|(beat, _)| beat)
    }

    /// The beat a snapshot stands for.
    pub(crate) fn beat_of(&self, snapshot: SnapshotId) -> Option<BeatId> {
        self.held.get(snapshot.0)?.beat
    }

    /// Makes a snapshot stand for a beat, in the place of any it stood for.
    pub(crate) fn set_beat(&mut self, snapshot: SnapshotId, beat: BeatId) {
        let Some(held) = self.held.get_mut(snapshot.0) else {
            return;
        };
        let was = held.beat.replace(beat);
        self.hold_beat(beat);
        if let Some(was) = was {
            self.let_beat_go(was);
        }
    }

    /// Holds a beat, until [`Snapshots::let_beat_go`] is called for it once more.
    pub(crate) fn hold_beat(&mut self, beat: BeatId) {
        if let Some((_, holds)) = self.beats.get_mut(beat.0) {
            *holds = holds.saturating_add(1);
        }
    }

    /// Ends one hold on a beat, and forgets it where that was the last.
    pub(crate) fn let_beat_go(&mut self, beat: BeatId) {
        if let Some((_, holds)) = self.beats.get_mut(beat.0) {
            *holds = holds.saturating_sub(1);
            if *holds == 0 {
                self.beats.remove(beat.0);
            }
        }
    }

    /// How many snapshots and how many beats are kept.
    #[cfg(test)]
    pub(crate) const fn counts(&self) -> (usize, usize) {
        (self.held.len(), self.beats.len())
    }
}

impl<S: Trace> Trace for Snapshots<S> {
    fn trace(&self, marker: &mut Marker<'_>) {
        for (_, held) in self.held.iter() {
            held.captured.trace(marker);
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_program::Address;

    use super::{AfterChoice, Beat, MOST_DELTAS, SnapshotId, Snapshots};

    /// Adds a snapshot of the caller's.
    fn owned(
        snapshots: &mut Snapshots<char>,
        captured: char,
        parent: Option<SnapshotId>,
    ) -> SnapshotId {
        let snapshot = snapshots.add(captured, parent);
        snapshots.own(snapshot);
        snapshots.let_go(snapshot);
        snapshot
    }

    #[test]
    fn a_released_snapshot_is_kept_for_as_long_as_another_builds_on_it() {
        let mut snapshots = Snapshots::default();
        let whole = owned(&mut snapshots, 'a', None);
        let first = owned(&mut snapshots, 'b', Some(whole));
        let second = owned(&mut snapshots, 'c', Some(first));

        snapshots.release(whole);
        snapshots.release(first);
        assert!(snapshots.contains(whole) && snapshots.contains(first));
        assert!(snapshots.take_freed().is_empty());
        assert_eq!(snapshots.needs(second), Some(vec![whole, first]));

        snapshots.release(second);
        let freed = snapshots.take_freed().into_iter();
        let freed: Vec<_> = freed.map(|freed| (freed.captured, freed.parent)).collect();
        assert_eq!(freed, [('c', Some(first)), ('b', Some(whole)), ('a', None)]);
        assert_eq!(snapshots.counts(), (0, 0));
        assert_eq!(snapshots.needs(second), None);
    }

    #[test]
    fn releasing_a_snapshot_twice_ends_no_hold_but_the_caller_s() {
        let mut snapshots = Snapshots::default();
        let snapshot = owned(&mut snapshots, 'a', None);
        snapshots.hold(snapshot);
        snapshots.own(snapshot);

        snapshots.release(snapshot);
        snapshots.release(snapshot);

        assert!(snapshots.contains(snapshot));
        snapshots.let_go(snapshot);
        assert!(!snapshots.contains(snapshot));
    }

    #[test]
    fn a_snapshot_after_a_choice_keeps_and_needs_the_menu_s() {
        let mut snapshots = Snapshots::default();
        let menu = owned(&mut snapshots, 'a', None);
        let after = owned(&mut snapshots, 'b', None);
        let choice = Address::from_number(0).unwrap();
        snapshots.set_after(after, AfterChoice { menu, choice });
        snapshots.set_after(after, AfterChoice { menu, choice });
        snapshots.release(menu);

        assert_eq!(snapshots.needs(after), Some(vec![menu]));

        snapshots.release(after);
        assert_eq!(snapshots.counts(), (0, 0));
    }

    #[test]
    fn the_way_between_two_snapshots_leaves_out_what_both_build_on() {
        let mut snapshots = Snapshots::default();
        let whole = owned(&mut snapshots, 'a', None);
        let shared = owned(&mut snapshots, 'b', Some(whole));
        let left = owned(&mut snapshots, 'c', Some(shared));
        let right = owned(&mut snapshots, 'd', Some(shared));
        let further = owned(&mut snapshots, 'e', Some(right));
        let apart = owned(&mut snapshots, 'f', None);

        let between = |from, to| snapshots.between(from, to);
        assert_eq!(between(left, further), Some(vec![left, further, right]));
        assert_eq!(between(shared, further), Some(vec![further, right]));
        assert_eq!(between(left, left), Some(vec![]));
        assert_eq!(between(left, apart), None);
        assert!(snapshots.is_before(left, right) && !snapshots.is_before(right, left));
    }

    #[test]
    fn a_chain_of_deltas_ends_where_it_is_as_long_as_it_gets() {
        let mut snapshots = Snapshots::default();
        let mut last = owned(&mut snapshots, 'a', None);
        for _ in 0..MOST_DELTAS {
            assert!(snapshots.takes_delta(last));
            last = owned(&mut snapshots, 'b', Some(last));
        }

        assert!(!snapshots.takes_delta(last));
    }

    #[test]
    fn a_beat_is_forgotten_with_the_last_snapshot_that_stands_for_it() {
        let mut snapshots = Snapshots::default();
        let [first, second] = ['a', 'b'].map(|held| owned(&mut snapshots, held, None));
        let beat = snapshots.add_beat(Beat::default());
        snapshots.set_beat(first, beat);
        snapshots.set_beat(second, beat);
        snapshots.set_beat(second, beat);
        snapshots.let_beat_go(beat);

        snapshots.release(first);
        assert_eq!(snapshots.beat(beat), Some(&Beat::default()));

        snapshots.release(second);
        assert_eq!(snapshots.beat(beat), None);
        assert_eq!(snapshots.counts(), (0, 0));
    }
}
