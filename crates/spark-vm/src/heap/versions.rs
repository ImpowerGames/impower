//! Tables by identity and by version: the copy-on-write state of a heap's tables, and the one way to write it.
//!
//! A table of a heap is a slot that says which version of it is current, and a version in the pool is what the table held at one time. [`Heap::table_mut`] is the one accessor that hands a table out to be written as the story writes it. Before it does, it reads the frozen mark, gives the table a version of its own where someone retained the current one, and notes the write for the next snapshot, the write summary and the changed set. Code that writes a table for the story has to come through it, so no write is missed by any of them.
//!
//! The host's own fields are the one thing a table holds that is no part of the story: [`Heap::set_host_field`] writes one in every version of its table, so every version agrees on it and giving a table an earlier version back undoes nothing the host wrote.
//!
//! A table is also of one story. [`Refs::begin_story`](crate::refs::Refs::begin_story) begins another when the story's tables are replaced, and a table of an earlier story is then no table to code outside the VM, though a snapshot may keep it.

use alloc::vec::Vec;
use core::fmt;
use core::ops::{Deref, DerefMut};

use super::arena::Key;
use super::changes::Noted;
use super::table::key_error;
use super::{Heap, SLOT_BYTES, SetError, Table, TableId, TableVersionId};
use crate::value::Value;

/// Why a table is not handed out to be written.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WriteError {
    /// The id names no table the heap holds.
    Stale,
    /// The table is frozen.
    Frozen,
}

impl fmt::Display for WriteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Stale => f.write_str("The id names no table of this story."),
            Self::Frozen => f.write_str("attempt to modify a readonly table"),
        }
    }
}

impl core::error::Error for WriteError {}

/// Why a field of the host's is not written.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostFieldError {
    /// The id names no table the heap holds.
    Stale,
    /// The table does not take the field: its key is no key, or a part would be larger than a table can have.
    Table(SetError),
}

impl fmt::Display for HostFieldError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Stale => f.write_str("The id names no table of this story."),
            Self::Table(error) => error.fmt(f),
        }
    }
}

impl core::error::Error for HostFieldError {}

/// A table of a heap: the version it holds now, which lists its last write is on, which story it is of, and the keys of the fields the host wrote in it.
#[derive(Clone, Debug)]
pub(super) struct TableSlot {
    pub(super) version: TableVersionId,
    pub(super) noted: Noted,
    pub(super) story: u64,
    pub(super) host: Vec<Value>,
}

/// One state of one table, and who holds it.
#[derive(Clone, Debug)]
pub(super) struct Version {
    pub(super) state: Table,
    pub(super) owner: TableId,
    current: bool,
    retained: u32,
}

/// A table handed out to be written, which [`Heap::table_mut`] gives.
///
/// It is the table itself, by `Deref`. When it is dropped, the heap counts what the table grew by towards its debt.
#[derive(Debug)]
pub struct TableMut<'heap> {
    table: &'heap mut Table,
    debt: &'heap mut usize,
    before: usize,
}

impl Deref for TableMut<'_> {
    type Target = Table;

    fn deref(&self) -> &Table {
        self.table
    }
}

impl DerefMut for TableMut<'_> {
    fn deref_mut(&mut self) -> &mut Table {
        self.table
    }
}

impl Drop for TableMut<'_> {
    fn drop(&mut self) {
        let grown = self.table.bytes().saturating_sub(self.before);
        *self.debt = self.debt.saturating_add(grown);
    }
}

impl Heap {
    /// Keeps `table` as a table of the story, and gives the id that names it from now on.
    ///
    /// A table is filled before it is handed over, as a table constructor fills one, and is written through [`Heap::table_mut`] afterwards.
    pub fn new_table(&mut self, table: Table) -> TableId {
        self.owe(table.bytes().saturating_add(SLOT_BYTES * 2));
        let id = TableId(self.tables.insert(TableSlot {
            version: TableVersionId(Key::NONE),
            noted: Noted::default(),
            story: self.story,
            host: Vec::new(),
        }));
        let version = TableVersionId(self.versions.insert(Version {
            state: table,
            owner: id,
            current: true,
            retained: 0,
        }));
        if let Some(slot) = self.tables.get_mut(id.0) {
            slot.version = version;
            self.changes.touched_table(id, &mut slot.noted);
        }
        id
    }

