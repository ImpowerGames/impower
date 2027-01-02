//! How much of a heap snapshots hold.
//!
//! What a snapshot holds is each version it names, with the strings and the other objects that those versions, the values it keeps for cells and what the story stood on refer to. A table that one of them refers to counts through the version a snapshot names for it, and so not at all where none of the snapshots asked about names one. However many of them hold a thing, it counts once.

use super::collect::{Marker, Tables};
use super::{
    Cell, Heap, Kept, SLOT_BYTES, Trace, Userdata, closure_bytes, iterator_bytes, text_bytes,
    values_bytes,
};

impl Heap {
    /// An estimate, in bytes, of what `kept` and `standing`, which marks what the story stood on when each of them was taken, hold together of the heap.
    pub(crate) fn measure<S: Trace + ?Sized>(&self, kept: &[&Kept], standing: &S) -> usize {
        let mut marker = Marker::new(self, Tables::PassedOver);
        standing.trace(&mut marker);
        for kept in kept {
            for version in kept.versions() {
                marker.contents(version);
            }
            for value in kept.values() {
                marker.value(value);
            }
        }
        let marks = marker.into_marks();
        let fixed = |size: usize| SLOT_BYTES.saturating_add(size);
        let versions = |version: &super::Version| fixed(version.state.bytes());
        [
            self.strings.bytes_of(&marks.strings),
            self.texts
                .bytes_of(&marks.texts, |text| text_bytes(&text.parts)),
            self.versions.bytes_of(&marks.versions, versions),
            self.closures.bytes_of(&marks.closures, closure_bytes),
            self.tuples
                .bytes_of(&marks.tuples, |values| values_bytes(values)),
            self.iterators.bytes_of(&marks.iterators, iterator_bytes),
            self.userdata
                .bytes_of(&marks.userdata, |_| fixed(size_of::<Userdata>())),
            self.cells
                .bytes_of(&marks.cells, |_| fixed(size_of::<Cell>())),
        ]
        .into_iter()
        .fold(0, usize::saturating_add)
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::ToString;

    use crate::heap::{Heap, Table, TableId};
    use crate::value::Value;

    /// Makes a list with room for `length` values, whose first is a string of its own.
    fn list(heap: &mut Heap, length: usize) -> TableId {
        let name = heap.intern(length.to_string().as_bytes());
        let mut table = Table::with_capacity(length, 0).unwrap();
        table.set(Value::Number(1.0), Value::String(name)).unwrap();
        heap.new_table(table)
    }

    #[test]
    fn a_table_that_two_snapshots_hold_as_the_same_version_counts_once() {
        let mut heap = Heap::new();
        list(&mut heap, 1000);
        let first = heap.keep_all();
        let second = heap.keep_all();

        let alone = heap.measure(&[&first], &());
        assert!(alone > 1000 * size_of::<Value>());
        assert_eq!(heap.measure(&[&first, &second], &()), alone);
        assert_eq!(heap.measure(&[], &()), 0);
    }

    #[test]
    fn a_table_that_was_written_counts_for_each_version_and_one_that_was_not_named_does_not() {
        let mut heap = Heap::new();
        let [small, large] = [10, 1000].map(|length| list(&mut heap, length));
        let whole = heap.keep_all();
        let mut written = heap.table_mut(small).unwrap();
        written
            .set(Value::Number(2.0), Value::Table(large))
            .unwrap();
        drop(written);
        let change = heap.keep_written();

        let [whole_alone, change_alone] = [&whole, &change].map(|kept| heap.measure(&[kept], &()));

        assert!(change_alone < 1000 * size_of::<Value>());
        let together = heap.measure(&[&whole, &change], &());
        assert!(together > whole_alone && together < whole_alone + change_alone);
    }
}
