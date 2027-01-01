//! The tables that instructions refer to by index: strings, numbers, tags and directives.
//!
//! A table only grows: an update appends to it, so an index keeps its entry from one version of a program to the next, and a version that appends nothing shares the table of the version before it. An instruction names a string by its index in the [`StringTable`]. A string is bytes: story text and names are UTF-8, and a Luau constant may hold any bytes. A table holds an entry once, so whoever looks an entry up by what it holds finds one index: no two texts of a string table are the same bytes, no two byte strings are, no two numbers are the same 64 bits, and no two tags or directives are the same data.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::sync::Arc;
use alloc::vec::Vec;

use crate::data::Data;
use crate::error::{Part, ProgramError};
use crate::reader::{Packed, Reader, WORD};

/// The index of an entry of a program's string table.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct StringIndex(u32);

impl StringIndex {
    pub(crate) const fn new(index: u32) -> Self {
        Self(index)
    }

    /// The index as a position in the string table.
    #[must_use]
    pub const fn get(self) -> usize {
        self.0 as usize
    }
}

/// The index of an entry of a program's number table.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct NumberIndex(u32);

impl NumberIndex {
    pub(crate) const fn new(index: u32) -> Self {
        Self(index)
    }

    /// The index as a position in the number table.
    #[must_use]
    pub const fn get(self) -> usize {
        self.0 as usize
    }
}

/// A number by its 64 bits, so that two are equal exactly when a file writes them alike: 0 and -0 differ, and NaN is itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct Real(u64);

impl Real {
    pub(crate) const fn new(number: f64) -> Self {
        Self(number.to_bits())
    }

    pub(crate) const fn get(self) -> f64 {
        f64::from_bits(self.0)
    }
}

/// The tables an instruction's operands index, and how many entries each of those holds whose entries decoding does not read.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Tables<'program> {
    pub(crate) strings: &'program StringTable,
    pub(crate) numbers: usize,
    pub(crate) symbols: usize,
    pub(crate) tags: usize,
    pub(crate) directives: usize,
}

/// The strings a program's instructions name, by index.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct StringTable {
    strings: Arc<[Packed<Arc<[u8]>>]>,
}

impl StringTable {
    /// The table with the strings of the section `added` after those it holds.
    ///
    /// # Errors
    ///
    /// [`ProgramError::EntryTwice`] when a string of the section is one the table or the section already holds, and what [`Reader::packed_string`] and [`Reader::list`] return for a string or a section that is not in the format's shape.
    pub(crate) fn grown(&self, added: Reader<'_>) -> Result<Self, ProgramError> {
        let added = added.list(self.len(), WORD, |string| {
            Ok(match string.packed_string()? {
                Packed::Text(text) => Packed::Text(text.into()),
                Packed::Bytes(bytes) => Packed::Bytes(bytes.into()),
            })
        })?;
        Ok(Self {
            strings: appended(Part::Strings, &self.strings, added)?,
        })
    }

    /// Whether the table is `held` with nothing or more strings after those it holds.
    pub(crate) fn begins_with(&self, held: &Self) -> bool {
        begins_with(&self.strings, &held.strings)
    }

    /// How many strings the table holds.
    #[must_use]
    pub fn len(&self) -> usize {
        self.strings.len()
    }

    /// Whether the table holds no string.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.strings.is_empty()
    }

    /// The bytes of the string at `index`, or `None` when the table holds no such string.
    #[must_use]
    pub fn get(&self, index: StringIndex) -> Option<&[u8]> {
        self.strings
            .get(index.get())
            .map(|string| string.get().as_ref())
    }

    /// The bytes of every string, in the order of their indexes.
    pub fn iter(&self) -> impl ExactSizeIterator<Item = &[u8]> {
        self.strings.iter().map(|string| string.get().as_ref())
    }
}

/// The numbers a program's instructions name, by index.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NumberTable {
    numbers: Arc<[Real]>,
}

impl NumberTable {
    /// The table with the numbers of the section `added` after those it holds.
    ///
    /// # Errors
    ///
    /// [`ProgramError::EntryTwice`] when a number of the section is one the table or the section already holds, and what [`Reader::f64`] and [`Reader::list`] return for a number or a section that is not in the format's shape.
    pub(crate) fn grown(&self, added: Reader<'_>) -> Result<Self, ProgramError> {
        let added = added.list(self.len(), 2 * WORD, |number| number.f64().map(Real::new))?;
        Ok(Self {
            numbers: appended(Part::Numbers, &self.numbers, added)?,
        })
    }

    /// Whether the table is `held` with nothing or more numbers after those it holds.
    pub(crate) fn begins_with(&self, held: &Self) -> bool {
        begins_with(&self.numbers, &held.numbers)
    }

    /// How many numbers the table holds.
    #[must_use]
    pub fn len(&self) -> usize {
        self.numbers.len()
    }

    /// Whether the table holds no number.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.numbers.is_empty()
    }

    /// The number at `index`, or `None` when the table holds no such number.
    #[must_use]
    pub fn get(&self, index: NumberIndex) -> Option<f64> {
        self.numbers.get(index.get()).copied().map(Real::get)
    }

    /// Every number, in the order of their indexes.
    pub fn iter(&self) -> impl ExactSizeIterator<Item = f64> {
        self.numbers.iter().copied().map(Real::get)
    }
}

