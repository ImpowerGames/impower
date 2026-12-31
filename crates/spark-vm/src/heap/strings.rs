//! The strings of a heap, each held once.
//!
//! [`Strings`] interns: it holds one string for each sequence of bytes it is given, so two strings are the same bytes exactly when their keys are equal, and comparing two strings, or looking one up as a table's key, reads no byte. Each string keeps the hash of its bytes from the moment it is interned. The hash is a function of the bytes alone, so it is the same in every VM and every run.

use alloc::boxed::Box;

use super::arena::{Arena, Key};
use super::buffer::{NoMemory, joined};
use super::index::{Index, mix};

/// How many strings a heap with no string has room to index.
const FIRST_ROOM: usize = 16;

/// What an interned string costs beside its bytes, counted towards a heap's debt.
const ENTRY_BYTES: usize = size_of::<Entry>() + size_of::<u32>() * 2;

/// One interned string.
#[derive(Clone, Debug)]
struct Entry {
    bytes: Box<[u8]>,
    hash: u64,
}

/// The strings a heap holds.
#[derive(Clone, Debug, Default)]
pub(super) struct Strings {
    arena: Arena<Entry>,
    index: Index,
}

/// What interning a string found.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Interned {
    /// The key of the string.
    pub(super) key: Key,
    /// How many bytes the heap came to hold for it, 0 when it held the string already.
    pub(super) grown: usize,
}

impl Strings {
    /// The key of the string with the bytes `bytes`, which the heap holds from now on.
    pub(super) fn intern(&mut self, bytes: &[u8]) -> Interned {
        let hash = hash_of(bytes);
        match self.search(hash, bytes) {
            Some(key) => Interned { key, grown: 0 },
            None => self.hold(bytes.into(), hash),
        }
    }

    /// The key that [`Strings::intern`] gives, or [`NoMemory`] where there is none for a string that is new.
    pub(super) fn try_intern(&mut self, bytes: &[u8]) -> Result<Interned, NoMemory> {
        let hash = hash_of(bytes);
        match self.search(hash, bytes) {
            Some(key) => Ok(Interned { key, grown: 0 }),
            None => Ok(self.hold(joined(&[bytes])?, hash)),
        }
    }

    /// Holds a string that is new, whose bytes hash to `hash`.
    fn hold(&mut self, bytes: Box<[u8]>, hash: u64) -> Interned {
        if self.arena.len() >= self.index.room() {
            self.index_again(self.index.room().saturating_mul(2).max(FIRST_ROOM));
        }
        let grown = bytes.len().saturating_add(ENTRY_BYTES);
        let key = self.arena.insert(Entry { bytes, hash });
        if let Some(slot) = self.arena.slot_of(key) {
            self.index.insert(hash, slot);
        }
        Interned { key, grown }
    }

    /// The key of the string with the bytes `bytes`, or `None` when the heap holds no such string.
    pub(super) fn find(&self, bytes: &[u8]) -> Option<Key> {
        self.search(hash_of(bytes), bytes)
    }

    /// The bytes of the string `key` names, or `None` when it names none the heap holds.
    pub(super) fn get(&self, key: Key) -> Option<&[u8]> {
        self.arena.get(key).map(|entry| &*entry.bytes)
    }

    /// The hash of the bytes of the string `key` names, or `None` when it names none the heap holds.
    pub(super) fn hash(&self, key: Key) -> Option<u64> {
        self.arena.get(key).map(|entry| entry.hash)
    }

    /// The slot of the string `key` names, or `None` when it names none the heap holds.
    pub(super) fn slot_of(&self, key: Key) -> Option<usize> {
        self.arena.slot_of(key)
    }

    /// How many strings the heap holds.
    pub(super) const fn len(&self) -> usize {
        self.arena.len()
    }

    /// How many slots the strings have, taken or not.
    pub(super) const fn slots(&self) -> usize {
        self.arena.slots()
    }

    /// How many bytes the strings whose slots `marked` marks hold.
    pub(super) fn bytes_of(&self, marked: &[bool]) -> usize {
        let bytes = |entry: &Entry| entry.bytes.len().saturating_add(ENTRY_BYTES);
        self.arena.bytes_of(marked, bytes)
    }

    /// Frees every string whose slot `kept` does not mark, and says how many bytes the strings left hold. The index is then sized for the strings that are left, so a heap that held many strings once does not go on paying for them.
    pub(super) fn sweep(&mut self, kept: &[bool]) -> usize {
        let before = self.arena.len();
        self.arena.sweep(kept, |_, _| {});
        if self.arena.len() != before {
            self.index_again(FIRST_ROOM);
        }
        let held = self.arena.iter().map(|(_, entry)| entry.bytes.len());
        held.fold(0, |bytes: usize, length| {
            bytes.saturating_add(length.saturating_add(ENTRY_BYTES))
        })
    }

