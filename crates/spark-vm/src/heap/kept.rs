//! What a snapshot keeps of a heap's tables and captured variables, and going back to it.
//!
//! A [`Kept`] names the version each table had and the value each cell had when it was taken, of every table and cell there was or of those made or written since the last one was taken. The latter is read over the one before it, so a chain of them, down to one that keeps everything, says what each table and cell held at the time of its newest. Keeping a table is a hold on its version, so it costs the same however large the table is, and only a table that is written afterwards is copied.
//!
//! [`Heap::go_back`] gives every table and cell that there was at that time, and that the heap still holds, what it held then, whichever way the story came to where it stands: it looks only at those that can differ, but the answer is the one it would give if it looked at all. A table or a cell that was made afterwards stays as it is, and is listed for the next [`Kept`] as one that was just made is.
//!
//! What is kept for a table or a cell keeps neither alive. Whoever holds a [`Kept`] marks what the story of that time stood on, and what that reaches is kept with every version and value of it that anyone keeps.

use alloc::vec::Vec;

use super::changes::Dirty;
use super::collect::Marker;
use super::{CellId, Heap, TableId, TableVersionId, Trace};
use crate::entries::{Entries, Layered};
use crate::value::{SymbolRef, Value};

/// What tables and cells held at one time. The heap counts each version it names as retained until [`Heap::let_go`] ends that.
#[derive(Debug)]
pub(crate) struct Kept {
    tables: Entries<TableId, TableVersionId>,
    cells: Entries<CellId, Value>,
}

impl Kept {
    /// The version each table had at the time of the newest of `layers`, the first of them.
    pub(super) fn tables_in<'kept>(
        layers: &[&'kept Self],
    ) -> Layered<'kept, TableId, TableVersionId> {
        Layered::of(layers.iter().map(|kept| &kept.tables))
    }

    /// What each cell held at the time of the newest of `layers`, the first of them.
    pub(super) fn cells_in<'kept>(layers: &[&'kept Self]) -> Layered<'kept, CellId, Value> {
        Layered::of(layers.iter().map(|kept| &kept.cells))
    }

    /// Each version of a table that it names.
    pub(crate) fn versions(&self) -> impl Iterator<Item = TableVersionId> + '_ {
        self.tables.iter().map(|(_, version)| version)
    }

    /// Each value of a cell that it keeps.
    pub(crate) fn values(&self) -> impl Iterator<Item = Value> + '_ {
        self.cells.iter().map(|(_, value)| value)
    }

    /// Whether it keeps a version of `table`.
    pub(crate) fn knows(&self, table: TableId) -> bool {
        self.tables.get(table).is_some()
    }

    /// How many bytes it holds itself, beside the versions it names.
    pub(crate) const fn bytes(&self) -> usize {
        self.tables.bytes() + self.cells.bytes()
    }
}

impl Kept {
    /// Gives each symbol that it keeps a value of the number that `renumber` gives for it, as [`Heap::renumber`] does for the versions it names.
    pub(crate) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for value in self.cells.values_mut() {
            *value = value.renumbered(renumber);
        }
    }
}

impl Trace for Kept {
    fn trace(&self, marker: &mut Marker<'_>) {
        for (cell, value) in self.cells.iter() {
            marker.keep_for(cell, value);
        }
    }
}

/// What every table and every cell held at the time of a [`Kept`], read over the ones it was taken over, without going back to it.
#[derive(Debug)]
pub(crate) struct Held<'kept> {
    tables: Layered<'kept, TableId, TableVersionId>,
    cells: Layered<'kept, CellId, Value>,
}

impl<'kept> Held<'kept> {
    /// What the tables and the cells held at the time of the newest of `layers`, which is the first of them, where the last keeps everything there was.
    pub(crate) fn in_layers(layers: &[&'kept Kept]) -> Self {
        Self {
            tables: Layered::of(layers.iter().map(|kept| &kept.tables)),
            cells: Layered::of(layers.iter().map(|kept| &kept.cells)),
        }
    }

    /// The version that `table` had, or `None` for one that was made later.
    pub(crate) fn version(&self, table: TableId) -> Option<TableVersionId> {
        self.tables.get(table)
    }

    /// What `cell` held, or `None` for one that was made later.
    pub(crate) fn cell(&self, cell: CellId) -> Option<Value> {
        self.cells.get(cell)
    }
}

impl Heap {
    /// Keeps what every table and every cell holds now.
    pub(crate) fn keep_all(&mut self) -> Kept {
        self.take_dirty();
        let tables = self.tables.keys().into_iter().map(TableId).collect();
        let cells = self.cells.keys().into_iter().map(CellId).collect();
        self.keep(&Dirty { tables, cells })
    }

    /// Keeps what each table and each cell holds now that was made or written since the heap was last asked to keep anything, or since it last went back.
    pub(crate) fn keep_written(&mut self) -> Kept {
        let dirty = self.take_dirty();
        self.keep(&dirty)
    }

