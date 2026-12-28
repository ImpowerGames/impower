//! The records of a program that a key finds.
//!
//! A [`Keyed`] holds each record under its key, in ascending order of the keys. An update removes keys and gives records, and [`Keyed::changed`] makes the records of the next version from those of this one, sharing them all where nothing changed.

use alloc::boxed::Box;
use alloc::sync::Arc;
use alloc::vec::Vec;

use crate::error::{Part, ProgramError};

/// Records by key, in the order of their keys.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Keyed<T> {
    records: Arc<[(u32, T)]>,
}

impl<T> Default for Keyed<T> {
    fn default() -> Self {
        Self {
            records: Arc::new([]),
        }
    }
}

impl<T> Keyed<T> {
    /// How many records there are.
    pub(crate) fn len(&self) -> usize {
        self.records.len()
    }

    /// The record with the key `key`.
    pub(crate) fn get(&self, key: u32) -> Option<&T> {
        self.position(key).and_then(|at| self.at(at))
    }

    /// Where the record with the key `key` stands among the others.
    pub(crate) fn position(&self, key: u32) -> Option<usize> {
        self.records
            .binary_search_by_key(&key, |(key, _)| *key)
            .ok()
    }

    /// The record that stands at `position` among the others.
    pub(crate) fn at(&self, position: usize) -> Option<&T> {
        self.records.get(position).map(|(_, record)| record)
    }

    /// Every key with its record, in the order of the keys.
    pub(crate) fn iter(&self) -> impl ExactSizeIterator<Item = (u32, &T)> {
        self.records.iter().map(|(key, record)| (*key, record))
    }
}

impl<T: Clone> Keyed<T> {
    /// The records with the keys `removed` gone and those of `given` added or in place of the ones their keys held. The keys of each ascend.
    ///
    /// # Errors
    ///
    /// [`ProgramError::RemovedUnknown`] for a removed key that holds no record.
    pub(crate) fn changed(
        &self,
        part: Part,
        removed: &[u32],
        given: Vec<(u32, T)>,
    ) -> Result<Self, ProgramError> {
        if let Some(key) = removed.iter().find(|key| self.get(**key).is_none()) {
            return Err(ProgramError::RemovedUnknown { part, key: *key });
        }
        if removed.is_empty() && given.is_empty() {
            return Ok(self.clone());
        }
        let stays = |key: &u32| {
            removed.binary_search(key).is_err()
                && given.binary_search_by_key(key, |(key, _)| *key).is_err()
        };
        let mut records: Vec<_> = self
            .records
            .iter()
            .filter(|(key, _)| stays(key))
            .cloned()
            .collect();
        records.extend(given);
        records.sort_by_key(|(key, _)| *key);
        let records: Box<[_]> = records.into();
        Ok(Self {
            records: records.into(),
        })
    }
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use alloc::vec;
    use alloc::vec::Vec;

    use super::Keyed;
    use crate::error::{Part, ProgramError};

    fn held() -> Keyed<char> {
        let records = vec![(2, 'a'), (5, 'b'), (9, 'c')];
        Keyed::default()
            .changed(Part::Labels, &[], records)
            .unwrap()
    }

    #[test]
    fn a_change_removes_replaces_and_adds_by_key() {
        let changed = held()
            .changed(Part::Labels, &[5], vec![(3, 'x'), (9, 'y')])
            .unwrap();

        assert_eq!(
            changed.iter().collect::<Vec<_>>(),
            [(2, &'a'), (3, &'x'), (9, &'y')]
        );
        assert_eq!(changed.get(9), Some(&'y'));
        assert_eq!(changed.get(5), None);
    }

    #[test]
    fn records_that_nothing_changes_are_shared() {
        let held = held();

        let same = held.changed(Part::Labels, &[], Vec::new()).unwrap();

        assert!(Arc::ptr_eq(&held.records, &same.records));
    }

    #[test]
    fn a_removed_key_has_a_record() {
        assert_eq!(
            held().changed(Part::Labels, &[2, 4], Vec::new()),
            Err(ProgramError::RemovedUnknown {
                part: Part::Labels,
                key: 4
            })
        );
    }
}
