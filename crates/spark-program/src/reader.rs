//! Reading the packed bytes of a program with every length and offset checked.
//!
//! A [`Reader`] is a cursor over one part of a file. Every read first checks that the part still holds the bytes it takes, and a read that would pass the part's end is [`ProgramError::Truncated`], so no read reaches outside its part and none can panic. Every number is little-endian, and a position is counted from the start of the file, which is what the format aligns to.

use alloc::vec::Vec;

use crate::error::{Part, ProgramError};

/// The size of a `u32` or an `i32` in a file.
pub(crate) const WORD: usize = 4;

/// The bytes a string or a record is padded to a multiple of.
const BODY_ALIGNMENT: usize = 4;

/// The bit of a string's length that says its bytes are a byte string and not a text.
const BYTE_STRING: u32 = 1 << 31;

/// A cursor over the bytes of one part of a packed program.
#[derive(Clone, Debug)]
pub(crate) struct Reader<'bytes> {
    bytes: &'bytes [u8],
    part: Part,
    at: usize,
    end: usize,
}

impl<'bytes> Reader<'bytes> {
    /// A reader over the whole of `bytes`, whose errors name `part`.
    pub(crate) fn new(bytes: &'bytes [u8], part: Part) -> Self {
        Self {
            bytes,
            part,
            at: 0,
            end: bytes.len(),
        }
    }

    /// The reader of the section that a directory entry places at `offset` with `size` bytes.
    ///
    /// # Errors
    ///
    /// [`ProgramError::MissingSection`] when the entry places no section, and [`ProgramError::Truncated`] when the section runs past the end of the file.
    pub(crate) fn section(
        bytes: &'bytes [u8],
        part: Part,
        offset: u32,
        size: u32,
    ) -> Result<Self, ProgramError> {
        if size == 0 {
            return Err(ProgramError::MissingSection { part });
        }
        let mut file = Self {
            bytes,
            part,
            at: offset as usize,
            end: bytes.len().max(offset as usize),
        };
        file.record(size as usize)
    }

    /// How many bytes the part has left.
    pub(crate) fn left(&self) -> usize {
        self.end.saturating_sub(self.at)
    }