    /// Keeps on its own everything that `layers`, the newest first, keep together.
    pub(crate) fn keep_again(&mut self, layers: &[&Kept]) -> Kept {
        let tables = Kept::tables_in(layers).gathered();
        let cells = Kept::cells_in(layers).gathered();
        let tables = tables
            .iter()
            .filter(|(_, version)| self.retain_version(*version));
        let tables = tables.collect();
        let cells = cells.iter().filter(|(cell, _)| self.cells.contains(cell.0));
        let cells = cells.collect();
        Kept { tables, cells }
    }

    fn keep(&mut self, of: &Dirty) -> Kept {
        let tables = of.tables.iter().filter_map(|table| {
            let version = self.version_of(*table)?;
            self.retain_version(version).then_some((*table, version))
        });
        let tables = tables.collect();
        let cells = of.cells.iter();
        let cells = cells.filter_map(|cell| Some((*cell, self.cell(*cell)?)));
        let cells = cells.collect();
        Kept { tables, cells }
    }

    /// Gives every table and every cell that `kept` keeps, and that none of `known` does, what it held at the time of `kept`, as one that was made since `known` were taken.
    pub(crate) fn go_back_beside(&mut self, kept: &Kept, known: &[&Kept]) {
        let tables = Layered::of(known.iter().map(|kept| &kept.tables));
        for (table, version) in kept.tables.iter() {
            if tables.get(table).is_none()
                && self.return_to(table, version)
                && let Some(slot) = self.tables.get_mut(table.0)
            {
                self.changes.list_table(table, &mut slot.noted);
            }
        }
        let cells = Layered::of(known.iter().map(|kept| &kept.cells));
        for (cell, value) in kept.cells.iter() {
            if cells.get(cell).is_none()
                && let Some(held) = self.cells.get_mut(cell.0)
            {
                held.value = value;
                self.changes.list_cell(cell, &mut held.noted);
            }
        }
    }

    /// Lists each table and each cell of `kept` as one that was written since the heap was last asked to keep anything, as it was before `kept` was taken.
    pub(crate) fn list_again(&mut self, kept: &Kept) {
        for table in kept.tables.keys() {
            if let Some(slot) = self.tables.get_mut(table.0) {
                self.changes.list_table(table, &mut slot.noted);
            }
        }
        for cell in kept.cells.keys() {
            if let Some(held) = self.cells.get_mut(cell.0) {
                self.changes.list_cell(cell, &mut held.noted);
            }
        }
    }

    /// Ends the hold of `kept` on the versions it names.
    pub(crate) fn let_go(&mut self, kept: &Kept) {
        for version in kept.versions() {
            self.release_version(version);
        }
    }

    /// Gives every table and every cell what it held at the time of the newest of `layers`, which is the first of them, where the last keeps everything there was.
    ///
    /// `between` is what was kept on the way from there to what the heap was last kept as or went back to, on either side of where the two ways part, and `None` where they share nothing. Only what those keep, and what was written since, can hold anything else than it held then.
    pub(crate) fn go_back(&mut self, layers: &[&Kept], between: Option<&[&Kept]>) {
        let mut changed = self.take_dirty();
        match between {
            Some(between) => {
                let tables = between.iter().flat_map(|kept| kept.tables.keys());
                changed.tables.extend(tables);
                let cells = between.iter().flat_map(|kept| kept.cells.keys());
                changed.cells.extend(cells);
            }
            None => {
                changed.tables = self.tables.keys().into_iter().map(TableId).collect();
                changed.cells = self.cells.keys().into_iter().map(CellId).collect();
            }
        }
        let tables = Kept::tables_in(layers);
        for table in distinct(changed.tables) {
            if let Some(version) = tables.get(table) {
                self.return_to(table, version);
            } else if let Some(slot) = self.tables.get_mut(table.0) {
                self.changes.list_table(table, &mut slot.noted);
            }
        }
        let cells = Kept::cells_in(layers);
        for cell in distinct(changed.cells) {
            let Some(held) = self.cells.get_mut(cell.0) else {
                continue;
            };
            match cells.get(cell) {
                Some(value) => held.value = value,
                None => self.changes.list_cell(cell, &mut held.noted),
            }
        }
    }
}

/// Each of `ids` once.
fn distinct<Id: Ord>(mut ids: Vec<Id>) -> Vec<Id> {
    ids.sort_unstable();
    ids.dedup();
    ids
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use super::Kept;
    use crate::heap::{CellId, Closure, Heap, Marker, Table, TableId, Trace};
    use crate::value::{SymbolRef, Value};

    const KEY: Value = Value::Number(1.0);

    fn number(value: f64) -> Value {
        Value::Number(value)
    }

    fn write(heap: &mut Heap, table: TableId, value: Value) {
        heap.table_mut(table).unwrap().set(KEY, value).unwrap();
    }

    fn made(heap: &mut Heap, value: Value) -> TableId {
        let table = heap.new_table(Table::new());
        write(heap, table, value);
        table
    }

    fn held(heap: &Heap, table: TableId) -> Option<Value> {
        heap.table(table).map(|table| table.get(KEY))
    }

    /// The values a snapshot stood on, with what it keeps.
    struct Standing<'kept>(Vec<Value>, Vec<&'kept Kept>);