    /// A table as it is now, to read, or `None` when the id names no table the heap holds.
    #[must_use]
    pub fn table(&self, table: TableId) -> Option<&Table> {
        self.version(self.version_of(table)?)
    }

    /// A table to write, as the story writes it or as a caller that writes what the story could have: the one way the story's part of a table is changed.
    ///
    /// The table is first given a version of its own when its current one was retained, so that whoever retained it goes on reading what it held. The next snapshot, the write summary and the changed set all hear of the write. It is noted when the table is handed out, whether or not its holder then changes it, so a caller that may yet decline the write, as for a key no table holds, declines before it asks for the table.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table, WriteError};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let table = heap.new_table(Table::new());
    /// heap.table_mut(table)?.set(Value::Bool(true), Value::Number(1.0))?;
    /// assert_eq!(heap.table(table).map(|table| table.get(Value::Bool(true))), Some(Value::Number(1.0)));
    ///
    /// heap.table_mut(table)?.freeze();
    /// assert_eq!(heap.table_mut(table).err(), Some(WriteError::Frozen));
    ///
    /// heap.collect(&());
    /// assert_eq!(heap.table_mut(table).err(), Some(WriteError::Stale));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`WriteError::Stale`] when the id names no table the heap holds, and [`WriteError::Frozen`] when the table is frozen. Nothing is noted or copied then.
    pub fn table_mut(&mut self, table: TableId) -> Result<TableMut<'_>, WriteError> {
        if self.table(table).ok_or(WriteError::Stale)?.is_frozen() {
            return Err(WriteError::Frozen);
        }
        let version = self.own_version(table).ok_or(WriteError::Stale)?;
        let slot = self.tables.get_mut(table.0).ok_or(WriteError::Stale)?;
        self.changes.story_wrote_table(table, &mut slot.noted);
        let held = self.versions.get_mut(version.0).ok_or(WriteError::Stale)?;
        Ok(TableMut {
            before: held.state.bytes(),
            table: &mut held.state,
            debt: &mut self.debt,
        })
    }

    /// Writes one field in which the host publishes its own state to the script: `value` under `key`, where nil removes the field.
    ///
    /// The write is the host's and no part of the story. It is made in every version of the table, the one it holds now and each one that is retained, so every version agrees on the field and giving the table an earlier version back does not undo it. A frozen table takes it, and neither the next snapshot nor the write summary hears of it. The changed set does. The key is remembered as one of the host's, and [`Heap::host_keys`] lists it for whoever writes a table out and has to leave the host's fields behind.
    ///
    /// The write looks through every version the pool holds, which suits a field the host writes now and then.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let [loading, score] = [&b"loading"[..], b"score"].map(|name| Value::String(heap.intern(name)));
    /// let game = heap.new_table(Table::new());
    /// let captured = heap.version_of(game).ok_or("no table")?;
    /// heap.retain_version(captured);
    /// heap.table_mut(game)?.set(score, Value::Number(1.0))?;
    ///
    /// heap.set_host_field(game, loading, Value::Bool(true))?;
    ///
    /// let then = heap.version(captured).ok_or("no version")?;
    /// assert_eq!((then.get(loading), then.get(score)), (Value::Bool(true), Value::Nil));
    /// assert_eq!(heap.host_keys(game), Some(&[loading][..]));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`HostFieldError::Stale`] when the id names no table the heap holds, and [`HostFieldError::Table`] when the key is nil or NaN, with nothing written, or when a version cannot be given the part the field needs, with the field written in every version that could take it.
    pub fn set_host_field(
        &mut self,
        table: TableId,
        key: Value,
        value: Value,
    ) -> Result<(), HostFieldError> {
        if !self.tables.contains(table.0) {
            return Err(HostFieldError::Stale);
        }
        if let Some(error) = key_error(key) {
            return Err(HostFieldError::Table(error));
        }
        let mut refused = None;
        let mut grown: usize = 0;
        let versions = self.versions.iter_mut();
        for (_, version) in versions.filter(|(_, version)| version.owner == table) {
            let before = version.state.bytes();
            refused = refused.or(version.state.set(key, value).err());
            grown = grown.saturating_add(version.state.bytes().saturating_sub(before));
        }
        self.owe(grown);
        if let Some(slot) = self.tables.get_mut(table.0) {
            if !slot.host.contains(&key) {
                slot.host.push(key);
            }
            self.changes.host_wrote_table(table, &mut slot.noted);
        }
        refused.map_or(Ok(()), |error| Err(HostFieldError::Table(error)))
    }

    /// The keys of the fields the host wrote in a table, in the order it first wrote them, a removed field's key among them, or `None` when the id names no table the heap holds.
    #[must_use]
    pub fn host_keys(&self, table: TableId) -> Option<&[Value]> {
        self.tables.get(table.0).map(|slot| slot.host.as_slice())
    }

    /// Whether a table is one of the story the heap holds now: one made since [`Refs::begin_story`](crate::refs::Refs::begin_story) last replaced the story's tables, or taken back since by [`Heap::adopt`]. A table of an earlier story may still be held, for a snapshot that keeps it, and is no table to code outside the VM.
    #[must_use]
    pub fn in_story(&self, table: TableId) -> bool {
        let slot = self.tables.get(table.0);
        slot.is_some_and(|slot| slot.story == self.story)
    }

    /// Takes a table of an earlier story into the story the heap holds now, as restoring a snapshot that holds the table does. `false` when the id names no table the heap holds.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::refs::Refs;
    ///
    /// let mut heap = Heap::new();
    /// let mut refs = Refs::new();
    /// let table = heap.new_table(Table::new());
    /// assert!(heap.in_story(table));
    ///
    /// refs.begin_story(&mut heap);
    /// assert!(!heap.in_story(table));
    ///
    /// assert!(heap.adopt(table));
    /// assert!(heap.in_story(table));
    /// ```
    pub fn adopt(&mut self, table: TableId) -> bool {
        let story = self.story;
        let Some(slot) = self.tables.get_mut(table.0) else {
            return false;
        };
        slot.story = story;
        true
    }

    /// Begins another story: every table made so far is of an earlier one.
    pub(crate) const fn begin_story(&mut self) {
        self.story = self.story.wrapping_add(1);
    }

    /// A table's length as `#` gives it, or `None` when the id names no table the heap holds.
    ///
    /// A table keeps the border the search found, as Luau's does, which is part of what the table is: where the search found another border than the one kept, the next snapshot holds the table, and no write is noted for the write summary or the changed set, since the story wrote nothing.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let mut list = Table::with_capacity(5, 0)?;
    /// for key in 1..=5 {
    ///     list.set(Value::Number(f64::from(key)), Value::Bool(true))?;
    /// }
    /// let list = heap.new_table(list);
    /// assert_eq!(heap.length(list), Some(5));
    ///
    /// heap.table_mut(list)?.set(Value::Number(2.0), Value::Nil)?;
    /// assert_eq!(heap.length(list), Some(5));
    ///
    /// heap.table_mut(list)?.set(Value::Number(5.0), Value::Nil)?;
    /// assert_eq!(heap.length(list), Some(4));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn length(&mut self, table: TableId) -> Option<usize> {
        let state = self.table(table)?;
        let measure = state.measure();
        if measure.boundary != state.boundary() {
            let version = self.own_version(table)?;
            let slot = self.tables.get_mut(table.0)?;
            self.changes.touched_table(table, &mut slot.noted);
            let held = self.versions.get_mut(version.0)?;
            held.state.keep_boundary(measure.boundary);
        }
        Some(measure.length)
    }

    /// The version a table holds now, or `None` when the id names no table the heap holds.
    #[must_use]
    pub fn version_of(&self, table: TableId) -> Option<TableVersionId> {
        self.tables.get(table.0).map(|slot| slot.version)
    }

    /// What a table held as the version `version`, or `None` when the id names no version the pool holds.
    #[must_use]
    pub fn version(&self, version: TableVersionId) -> Option<&Table> {
        self.versions.get(version.0).map(|held| &held.state)
    }

    /// Holds a version for the caller, as a snapshot holds what each table held when it was captured: the version stays as it is, and is kept until [`Heap::release_version`] ends the hold. `false` when the id names no version the pool holds.
    ///
    /// Each retain is ended by one release. A caller that retains a version also marks it in its [`Trace`](super::Trace), so that a collection keeps what the version refers to.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let table = heap.new_table(Table::new());
    /// heap.table_mut(table)?.set(Value::Number(1.0), Value::Bool(true))?;
    /// let captured = heap.version_of(table).ok_or("no table")?;
    /// assert!(heap.retain_version(captured));
    ///
    /// heap.table_mut(table)?.set(Value::Number(1.0), Value::Bool(false))?;
    ///
    /// let then = heap.version(captured).map(|table| table.get(Value::Number(1.0)));
    /// let now = heap.table(table).map(|table| table.get(Value::Number(1.0)));
    /// assert_eq!((then, now), (Some(Value::Bool(true)), Some(Value::Bool(false))));
    ///
    /// heap.release_version(captured);
    /// assert!(heap.version(captured).is_none());
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn retain_version(&mut self, version: TableVersionId) -> bool {
        let Some(held) = self.versions.get_mut(version.0) else {
            return false;
        };
        held.retained = held.retained.saturating_add(1);
        true
    }

    /// Ends one hold that [`Heap::retain_version`] began, and frees the version when no table holds it and no other hold is left. A version that is not retained, or a stale id, is left alone.
    pub fn release_version(&mut self, version: TableVersionId) {
        if let Some(held) = self.versions.get_mut(version.0) {
            held.retained = held.retained.saturating_sub(1);
            self.free_unheld(version);
        }
    }

    /// Ends a table's hold on the version it held, as when the table is freed.
    pub(super) fn drop_current(&mut self, version: TableVersionId) {
        if let Some(held) = self.versions.get_mut(version.0) {
            held.current = false;
            self.free_unheld(version);
        }
    }

    /// Frees a version that nothing holds.
    fn free_unheld(&mut self, version: TableVersionId) {
        let unheld = |held: &Version| !held.current && held.retained == 0;
        if self.versions.get(version.0).is_some_and(unheld) {
            self.versions.remove(version.0);
        }
    }

    /// The version of a table that the story may write: its current one where no one retained it, and otherwise a copy that becomes its current one.
    fn own_version(&mut self, table: TableId) -> Option<TableVersionId> {
        let current = self.version_of(table)?;
        let held = self.versions.get_mut(current.0)?;
        if held.retained == 0 {
            return Some(current);
        }
        held.current = false;
        let copy = Version {
            state: held.state.clone(),
            owner: table,
            current: true,
            retained: 0,
        };
        self.owe(copy.state.bytes().saturating_add(SLOT_BYTES));
        let forked = TableVersionId(self.versions.insert(copy));
        self.tables.get_mut(table.0)?.version = forked;
        Some(forked)
    }
}

