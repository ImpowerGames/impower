//! What was written in a heap since each of its three listeners last asked.
//!
//! A write to a table or to a captured variable's cell is noted in up to three lists, each read by one listener. The dirty list is the next snapshot's: it holds every table and cell made or written since the snapshot before. The written list is the write summary's, and the changed list is the reactive changed set's; each is kept only while its listener has asked for it. A list holds a table or a cell once however often it was written, because the table or cell itself keeps a mark for each list it is on. What a call of a library function puts in a table that it made is no write, and only the dirty list holds the table for it.
//!
//! What a listener is told never depends on when the heap collected. A table on the written list or the changed list is kept by the heap until its listener takes the list, and a captured variable that was written is counted whether or not its cell is still held. The dirty list is the heap's own business: a snapshot has no use for what nothing reaches, so a collection takes what it freed off that list.

use alloc::collections::BTreeSet;
use alloc::vec::Vec;
use core::mem;

use super::{CellId, Closure, Heap, HoldsTables, TableId, Userdata};
use crate::value::Value;

/// Whether a listener wants what is written kept for it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tracking {
    /// Keep what is written from now on.
    On,
    /// Keep nothing, and drop what was kept.
    Off,
}

/// The tables and cells that were made or written since [`Heap::take_dirty`] last listed them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Dirty {
    /// The tables, in the order they were first made or written.
    pub tables: Vec<TableId>,
    /// The cells, in the order they were first made or written.
    pub cells: Vec<CellId>,
}

/// What the story wrote while writes were tracked, since [`Heap::take_written`] last listed it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Written {
    /// The tables written, each once.
    pub tables: Vec<TableId>,
    /// How many captured variables were written.
    pub captures: u32,
}

/// Who makes and writes tables: the script, or one call of a library function.
///
/// What a call of a library function puts in a table that it made itself is how the table begins, as the entries of a table constructor are, and no write of the story's. Each call is told from every other, so what a later call puts in the table is one.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Maker(u32);

impl Maker {
    /// The script itself.
    const SCRIPT: Self = Self(0);
}

/// Which lists a table or a cell is on, and who made the table.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Noted {
    dirty: bool,
    written: bool,
    changed: bool,
    /// Whether the table is one that a constant holds.
    constant: bool,
    maker: Maker,
}

/// The three lists of one heap.
#[derive(Debug, Default)]
pub(super) struct Changes {
    dirty_tables: Vec<TableId>,
    dirty_cells: Vec<CellId>,
    written_tables: Vec<TableId>,
    written_cells: Vec<CellId>,
    changed_tables: Vec<TableId>,
    tracks_writes: bool,
    tracks_changes: bool,
    /// Whether what is written is no write of the story's, since a save is being loaded, so that the next snapshot alone hears of it.
    is_loading: bool,
    /// Whether anything was made or written since the dirty list was last taken.
    written: bool,
    /// The tables that the constants led to when [`Heap::watch_constants`] was last called.
    constants: Vec<TableId>,
    /// Whether one of those was written since.
    constant_written: bool,
    /// Who makes and writes tables now.
    maker: Maker,
    /// The last call of a library function that was told from the others.
    last_call: Maker,
}

impl Changes {
    /// Notes a table that was just made, or whose state the heap replaced or adjusted for itself: the next snapshot holds it, and it is no write of the story's.
    pub(super) fn touched_table(&mut self, table: TableId, noted: &mut Noted) {
        self.written = true;
        self.list_table(table, noted);
    }

    /// Notes a table that was just made.
    pub(super) fn made_table(&mut self, table: TableId, noted: &mut Noted) {
        noted.maker = self.maker;
        self.touched_table(table, noted);
    }

    /// Puts a table on the dirty list as one the next snapshot holds, though nothing wrote it.
    pub(super) fn list_table(&mut self, table: TableId, noted: &mut Noted) {
        if !mem::replace(&mut noted.dirty, true) {
            self.dirty_tables.push(table);
        }
    }

    /// Notes a write of the story's to a table. What a call of a library function puts in a table that it made is none.
    pub(super) fn story_wrote_table(&mut self, table: TableId, noted: &mut Noted) {
        if self.maker != Maker::SCRIPT && noted.maker == self.maker {
            self.touched_table(table, noted);
            return;
        }
        self.line_wrote_table(table, noted);
        self.host_wrote_table(table, noted);
    }

