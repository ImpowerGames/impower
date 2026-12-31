//! The symbols by which one chunk names what another defines.
//!
//! A symbol is an entry of the [`SymbolTable`], which only grows, so a [`SymbolId`] names the same thing in every version of a program. What a version defines a symbol as is its [`Definition`], and a symbol that the version defines nowhere has an empty one.

use alloc::sync::Arc;
use core::fmt;

use crate::address::Address;
use crate::error::{Part, ProgramError};
use crate::reader::{NO_ID, Reader, WORD};
use crate::sequence::SequenceId;
use crate::table::{appended, begins_with};

/// The id of a symbol.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SymbolId(u32);

impl SymbolId {
    pub(crate) const fn new(id: u32) -> Self {
        Self(id)
    }

    /// The id as a packed program writes it.
    #[must_use]
    pub const fn get(self) -> u32 {
        self.0
    }

    /// The id as a position in a table with an entry for each symbol.
    pub(crate) const fn index(self) -> usize {
        self.0 as usize
    }
}

impl fmt::Display for SymbolId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

/// What a symbol is defined as.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum SymbolKind {
    /// A scene.
    Scene,
    /// A branch of a scene.
    Branch,
    /// A function.
    Function,
    /// A label, the label of a `then` clause among them.
    Label,
    /// An alternator.
    Alternator,
    /// A choice.
    Choice,
}

impl SymbolKind {
    /// The kind that a packed program writes as `kind`.
    pub(crate) const fn read(kind: i32) -> Option<Self> {
        Some(match kind {
            1 => Self::Scene,
            2 => Self::Branch,
            3 => Self::Function,
            4 => Self::Label,
            5 => Self::Alternator,
            6 => Self::Choice,
            _ => return None,
        })
    }
}

/// What a version of a program defines a symbol as.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Definition {
    /// The symbol's kind, or `None` when the program defines it nowhere.
    pub kind: Option<SymbolKind>,
    /// The top-level sequence of a flow, or `None` for a symbol that is no flow.
    pub sequence: Option<SequenceId>,
    /// Where a function is entered or a label stands, or `None` for a symbol that is neither.
    pub entry: Option<Address>,
    /// The scene a branch belongs to, or `None` for a branch of none and for any other symbol.
    pub parent: Option<SymbolId>,
}

/// The names and the count ids of a program's symbols.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct SymbolTable {
    names: Arc<[Arc<[u8]>]>,
    count_ids: Arc<[i32]>,
    counted: u32,
}

impl SymbolTable {
    /// The table with the names of one section and the count ids of another after those it holds, where a section that is not there adds nothing. `counted` is how many count ids the header says the table then has given out.
    ///
    /// # Errors
    ///
    /// [`ProgramError::EntryTwice`] when a name of the section is one the table or the section already holds, [`ProgramError::CountIds`] when the sections do not add one count id for each name, [`ProgramError::CountId`] for a count id that is not the next, [`ProgramError::Counted`] when `counted` is not how many there are, and what [`Reader::text`] and [`Reader::list`] return for a name or a section that is not in the format's shape.
    pub(crate) fn grown(
        &self,
        names: Option<Reader<'_>>,
        count_ids: Option<Reader<'_>>,
        counted: u32,
    ) -> Result<Self, ProgramError> {
        let held = self.names.len();
        let names = names.map(|names| names.list(held, WORD, |name| name.text().map(Arc::from)));
        let names = names.transpose()?.unwrap_or_default();
        let ids = count_ids.map(|ids| ids.list(held, WORD, Reader::i32));
        let ids = ids.transpose()?.unwrap_or_default();
        let names = appended(Part::Symbols, &self.names, names)?;
        let entries = held.saturating_add(ids.len());
        if entries != names.len() {
            return Err(ProgramError::CountIds {
                symbols: names.len(),
                count_ids: entries,
            });
        }
        let mut next = self.counted;
        for (id, symbol) in ids.iter().zip(held..) {
            if *id == NO_ID {
                continue;
            }
            if u32::try_from(*id) != Ok(next) {
                return Err(ProgramError::CountId {
                    symbol,
                    count_id: *id,
                    next,
                });
            }
            next = next.saturating_add(1);
        }
        if counted != next {
            return Err(ProgramError::Counted {
                counted,
                held: next,
            });
        }
        let count_ids = if ids.is_empty() {
            Arc::clone(&self.count_ids)
        } else {
            self.count_ids.iter().copied().chain(ids).collect()
        };
        Ok(Self {
            names,
            count_ids,
            counted,
        })
    }

