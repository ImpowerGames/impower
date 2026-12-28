//! The tables that chunks refer to by index: strings, numbers, symbols and source lines.
//!
//! An instruction names a string by its index in the [`StringTable`]. A string is bytes: story text and names are UTF-8, and a Luau constant may hold any bytes.

use alloc::boxed::Box;

use crate::error::ProgramError;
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
    /// [`ProgramError::ListBase`] when the section is an update's, and [`ProgramError::Truncated`] when it ends inside a string.
    pub(crate) fn read(section: Reader<'_>) -> Result<Self, ProgramError> {
        let strings = section.list(WORD, |section| section.string().map(Box::from))?;
        Ok(Self {
            strings: strings.into_boxed_slice(),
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
/// [`ProgramError::ListBase`] when the section is an update's, and [`ProgramError::Truncated`] when it ends inside a name.
pub(crate) fn symbol_named(
    section: Reader<'_>,
    name: &[u8],
) -> Result<Option<usize>, ProgramError> {
    let names = section.list(WORD, Reader::string)?;
    Ok(names.iter().position(|symbol| *symbol == name))
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{StringTable, symbol_named};
    use crate::error::Part;
    use crate::fixture::list;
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
}
