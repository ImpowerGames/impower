//! An open-addressed index: how a hash table finds an entry by its hash.
//!
//! An [`Index`] holds the positions of entries that its owner keeps in a list of its own, each filed under the hash of its entry. Its owner gives it room for the entries before it files them, and it is then never more than half full, so a search always ends at an empty place. It files a position where the hash and the positions filed before it put it and nowhere else, so two indexes given the same positions in the same order are the same, on any machine.

use alloc::boxed::Box;
use alloc::vec;
use alloc::vec::Vec;

/// The place that holds no position.
const EMPTY: u32 = u32::MAX;

/// Where each entry of a hash table is, by its hash.
#[derive(Clone, Debug, Default)]
pub(super) struct Index {
    places: Box<[u32]>,
}

impl Index {
    /// An index with room for `entries` positions.
    pub(super) fn with_room(entries: usize) -> Self {
        Self {
            places: vec![EMPTY; places_for(entries)].into_boxed_slice(),
        }
    }

    /// An index with room for `entries` positions, or `None` when the machine has no memory for it.
    pub(super) fn try_with_room(entries: usize) -> Option<Self> {
        let count = places_for(entries);
        let mut places = Vec::new();
        places.try_reserve_exact(count).ok()?;
        places.resize(count, EMPTY);
        Some(Self {
            places: places.into_boxed_slice(),
        })
    }

    /// How many positions the index has room for.
    pub(super) const fn room(&self) -> usize {
        self.places.len() / 2
    }

    /// The position filed under `hash` that `matches` accepts, or `None` when the index holds none.
    pub(super) fn find(&self, hash: u64, mut matches: impl FnMut(usize) -> bool) -> Option<usize> {
        let mut place = self.first(hash)?;
        for _ in 0..self.places.len() {
            let position = *self.places.get(place)?;
            if position == EMPTY {
                return None;
            }
            if matches(position as usize) {
                return Some(position as usize);
            }
            place = self.after(place);
        }
        None
    }

    /// Files `position` under `hash`. The index has room for it, and holds no position under an equal entry.
    pub(super) fn insert(&mut self, hash: u64, position: usize) {
        let (Some(mut place), Ok(position)) = (self.first(hash), u32::try_from(position)) else {
            return;
        };
        for _ in 0..self.places.len() {
            match self.places.get_mut(place) {
                Some(held) if *held == EMPTY => {
                    *held = position;
                    return;
                }
                Some(_) => place = self.after(place),
                None => return,
            }
        }
    }

    /// Forgets every position, and keeps its room.
    pub(super) fn clear(&mut self) {
        self.places.fill(EMPTY);
    }

    /// How many bytes the index holds.
    pub(super) const fn bytes(&self) -> usize {
        self.places.len() * size_of::<u32>()
    }

    /// The place a search for `hash` begins at, or `None` when the index has no place.
    const fn first(&self, hash: u64) -> Option<usize> {
        match self.places.len().checked_sub(1) {
            Some(mask) => Some(hash as usize & mask),
            None => None,
        }
    }

    /// The place a search looks at after `place`.
    const fn after(&self, place: usize) -> usize {
        place.wrapping_add(1) & self.places.len().saturating_sub(1)
    }
}

/// How many places an index with room for `entries` positions has: twice as many, as a power of two.
const fn places_for(entries: usize) -> usize {
    if entries == 0 {
        0
    } else {
        entries.saturating_mul(2).next_power_of_two()
    }
}

/// Spreads the bits of `bits` over the whole number, so that numbers that differ in a few bits begin their searches at places far apart.
pub(crate) const fn mix(bits: u64) -> u64 {
    let mut mixed = bits;
    mixed ^= mixed >> 33;
    mixed = mixed.wrapping_mul(0xff51_afd7_ed55_8ccd);
    mixed ^= mixed >> 33;
    mixed = mixed.wrapping_mul(0xc4ce_b9fe_1a85_ec53);
    mixed ^= mixed >> 33;
    mixed
}

#[cfg(test)]
mod tests {
    use super::{Index, mix};

    #[test]
    fn a_position_is_found_under_its_hash_by_what_it_names() {
        let mut index = Index::with_room(3);
        index.insert(7, 0);
        index.insert(7, 1);
        index.insert(8, 2);

        assert_eq!(index.find(7, |position| position == 1), Some(1));
        assert_eq!(index.find(7, |position| position == 0), Some(0));
        assert_eq!(index.find(8, |position| position == 2), Some(2));
        assert_eq!(index.find(7, |position| position == 5), None);
        assert_eq!(index.find(10, |_| true), None);
    }

    #[test]
    fn an_index_has_twice_the_places_its_entries_need() {
        assert_eq!(Index::with_room(0).room(), 0);
        assert_eq!(Index::with_room(1).room(), 1);
        assert_eq!(Index::with_room(3).room(), 4);
        assert_eq!(Index::with_room(4).bytes(), 32);
    }

    #[test]
    fn an_index_with_no_room_holds_nothing_and_files_nothing() {
        let mut index = Index::with_room(0);

        index.insert(1, 0);

        assert_eq!(index.find(1, |_| true), None);
    }

    #[test]
    fn a_cleared_index_holds_nothing_and_keeps_its_room() {
        let mut index = Index::with_room(2);
        index.insert(1, 0);

        index.clear();

        assert_eq!(index.find(1, |_| true), None);
        assert_eq!(index.room(), 2);
    }

    #[test]
    fn mixing_spreads_neighbouring_numbers_apart() {
        let low = |bits: u64| mix(bits) & 0xff;

        assert_ne!(low(1), low(2));
        assert_ne!(low(1 << 32), low(2 << 32));
        assert_eq!(mix(0), 0);
    }
}