    /// Notes that a line was joined in the table it is shown from, which the changed set does not hear of.
    pub(super) fn line_wrote_table(&mut self, table: TableId, noted: &mut Noted) {
        self.touched_table(table, noted);
        self.constant_written |= noted.constant && !self.is_loading;
        if self.tracks_writes && !self.is_loading && !mem::replace(&mut noted.written, true) {
            self.written_tables.push(table);
        }
    }

    /// Notes a write of the host's to a table, which only the changed set hears of.
    pub(super) fn host_wrote_table(&mut self, table: TableId, noted: &mut Noted) {
        if self.tracks_changes && !self.is_loading && !mem::replace(&mut noted.changed, true) {
            self.changed_tables.push(table);
        }
    }

    /// Notes a cell that was just made.
    pub(super) fn made_cell(&mut self, cell: CellId, noted: &mut Noted) {
        self.written = true;
        self.list_cell(cell, noted);
    }

    /// Puts a cell on the dirty list as one the next snapshot holds, though nothing wrote it.
    pub(super) fn list_cell(&mut self, cell: CellId, noted: &mut Noted) {
        if !mem::replace(&mut noted.dirty, true) {
            self.dirty_cells.push(cell);
        }
    }

    /// Notes a write to a cell.
    pub(super) fn wrote_cell(&mut self, cell: CellId, noted: &mut Noted) {
        self.made_cell(cell, noted);
        if self.tracks_writes && !self.is_loading && !mem::replace(&mut noted.written, true) {
            self.written_cells.push(cell);
        }
    }

    /// The tables a listener is still to be told of, which a collection keeps: those on the written list and those on the changed list.
    pub(super) fn awaited(&self) -> impl Iterator<Item = TableId> + '_ {
        let awaited = self.written_tables.iter().chain(&self.changed_tables);
        awaited.copied()
    }

    /// Takes off the dirty list every table that `holds_table` and every cell that `holds_cell` says the heap no longer holds, after a collection.
    pub(super) fn forget_freed(
        &mut self,
        holds_table: impl Fn(TableId) -> bool,
        holds_cell: impl Fn(CellId) -> bool,
    ) {
        self.dirty_tables.retain(|table| holds_table(*table));
        self.dirty_cells.retain(|cell| holds_cell(*cell));
    }
}

impl Heap {
    /// Says whether what is written from now on is what a save says. The story writes none of it, so neither the write summary nor the changed set hears of it, and both keep what they had heard of.
    pub(crate) const fn load(&mut self, is_loading: bool) {
        self.changes.is_loading = is_loading;
    }

    /// Begins a call of a library function, and gives who made and wrote tables before it, for [`Heap::go_on_as`].
    pub(crate) const fn enter_library(&mut self) -> Maker {
        let next = self.changes.last_call.0.wrapping_add(1);
        self.changes.last_call = Maker(if next == 0 { 1 } else { next });
        mem::replace(&mut self.changes.maker, self.changes.last_call)
    }

    /// Lets the script go on inside a call of a library function, and gives that call, for [`Heap::go_on_as`].
    pub(crate) const fn enter_script(&mut self) -> Maker {
        mem::replace(&mut self.changes.maker, Maker::SCRIPT)
    }

    /// Goes back to who made and wrote tables before [`Heap::enter_library`] or [`Heap::enter_script`].
    pub(crate) const fn go_on_as(&mut self, maker: Maker) {
        self.changes.maker = maker;
    }

    /// The tables and cells made or written since this was last called, for the snapshot that is about to be taken.
    ///
    /// A table is listed when it was made, when it was handed out to be written through [`Heap::table_mut`] or [`Heap::own_table_mut`], and when [`Heap::length`] kept a new border for it. A field the host wrote through [`Heap::set_host_field`] lists nothing. A cell is listed when it was made and when [`Heap::set_cell`] wrote it. A table or cell that was freed since is not listed.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let table = heap.new_table(Table::new());
    /// assert_eq!(heap.take_dirty().tables, [table]);
    /// assert!(heap.take_dirty().tables.is_empty());
    ///
    /// heap.table_mut(table)?.set(Value::Number(1.0), Value::Bool(true))?;
    /// heap.table_mut(table)?.set(Value::Number(2.0), Value::Bool(true))?;
    /// assert_eq!(heap.take_dirty().tables, [table]);
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn take_dirty(&mut self) -> Dirty {
        self.changes.written = false;
        let mut dirty = Dirty {
            tables: mem::take(&mut self.changes.dirty_tables),
            cells: mem::take(&mut self.changes.dirty_cells),
        };
        dirty.tables.retain(|table| {
            let noted = self.tables.get_mut(table.0).map(|slot| &mut slot.noted);
            unmark(noted, |noted| noted.dirty = false)
        });
        dirty.cells.retain(|cell| {
            let noted = self.cells.get_mut(cell.0).map(|held| &mut held.noted);
            unmark(noted, |noted| noted.dirty = false)
        });
        dirty
    }