    /// Whether the table is `held` with nothing or more symbols after those it holds.
    pub(crate) fn begins_with(&self, held: &Self) -> bool {
        begins_with(&self.names, &held.names) && begins_with(&self.count_ids, &held.count_ids)
    }

    /// How many symbols there are.
    pub(crate) fn len(&self) -> usize {
        self.names.len()
    }

    /// How many symbols are counted.
    pub(crate) const fn counted(&self) -> u32 {
        self.counted
    }

    /// The name of `symbol`.
    pub(crate) fn name(&self, symbol: SymbolId) -> Option<&[u8]> {
        self.names.get(symbol.index()).map(AsRef::as_ref)
    }

    /// The count id of `symbol`, or `None` when it is not counted.
    pub(crate) fn count_id(&self, symbol: SymbolId) -> Option<u32> {
        u32::try_from(*self.count_ids.get(symbol.index())?).ok()
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{SymbolId, SymbolTable};
    use crate::error::{Part, ProgramError};
    use crate::fixture::{appending, byte_string, list, text, words};
    use crate::reader::Reader;

    fn ids(base: usize, ids: &[i32]) -> Vec<u8> {
        appending(
            base,
            &ids.iter().map(|id| words(&[*id])).collect::<Vec<_>>(),
        )
    }

    fn grown(
        table: &SymbolTable,
        names: &[u8],
        ids: &[u8],
        counted: u32,
    ) -> Result<SymbolTable, ProgramError> {
        table.grown(
            Some(Reader::new(names, Part::Symbols)),
            Some(Reader::new(ids, Part::CountIds)),
            counted,
        )
    }

    fn held() -> SymbolTable {
        let names = list(&[b"start", b"count", b"start.inner"]);
        grown(&SymbolTable::default(), &names, &ids(0, &[0, -1, 1]), 2).unwrap()
    }

    #[test]
    fn a_symbol_has_its_name_and_its_count_id_where_it_is_counted() {
        let table = held();

        assert_eq!(table.name(SymbolId::new(2)), Some(&b"start.inner"[..]));
        assert_eq!(table.count_id(SymbolId::new(2)), Some(1));
        assert_eq!(table.count_id(SymbolId::new(1)), None);
        assert_eq!(table.name(SymbolId::new(3)), None);
        assert_eq!(table.counted(), 2);
    }

    #[test]
    fn symbols_are_added_after_those_the_table_holds() {
        let names = appending(3, &[text(b"outro")]);

        let table = grown(&held(), &names, &ids(3, &[2]), 3).unwrap();

        assert_eq!(table.len(), 4);
        assert_eq!(table.count_id(SymbolId::new(3)), Some(2));
    }

    #[test]
    fn two_symbols_of_one_name_and_a_name_that_is_a_byte_string_are_refused() {
        let again = appending(3, &[text(b"count")]);
        assert_eq!(
            grown(&held(), &again, &ids(3, &[2]), 3),
            Err(ProgramError::EntryTwice {
                part: Part::Symbols,
                entry: 3
            })
        );
        let named_in_bytes = appending(3, &[byte_string(b"\xff")]);
        assert_eq!(
            grown(&held(), &named_in_bytes, &ids(3, &[2]), 3),
            Err(ProgramError::ByteStringForText {
                part: Part::Symbols,
                at: 8
            })
        );
    }

    #[test]
    fn each_symbol_has_a_count_id_and_the_counted_ones_take_the_next() {
        let names = appending(3, &[text(b"outro")]);

        assert_eq!(
            grown(&held(), &names, &ids(3, &[]), 2),
            Err(ProgramError::CountIds {
                symbols: 4,
                count_ids: 3
            })
        );
        assert_eq!(
            grown(&held(), &names, &ids(3, &[3]), 3),
            Err(ProgramError::CountId {
                symbol: 3,
                count_id: 3,
                next: 2
            })
        );
        assert_eq!(
            grown(&held(), &names, &ids(3, &[2]), 2),
            Err(ProgramError::Counted {
                counted: 2,
                held: 3
            })
        );
    }
}
