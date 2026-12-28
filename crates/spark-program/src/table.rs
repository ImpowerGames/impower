//! The tables that chunks refer to by index: strings, numbers, symbols and source lines.
//!
//! An instruction names a string by its index in the [`StringTable`]. A string is bytes: story text and names are UTF-8, and a Luau constant may hold any bytes. A table holds an entry once, so whoever looks an entry up by what it holds finds one index: no two texts of a string table are the same bytes, no two byte strings are, and no two symbols have one name.

use alloc::boxed::Box;
use alloc::collections::BTreeSet;

use crate::error::{Part, ProgramError};
use crate::instruction::StringIndex;
use crate::reader::{Reader, WORD};

/// The strings a program's instructions name, by index.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StringTable {
    strings: Box<[Box<[u8]>]>,
}

impl StringTable {
    /// Reads the table from the strings section.
    ///
    /// # Errors
    ///
    /// [`ProgramError::ListBase`] when the section is an update's, [`ProgramError::EntryTwice`] when it holds a string twice, and what [`Reader::packed_string`] and [`Reader::list`] return for a string or a section that is not in the format's shape.
    pub(crate) fn read(section: Reader<'_>) -> Result<Self, ProgramError> {
        let strings = section.list(WORD, Reader::packed_string)?;
        once(Part::Strings, &strings)?;
        let strings = strings.iter().map(|string| string.bytes().into());
        Ok(Self {
            strings: strings.collect(),
        })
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
        self.strings.get(index.get()).map(AsRef::as_ref)
    }

    /// The bytes of every string, in the order of their indexes.
    pub fn iter(&self) -> impl ExactSizeIterator<Item = &[u8]> {
        self.strings.iter().map(AsRef::as_ref)
    }
}

/// Reads the symbols section and gives the id of the symbol named `name`, or `None` when no symbol has that name.
///
/// # Errors
///
/// [`ProgramError::ListBase`] when the section is an update's, [`ProgramError::EntryTwice`] when two symbols have one name, and what [`Reader::text`] and [`Reader::list`] return for a name or a section that is not in the format's shape.
pub(crate) fn symbol_named(
    section: Reader<'_>,
    name: &[u8],
) -> Result<Option<usize>, ProgramError> {
    let names = section.list(WORD, Reader::text)?;
    once(Part::Symbols, &names)?;
    Ok(names.iter().position(|symbol| *symbol == name))
}

/// Checks that a list holds each of its entries once.
fn once<T: Ord>(part: Part, entries: &[T]) -> Result<(), ProgramError> {
    let mut held = BTreeSet::new();
    match entries.iter().position(|entry| !held.insert(entry)) {
        None => Ok(()),
        Some(entry) => Err(ProgramError::EntryTwice { part, entry }),
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{StringTable, symbol_named};
    use crate::error::{Part, ProgramError};
    use crate::fixture::{byte_string, entries, list, text};
    use crate::reader::Reader;

    #[test]
    fn a_string_is_found_by_its_index() {
        let table = StringTable::read(Reader::new(
            &list(&[b"target", b"", b"Hello world."]),
            Part::Strings,
        ))
        .unwrap();

        assert_eq!(table.len(), 3);
        assert_eq!(
            table.iter().collect::<Vec<_>>(),
            [&b"target"[..], b"", b"Hello world."]
        );
    }

    #[test]
    fn a_text_and_a_byte_string_of_the_same_bytes_are_two_strings() {
        let section = entries(&[text(b"\xc3\xa9"), byte_string(b"\xc3\xa9")]);

        let table = StringTable::read(Reader::new(&section, Part::Strings)).unwrap();

        assert_eq!(
            table.iter().collect::<Vec<_>>(),
            [&b"\xc3\xa9"[..], b"\xc3\xa9"]
        );
    }

    #[test]
    fn a_string_held_twice_is_refused_at_the_later_entry() {
        assert_eq!(
            StringTable::read(Reader::new(
                &list(&[b"text", b"Hi.", b"text"]),
                Part::Strings
            )),
            Err(ProgramError::EntryTwice {
                part: Part::Strings,
                entry: 2
            })
        );
        let bytes = entries(&[byte_string(b"\xff"), byte_string(b"\xff")]);
        assert_eq!(
            StringTable::read(Reader::new(&bytes, Part::Strings)),
            Err(ProgramError::EntryTwice {
                part: Part::Strings,
                entry: 1
            })
        );
    }

    #[test]
    fn a_symbol_is_found_by_its_name() {
        let symbols = list(&[b"intro", b"start", b"start.inner"]);

        assert_eq!(
            symbol_named(Reader::new(&symbols, Part::Symbols), b"start"),
            Ok(Some(1))
        );
        assert_eq!(
            symbol_named(Reader::new(&symbols, Part::Symbols), b"outro"),
            Ok(None)
        );
    }

    #[test]
    fn two_symbols_of_one_name_and_a_name_that_is_a_byte_string_are_refused() {
        assert_eq!(
            symbol_named(
                Reader::new(&list(&[b"start", b"start"]), Part::Symbols),
                b"start"
            ),
            Err(ProgramError::EntryTwice {
                part: Part::Symbols,
                entry: 1
            })
        );
        let named_in_bytes = entries(&[byte_string(b"\xff")]);
        assert_eq!(
            symbol_named(Reader::new(&named_in_bytes, Part::Symbols), b"start"),
            Err(ProgramError::ByteStringForText {
                part: Part::Symbols,
                at: 8
            })
        );
    }
}