    /// Notes every table that `held`, what the constants of a program hold, leads to, in the place of those noted before, so that [`Heap::is_constant_written`] tells whether the story wrote one since. A definition that a field holds is no part of the table that has the field, so its own tables are not among them, and neither is what a block of a definition reads from. A function that captured variables counts as written from the start, since it can write them without a table's hearing of it, and so does an iterator, whose steps change what it holds.
    pub(crate) fn watch_constants(&mut self, held: Vec<Value>) {
        for table in mem::take(&mut self.changes.constants) {
            if let Some(slot) = self.tables.get_mut(table.0) {
                slot.noted.constant = false;
            }
        }
        self.changes.constant_written = false;
        let mut left = held;
        while let Some(value) = left.pop() {
            if let Value::Closure(closure) = value {
                let captures = self.closure(closure).map(Closure::captures);
                self.changes.constant_written |= captures.is_some_and(|held| !held.is_empty());
            }
            if let Value::Userdata(userdata) = value {
                let metatable = self.userdata(userdata).and_then(Userdata::metatable);
                left.extend(metatable.map(Value::Table));
            }
            self.changes.constant_written |= matches!(value, Value::Iterator(_));
            let Value::Table(table) = value else {
                continue;
            };
            let Some(slot) = self.tables.get_mut(table.0) else {
                continue;
            };
            if mem::replace(&mut slot.noted.constant, true) {
                continue;
            }
            self.changes.constants.push(table);
            if let Some(held) = self.table(table) {
                let entries = held.entries();
                let own =
                    entries.filter(|(key, value)| !self.holds_definition(table, *value, *key));
                left.extend(own.flat_map(|(key, value)| [key, value]));
                let metatable = held.metatable().filter(|_| !self.is_block(table));
                left.extend(metatable.map(Value::Table));
            }
        }
    }

    /// Whether the story wrote a table that a constant holds since the constants' tables were noted.
    pub(crate) const fn is_constant_written(&self) -> bool {
        self.changes.constant_written
    }

    /// Whether no table and no cell was made or written since the dirty list was last taken, by a snapshot or by going back to one.
    pub(crate) const fn is_unwritten(&self) -> bool {
        !self.changes.written
    }

    /// Begins or stops keeping what the story writes for the write summary. Beginning while it is kept changes nothing, and stopping drops what was kept.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table, Tracking};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let table = heap.new_table(Table::new());
    /// let captured = heap.new_cell(Value::Nil);
    /// heap.table_mut(table)?.set(Value::Number(1.0), Value::Bool(true))?;
    /// assert!(heap.take_written().tables.is_empty());
    ///
    /// heap.track_writes(Tracking::On);
    /// heap.table_mut(table)?.set(Value::Number(2.0), Value::Bool(true))?;
    /// heap.set_cell(captured, Value::Bool(true));
    /// let written = heap.take_written();
    /// assert_eq!((written.tables, written.captures), (vec![table], 1));
    /// assert!(heap.take_written().tables.is_empty());
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn track_writes(&mut self, tracking: Tracking) {
        match tracking {
            Tracking::On => self.changes.tracks_writes = true,
            Tracking::Off => {
                self.take_written();
                self.changes.tracks_writes = false;
            }
        }
    }

