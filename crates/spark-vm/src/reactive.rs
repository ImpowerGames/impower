//! Calls that record what they read, and the changes that make their results out of date.
//!
//! A caller that shows what a function of the script returns, as a layout does, calls the function again only when something that it read has changed. [`Deps`] is either side of that: what a tracked call read, and what was written since the caller last asked. Each names globals by their names and tables by their ids, so a result is out of date once the two share a member.
//!
//! [`Tracker`] keeps both while they are asked for. It records what a tracked call reads from the call's beginning to its end, and nothing outside one, and it keeps each global that is assigned; the heap keeps each table that is written ([`Heap::track_changes`](crate::heap::Heap::track_changes)). A table that a call read stays alive until the call has given its id, so what a call says it read does not depend on when the heap collected. A variable that a closure or a reference reaches through its cell is noted by the cell, and which globals the cell belongs to is looked up when the set is asked for, so a read and a write cost the same however many globals the story has.

use alloc::boxed::Box;
use alloc::collections::BTreeSet;
use alloc::vec::Vec;
use core::mem;

use crate::error::Diagnostic;
use crate::heap::{CellId, Marker, StringId, TableId, Trace, Tracking};
use crate::refs::{TableRefId, ValueRef};
use crate::vm::ConditionTaken;

/// How many globals, and how many tables, one tracked call may read. A call that reads more ends with an error that no protected call catches, since a list that left some out would let a result go out of date unnoticed.
pub(crate) const MOST_READS: usize = if cfg!(test) { 4096 } else { 1_000_000 };

/// A set of globals and tables: what a tracked call read, or what was assigned and written. Each is in it once, in no order a caller may rely on.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Deps {
    /// The names of the globals.
    pub globals: Vec<Box<[u8]>>,
    /// The ids of the tables, each good until the script next runs.
    pub tables: Vec<TableRefId>,
}

/// What an error that a tracked call raises does to the story.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum OnError {
    /// It stops the story, as an error in a run does.
    #[default]
    Stops,
    /// It is the call's answer alone, and the story stands where it stood.
    Trapped,
}

/// What a tracked call returned, and what it read.
#[derive(Clone, Debug, PartialEq)]
pub struct TrackedCall {
    /// Every value the function returned, in order, where a table and a function are their ids.
    pub values: Vec<ValueRef>,
    /// What the call read, which is nothing while changes are not tracked.
    pub reads: Deps,
    /// The warnings the call raised.
    pub diagnostics: Vec<Diagnostic>,
    /// Each decision condition the call evaluated, in order.
    pub conditions: Vec<ConditionTaken>,
    /// How many times the call drew from the story's random generator.
    pub draws: u32,
    /// How many times the call read something the story does not hold.
    pub ambient_reads: u32,
}

/// A value as text, and what writing it read.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TrackedText {
    /// The text.
    pub text: Box<[u8]>,
    /// What the value's `__tostring` read, which is nothing while changes are not tracked.
    pub reads: Deps,
    /// The warnings the `__tostring` raised.
    pub diagnostics: Vec<Diagnostic>,
    /// Each decision condition the `__tostring` evaluated, in order.
    pub conditions: Vec<ConditionTaken>,
    /// How many times the `__tostring` drew from the story's random generator.
    pub draws: u32,
    /// How many times the `__tostring` read something the story does not hold. The number that a table is written by is no such reading here.
    pub ambient_reads: u32,
}

/// Globals and tables as the story holds them: by the strings that are the globals' names, by the tables themselves, and by the cells of the variables that were reached through one.
#[derive(Clone, Debug, Default)]
pub(crate) struct Noted {
    pub(crate) globals: BTreeSet<StringId>,
    pub(crate) tables: BTreeSet<TableId>,
    pub(crate) cells: BTreeSet<CellId>,
}

impl Noted {
    /// Whether any part of the set is larger than a tracked call may make it.
    fn is_too_large(&self) -> bool {
        let sizes = [self.globals.len(), self.tables.len(), self.cells.len()];
        sizes.into_iter().any(|size| size > MOST_READS)
    }
}

/// What a story keeps for a caller that shows values.
#[derive(Clone, Debug, Default)]
pub(crate) struct Tracker {
    tracks: bool,
    /// What the tracked call that is running has read, or `None` while none runs whose reads are kept.
    reads: Option<Noted>,
    /// The globals assigned since the changed set was last taken. The tables written are the heap's to keep.
    changed: Noted,
}

impl Tracker {
    /// Begins or stops keeping what changes. Stopping empties what was kept.
    pub(crate) fn track(&mut self, tracking: Tracking) {
        self.tracks = tracking == Tracking::On;
        if !self.tracks {
            self.changed = Noted::default();
        }
    }

    /// Whether what changes is kept.
    pub(crate) const fn tracks(&self) -> bool {
        self.tracks
    }

    /// Begins to record what is read, where changes are tracked.
    pub(crate) fn begin_reads(&mut self) {
        self.reads = self.tracks.then(Noted::default);
    }

    /// Whether what is read is recorded.
    pub(crate) const fn records(&self) -> bool {
        self.reads.is_some()
    }

    /// Records a read with `note`, where reads are recorded. `false` where the call has read more than it may, and nothing more is recorded then.
    pub(crate) fn read(&mut self, note: impl FnOnce(&mut Noted)) -> bool {
        let Some(reads) = &mut self.reads else {
            return true;
        };
        if !reads.is_too_large() {
            note(reads);
        }
        !reads.is_too_large()
    }

    /// Stops recording, and gives what was read.
    pub(crate) fn end_reads(&mut self) -> Noted {
        self.reads.take().unwrap_or_default()
    }

    /// Notes with `note` what was assigned, where changes are tracked.
    pub(crate) fn changed(&mut self, note: impl FnOnce(&mut Noted)) {
        if self.tracks {
            note(&mut self.changed);
        }
    }

    /// Empties the changed set, and gives what was assigned.
    pub(crate) fn take_changed(&mut self) -> Noted {
        mem::take(&mut self.changed)
    }

    /// Empties the list of the cells that were written, and gives them.
    pub(crate) fn take_changed_cells(&mut self) -> BTreeSet<CellId> {
        mem::take(&mut self.changed.cells)
    }
}

impl Trace for Tracker {
    fn trace(&self, marker: &mut Marker<'_>) {
        for noted in self.reads.iter().chain([&self.changed]) {
            for name in &noted.globals {
                marker.string(*name);
            }
            for table in &noted.tables {
                marker.table(*table);
            }
        }
    }
}