/// Reads the texts of the section `added`, each the JSON of an entry of `part`'s pool, and gives the pool with them after what `held` holds.
///
/// # Errors
///
/// [`ProgramError::NotCanonical`] when `read` makes no entry of a text, [`ProgramError::EntryTwice`] when an entry of the section is one the pool or the section already holds, and what [`Reader::text`] and [`Reader::list`] return for a text or a section that is not in the format's shape.
pub(crate) fn pool(
    part: Part,
    held: &Arc<[Data]>,
    added: Reader<'_>,
    read: fn(&[u8]) -> Option<Data>,
) -> Result<Arc<[Data]>, ProgramError> {
    let mut entry = held.len();
    let added = added.list(held.len(), WORD, |text| {
        let data = read(text.text()?).ok_or(ProgramError::NotCanonical { part, entry });
        entry = entry.saturating_add(1);
        data
    })?;
    appended(part, held, added)
}

/// Whether the first entries of `entries` are those of `held`, as they are in a table that grew from it.
pub(crate) fn begins_with<T: Eq>(entries: &Arc<[T]>, held: &Arc<[T]>) -> bool {
    Arc::ptr_eq(entries, held) || entries.starts_with(held)
}

/// The entries of `held` with those of `added` after them, or `held` itself when there are none.
///
/// # Errors
///
/// [`ProgramError::EntryTwice`] at the first entry of `added` that an earlier one of it equals, and otherwise at one that `held` holds.
pub(crate) fn appended<T: Clone + Ord>(
    part: Part,
    held: &Arc<[T]>,
    added: Vec<T>,
) -> Result<Arc<[T]>, ProgramError> {
    if added.is_empty() {
        return Ok(Arc::clone(held));
    }
    let twice = |entry: usize| ProgramError::EntryTwice {
        part,
        entry: held.len().saturating_add(entry),
    };
    let mut places = BTreeMap::new();
    for (entry, value) in added.iter().enumerate() {
        if places.insert(value, entry).is_some() {
            return Err(twice(entry));
        }
    }
    if let Some(entry) = held.iter().find_map(|value| places.get(value)) {
        return Err(twice(*entry));
    }
    let entries: Box<[T]> = held.iter().cloned().chain(added).collect();
    Ok(entries.into())
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use alloc::vec::Vec;

    use super::{NumberIndex, NumberTable, StringTable};
    use crate::error::{Part, ProgramError};
    use crate::fixture::{appending, byte_string, entries, list, text};
    use crate::reader::Reader;

    fn strings(section: &[u8]) -> Result<StringTable, ProgramError> {
        StringTable::default().grown(Reader::new(section, Part::Strings))
    }

    fn numbers(base: usize, numbers: &[f64]) -> Vec<u8> {
        let numbers: Vec<_> = numbers.iter().map(|n| n.to_le_bytes().to_vec()).collect();
        appending(base, &numbers)
    }

    #[test]
    fn a_string_is_found_by_its_index() {
        let table = strings(&list(&[b"target", b"", b"Hello world."])).unwrap();

        assert_eq!(table.len(), 3);
        assert_eq!(
            table.iter().collect::<Vec<_>>(),
            [&b"target"[..], b"", b"Hello world."]
        );
    }

    #[test]
    fn a_text_and_a_byte_string_of_the_same_bytes_are_two_strings() {
        let table = strings(&entries(&[text(b"\xc3\xa9"), byte_string(b"\xc3\xa9")])).unwrap();

        assert_eq!(
            table.iter().collect::<Vec<_>>(),
            [&b"\xc3\xa9"[..], b"\xc3\xa9"]
        );
    }

    #[test]
    fn a_string_held_twice_is_refused_at_the_later_entry() {
        let twice = |entry| {
            Err(ProgramError::EntryTwice {
                part: Part::Strings,
                entry,
            })
        };

        assert_eq!(strings(&list(&[b"text", b"Hi.", b"text"])), twice(2));
        assert_eq!(
            strings(&entries(&[byte_string(b"\xff"), byte_string(b"\xff")])),
            twice(1)
        );
        let held = strings(&list(&[b"text", b"Hi."])).unwrap();
        let again = appending(2, &[text(b"new"), text(b"text")]);
        assert_eq!(held.grown(Reader::new(&again, Part::Strings)), twice(3));
    }

    #[test]
    fn a_table_that_gains_nothing_is_the_table_it_was() {
        let held = strings(&list(&[b"text"])).unwrap();

        let same = held
            .grown(Reader::new(&appending(1, &[]), Part::Strings))
            .unwrap();

        assert!(Arc::ptr_eq(&held.strings, &same.strings));
    }

    #[test]
    fn a_number_is_one_entry_by_its_bits() {
        let section = numbers(0, &[0.0, -0.0, f64::NAN, f64::INFINITY]);
        let table = NumberTable::default()
            .grown(Reader::new(&section, Part::Numbers))
            .unwrap();

        assert_eq!(table.len(), 4);
        assert!(table.get(NumberIndex::new(1)).unwrap().is_sign_negative());
        assert!(table.get(NumberIndex::new(2)).unwrap().is_nan());
        assert_eq!(table.get(NumberIndex::new(4)), None);
        assert_eq!(
            table.grown(Reader::new(&numbers(4, &[1.0, -0.0]), Part::Numbers)),
            Err(ProgramError::EntryTwice {
                part: Part::Numbers,
                entry: 5
            })
        );
    }
}
