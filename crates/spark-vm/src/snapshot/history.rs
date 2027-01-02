//! The beat history: the points of a story that a rewind can return to, and the beat the story is in.
//!
//! A [`BeatHistory`] is a list of records, the oldest first, of which it keeps the newest few. Each names the snapshot of a point the story began a beat from, and the [`Beat`](super::store::Beat) that the point stands for. A run that records gives it the point its beat begins from and, where a line ended, the point it ended at. That last one is the point the next beat begins from as well, unless something is written before it does, so it is not settled until then: a snapshot that comes after it takes its place in the same record.
//!
//! While the story is inside a beat, the snapshot of the beat's start is held here, and it is what the beat is captured as. A menu is the end of no line, so the start of its beat stands for the menu, and a choice taken from it is noted on that beat's record.
//!
//! A save is written of some of these records, or of a beat that has none: [`ToSave`] is the list, which [`BeatHistory::to_save`] and [`BeatHistory::to_save_at`] make.
//!
//! The history holds each snapshot it names, and a record's beat, in the [`Snapshots`] that every operation is given.

use alloc::collections::VecDeque;
use alloc::vec::Vec;
use core::mem;

use spark_program::Address;

use super::store::{AfterChoice, Beat, BeatId, Snapshots};
use super::{BeatRecord, SaveHistory, SnapshotId};

/// One point of the history.
#[derive(Clone, Copy, Debug)]
struct Record {
    snapshot: SnapshotId,
    beat: BeatId,
}

/// The beat a story stands at, for as long as it executes nothing.
#[derive(Clone, Copy, Debug)]
struct Current {
    beat: BeatId,
    /// How many instructions the story had executed when it came to stand there.
    executed: u64,
}

/// The newest record of a history before a save was written, for [`BeatHistory::take_back`]. It holds the record's snapshot and beat until [`Newest::end`].
#[derive(Clone, Copy, Debug)]
pub(crate) struct Newest {
    record: Option<Record>,
    unsettled: bool,
}

impl Newest {
    /// Ends the holds on the record's snapshot and beat.
    pub(crate) fn end<S>(self, snapshots: &mut Snapshots<S>) {
        if let Some(record) = self.record {
            forget(snapshots, record);
        }
    }
}

/// The beats that a save holds, the oldest first, and the choice taken after the newest of them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ToSave {
    /// Each beat, as the snapshot of its start and what its record says of it.
    pub(crate) beats: Vec<(SnapshotId, Beat)>,
    /// The instruction that raised the choice.
    pub(crate) chosen: Option<Address>,
}

/// The beats of one story that can be returned to.
#[derive(Debug)]
pub(crate) struct BeatHistory {
    records: VecDeque<Record>,
    /// How many records it keeps, which is at least one.
    most: usize,
    /// Whether the newest record may still be given another snapshot, because the beat that begins there has not begun.
    unsettled: bool,
    current: Option<Current>,
    /// The snapshot of the start of the beat the story is inside, where a run kept it.
    start: Option<SnapshotId>,
    /// The choice the story took last, where it has not begun a beat since.
    chosen: Option<AfterChoice>,
    /// The choice the story took right before the beat it is inside.
    entered_by: Option<AfterChoice>,
}

impl BeatHistory {
    /// A history of no record, which keeps the newest `most`, or the newest one where that is 0.
    pub(crate) fn new(most: u32) -> Self {
        Self {
            records: VecDeque::new(),
            most: most.max(1) as usize,
            unsettled: false,
            current: None,
            start: None,
            chosen: None,
            entered_by: None,
        }
    }

    /// The beats that a save of the story holds while it stands where no snapshot has to be taken of it: inside a beat whose start was kept, or right after a choice. `None` where it stands between two beats. A story that a limit stopped inside the first beat after a choice, as `is_paused` says, is saved as it stood right after the choice.
    pub(crate) fn to_save<S>(&self, snapshots: &Snapshots<S>, is_paused: bool) -> Option<ToSave> {
        let chosen = if self.start.is_some() {
            self.entered_by.filter(|_| is_paused)
        } else {
            self.chosen
        };
        let last = chosen.map(|chosen| chosen.menu).or(self.start)?;
        Some(ToSave {
            beats: self.up_to(snapshots, last, None),
            chosen: chosen.and_then(|chosen| chosen.choice),
        })
    }