    /// What the story wrote since this was last called or writes began to be tracked, which is nothing while they are not tracked.
    ///
    /// The heap keeps every table on the list until the list is taken, so each id it gives names a table, and a captured variable is counted once however often it was written, whether or not anything still reaches it. An operation that tells code outside the VM of the tables gives each its id through [`Refs::ref_of`](crate::refs::Refs::ref_of), as every table that leaves is given one.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table, Tracking};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// heap.track_writes(Tracking::On);
    /// let unreached = heap.new_table(Table::new());
    /// heap.table_mut(unreached)?.set(Value::Number(1.0), Value::Bool(true))?;
    ///
    /// heap.collect(&());
    /// assert_eq!(heap.take_written().tables, [unreached]);
    /// assert!(heap.table(unreached).is_some());
    ///
    /// heap.collect(&());
    /// assert!(heap.table(unreached).is_none());
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn take_written(&mut self) -> Written {
        let mut tables = mem::take(&mut self.changes.written_tables);
        tables.retain(|table| {
            let noted = self.tables.get_mut(table.0).map(|slot| &mut slot.noted);
            unmark(noted, |noted| noted.written = false)
        });
        let cells = self.take_written_cells();
        Written {
            tables,
            captures: u32::try_from(cells.len()).unwrap_or(u32::MAX),
        }
    }

    /// The cells that were written since they were last taken, each once, freed ones among them. [`Heap::take_written`] then counts none of them.
    pub(crate) fn take_written_cells(&mut self) -> BTreeSet<CellId> {
        let cells = mem::take(&mut self.changes.written_cells);
        for cell in &cells {
            let noted = self.cells.get_mut(cell.0).map(|held| &mut held.noted);
            unmark(noted, |noted| noted.written = false);
        }
        cells.into_iter().collect()
    }

    /// Begins or stops keeping the tables that are written, by the story or by the host, for the reactive changed set. Stopping empties the set.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table, Tracking};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let [story, host] = [(); 2].map(|()| heap.new_table(Table::new()));
    ///
    /// heap.track_changes(Tracking::On);
    /// heap.table_mut(story)?.set(Value::Number(1.0), Value::Bool(true))?;
    /// heap.set_host_field(host, Value::Number(1.0), Value::Bool(true))?;
    /// let changed = heap.take_changed();
    /// assert_eq!(changed, [story, host]);
    /// assert!(heap.take_changed().is_empty());
    ///
    /// heap.restore_changed(&changed);
    /// assert_eq!(heap.take_changed(), [story, host]);
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn track_changes(&mut self, tracking: Tracking) {
        match tracking {
            Tracking::On => self.changes.tracks_changes = true,
            Tracking::Off => {
                self.take_changed();
                self.changes.tracks_changes = false;
            }
        }
    }

    /// The tables written since this was last called or changes began to be tracked, each once, and empties the set. The heap keeps every table in the set until the set is taken, so each id it gives names a table. An operation that tells code outside the VM of the tables gives each its id through [`Refs::ref_of`](crate::refs::Refs::ref_of), as every table that leaves is given one.
    pub fn take_changed(&mut self) -> Vec<TableId> {
        let mut tables = mem::take(&mut self.changes.changed_tables);
        tables.retain(|table| {
            let noted = self.tables.get_mut(table.0).map(|slot| &mut slot.noted);
            unmark(noted, |noted| noted.changed = false)
        });
        tables
    }

    /// Puts `tables` back in the changed set, for a caller that took the set for a purpose of its own and leaves it for the caller who refreshes from it. A table the heap no longer holds, or one in the set already, adds nothing, and so does every table while changes are not tracked. An operation that takes ids from code outside the VM passes on the tables that [`Refs::table`](crate::refs::Refs::table) finds for them.
    pub fn restore_changed(&mut self, tables: &[TableId]) {
        for table in tables {
            if let Some(slot) = self.tables.get_mut(table.0) {
                self.changes.host_wrote_table(*table, &mut slot.noted);
            }
        }
    }
}