    impl Trace for Standing<'_> {
        fn trace(&self, marker: &mut Marker<'_>) {
            self.0.trace(marker);
            for kept in &self.1 {
                kept.trace(marker);
            }
        }
    }

    #[test]
    fn going_back_gives_each_table_and_cell_what_it_held_and_leaves_what_was_made_since() {
        let mut heap = Heap::new();
        let table = made(&mut heap, number(1.0));
        let cell = heap.new_cell(number(1.0));
        let whole = heap.keep_all();
        write(&mut heap, table, number(2.0));
        heap.set_cell(cell, number(2.0));
        let later = made(&mut heap, number(5.0));
        let later_cell = heap.new_cell(number(5.0));

        heap.go_back(&[&whole], Some(&[]));

        assert_eq!(held(&heap, table), Some(number(1.0)));
        assert_eq!(heap.cell(cell), Some(number(1.0)));
        assert_eq!(held(&heap, later), Some(number(5.0)));
        assert_eq!(heap.cell(later_cell), Some(number(5.0)));
        assert!(heap.is_unwritten());
        let dirty = heap.take_dirty();
        assert_eq!(
            (dirty.tables, dirty.cells),
            (Vec::from([later]), Vec::from([later_cell]))
        );
    }

    #[test]
    fn a_table_that_nothing_reached_holds_what_it_held_then_though_another_way_back_changed_it() {
        let mut heap = Heap::new();
        let whole = heap.keep_all();
        let table = made(&mut heap, number(1.0));
        let there = heap.keep_written();
        heap.go_back(&[&whole], Some(&[&there]));
        let here = heap.keep_written();
        heap.go_back(&[&there, &whole], Some(&[&here, &there]));
        write(&mut heap, table, number(2.0));
        let after = heap.keep_written();

        heap.go_back(&[&here, &whole], Some(&[&after, &there, &here]));
        assert_eq!(held(&heap, table), Some(number(1.0)));

        heap.go_back(&[&after, &there, &whole], None);
        assert_eq!(held(&heap, table), Some(number(2.0)));

        heap.go_back(&[&here, &whole], None);
        assert_eq!(held(&heap, table), Some(number(1.0)));
    }

    #[test]
    fn what_is_kept_on_its_own_again_stands_without_what_it_was_kept_over() {
        let mut heap = Heap::new();
        let [first, second] = [1.0, 2.0].map(|value| made(&mut heap, number(value)));
        let whole = heap.keep_all();
        write(&mut heap, second, number(3.0));
        let change = heap.keep_written();
        let again = heap.keep_again(&[&change, &whole]);
        heap.let_go(&change);
        heap.let_go(&whole);
        write(&mut heap, first, number(4.0));
        write(&mut heap, second, number(4.0));

        heap.go_back(&[&again], None);

        let now = [first, second].map(|table| held(&heap, table));
        assert_eq!(now, [Some(number(1.0)), Some(number(3.0))]);
        heap.let_go(&again);
        assert_eq!(heap.counts().versions, 2);
    }

    /// The closure that captured `cell`.
    fn closure_over(heap: &mut Heap, cell: CellId) -> Value {
        Value::Closure(heap.new_closure(Closure::new(SymbolRef::new(0, 0), 0, vec![cell])))
    }

    #[test]
    fn what_is_kept_lives_as_long_as_what_the_snapshot_stood_on_reaches_it() {
        let mut heap = Heap::new();
        let inner = made(&mut heap, number(1.0));
        let cell = heap.new_cell(Value::Table(inner));
        let closure = closure_over(&mut heap, cell);
        let outer = made(&mut heap, closure);
        let whole = heap.keep_all();
        write(&mut heap, outer, Value::Nil);
        heap.set_cell(cell, Value::Nil);

        let standing = Standing(vec![Value::Table(outer)], vec![&whole]);
        assert_eq!(heap.collect(&standing), 0);
        assert_eq!(held(&heap, inner), Some(number(1.0)));

        let nowhere = Standing(Vec::new(), vec![&whole]);
        assert_eq!(heap.collect(&nowhere), 4);
        assert_eq!(heap.counts().versions, 0);
        heap.go_back(&[&whole], None);
        heap.let_go(&whole);
    }

    #[test]
    fn a_table_is_copied_only_once_it_is_written_and_its_copies_go_with_what_kept_them() {
        let mut heap = Heap::new();
        let tables: Vec<TableId> = (0..50).map(|_| made(&mut heap, number(1.0))).collect();
        let kept = [heap.keep_all(), heap.keep_all()];
        assert_eq!(heap.counts().versions, 50);

        write(&mut heap, tables[7], number(2.0));
        assert_eq!(heap.counts().versions, 51);

        kept.iter().for_each(|kept| heap.let_go(kept));
        assert_eq!(heap.counts().versions, 50);
        assert_eq!(held(&heap, tables[7]), Some(number(2.0)));
    }
}