    /// The beats that a save of the story holds where it stands between two beats, at `live`, a snapshot of it. `still` says whether the story was at that snapshot already.
    pub(crate) fn save_at_rest<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        live: SnapshotId,
        still: Still,
        executed: u64,
    ) -> ToSave {
        self.adopt(snapshots, live, still, executed);
        if self.record_of(live).is_none() && self.unsettled {
            self.push(snapshots, live, true);
        }
        let mut beats = self.up_to(snapshots, live, None);
        if self.record_of(live).is_none() {
            let before = self.records.iter();
            let before = before.map(|record| (record.snapshot, said(snapshots, record.beat)));
            beats = before.chain(beats).collect();
        }
        ToSave {
            beats,
            chosen: None,
        }
    }

    /// The newest record as it is, and what is said of it.
    pub(crate) fn newest<S>(&self, snapshots: &mut Snapshots<S>) -> Newest {
        let record = self.records.back().copied();
        if let Some(record) = record {
            snapshots.hold(record.snapshot);
            snapshots.hold_beat(record.beat);
        }
        Newest {
            record,
            unsettled: self.unsettled,
        }
    }

    /// Undoes what [`BeatHistory::save_at_rest`] did for `live`, where the newest record was `was` before it and no save was written.
    pub(crate) fn take_back<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        live: SnapshotId,
        was: Newest,
    ) {
        let added = |record: &Record| was.record.is_none_or(|was| was.beat != record.beat);
        if self.records.back().is_some_and(added) {
            let kept = self.records.len().saturating_sub(1);
            self.keep_first(snapshots, kept);
        } else if let Some(record) = was.record.filter(|record| record.snapshot != live) {
            let place = self.records.len().saturating_sub(1);
            self.point(snapshots, place, record.snapshot);
        }
        self.unsettled = was.unsettled;
    }

    /// The beats that a save of `snapshot` holds, of which `history` says how many. A snapshot after a choice stands for the menu's beat and the choice, which `now` gives in the program of now.
    pub(crate) fn to_save_at<S>(
        &self,
        snapshots: &Snapshots<S>,
        snapshot: SnapshotId,
        history: SaveHistory,
        now: impl FnOnce(Address) -> Option<Address>,
    ) -> ToSave {
        let after = snapshots.after(snapshot);
        let beat = after.map_or(snapshot, |after| after.menu);
        let chosen = after.and_then(|after| after.choice).and_then(now);
        let mut beats = self.up_to(snapshots, beat, chosen);
        if history != SaveHistory::History {
            beats.drain(..beats.len().saturating_sub(1));
        }
        if history == SaveHistory::Reached
            && let Some((_, beat)) = beats.last_mut()
        {
            beat.decisions = chosen.into_iter().collect();
        }
        ToSave { beats, chosen }
    }

    /// The records up to that of `snapshot`, or the beat of `snapshot` alone where it has none, with `chosen` among what was decided there.
    fn up_to<S>(
        &self,
        snapshots: &Snapshots<S>,
        snapshot: SnapshotId,
        chosen: Option<Address>,
    ) -> Vec<(SnapshotId, Beat)> {
        let is_it = |record: &Record| record.snapshot == snapshot;
        if let Some(place) = self.records.iter().rposition(is_it) {
            let records = self.records.iter().take(place.saturating_add(1));
            return records
                .map(|record| (record.snapshot, said(snapshots, record.beat)))
                .collect();
        }
        let beat = snapshots.beat_of(snapshot);
        let mut beat = beat.map(|beat| said(snapshots, beat)).unwrap_or_default();
        if let Some(chosen) = chosen
            && !beat.decisions.contains(&chosen)
        {
            beat.decisions.push(chosen);
        }
        Vec::from([(snapshot, beat)])
    }

    /// The snapshot of the start of the beat the story is inside, where a run kept it.
    pub(crate) const fn start(&self) -> Option<SnapshotId> {
        self.start
    }

    /// The records, the oldest first.
    pub(crate) fn records<S>(&self, snapshots: &Snapshots<S>) -> Vec<BeatRecord> {
        let records = self.records.iter().map(|record| {
            let beat = snapshots.beat(record.beat).cloned().unwrap_or_default();
            BeatRecord {
                snapshot: record.snapshot,
                waited: beat.waited,
                rewind_floor: beat.rewind_floor,
                decisions_fixed: beat.decisions_fixed,
                decisions: beat.decisions,
            }
        });
        records.collect()
    }

    /// Begins a beat at `start`, a snapshot of the story as it stands, which has executed `executed` instructions. `still` says whether the story was at that snapshot already.
    pub(crate) fn begin_beat<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        start: SnapshotId,
        still: Still,
        executed: u64,
    ) {
        self.adopt(snapshots, start, still, executed);
        snapshots.hold(start);
        self.end_start(snapshots);
        self.start = Some(start);
        self.push(snapshots, start, false);
        self.entered_by = self.chosen.take();
        self.leave(snapshots);
    }

    /// Notes that the story goes on, and no longer stands at the beat it stood at.
    pub(crate) fn leave<S>(&mut self, snapshots: &mut Snapshots<S>) {
        if let Some(current) = self.current.take() {
            snapshots.let_beat_go(current.beat);
        }
    }

    /// Forgets the start of the beat the story was inside, which has ended.
    pub(crate) fn end_start<S>(&mut self, snapshots: &mut Snapshots<S>) {
        if let Some(start) = self.start.take() {
            snapshots.let_go(start);
        }
        if let Some(chosen) = self.entered_by.take() {
            snapshots.let_go(chosen.menu);
        }
    }

    /// Records `end`, a snapshot of the story as a line left it. The record is settled once the next beat begins.
    pub(crate) fn end_beat<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        end: SnapshotId,
        executed: u64,
    ) {
        self.adopt(snapshots, end, Still::Moved, executed);
        self.push(snapshots, end, true);
        if let Some(beat) = self.records.back().map(|record| record.beat) {
            self.stand_at(snapshots, beat, executed);
        }
    }

    /// Notes that the story took the choice that the instruction at `choice` raised, from the menu of the beat it is inside: on the beat's record, in the place of what was decided there, where the beat is on the history.
    pub(crate) fn choose<S>(&mut self, snapshots: &mut Snapshots<S>, choice: Address) {
        self.leave(snapshots);
        self.forget_choice(snapshots);
        let menu = self.start.and_then(|start| self.record_of(start));
        if let Some(record) = menu {
            if let Some(beat) = snapshots.beat_mut(record.beat) {
                beat.decisions = Vec::from([choice]);
            }
            let menu = record.snapshot;
            let choice = Some(choice);
            self.follow_choice(snapshots, AfterChoice { menu, choice });
        }
        self.end_start(snapshots);
    }

    /// Notes that the story was placed elsewhere, or stopped, by something that is no part of a beat. The records stay.
    pub(crate) fn start_over<S>(&mut self, snapshots: &mut Snapshots<S>) {
        self.leave(snapshots);
        self.end_start(snapshots);
        self.forget_choice(snapshots);
    }

    /// Goes on in the next version of the program, where the story stands at none of the beats: the records stay, each with the choices that `now` makes of those made at its beat.
    pub(crate) fn go_on_in_program<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        now: impl FnMut(Address) -> Option<Address>,
    ) {
        self.start_over(snapshots);
        self.unsettled = false;
        snapshots.translate_decisions(now);
    }

    /// Forgets everything.
    pub(crate) fn clear<S>(&mut self, snapshots: &mut Snapshots<S>) {
        self.start_over(snapshots);
        self.keep_first(snapshots, 0);
        self.unsettled = false;
    }

    /// Makes `snapshot`, which the story stands at, stand for the beat the story is at, and notes on it the choice the story took last. The newest record names it from now on where it is that beat's.
    pub(crate) fn capture_beat<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        snapshot: SnapshotId,
        still: Still,
        executed: u64,
    ) {
        self.adopt(snapshots, snapshot, still, executed);
        if let Some(chosen) = self.chosen {
            snapshots.set_after(snapshot, chosen);
        }
    }

    /// Holds `start`, a snapshot of the same state, as the start of the beat the story is inside, in the place of the one held for it, and in the place of that one in its record.
    pub(crate) fn replace_start<S>(&mut self, snapshots: &mut Snapshots<S>, start: SnapshotId) {
        let Some(was) = self.start else {
            return;
        };
        let place = self.records.iter().rposition(|held| held.snapshot == was);
        if let Some(place) = place {
            self.point(snapshots, place, start);
        }
        snapshots.hold(start);
        snapshots.let_go(was);
        self.start = Some(start);
    }

    /// Cuts the history back to `snapshot`, which the story went back to: to the record of it or of its beat, which names it from now on, or to those whose snapshots were taken before it where it has none. A snapshot after a choice leaves the story as having just taken that choice, which is what `now` makes of the one the snapshot names.
    pub(crate) fn go_back<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        snapshot: SnapshotId,
        executed: u64,
        now: impl FnOnce(Address) -> Option<Address>,
    ) {
        self.start_over(snapshots);
        let beat = snapshots.beat_of(snapshot);
        let is_its = |record: &Record| record.snapshot == snapshot || Some(record.beat) == beat;
        if let Some(place) = self.records.iter().rposition(is_its) {
            self.point(snapshots, place, snapshot);
            self.keep_first(snapshots, place.saturating_add(1));
        } else {
            let before = |record: &&Record| snapshots.is_before(record.snapshot, snapshot);
            let kept = self.records.iter().take_while(before).count();
            self.keep_first(snapshots, kept);
        }
        self.unsettled = false;
        if let Some(beat) = beat {
            self.stand_at(snapshots, beat, executed);
        }
        if let Some(after) = snapshots.after(snapshot) {
            let beat = snapshots.beat_of(after.menu);
            let is_menu =
                |record: &&Record| record.snapshot == after.menu || Some(record.beat) == beat;
            let record = self.records.iter().find(is_menu);
            let menu = record.map_or(after.menu, |record| record.snapshot);
            let choice = after.choice.and_then(now);
            self.follow_choice(snapshots, AfterChoice { menu, choice });
        }
    }

    /// Makes `loaded` the one record there is, for a beat of its own that says what `of`, the snapshot it was loaded from, says of its beat. The record is settled once the next beat begins.
    pub(crate) fn load<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        loaded: SnapshotId,
        of: SnapshotId,
        executed: u64,
    ) {
        let record = self.record_of(of).map(|record| record.beat);
        let beat = record.or_else(|| snapshots.beat_of(of));
        let beat = beat.and_then(|beat| snapshots.beat(beat)).cloned();
        let beat = snapshots.add_beat(beat.unwrap_or_default());
        self.clear(snapshots);
        snapshots.set_beat(loaded, beat);
        snapshots.hold(loaded);
        self.records.push_back(Record {
            snapshot: loaded,
            beat,
        });
        self.unsettled = true;
        self.stand_at(snapshots, beat, executed);
    }

    /// Makes `loaded` the only records there are, the oldest first, each a snapshot and what is said of the beat that begins there. The story stands at the newest, whose record is settled once the next beat begins, or right after the choice `chosen` of that beat's menu, which it is about to take again.
    pub(crate) fn load_all<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        loaded: Vec<(SnapshotId, Beat)>,
        chosen: Option<Address>,
        executed: u64,
    ) {
        self.clear(snapshots);
        let dropped = loaded.len().saturating_sub(self.most);
        for (snapshot, said) in loaded.into_iter().skip(dropped) {
            let beat = snapshots.add_beat(said);
            snapshots.set_beat(snapshot, beat);
            snapshots.hold(snapshot);
            self.records.push_back(Record { snapshot, beat });
        }
        self.unsettled = chosen.is_none();
        if let Some(newest) = self.records.back().copied().filter(|_| self.unsettled) {
            self.stand_at(snapshots, newest.beat, executed);
        }
    }

    /// The newest record of `snapshot`.
    fn record_of(&self, snapshot: SnapshotId) -> Option<Record> {
        let mut records = self.records.iter().rev();
        records.find(|record| record.snapshot == snapshot).copied()
    }

    /// Makes `snapshot` stand for the beat the story is at. Where the story is at none that it knows of, and has not moved since it was at `snapshot`, the snapshot keeps the beat it stands for.
    fn adopt<S>(
        &mut self,
        snapshots: &mut Snapshots<S>,
        snapshot: SnapshotId,
        still: Still,
        executed: u64,
    ) {
        let current = self.current.filter(|current| current.executed == executed);
        let at_snapshot = match still {
            Still::At(at) => snapshots.beat_of(at),
            Still::Moved => None,
        };
        let Some(beat) = current.map(|current| current.beat).or(at_snapshot) else {
            return;
        };
        if snapshots.beat_of(snapshot) == Some(beat) {
            return;
        }
        snapshots.set_beat(snapshot, beat);
        let newest = self.records.len().checked_sub(1);
        if let Some(newest) = newest
            && self
                .records
                .back()
                .is_some_and(|record| record.beat == beat)
        {
            self.point(snapshots, newest, snapshot);
        }
    }

    /// Adds a record of `snapshot`, or gives the newest record that snapshot where it is not settled. A new record says of its beat what the beat the snapshot stood for said. A point where the story `waited` is not settled, and one a beat begins from is.
    fn push<S>(&mut self, snapshots: &mut Snapshots<S>, snapshot: SnapshotId, waited: bool) {
        let unsettled = mem::replace(&mut self.unsettled, waited);
        if let Some(newest) = self.records.back().copied() {
            if newest.snapshot == snapshot {
                self.unsettled = waited && unsettled;
                return;
            }
            if unsettled {
                let place = self.records.len().saturating_sub(1);
                self.point(snapshots, place, snapshot);
                return;
            }
        }
        let was = snapshots.beat_of(snapshot);
        let was = was.and_then(|beat| snapshots.beat(beat)).cloned();
        let mut beat = was.unwrap_or_default();
        beat.waited |= waited;
        let beat = snapshots.add_beat(beat);
        snapshots.set_beat(snapshot, beat);
        snapshots.hold(snapshot);
        self.records.push_back(Record { snapshot, beat });
        while self.records.len() > self.most {
            if let Some(oldest) = self.records.pop_front() {
                forget(snapshots, oldest);
            }
        }
    }

    /// Makes the record at `place` name `snapshot`, which stands for the record's beat from now on.
    fn point<S>(&mut self, snapshots: &mut Snapshots<S>, place: usize, snapshot: SnapshotId) {
        if let Some(record) = self.records.get_mut(place) {
            snapshots.set_beat(snapshot, record.beat);
            snapshots.hold(snapshot);
            snapshots.let_go(record.snapshot);
            record.snapshot = snapshot;
        }
    }

    /// Drops every record past the first `count`.
    fn keep_first<S>(&mut self, snapshots: &mut Snapshots<S>, count: usize) {
        while self.records.len() > count {
            if let Some(newest) = self.records.pop_back() {
                forget(snapshots, newest);
            }
        }
    }

    /// Notes that the story stands at `beat`.
    fn stand_at<S>(&mut self, snapshots: &mut Snapshots<S>, beat: BeatId, executed: u64) {
        snapshots.hold_beat(beat);
        self.leave(snapshots);
        self.current = Some(Current { beat, executed });
    }

    /// Notes the choice the story took last.
    fn follow_choice<S>(&mut self, snapshots: &mut Snapshots<S>, chosen: AfterChoice) {
        snapshots.hold(chosen.menu);
        self.forget_choice(snapshots);
        self.chosen = Some(chosen);
    }

    /// Notes that the story is no longer as the choice it took last left it, as where a caller wrote to it, so that a save and a snapshot hold it as it stands.
    pub(crate) fn forget_choice<S>(&mut self, snapshots: &mut Snapshots<S>) {
        if let Some(chosen) = self.chosen.take() {
            snapshots.let_go(chosen.menu);
        }
    }

    /// Notes that what the story executed until now, `executed` instructions in all, was a call that left it where it stood, `before` having been executed when the call began.
    pub(crate) const fn stay(&mut self, before: u64, executed: u64) {
        if let Some(current) = &mut self.current
            && current.executed == before
        {
            current.executed = executed;
        }
    }
}

