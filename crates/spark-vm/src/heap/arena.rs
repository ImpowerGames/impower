//! Generational arenas: where a heap keeps its objects, and the keys that name them.
//!
//! An [`Arena`] keeps each object in a slot and names it by a [`Key`], the slot's number with the slot's generation. Freeing an object raises its slot's generation, so the key of a freed object matches no slot from then on: the arena declines it, and never answers with the object that took the slot. No key is given twice, because a slot whose generation is the last a key can hold is retired when its object is freed, and takes no other.

use alloc::vec::Vec;

/// How many bits of a key's number hold its slot.
const SLOT_BITS: u32 = 32;

/// The last generation a slot reaches. A slot's number and a generation up to this one make a whole number below 2^52 - 1, so a key is written as a whole number a 64-bit float holds exactly.
const LAST_GENERATION: u32 = (1 << 20) - 1;

/// The generation of the key that names nothing, which no slot reaches.
const NO_GENERATION: u32 = u32::MAX;

/// The name of one object of an arena: its slot and the generation the slot had when the object took it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(crate) struct Key {
    slot: u32,
    generation: u32,
}

impl Key {
    /// A key that names nothing in any arena.
    pub(crate) const NONE: Self = Self {
        slot: u32::MAX,
        generation: NO_GENERATION,
    };

    /// The key as one whole number from 1 to 2^52 - 1: one more than its generation above the 32 bits of its slot. The key that names nothing is 0.
    pub(crate) const fn to_bits(self) -> u64 {
        let packed = ((self.generation as u64) << SLOT_BITS) | self.slot as u64;
        packed.wrapping_add(1)
    }

    /// The key that [`Key::to_bits`] wrote as `bits`, or `None` when no key that names an object is written so.
    pub(crate) const fn from_bits(bits: u64) -> Option<Self> {
        let Some(packed) = bits.checked_sub(1) else {
            return None;
        };
        let generation = packed >> SLOT_BITS;
        let slot = packed as u32;
        if generation > LAST_GENERATION as u64 || slot == Self::NONE.slot {
            return None;
        }
        Some(Self {
            slot,
            generation: generation as u32,
        })
    }
}

/// One place of an arena: the object it holds, and how many objects it has held before.
#[derive(Clone, Debug)]
struct Slot<T> {
    generation: u32,
    item: Option<T>,
}

/// The objects of one kind that a heap holds.
#[derive(Clone, Debug)]
pub(crate) struct Arena<T> {
    slots: Vec<Slot<T>>,
    free: Vec<u32>,
    live: usize,
}

impl<T> Default for Arena<T> {
    fn default() -> Self {
        Self {
            slots: Vec::new(),
            free: Vec::new(),
            live: 0,
        }
    }
}

impl<T> Arena<T> {
    /// Keeps `item`, and gives the key that names it from now on.
    ///
    /// An arena has a slot for each number a key can hold. An item given to an arena whose every slot is taken is dropped, and its key names nothing.
    pub(crate) fn insert(&mut self, item: T) -> Key {
        if let Some(slot) = self.free.pop()
            && let Some(held) = self.slots.get_mut(slot as usize)
        {
            held.item = Some(item);
            self.live = self.live.saturating_add(1);
            return Key {
                slot,
                generation: held.generation,
            };
        }
        let Some(slot) = u32::try_from(self.slots.len())
            .ok()
            .filter(|slot| *slot < Key::NONE.slot)
        else {
            return Key::NONE;
        };
        self.slots.push(Slot {
            generation: 0,
            item: Some(item),
        });
        self.live = self.live.saturating_add(1);
        Key {
            slot,
            generation: 0,
        }
    }

    /// The object `key` names, or `None` when it names none the arena holds.
    pub(crate) fn get(&self, key: Key) -> Option<&T> {
        self.slots
            .get(key.slot as usize)
            .filter(|slot| slot.generation == key.generation)
            .and_then(|slot| slot.item.as_ref())
    }

    /// The object `key` names, to change, or `None` when it names none the arena holds.
    pub(crate) fn get_mut(&mut self, key: Key) -> Option<&mut T> {
        self.slots
            .get_mut(key.slot as usize)
            .filter(|slot| slot.generation == key.generation)
            .and_then(|slot| slot.item.as_mut())
    }

    /// Whether `key` names an object the arena holds.
    pub(crate) fn contains(&self, key: Key) -> bool {
        self.get(key).is_some()
    }

    /// Frees the object `key` names and gives it back, or `None` when it names none the arena holds. The key names nothing from now on.
    pub(crate) fn remove(&mut self, key: Key) -> Option<T> {
        let slot = self
            .slots
            .get_mut(key.slot as usize)
            .filter(|slot| slot.generation == key.generation)?;
        let item = slot.item.take()?;
        if slot.generation < LAST_GENERATION {
            slot.generation = slot.generation.saturating_add(1);
            self.free.push(key.slot);
        } else {
            slot.generation = NO_GENERATION;
        }
        self.live = self.live.saturating_sub(1);
        Some(item)
    }

    /// How many objects the arena holds.
    pub(crate) const fn len(&self) -> usize {
        self.live
    }

    /// How many slots the arena has, taken or not: every key's slot is below it.
    pub(crate) const fn slots(&self) -> usize {
        self.slots.len()
    }

    /// The slot of the object `key` names, or `None` when it names none the arena holds.
    pub(crate) fn slot_of(&self, key: Key) -> Option<usize> {
        self.contains(key).then_some(key.slot as usize)
    }