/// Takes a table or a cell off a list, with `clear`, and says whether the heap still holds it.
fn unmark(noted: Option<&mut Noted>, clear: impl FnOnce(&mut Noted)) -> bool {
    let Some(noted) = noted else {
        return false;
    };
    clear(noted);
    true
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Dirty, Tracking, Written};
    use crate::heap::{Closure, Heap, Table, TableId};
    use crate::value::{SymbolRef, Value};

    fn write(heap: &mut Heap, table: TableId) {
        let mut table = heap.table_mut(table).unwrap();
        table.set(Value::Bool(true), Value::Bool(true)).unwrap();
    }

    fn host_write(heap: &mut Heap, table: TableId) {
        heap.set_host_field(table, Value::Bool(false), Value::Bool(true))
            .unwrap();
    }

    #[test]
    fn the_dirty_list_holds_what_was_made_or_written_once_and_is_emptied_by_taking_it() {
        let mut heap = Heap::new();
        let first = heap.new_table(Table::new());
        let cell = heap.new_cell(Value::Nil);
        let second = heap.new_table(Table::new());
        write(&mut heap, first);
        heap.set_cell(cell, Value::Bool(true));

        let dirty = heap.take_dirty();

        assert_eq!(dirty.tables, [first, second]);
        assert_eq!(dirty.cells, [cell]);
        assert_eq!(heap.take_dirty(), Dirty::default());

        write(&mut heap, second);
        heap.set_cell(cell, Value::Nil);
        assert_eq!(heap.take_dirty().tables, [second]);
    }

    #[test]
    fn the_dirty_list_leaves_out_what_was_freed() {
        let mut heap = Heap::new();
        let kept = heap.new_table(Table::new());
        heap.new_table(Table::new());
        heap.new_cell(Value::Nil);

        heap.collect(&Value::Table(kept));

        assert_eq!(
            heap.take_dirty(),
            Dirty {
                tables: Vec::from([kept]),
                cells: Vec::new()
            }
        );
    }

    #[test]
    fn a_write_of_the_host_s_is_no_change_for_the_next_snapshot_or_the_write_summary() {
        let mut heap = Heap::new();
        let table = heap.new_table(Table::new());
        heap.take_dirty();
        heap.track_writes(Tracking::On);
        heap.track_changes(Tracking::On);

        host_write(&mut heap, table);

        assert_eq!(heap.take_dirty(), Dirty::default());
        assert_eq!(heap.take_written(), Written::default());
        assert_eq!(heap.take_changed(), [table]);
    }

    #[test]
    fn a_write_of_a_library_function_s_own_is_a_change_for_the_next_snapshot_alone() {
        let mut heap = Heap::new();
        let place = heap.new_table(Table::new());
        let _ = heap.take_dirty();
        heap.track_writes(Tracking::On);
        heap.track_changes(Tracking::On);
        let before = heap.version_of(place).unwrap();
        heap.retain_version(before);

        let mut own = heap.own_table_mut(place).unwrap();
        own.set(Value::Number(1.0), Value::Number(2.0)).unwrap();
        drop(own);

        assert_eq!(heap.take_dirty().tables, [place]);
        assert_eq!(heap.take_written(), Written::default());
        assert!(heap.take_changed().is_empty());
        let kept = heap.version(before).unwrap();
        assert_eq!(kept.get(Value::Number(1.0)), Value::Nil);
        heap.release_version(before);
    }

    #[test]
    fn the_write_summary_holds_the_tables_and_counts_the_cells_the_story_wrote_while_tracked() {
        let mut heap = Heap::new();
        let table = heap.new_table(Table::new());
        let cells = [heap.new_cell(Value::Nil), heap.new_cell(Value::Nil)];
        write(&mut heap, table);
        assert_eq!(heap.take_written(), Written::default());

        heap.track_writes(Tracking::On);
        write(&mut heap, table);
        write(&mut heap, table);
        for cell in [cells[0], cells[1], cells[0]] {
            heap.set_cell(cell, Value::Bool(true));
        }

        let written = heap.take_written();
        assert_eq!(written.tables, [table]);
        assert_eq!(written.captures, 2);
        assert_eq!(heap.take_written(), Written::default());
    }

    #[test]
    fn stopping_write_tracking_drops_what_was_kept() {
        let mut heap = Heap::new();
        let table = heap.new_table(Table::new());
        heap.track_writes(Tracking::On);
        write(&mut heap, table);

        heap.track_writes(Tracking::Off);
        heap.track_writes(Tracking::On);

        assert_eq!(heap.take_written(), Written::default());
        write(&mut heap, table);
        assert_eq!(heap.take_written().tables, [table]);
    }

    #[test]
    fn the_changed_set_holds_each_table_written_while_tracked_and_takes_a_set_back() {
        let mut heap = Heap::new();
        let [first, second] = [(); 2].map(|()| heap.new_table(Table::new()));
        write(&mut heap, first);
        assert!(heap.take_changed().is_empty());

        heap.track_changes(Tracking::On);
        write(&mut heap, first);
        host_write(&mut heap, first);
        write(&mut heap, second);
        let taken = heap.take_changed();
        assert_eq!(taken, [first, second]);
        assert!(heap.take_changed().is_empty());

        write(&mut heap, second);
        heap.restore_changed(&taken);
        assert_eq!(heap.take_changed(), [second, first]);

        heap.track_changes(Tracking::Off);
        heap.restore_changed(&taken);
        heap.track_changes(Tracking::On);
        assert!(heap.take_changed().is_empty());
    }

    #[test]
    fn a_table_the_story_wrote_is_kept_until_the_write_summary_is_taken() {
        let mut heap = Heap::new();
        heap.track_writes(Tracking::On);
        let unreached = heap.new_table(Table::new());
        write(&mut heap, unreached);

        assert_eq!(heap.collect(&()), 0);
        assert_eq!(heap.take_written().tables, [unreached]);

        assert_eq!(heap.collect(&()), 1);
        assert!(heap.table(unreached).is_none());
    }

    #[test]
    fn a_table_in_the_changed_set_is_kept_until_the_set_is_taken_or_dropped() {
        let mut heap = Heap::new();
        heap.track_changes(Tracking::On);
        let [taken, dropped] = [(); 2].map(|()| heap.new_table(Table::new()));
        host_write(&mut heap, taken);

        assert_eq!(heap.collect(&()), 1);
        assert_eq!(heap.take_changed(), [taken]);
        assert_eq!(heap.collect(&()), 1);

        let dropped_later = heap.new_table(Table::new());
        write(&mut heap, dropped_later);
        assert_eq!(heap.collect(&()), 0);
        heap.track_changes(Tracking::Off);
        assert_eq!(heap.collect(&()), 1);
        assert!(heap.table(dropped).is_none() && heap.table(dropped_later).is_none());
    }

    #[test]
    fn a_captured_variable_that_was_written_is_counted_though_nothing_reaches_it_any_more() {
        let mut heap = Heap::new();
        heap.track_writes(Tracking::On);
        let cell = heap.new_cell(Value::Nil);
        heap.set_cell(cell, Value::Bool(true));
        heap.set_cell(cell, Value::Bool(false));

        heap.collect(&());
        let after = heap.new_cell(Value::Nil);
        heap.set_cell(after, Value::Bool(true));

        assert_eq!(heap.cell(cell), None);
        assert_eq!(heap.take_written().captures, 2);
        heap.set_cell(after, Value::Nil);
        assert_eq!(heap.take_written().captures, 1);
    }

    #[test]
    fn a_collection_takes_what_it_freed_off_the_dirty_list() {
        let mut heap = Heap::new();
        let kept = heap.new_table(Table::new());
        for _ in 0..3 {
            heap.new_table(Table::new());
            heap.new_cell(Value::Nil);
        }

        heap.collect(&Value::Table(kept));

        assert_eq!(heap.changes.dirty_tables, [kept]);
        assert!(heap.changes.dirty_cells.is_empty());
    }

    #[test]
    fn a_write_to_a_table_that_a_constant_leads_to_is_known_and_one_to_any_other_is_not() {
        let mut heap = Heap::new();
        let inner = heap.new_table(Table::new());
        let mut outer = Table::new();
        outer.set(Value::Bool(true), Value::Table(inner)).unwrap();
        let outer = heap.new_table(outer);
        let other = heap.new_table(Table::new());
        heap.watch_constants(Vec::from([Value::Table(outer), Value::Number(1.0)]));

        write(&mut heap, other);
        assert!(!heap.is_constant_written());
        write(&mut heap, inner);
        assert!(heap.is_constant_written());

        heap.watch_constants(Vec::from([Value::Table(other)]));
        write(&mut heap, inner);
        assert!(!heap.is_constant_written());
    }

    #[test]
    fn a_constant_can_be_changed_through_its_keys_and_by_a_function_that_captured_variables() {
        let mut heap = Heap::new();
        let cell = heap.new_cell(Value::Nil);
        let symbol = SymbolRef::new(1, 0);
        let plain = heap.new_closure(Closure::new(symbol, 0, Vec::new()));
        let capturing = heap.new_closure(Closure::new(symbol, 0, Vec::from([cell])));

        let key = heap.new_table(Table::new());
        let mut keyed = Table::new();
        keyed.set(Value::Table(key), Value::Bool(true)).unwrap();
        let keyed = heap.new_table(keyed);
        heap.watch_constants(Vec::from([Value::Table(keyed)]));
        write(&mut heap, key);
        assert!(heap.is_constant_written());
        heap.watch_constants(Vec::from([Value::Closure(plain)]));
        assert!(!heap.is_constant_written());
        heap.watch_constants(Vec::from([Value::Closure(capturing)]));
        assert!(heap.is_constant_written());
    }
}