#[cfg(test)]
mod tests {
    use super::{HostFieldError, WriteError};
    use crate::heap::{Heap, SetError, Table, TableId, TableVersionId, Tracking};
    use crate::refs::Refs;
    use crate::value::Value;

    const KEY: Value = Value::Bool(true);
    const HOST_KEY: Value = Value::Bool(false);

    fn table_holding(heap: &mut Heap, value: f64) -> TableId {
        let mut table = Table::new();
        table.set(KEY, Value::Number(value)).unwrap();
        heap.new_table(table)
    }

    fn held(heap: &Heap, table: TableId) -> Option<Value> {
        heap.table(table).map(|table| table.get(KEY))
    }

    fn set(heap: &mut Heap, table: TableId, value: f64) -> Result<(), SetError> {
        let mut table = heap.table_mut(table).unwrap();
        table.set(KEY, Value::Number(value))
    }

    fn host_field(heap: &Heap, version: TableVersionId) -> Option<Value> {
        heap.version(version).map(|table| table.get(HOST_KEY))
    }

    #[test]
    fn writing_a_table_whose_version_is_retained_forks_it_and_leaves_the_retained_version_untouched()
     {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let captured = heap.version_of(table).unwrap();
        heap.retain_version(captured);

        set(&mut heap, table, 2.0).unwrap();

        let forked = heap.version_of(table).unwrap();
        assert_ne!(forked, captured);
        assert_eq!(
            heap.version(captured).map(|table| table.get(KEY)),
            Some(Value::Number(1.0))
        );
        assert_eq!(held(&heap, table), Some(Value::Number(2.0)));
        assert_eq!(heap.counts().tables, 1);
        assert_eq!(heap.counts().versions, 2);
    }