    fn search(&self, hash: u64, bytes: &[u8]) -> Option<Key> {
        let held = |slot: usize| {
            self.entry_at(slot)
                .is_some_and(|(_, entry)| &*entry.bytes == bytes)
        };
        let slot = self.index.find(hash, held)?;
        self.entry_at(slot).map(|(key, _)| key)
    }

    /// The string in `slot` with its key.
    fn entry_at(&self, slot: usize) -> Option<(Key, &Entry)> {
        let key = self.arena.key_at(slot)?;
        self.arena.get(key).map(|entry| (key, entry))
    }

    /// Builds the index again over the strings the heap holds, with room for `room` of them, or for all of them where they are more.
    fn index_again(&mut self, room: usize) {
        let mut index = Index::with_room(room.max(self.arena.len()));
        for (key, entry) in self.arena.iter() {
            if let Some(slot) = self.arena.slot_of(key) {
                index.insert(entry.hash, slot);
            }
        }
        self.index = index;
    }
}

/// The hash of a string's bytes: FNV-1a over the bytes, then mixed.
pub(super) fn hash_of(bytes: &[u8]) -> u64 {
    const OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
    const PRIME: u64 = 0x0000_0100_0000_01b3;
    let hashed = bytes.iter().fold(OFFSET, |hash, byte| {
        (hash ^ u64::from(*byte)).wrapping_mul(PRIME)
    });
    mix(hashed)
}

#[cfg(test)]
mod tests {
    use alloc::format;
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{ENTRY_BYTES, FIRST_ROOM, Strings, hash_of};

    #[test]
    fn a_string_is_held_once() {
        let mut strings = Strings::default();

        let first = strings.intern(b"text");
        let other = strings.intern(b"target");
        let again = strings.intern(b"text");

        assert_eq!(again.key, first.key);
        assert_eq!(again.grown, 0);
        assert!(first.grown > 4);
        assert_ne!(other.key, first.key);
        assert_eq!(strings.find(b"target"), Some(other.key));
        assert_eq!(strings.find(b"cue"), None);
        assert_eq!(strings.get(other.key), Some(&b"target"[..]));
        assert_eq!(strings.len(), 2);
    }

    #[test]
    fn a_string_of_any_bytes_is_a_string() {
        let mut strings = Strings::default();

        let empty = strings.intern(b"");
        let stray = strings.intern(&[0xff, 0x00, 0xc3]);

        assert_eq!(strings.get(empty.key), Some(&b""[..]));
        assert_eq!(strings.get(stray.key), Some(&[0xff, 0x00, 0xc3][..]));
        assert_ne!(strings.intern(&[0xff, 0x00]).key, stray.key);
    }

    #[test]
    fn every_string_is_found_however_many_the_heap_holds() {
        let mut strings = Strings::default();
        let texts: Vec<_> = (0..1000).map(|number| format!("string {number}")).collect();

        let keys: Vec<_> = texts
            .iter()
            .map(|text| strings.intern(text.as_bytes()).key)
            .collect();

        assert_eq!(strings.len(), 1000);
        for (text, key) in texts.iter().zip(&keys) {
            assert_eq!(strings.find(text.as_bytes()), Some(*key));
        }
    }

    #[test]
    fn a_swept_string_is_gone_and_one_interned_after_it_has_another_key() {
        let mut strings = Strings::default();
        let kept = strings.intern(b"kept").key;
        let swept = strings.intern(b"swept").key;
        let mut marks = [false; 2];
        marks[strings.slot_of(kept).unwrap()] = true;

        let held = strings.sweep(&marks);

        assert_eq!(strings.get(swept), None);
        assert_eq!(strings.find(b"swept"), None);
        assert_eq!(strings.find(b"kept"), Some(kept));
        assert_eq!(held, b"kept".len() + ENTRY_BYTES);
        assert_ne!(strings.intern(b"swept").key, swept);
    }

    #[test]
    fn a_sweep_sizes_the_index_for_the_strings_it_left() {
        let mut strings = Strings::default();
        let kept = strings.intern(b"kept").key;
        for number in 0..1000 {
            strings.intern(format!("string {number}").as_bytes());
        }
        assert!(strings.index.room() >= 1000);
        let mut marks = vec![false; strings.slots()];
        marks[strings.slot_of(kept).unwrap()] = true;

        strings.sweep(&marks);

        assert_eq!(strings.index.room(), FIRST_ROOM);
        assert_eq!(strings.find(b"kept"), Some(kept));
        assert_eq!(strings.find(b"string 7"), None);
    }

    #[test]
    fn the_hash_of_a_string_is_a_function_of_its_bytes() {
        assert_eq!(hash_of(b"text"), hash_of(b"text"));
        assert_ne!(hash_of(b"text"), hash_of(b"texu"));
        assert_ne!(hash_of(b""), hash_of(b"\0"));
    }
}
