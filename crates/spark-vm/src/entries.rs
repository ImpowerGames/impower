//! Values by key, in the order of their keys, which never change once gathered.
//!
//! An [`Entries`] is what one snapshot keeps of one kind of state: a count by its id, a global by its slot, a table's version or a captured variable's value by the object's id. It is one allocation, holds each key once, and finds a key by halving. A [`Layered`] reads such lists laid over each other, as a snapshot that keeps only what changed reads through to the one before it.

use alloc::boxed::Box;
use alloc::vec::Vec;

/// Values by key. Where it is gathered from pairs that name a key twice, the first of them is the one it holds.
#[derive(Clone, Debug)]
pub(crate) struct Entries<K, V>(Box<[(K, V)]>);

impl<K: Copy + Ord, V: Copy> Entries<K, V> {
    /// The value under `key`, or `None` where there is none.
    pub(crate) fn get(&self, key: K) -> Option<V> {
        let place = self.0.binary_search_by_key(&key, |(key, _)| *key).ok()?;
        self.0.get(place).map(|(_, value)| *value)
    }

    /// Each key with its value, in the order of the keys.
    pub(crate) fn iter(&self) -> impl Iterator<Item = (K, V)> + '_ {
        self.0.iter().copied()
    }

    /// Each value, to change, in the order of the keys.
    pub(crate) fn values_mut(&mut self) -> impl Iterator<Item = &mut V> {
        self.0.iter_mut().map(|(_, value)| value)
    }

    /// Each key, in order.
    pub(crate) fn keys(&self) -> impl Iterator<Item = K> + '_ {
        self.0.iter().map(|(key, _)| *key)
    }

    /// How many bytes the entries hold.
    pub(crate) const fn bytes(&self) -> usize {
        size_of_val(&*self.0)
    }
}

impl<K: Copy + Ord, V> FromIterator<(K, V)> for Entries<K, V> {
    fn from_iter<I: IntoIterator<Item = (K, V)>>(pairs: I) -> Self {
        let mut pairs: Vec<(K, V)> = pairs.into_iter().collect();
        pairs.sort_by_key(|(key, _)| *key);
        pairs.dedup_by_key(|(key, _)| *key);
        Self(pairs.into_boxed_slice())
    }
}

/// Lists of entries laid over each other: the value under a key is the one the topmost list that has the key gives.
#[derive(Debug)]
pub(crate) struct Layered<'entries, K, V> {
    /// What the lists above the lowest one hold together.
    upper: Entries<K, V>,
    /// The lowest list, which is the long one.
    lowest: Option<&'entries Entries<K, V>>,
}

impl<'entries, K: Copy + Ord, V: Copy> Layered<'entries, K, V> {
    /// The lists that `layers` gives, the topmost first.
    pub(crate) fn of(layers: impl Iterator<Item = &'entries Entries<K, V>>) -> Self {
        let mut layers: Vec<_> = layers.collect();
        let lowest = layers.pop();
        let upper = layers.into_iter().flat_map(Entries::iter).collect();
        Self { upper, lowest }
    }

    /// The value under `key`, or `None` where no list has the key.
    pub(crate) fn get(&self, key: K) -> Option<V> {
        let below = || self.lowest?.get(key);
        self.upper.get(key).or_else(below)
    }

    /// Each key under which a list above the lowest one holds a value that is not, as `is_same` compares them, the one the lowest list holds.
    pub(crate) fn changed(&self, is_same: fn(V, V) -> bool) -> impl Iterator<Item = K> {
        let changed = self.upper.iter().filter(move |(key, value)| {
            let below = self.lowest.and_then(|lowest| lowest.get(*key));
            below.is_none_or(|below| !is_same(*value, below))
        });
        changed.map(|(key, _)| key)
    }

    /// What the lists hold together, as one.
    pub(crate) fn gathered(&self) -> Entries<K, V> {
        let lowest = self.lowest.into_iter().flat_map(Entries::iter);
        self.upper.iter().chain(lowest).collect()
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Entries, Layered};

    fn entries(pairs: &[(u32, char)]) -> Entries<u32, char> {
        pairs.iter().copied().collect()
    }

    #[test]
    fn a_key_is_found_wherever_it_stood_and_the_first_value_given_for_it_counts() {
        let held = entries(&[(7, 'a'), (3, 'b'), (7, 'c'), (5, 'd'), (3, 'e')]);

        let found = [3, 5, 7].map(|key| held.get(key));
        assert_eq!(found, ['b', 'd', 'a'].map(Some));
        assert_eq!([0, 4, 8].map(|key| held.get(key)), [None; 3]);
        assert_eq!(held.keys().collect::<Vec<_>>(), [3, 5, 7]);
        assert_eq!(held.iter().next(), Some((3, 'b')));
    }

    #[test]
    fn a_list_laid_over_another_hides_what_they_both_hold() {
        let layers = [
            entries(&[(2, 'c')]),
            entries(&[(2, 'b'), (3, 'b')]),
            entries(&[(1, 'a'), (2, 'a'), (3, 'a')]),
        ];

        let layered = Layered::of(layers.iter());

        let found = [1, 2, 3, 4].map(|key| layered.get(key));
        assert_eq!(found, [Some('a'), Some('c'), Some('b'), None]);
        let gathered: Vec<_> = layered.gathered().iter().collect();
        assert_eq!(gathered, [(1, 'a'), (2, 'c'), (3, 'b')]);
        let changed: Vec<_> = layered.changed(|now, below| now == below).collect();
        assert_eq!(changed, [2, 3]);
        let same = |now: char, below: char| now == below || now == 'b';
        assert_eq!(layered.changed(same).collect::<Vec<_>>(), [2]);
    }
}