    #[test]
    fn a_table_writes_its_own_version_in_place_once_it_has_one() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let first = heap.version_of(table).unwrap();

        set(&mut heap, table, 2.0).unwrap();
        assert_eq!(heap.version_of(table), Some(first));

        heap.retain_version(first);
        set(&mut heap, table, 3.0).unwrap();
        let forked = heap.version_of(table).unwrap();
        set(&mut heap, table, 4.0).unwrap();

        assert_eq!(heap.version_of(table), Some(forked));
        assert_eq!(heap.counts().versions, 2);
    }

    #[test]
    fn a_version_is_freed_when_its_last_holder_lets_go() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let captured = heap.version_of(table).unwrap();
        heap.retain_version(captured);
        heap.retain_version(captured);
        set(&mut heap, table, 2.0).unwrap();

        heap.release_version(captured);
        assert!(heap.version(captured).is_some());

        heap.release_version(captured);
        assert!(heap.version(captured).is_none());
        assert_eq!(heap.counts().versions, 1);
        assert!(!heap.retain_version(captured));
    }

    #[test]
    fn releasing_what_is_not_retained_takes_nothing_from_the_table() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let current = heap.version_of(table).unwrap();

        heap.release_version(current);
        heap.release_version(current);

        assert_eq!(held(&heap, table), Some(Value::Number(1.0)));
        assert_eq!(heap.version_of(table), Some(current));
    }

    #[test]
    fn a_retained_version_outlives_its_table_and_is_freed_on_release() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let captured = heap.version_of(table).unwrap();
        heap.retain_version(captured);

        heap.collect(&());

        assert!(heap.table(table).is_none());
        assert_eq!(
            heap.version(captured).map(|table| table.get(KEY)),
            Some(Value::Number(1.0))
        );

        heap.release_version(captured);
        assert_eq!(heap.counts().versions, 0);
    }

    #[test]
    fn a_frozen_table_declines_the_story_and_takes_the_host() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        heap.table_mut(table).unwrap().freeze();
        heap.take_dirty();

        assert_eq!(heap.table_mut(table).err(), Some(WriteError::Frozen));
        assert!(heap.take_dirty().tables.is_empty());

        heap.set_host_field(table, HOST_KEY, Value::Number(2.0))
            .unwrap();
        let current = heap.version_of(table).unwrap();
        assert_eq!(host_field(&heap, current), Some(Value::Number(2.0)));
    }

    #[test]
    fn a_field_the_host_wrote_is_in_every_version_of_its_table_so_no_restore_undoes_it() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let captured = heap.version_of(table).unwrap();
        heap.retain_version(captured);
        set(&mut heap, table, 2.0).unwrap();
        let forked = heap.version_of(table).unwrap();

        heap.set_host_field(table, HOST_KEY, Value::Number(1.0))
            .unwrap();

        assert_eq!(host_field(&heap, forked), Some(Value::Number(1.0)));
        assert_eq!(host_field(&heap, captured), Some(Value::Number(1.0)));
        assert_eq!(
            heap.version(captured).map(|table| table.get(KEY)),
            Some(Value::Number(1.0))
        );
        assert_eq!(heap.version_of(table), Some(forked));

        heap.set_host_field(table, HOST_KEY, Value::Nil).unwrap();

        assert_eq!(host_field(&heap, forked), Some(Value::Nil));
        assert_eq!(host_field(&heap, captured), Some(Value::Nil));
        assert_eq!(heap.host_keys(table), Some(&[HOST_KEY][..]));
    }

    #[test]
    fn a_field_of_the_host_s_is_no_write_of_the_story_s_and_leaves_other_tables_alone() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let other = table_holding(&mut heap, 1.0);
        let captured = heap.version_of(table).unwrap();
        heap.retain_version(captured);
        heap.take_dirty();
        heap.track_writes(Tracking::On);
        heap.track_changes(Tracking::On);

        heap.set_host_field(table, HOST_KEY, Value::Bool(true))
            .unwrap();

        assert_eq!(heap.version_of(table), Some(captured));
        assert!(heap.take_dirty().tables.is_empty());
        assert!(heap.take_written().tables.is_empty());
        assert_eq!(heap.take_changed(), [table]);
        let unwritten = heap.version_of(other).unwrap();
        assert_eq!(host_field(&heap, unwritten), Some(Value::Nil));
        assert_eq!(heap.host_keys(other), Some(&[][..]));
    }

    #[test]
    fn a_field_of_the_host_s_needs_a_table_and_a_key() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let stale = table_holding(&mut heap, 1.0);
        heap.collect(&Value::Table(table));
        let wrote = |heap: &mut Heap, table, key| heap.set_host_field(table, key, KEY);

        assert_eq!(
            wrote(&mut heap, stale, HOST_KEY),
            Err(HostFieldError::Stale)
        );
        assert_eq!(
            wrote(&mut heap, table, Value::Nil),
            Err(HostFieldError::Table(SetError::NilKey))
        );
        assert_eq!(
            wrote(&mut heap, table, Value::Number(f64::NAN)),
            Err(HostFieldError::Table(SetError::NanKey))
        );
        assert_eq!(heap.host_keys(table), Some(&[][..]));
        assert_eq!(heap.host_keys(stale), None);
    }

    #[test]
    fn a_key_of_the_host_s_is_kept_with_its_table_through_a_collection() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        let loading = heap.intern(b"loading");
        heap.set_host_field(table, Value::String(loading), Value::Bool(true))
            .unwrap();
        heap.set_host_field(table, Value::String(loading), Value::Nil)
            .unwrap();
        heap.table_mut(table).unwrap().resize_array(0).unwrap();

        heap.collect(&Value::Table(table));

        assert_eq!(heap.host_keys(table), Some(&[Value::String(loading)][..]));
        assert_eq!(heap.intern(b"loading"), loading);
    }

    #[test]
    fn a_table_is_of_the_story_it_was_made_in_until_it_is_taken_into_another() {
        let mut heap = Heap::new();
        let mut refs = Refs::new();
        let before = table_holding(&mut heap, 1.0);
        assert!(heap.in_story(before));

        refs.begin_story(&mut heap);
        let after = table_holding(&mut heap, 2.0);

        assert!(!heap.in_story(before));
        assert!(heap.in_story(after));
        assert_eq!(held(&heap, before), Some(Value::Number(1.0)));
        assert!(heap.adopt(before));
        assert!(heap.in_story(before));

        heap.collect(&());
        assert!(!heap.in_story(before));
        assert!(!heap.adopt(before));
    }

    #[test]
    fn a_stale_table_is_declined_by_every_accessor() {
        let mut heap = Heap::new();
        let table = table_holding(&mut heap, 1.0);
        heap.collect(&());

        assert!(heap.table(table).is_none());
        assert_eq!(heap.table_mut(table).err(), Some(WriteError::Stale));
        assert_eq!(heap.length(table), None);
        assert_eq!(heap.version_of(table), None);
        assert!(!heap.in_story(table));
    }

    #[test]
    fn measuring_a_table_keeps_its_border_as_a_change_only_the_next_snapshot_hears_of() {
        let mut heap = Heap::new();
        let mut list = Table::with_capacity(4, 0).unwrap();
        for key in [1.0, 2.0] {
            list.set(Value::Number(key), Value::Bool(true)).unwrap();
        }
        let table = heap.new_table(list);
        let captured = heap.version_of(table).unwrap();
        heap.retain_version(captured);
        heap.take_dirty();
        heap.track_writes(crate::heap::Tracking::On);
        heap.track_changes(crate::heap::Tracking::On);

        assert_eq!(heap.length(table), Some(2));

        assert_ne!(heap.version_of(table), Some(captured));
        assert_eq!(heap.take_dirty().tables, [table]);
        assert!(heap.take_written().tables.is_empty());
        assert!(heap.take_changed().is_empty());
        let measured = heap.version_of(table);
        assert_eq!(heap.length(table), Some(2));
        assert_eq!(heap.version_of(table), measured);
        assert!(heap.take_dirty().tables.is_empty());
    }

    #[test]
    fn a_frozen_table_is_measured_like_any_other() {
        let mut heap = Heap::new();
        let mut list = Table::with_capacity(4, 0).unwrap();
        list.set(Value::Number(1.0), Value::Bool(true)).unwrap();
        list.freeze();
        let table = heap.new_table(list);

        assert_eq!(heap.length(table), Some(1));
        assert_eq!(heap.length(table), Some(1));
    }

    #[test]
    fn a_table_that_grows_is_counted_towards_the_debt() {
        let mut heap = Heap::new();
        let table = heap.new_table(Table::new());
        let made = heap.debt;

        heap.table_mut(table).unwrap().resize_array(100).unwrap();

        assert_eq!(heap.debt, made + 100 * 16);
        heap.table_mut(table)
            .unwrap()
            .set(Value::Number(1.0), KEY)
            .unwrap();
        assert_eq!(heap.debt, made + 100 * 16);
    }
}