    /// The key of the object in `slot`, or `None` when the slot holds none.
    pub(crate) fn key_at(&self, slot: usize) -> Option<Key> {
        let held = self.slots.get(slot).filter(|held| held.item.is_some())?;
        Some(Key {
            slot: u32::try_from(slot).ok()?,
            generation: held.generation,
        })
    }

    /// Every object the arena holds with its key, in the order of their slots.
    pub(crate) fn iter(&self) -> impl Iterator<Item = (Key, &T)> {
        self.slots.iter().zip(0u32..).filter_map(|(slot, number)| {
            let key = Key {
                slot: number,
                generation: slot.generation,
            };
            slot.item.as_ref().map(|item| (key, item))
        })
    }

    /// Every object the arena holds, to change, in the order of their slots.
    pub(crate) fn items_mut(&mut self) -> impl Iterator<Item = &mut T> {
        let items = self.slots.iter_mut();
        items.filter_map(|slot| slot.item.as_mut())
    }

    /// The key of every object the arena holds, in the order of their slots.
    pub(crate) fn keys(&self) -> Vec<Key> {
        self.iter().map(|(key, _)| key).collect()
    }

    /// How many bytes the objects whose slots `marked` marks hold, where `bytes` says how many one does.
    pub(crate) fn bytes_of(&self, marked: &[bool], bytes: impl Fn(&T) -> usize) -> usize {
        let held = self.slots.iter().zip(marked).filter(|(_, marked)| **marked);
        let held = held.filter_map(|(slot, _)| slot.item.as_ref());
        held.map(bytes).fold(0, usize::saturating_add)
    }

    /// Frees every object whose slot `kept` does not mark, handing each to `freed` with the key that named it.
    pub(crate) fn sweep(&mut self, kept: &[bool], mut freed: impl FnMut(Key, T)) {
        for key in self.keys() {
            let marked = kept.get(key.slot as usize).copied().unwrap_or(false);
            if !marked && let Some(item) = self.remove(key) {
                freed(key, item);
            }
        }
    }

    /// Frees every object, so that no key the arena gave names anything, now or later.
    pub(crate) fn clear(&mut self) {
        for key in self.keys() {
            self.remove(key);
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{Arena, Key, LAST_GENERATION};

    #[test]
    fn a_key_names_its_object_until_the_object_is_freed() {
        let mut arena = Arena::default();
        let first = arena.insert("first");
        let second = arena.insert("second");

        assert_eq!(arena.get(first), Some(&"first"));
        assert_eq!(arena.remove(first), Some("first"));

        assert_eq!(arena.get(first), None);
        assert_eq!(arena.remove(first), None);
        assert_eq!(arena.get(second), Some(&"second"));
        assert_eq!(arena.len(), 1);
    }

    #[test]
    fn the_object_that_takes_a_freed_slot_has_another_key() {
        let mut arena = Arena::default();
        let stale = arena.insert("gone");
        arena.remove(stale);

        let fresh = arena.insert("kept");

        assert_ne!(fresh, stale);
        assert_eq!(arena.slots(), 1);
        assert_eq!(arena.get(stale), None);
        assert_eq!(arena.get_mut(stale), None);
        assert_eq!(arena.get(fresh), Some(&"kept"));
    }

    #[test]
    fn a_slot_that_reached_its_last_generation_takes_no_other_object() {
        let mut arena = Arena::default();
        let mut key = arena.insert(0);
        for count in 1..=LAST_GENERATION {
            arena.remove(key);
            key = arena.insert(count);
        }
        assert_eq!(arena.slots(), 1);

        arena.remove(key);
        let next = arena.insert(0);

        assert_eq!(arena.slots(), 2);
        assert_eq!(arena.get(key), None);
        assert_eq!(arena.get(next), Some(&0));
    }

    #[test]
    fn a_key_is_one_whole_number_from_1_to_below_2_to_the_52() {
        let mut arena = Arena::default();
        let first = arena.insert(());
        let mut key = first;
        for _ in 0..3 {
            arena.remove(key);
            key = arena.insert(());
        }

        assert_eq!(first.to_bits(), 1);
        assert_eq!(key.to_bits(), (3 << 32) + 1);
        assert_eq!(Key::from_bits(key.to_bits()), Some(key));
        assert_eq!(Key::from_bits(1 << 52), None);
        assert!(Key::from_bits((1 << 52) - 1).is_some());
    }

    #[test]
    fn the_key_that_names_nothing_is_written_as_0_which_reads_back_as_no_key() {
        let arena: Arena<()> = Arena::default();

        assert_eq!(Key::NONE.to_bits(), 0);
        assert_eq!(Key::from_bits(0), None);
        assert_eq!(arena.get(Key::NONE), None);
    }

    #[test]
    fn a_sweep_frees_what_is_not_marked_and_says_what_it_freed() {
        let mut arena = Arena::default();
        let keys: Vec<Key> = ["a", "b", "c"].map(|item| arena.insert(item)).into();
        let mut freed = Vec::new();

        arena.sweep(&[false, true], |key, item| freed.push((key, item)));

        assert_eq!(freed, vec![(keys[0], "a"), (keys[2], "c")]);
        assert_eq!(arena.iter().collect::<Vec<_>>(), vec![(keys[1], &"b")]);
    }

    #[test]
    fn a_cleared_arena_holds_nothing_and_gives_no_key_again() {
        let mut arena = Arena::default();
        let keys = [arena.insert(1), arena.insert(2)];

        arena.clear();
        let fresh = [arena.insert(3), arena.insert(4)];

        assert_eq!(arena.len(), 2);
        assert!(keys.iter().all(|key| arena.get(*key).is_none()));
        assert!(fresh.iter().all(|key| !keys.contains(key)));
    }
}