/// Whether a story stands at a snapshot it was captured as or went back to, with nothing executed or written since.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Still {
    /// It does.
    At(SnapshotId),
    /// It does not.
    Moved,
}

/// What is said of `beat`.
fn said<S>(snapshots: &Snapshots<S>, beat: BeatId) -> Beat {
    snapshots.beat(beat).cloned().unwrap_or_default()
}

/// Ends the holds of a record that is dropped.
fn forget<S>(snapshots: &mut Snapshots<S>, record: Record) {
    snapshots.let_go(record.snapshot);
    snapshots.let_beat_go(record.beat);
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_program::Address;

    use super::{BeatHistory, Still};
    use crate::snapshot::{BeatRecord, SnapshotId, Snapshots};

    /// A history beside its snapshots, and a count of instructions that goes up with each move.
    struct Told {
        snapshots: Snapshots<()>,
        history: BeatHistory,
        executed: u64,
    }

    impl Told {
        fn keeping(most: u32) -> Self {
            Self {
                snapshots: Snapshots::default(),
                history: BeatHistory::new(most),
                executed: 0,
            }
        }

        fn snapshot(&mut self) -> SnapshotId {
            let snapshot = self.snapshots.add((), None);
            self.snapshots.own(snapshot);
            self.snapshots.let_go(snapshot);
            snapshot
        }

        /// Plays a line that begins at `start` and gives the snapshot of its end.
        fn line(&mut self, start: SnapshotId) -> SnapshotId {
            let still = Still::At(start);
            let snapshots = &mut self.snapshots;
            self.history
                .begin_beat(snapshots, start, still, self.executed);
            self.executed += 1;
            self.history.end_start(snapshots);
            let end = self.snapshot();
            self.history
                .end_beat(&mut self.snapshots, end, self.executed);
            end
        }

        fn records(&self) -> Vec<BeatRecord> {
            self.history.records(&self.snapshots)
        }

        fn recorded(&self) -> Vec<(SnapshotId, bool)> {
            let records = self.records().into_iter();
            records
                .map(|record| (record.snapshot, record.waited))
                .collect()
        }

        fn go_back(&mut self, to: SnapshotId) {
            self.history
                .go_back(&mut self.snapshots, to, self.executed, Some);
        }
    }

    fn choice(number: i64) -> Address {
        Address::from_number(number).unwrap()
    }

    #[test]
    fn the_end_of_a_line_is_the_start_of_the_next_and_one_record() {
        let mut told = Told::keeping(10);
        let start = told.snapshot();
        let first = told.line(start);
        let second = told.line(first);

        assert_eq!(
            told.recorded(),
            [(start, false), (first, true), (second, true)]
        );
    }

    #[test]
    fn a_beat_that_begins_after_a_write_takes_the_place_of_where_the_line_before_it_ended() {
        let mut told = Told::keeping(10);
        let start = told.snapshot();
        let ended = told.line(start);
        let written = told.snapshot();
        let snapshots = &mut told.snapshots;
        told.history.begin_beat(snapshots, written, Still::Moved, 1);

        assert_eq!(told.recorded(), [(start, false), (written, true)]);
        assert!(!told.recorded().contains(&(ended, true)));
    }

    #[test]
    fn only_the_newest_records_are_kept_and_what_they_held_is_let_go() {
        let mut told = Told::keeping(2);
        let start = told.snapshot();
        let first = told.line(start);
        let second = told.line(first);
        told.snapshots.release(start);
        told.snapshots.release(first);

        assert_eq!(told.recorded(), [(first, true), (second, true)]);
        assert!(!told.snapshots.contains(start) && told.snapshots.contains(first));

        told.snapshots.release(second);
        told.history.clear(&mut told.snapshots);
        assert_eq!(told.snapshots.counts(), (0, 0));
    }

    #[test]
    fn a_choice_is_noted_on_its_menu_s_record_and_on_what_is_captured_after_it() {
        let mut told = Told::keeping(10);
        let menu = told.snapshot();
        let still = Still::At(menu);
        told.history.begin_beat(&mut told.snapshots, menu, still, 0);
        told.history.choose(&mut told.snapshots, choice(3));
        let after = told.snapshot();
        told.history
            .capture_beat(&mut told.snapshots, after, Still::Moved, 1);

        assert_eq!(told.records()[0].decisions, [choice(3)]);
        assert_eq!(told.snapshots.needs(after), Some(vec![menu]));

        told.go_back(menu);
        assert_eq!(told.records()[0].decisions, [choice(3)]);
        told.history.begin_beat(&mut told.snapshots, menu, still, 1);
        told.history.choose(&mut told.snapshots, choice(5));
        assert_eq!(told.records()[0].decisions, [choice(5)]);

        told.go_back(after);
        let again = told.snapshot();
        told.history
            .capture_beat(&mut told.snapshots, again, Still::Moved, 1);
        assert_eq!(told.snapshots.needs(again), Some(vec![menu]));
    }

    #[test]
    fn going_back_cuts_the_history_at_the_beat_or_at_what_was_taken_before() {
        let mut told = Told::keeping(10);
        let start = told.snapshot();
        let first = told.line(start);
        let between = told.snapshot();
        let second = told.line(first);

        told.go_back(second);
        assert_eq!(told.recorded().len(), 3);

        told.go_back(between);
        assert_eq!(told.recorded(), [(start, false), (first, true)]);

        told.go_back(first);
        let again = told.snapshot();
        told.history
            .capture_beat(&mut told.snapshots, again, Still::At(first), 9);
        assert_eq!(told.recorded(), [(start, false), (again, true)]);
        told.go_back(first);
        assert_eq!(told.recorded(), [(start, false), (first, true)]);
    }

    #[test]
    fn a_loaded_snapshot_is_the_one_record_with_what_was_decided_at_its_beat() {
        let mut told = Told::keeping(10);
        let start = told.snapshot();
        let menu = told.line(start);
        let still = Still::At(menu);
        told.history.begin_beat(&mut told.snapshots, menu, still, 1);
        told.history.choose(&mut told.snapshots, choice(3));
        let loaded = told.snapshot();

        told.history.load(&mut told.snapshots, loaded, menu, 2);

        let records = told.records();
        assert_eq!(told.recorded(), [(loaded, true)]);
        assert_eq!(records[0].decisions, [choice(3)]);
    }

    #[test]
    fn the_start_of_a_beat_is_held_until_the_beat_ends_and_can_be_replaced() {
        let mut told = Told::keeping(10);
        let start = told.snapshot();
        let still = Still::At(start);
        told.history
            .begin_beat(&mut told.snapshots, start, still, 0);
        let whole = told.snapshot();

        told.history.replace_start(&mut told.snapshots, whole);

        assert_eq!(told.history.start(), Some(whole));
        assert_eq!(told.recorded(), [(whole, false)]);
        told.snapshots.release(start);
        assert!(!told.snapshots.contains(start));
    }
}