    /// Takes the next `len` bytes.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Truncated`] when the part has fewer left.
    pub(crate) fn bytes(&mut self, len: usize) -> Result<&'bytes [u8], ProgramError> {
        let end = self.at.checked_add(len).filter(|end| *end <= self.end);
        let taken = end.and_then(|end| self.bytes.get(self.at..end).map(|taken| (taken, end)));
        let Some((taken, end)) = taken else {
            return Err(self.truncated(len));
        };
        self.at = end;
        Ok(taken)
    }

    /// Takes an unsigned 32-bit number.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Truncated`] when the part has fewer than four bytes left.
    pub(crate) fn u32(&mut self) -> Result<u32, ProgramError> {
        let at = self.clone();
        let word = <[u8; WORD]>::try_from(self.bytes(WORD)?).map_err(|_| at.truncated(WORD))?;
        Ok(u32::from_le_bytes(word))
    }

    /// Takes a signed 32-bit number.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Truncated`] when the part has fewer than four bytes left.
    pub(crate) fn i32(&mut self) -> Result<i32, ProgramError> {
        self.u32().map(u32::cast_signed)
    }

    /// Takes a count of entries that are each at least `entry_bytes` long.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Truncated`] when the part cannot hold that many entries, so that a count is never trusted with an allocation the bytes do not back.
    pub(crate) fn count(&mut self, entry_bytes: usize) -> Result<usize, ProgramError> {
        let count = self.u32()? as usize;
        match count.checked_mul(entry_bytes) {
            Some(needed) if needed <= self.left() => Ok(count),
            Some(needed) => Err(self.truncated(needed)),
            None => Err(self.truncated(usize::MAX)),
        }
    }

    /// Takes the bytes of a text or of a byte string, and the padding after them.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Truncated`] when the part ends inside the string or its padding.
    pub(crate) fn string(&mut self) -> Result<&'bytes [u8], ProgramError> {
        let len = self.u32()? & !BYTE_STRING;
        let string = self.bytes(len as usize)?;
        self.align()?;
        Ok(string)
    }

    /// Takes the next `size` bytes as a part of their own, with the same name.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Truncated`] when the part has fewer left.
    pub(crate) fn record(&mut self, size: usize) -> Result<Self, ProgramError> {
        let start = self.at;
        self.bytes(size)?;
        Ok(Self {
            bytes: self.bytes,
            part: self.part,
            at: start,
            end: self.at,
        })
    }

    /// Takes a list: the entries a program holds of a table that only grows, each read by `entry`.
    ///
    /// # Errors
    ///
    /// [`ProgramError::ListBase`] when the list starts at another entry than its first, whatever `entry` returns, and [`ProgramError::Truncated`] when the part cannot hold the entries it counts, each of which is at least `entry_bytes` long.
    pub(crate) fn list<T>(
        mut self,
        entry_bytes: usize,
        mut entry: impl FnMut(&mut Self) -> Result<T, ProgramError>,
    ) -> Result<Vec<T>, ProgramError> {
        let base = self.u32()?;
        if base != 0 {
            return Err(ProgramError::ListBase {
                part: self.part,
                base,
            });
        }
        let count = self.count(entry_bytes)?;
        let mut entries = Vec::with_capacity(count);
        for _ in 0..count {
            entries.push(entry(&mut self)?);
        }
        Ok(entries)
    }

    /// Takes a keyed section: every record's key, in ascending order, with a reader over its body.
    ///
    /// # Errors
    ///
    /// [`ProgramError::KeysOutOfOrder`] when a key does not ascend, and [`ProgramError::Truncated`] when the part ends inside its directory or a record.
    pub(crate) fn records(mut self) -> Result<Vec<(u32, Self)>, ProgramError> {
        let removed = self.count(WORD)?;
        let count = self.count(2 * WORD)?;
        self.bytes(removed.saturating_mul(WORD))?;
        let mut directory = Vec::with_capacity(count);
        let mut before = None;
        for _ in 0..count {
            let key = self.u32()?;
            let size = self.u32()?;
            if let Some(after) = before.filter(|after| key <= *after) {
                return Err(ProgramError::KeysOutOfOrder {
                    part: self.part,
                    key,
                    after,
                });
            }
            before = Some(key);
            directory.push((key, size));
        }
        let mut records = Vec::with_capacity(count);
        for (key, size) in directory {
            records.push((key, self.record(size as usize)?));
            self.align()?;
        }
        Ok(records)
    }

    /// Skips the padding that brings the position to a multiple of four bytes.
    fn align(&mut self) -> Result<(), ProgramError> {
        let padding = self
            .at
            .next_multiple_of(BODY_ALIGNMENT)
            .saturating_sub(self.at);
        self.bytes(padding).map(|_| ())
    }

    fn truncated(&self, needed: usize) -> ProgramError {
        ProgramError::Truncated {
            part: self.part,
            at: self.at,
            needed,
            left: self.left(),
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;

    use super::Reader;
    use crate::error::{Part, ProgramError};

    #[test]
    fn numbers_are_read_least_significant_byte_first() {
        let mut reader = Reader::new(
            &[0x78, 0x56, 0x34, 0x12, 0xff, 0xff, 0xff, 0xff],
            Part::Header,
        );

        assert_eq!(reader.u32(), Ok(0x1234_5678));
        assert_eq!(reader.i32(), Ok(-1));
        assert_eq!(reader.left(), 0);
    }

    #[test]
    fn a_read_past_the_end_names_where_and_how_much() {
        let mut reader = Reader::new(&[1, 2, 3, 4, 5, 6], Part::Strings);
        reader.u32().unwrap();

        assert_eq!(
            reader.u32(),
            Err(ProgramError::Truncated {
                part: Part::Strings,
                at: 4,
                needed: 4,
                left: 2
            })
        );
    }

    #[test]
    fn a_count_the_bytes_cannot_back_is_refused_before_anything_is_allocated() {
        let mut reader = Reader::new(&[0xff, 0xff, 0xff, 0x7f, 0, 0, 0, 0], Part::Symbols);

        assert_eq!(
            reader.count(4),
            Err(ProgramError::Truncated {
                part: Part::Symbols,
                at: 4,
                needed: 0x7fff_ffff * 4,
                left: 4
            })
        );
    }

    #[test]
    fn a_string_is_its_bytes_without_the_padding_that_follows() {
        let mut reader = Reader::new(
            &[
                5, 0, 0, 0, b'h', b'e', b'l', b'l', b'o', 0, 0, 0, 9, 0, 0, 0,
            ],
            Part::Strings,
        );

        assert_eq!(reader.string(), Ok(&b"hello"[..]));
        assert_eq!(reader.u32(), Ok(9));
    }

    #[test]
    fn a_byte_string_is_read_by_its_length_without_the_mark() {
        let mut reader = Reader::new(&[1, 0, 0, 0x80, 0xff, 0, 0, 0], Part::Strings);

        assert_eq!(reader.string(), Ok(&[0xff][..]));
        assert_eq!(reader.left(), 0);
    }

    #[test]
    fn a_list_is_its_entries_from_the_first() {
        let list = [0, 0, 0, 0, 2, 0, 0, 0, 7, 0, 0, 0, 9, 0, 0, 0];

        assert_eq!(
            Reader::new(&list, Part::Symbols).list(4, Reader::u32),
            Ok(vec![7, 9])
        );
    }

    #[test]
    fn a_list_that_starts_past_its_first_entry_is_an_update_s() {
        let list = [3, 0, 0, 0, 0, 0, 0, 0];

        assert_eq!(
            Reader::new(&list, Part::Strings).list(4, Reader::u32),
            Err(ProgramError::ListBase {
                part: Part::Strings,
                base: 3
            })
        );
    }

    #[test]
    fn a_keyed_section_gives_each_key_a_reader_over_its_own_body() {
        let section = [
            0, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0, 8, 0, 0, 0, 2, 0, 0, 0, 7, 0, 0, 0, 9,
            9, 0, 0,
        ];

        let records = Reader::new(&section, Part::Sequences).records().unwrap();

        let mut read = records
            .into_iter()
            .map(|(key, mut body)| (key, body.left(), body.u32()));
        assert_eq!(read.next(), Some((3, 4, Ok(7))));
        assert_eq!(read.next().map(|(key, left, _)| (key, left)), Some((8, 2)));
        assert_eq!(read.next(), None);
    }

    #[test]
    fn keys_that_do_not_ascend_are_refused() {
        let section = [
            0, 0, 0, 0, 2, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0,
        ];

        assert_eq!(
            Reader::new(&section, Part::Chunks)
                .records()
                .map(|records| records.len()),
            Err(ProgramError::KeysOutOfOrder {
                part: Part::Chunks,
                key: 5,
                after: 5
            })
        );
    }

    #[test]
    fn a_section_the_file_ends_inside_is_refused() {
        assert_eq!(
            Reader::section(&[0; 16], Part::Chunks, 8, 12).map(|reader| reader.left()),
            Err(ProgramError::Truncated {
                part: Part::Chunks,
                at: 8,
                needed: 12,
                left: 8
            })
        );
        assert_eq!(
            Reader::section(&[0; 16], Part::Chunks, 0, 0).map(|reader| reader.left()),
            Err(ProgramError::MissingSection { part: Part::Chunks })
        );
    }
}
