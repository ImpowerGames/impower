//! Reading the packed bytes of a program with every length and offset checked.
//!
//! A [`Reader`] is a cursor over one part of a file. Every read first checks that the part still holds the bytes it takes, and a read that would pass the part's end is [`ProgramError::Truncated`], so no read reaches outside its part and none can panic. Every number is little-endian, and a position is counted from the start of the file, which is what the format aligns to. A reader holds its part to the format's shapes as it reads them: padding is zero, an id is in range, a text is UTF-8, a byte string holds a byte above `7f`, NaN has one form, a list starts after the entries its table holds, a keyed section lists its keys in ascending order and gives no record of a key it removes, and a part holds no byte after its last field.

use alloc::vec::Vec;

use crate::error::{Part, ProgramError};
use crate::symbol::SymbolId;

/// The size of a `u32` or an `i32` in a file.
pub(crate) const WORD: usize = 4;

/// The largest id a file holds.
pub(crate) const MAX_ID: u32 = 0x7fff_ffff;

/// What a field that holds an id or none holds for none.
pub(crate) const NO_ID: i32 = -1;

/// The bytes a string or a record is padded to a multiple of.
const BODY_ALIGNMENT: usize = 4;

/// The bit of a string's length that says its bytes are a byte string and not a text.
const BYTE_STRING: u32 = 1 << 31;

/// The bits of the one NaN a file holds.
const NAN: u64 = 0x7ff8_0000_0000_0000;

/// A string of a string table. A text and a byte string of the same bytes are two strings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Packed<B> {
    /// A text: its bytes are UTF-8.
    Text(B),
    /// A byte string: any bytes, one of them above `7f`.
    Bytes(B),
}

impl<B> Packed<B> {
    /// The string's bytes.
    pub(crate) const fn get(&self) -> &B {
        match self {
            Self::Text(bytes) | Self::Bytes(bytes) => bytes,
        }
    }
}

/// What a keyed section says of a program's records: the keys that leave it, and a reader over the body of each record that joins it or takes the place of the one its key held. The keys of each ascend, and no key is in both.
#[derive(Clone, Debug, Default)]
pub(crate) struct Changes<'bytes> {
    pub(crate) removed: Vec<u32>,
    pub(crate) records: Vec<(u32, Reader<'bytes>)>,
}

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
    pub(crate) const fn new(bytes: &'bytes [u8], part: Part) -> Self {
        Self {
            bytes,
            part,
            at: 0,
            end: bytes.len(),
        }
    }

    /// A reader over the bytes of the file `bytes` from `start` up to `end`, whose errors name `part`.
    pub(crate) const fn over(bytes: &'bytes [u8], part: Part, start: usize, end: usize) -> Self {
        Self {
            bytes,
            part,
            at: start,
            end,
        }
    }

    /// The byte of the file the next read takes.
    pub(crate) const fn position(&self) -> usize {
        self.at
    }

    /// How many bytes the part has left.
    pub(crate) const fn left(&self) -> usize {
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

    /// Takes an id.
    ///
    /// # Errors
    ///
    /// [`ProgramError::IdOutOfRange`] for a number past the largest id, and [`ProgramError::Truncated`] when the part has fewer than four bytes left.
    pub(crate) fn id(&mut self) -> Result<u32, ProgramError> {
        let at = self.at;
        let id = self.u32()?;
        if id > MAX_ID {
            return Err(ProgramError::IdOutOfRange {
                part: self.part,
                at,
                id,
            });
        }
        Ok(id)
    }

    /// Takes an id, or [`NO_ID`] where the field holds none.
    ///
    /// # Errors
    ///
    /// [`ProgramError::IdOutOfRange`] for a number below -1, and [`ProgramError::Truncated`] when the part has fewer than four bytes left.
    pub(crate) fn id_or_none(&mut self) -> Result<i32, ProgramError> {
        let at = self.at;
        let id = self.i32()?;
        if id < NO_ID {
            return Err(ProgramError::IdOutOfRange {
                part: self.part,
                at,
                id: id.cast_unsigned(),
            });
        }
        Ok(id)
    }

    /// Takes a number of 64 bits.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Nan`] for a NaN in another form than the one a file holds, and [`ProgramError::Truncated`] when the part has fewer than eight bytes left.
    pub(crate) fn f64(&mut self) -> Result<f64, ProgramError> {
        let start = self.clone();
        let bytes = self.bytes(2 * WORD)?;
        let bytes = <[u8; 2 * WORD]>::try_from(bytes).map_err(|_| start.truncated(2 * WORD))?;
        let number = f64::from_le_bytes(bytes);
        if number.is_nan() && number.to_bits() != NAN {
            return Err(ProgramError::Nan {
                part: self.part,
                at: start.at,
            });
        }
        Ok(number)
    }

    /// Takes the id of one of a program's `symbols` symbols, or -1 for none, in the record with the key `key`.
    ///
    /// # Errors
    ///
    /// [`ProgramError::UnknownSymbol`] for any other number, and [`ProgramError::Truncated`] when the part has fewer than four bytes left.
    pub(crate) fn symbol_or_none(
        &mut self,
        key: u32,
        symbols: usize,
    ) -> Result<Option<SymbolId>, ProgramError> {
        let symbol = self.i32()?;
        match u32::try_from(symbol) {
            Ok(id) if (id as usize) < symbols => Ok(Some(SymbolId::new(id))),
            Err(_) if symbol == NO_ID => Ok(None),
            _ => Err(ProgramError::UnknownSymbol {
                part: self.part,
                key,
                symbol,
            }),
        }
    }

    /// Takes the id of one of a program's `symbols` symbols, in the record with the key `key`.
    ///
    /// # Errors
    ///
    /// [`ProgramError::UnknownSymbol`] for any other number, and [`ProgramError::Truncated`] when the part has fewer than four bytes left.
    pub(crate) fn symbol(&mut self, key: u32, symbols: usize) -> Result<SymbolId, ProgramError> {
        let part = self.part;
        self.symbol_or_none(key, symbols)?
            .ok_or(ProgramError::UnknownSymbol {
                part,
                key,
                symbol: NO_ID,
            })
    }

    /// Takes the index of one of a chunk's `blocks` blocks, or -1 for none, in the record with the key `key`.
    ///
    /// # Errors
    ///
    /// [`ProgramError::UnknownBlock`] for any other number, and [`ProgramError::Truncated`] when the part has fewer than four bytes left.
    pub(crate) fn block(&mut self, key: u32, blocks: u32) -> Result<Option<u32>, ProgramError> {
        let block = self.i32()?;
        match u32::try_from(block) {
            Ok(index) if index < blocks => Ok(Some(index)),
            Err(_) if block == NO_ID => Ok(None),
            _ => Err(ProgramError::UnknownBlock {
                part: self.part,
                key,
                block,
            }),
        }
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

    /// Takes the bytes of a text, and the padding after them.
    ///
    /// # Errors
    ///
    /// [`ProgramError::ByteStringForText`] when the length carries the mark of a byte string, [`ProgramError::Text`] when the bytes are no text, [`ProgramError::Padding`] when a byte of the padding is not zero, and [`ProgramError::Truncated`] when the part ends inside the text or its padding.
    pub(crate) fn text(&mut self) -> Result<&'bytes [u8], ProgramError> {
        let at = self.at;
        let len = self.u32()?;
        if len & BYTE_STRING != 0 {
            return Err(ProgramError::ByteStringForText {
                part: self.part,
                at,
            });
        }
        self.text_of(len as usize)
    }

    /// Takes the bytes of a text or of a byte string, and the padding after them.
    ///
    /// # Errors
    ///
    /// [`ProgramError::Text`] when a text's bytes are no text, [`ProgramError::ByteString`] when a byte string holds no byte above `7f`, [`ProgramError::Padding`] when a byte of the padding is not zero, and [`ProgramError::Truncated`] when the part ends inside the string or its padding.
    pub(crate) fn packed_string(&mut self) -> Result<Packed<&'bytes [u8]>, ProgramError> {
        let len = self.u32()?;
        if len & BYTE_STRING == 0 {
            return self.text_of(len as usize).map(Packed::Text);
        }
        let at = self.at;
        let string = self.bytes((len & !BYTE_STRING) as usize)?;
        if string.is_ascii() {
            return Err(ProgramError::ByteString {
                part: self.part,
                at,
            });
        }
        self.align()?;
        Ok(Packed::Bytes(string))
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

    /// Takes a list: the entries added to a table that only grows and holds `held`, each read by `entry`, up to the end of the part.
    ///
    /// # Errors
    ///
    /// [`ProgramError::ListBase`] when the list starts at another entry than the one after those the table holds, whatever `entry` returns, [`ProgramError::Truncated`] when the part cannot hold the entries it counts, each of which is at least `entry_bytes` long, and [`ProgramError::TrailingBytes`] when the part goes on after the last entry.
    pub(crate) fn list<T>(
        mut self,
        held: usize,
        entry_bytes: usize,
        mut entry: impl FnMut(&mut Self) -> Result<T, ProgramError>,
    ) -> Result<Vec<T>, ProgramError> {
        let base = self.u32()?;
        if base as usize != held {
            return Err(ProgramError::ListBase {
                part: self.part,
                base,
                held,
            });
        }
        let count = self.count(entry_bytes)?;
        let mut entries = Vec::with_capacity(count);
        for _ in 0..count {
            entries.push(entry(&mut self)?);
        }
        self.finish()?;
        Ok(entries)
    }

    /// Takes a keyed section: the keys it removes, and every record's key with a reader over its body, up to the end of the part.
    ///
    /// # Errors
    ///
    /// [`ProgramError::RemovedAndGiven`] when the section removes a key it holds a record of, [`ProgramError::IdOutOfRange`] for a key past the largest id, [`ProgramError::KeysOutOfOrder`] when a key does not ascend, [`ProgramError::Padding`] when a byte of the padding after a record is not zero, [`ProgramError::Truncated`] when the part ends inside its directory or a record, and [`ProgramError::TrailingBytes`] when it goes on after the last record.
    pub(crate) fn changes(mut self) -> Result<Changes<'bytes>, ProgramError> {
        let removals = self.count(WORD)?;
        let count = self.count(2 * WORD)?;
        let mut removed = Vec::with_capacity(removals);
        for _ in 0..removals {
            let key = self.id()?;
            self.ascends(removed.last().copied(), key)?;
            removed.push(key);
        }
        let mut directory: Vec<(u32, u32)> = Vec::with_capacity(count);
        for _ in 0..count {
            let key = self.id()?;
            self.ascends(directory.last().map(|(key, _)| *key), key)?;
            if removed.binary_search(&key).is_ok() {
                return Err(ProgramError::RemovedAndGiven {
                    part: self.part,
                    key,
                });
            }
            directory.push((key, self.u32()?));
        }
        let mut records = Vec::with_capacity(count);
        for (key, size) in directory {
            records.push((key, self.record(size as usize)?));
            self.align()?;
        }
        self.finish()?;
        Ok(Changes { removed, records })
    }

    /// Checks that `key` stands after the key `before`.
    fn ascends(&self, before: Option<u32>, key: u32) -> Result<(), ProgramError> {
        match before.filter(|before| key <= *before) {
            None => Ok(()),
            Some(after) => Err(ProgramError::KeysOutOfOrder {
                part: self.part,
                key,
                after,
            }),
        }
    }

    /// Checks that the part holds no byte after what was read.
    ///
    /// # Errors
    ///
    /// [`ProgramError::TrailingBytes`] when it does.
    pub(crate) const fn finish(&self) -> Result<(), ProgramError> {
        match self.left() {
            0 => Ok(()),
            left => Err(ProgramError::TrailingBytes {
                part: self.part,
                at: self.at,
                left,
            }),
        }
    }

    /// Takes `len` bytes as a text, and the padding after them.
    fn text_of(&mut self, len: usize) -> Result<&'bytes [u8], ProgramError> {
        let at = self.at;
        let text = self.bytes(len)?;
        if !is_text(text) {
            return Err(ProgramError::Text {
                part: self.part,
                at,
            });
        }
        self.align()?;
        Ok(text)
    }

    /// Skips the padding that brings the position to a multiple of four bytes, which is zero.
    fn align(&mut self) -> Result<(), ProgramError> {
        let at = self.at;
        let padding = at.next_multiple_of(BODY_ALIGNMENT).saturating_sub(at);
        match self.bytes(padding)?.iter().position(|byte| *byte != 0) {
            None => Ok(()),
            Some(byte) => Err(ProgramError::Padding {
                part: self.part,
                at: at.saturating_add(byte),
            }),
        }
    }

    const fn truncated(&self, needed: usize) -> ProgramError {
        ProgramError::Truncated {
            part: self.part,
            at: self.at,
            needed,
            left: self.left(),
        }
    }
}

/// Whether `bytes` are a text: UTF-8 in which a lone surrogate takes the three bytes of its code point, and a surrogate pair never takes two such forms side by side.
fn is_text(bytes: &[u8]) -> bool {
    let mut rest = bytes;
    let mut after_high = false;
    while let Some((lead, tail)) = rest.split_first() {
        let (continuations, bits, least) = match *lead {
            0x00..=0x7f => (0, 0x7f, 0),
            0xc2..=0xdf => (1, 0x1f, 0x80),
            0xe0..=0xef => (2, 0x0f, 0x800),
            0xf0..=0xf4 => (3, 0x07, 0x1_0000),
            0x80..=0xc1 | 0xf5..=0xff => return false,
        };
        let Some((continuation, after)) = tail.split_at_checked(continuations) else {
            return false;
        };
        let mut point = u32::from(lead & bits);
        for byte in continuation {
            if byte & 0xc0 != 0x80 {
                return false;
            }
            point = point << 6 | u32::from(byte & 0x3f);
        }
        let low = (0xdc00..0xe000).contains(&point);
        if point < least || point > 0x10_ffff || (low && after_high) {
            return false;
        }
        after_high = (0xd800..0xdc00).contains(&point);
        rest = after;
    }
    true
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{Packed, Reader, is_text};
    use crate::error::{Part, ProgramError};
    use crate::fixture::words;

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
    fn an_id_is_at_most_the_largest_and_a_field_for_one_or_none_is_at_least_minus_one() {
        let bytes = [
            0xff, 0xff, 0xff, 0x7f, 0, 0, 0, 0x80, 0xff, 0xff, 0xff, 0xff, 0xfe, 0xff, 0xff, 0xff,
        ];
        let mut reader = Reader::new(&bytes, Part::Header);

        assert_eq!(reader.id(), Ok(0x7fff_ffff));
        assert_eq!(
            reader.id(),
            Err(ProgramError::IdOutOfRange {
                part: Part::Header,
                at: 4,
                id: 0x8000_0000
            })
        );
        assert_eq!(reader.id_or_none(), Ok(-1));
        assert_eq!(
            reader.id_or_none(),
            Err(ProgramError::IdOutOfRange {
                part: Part::Header,
                at: 12,
                id: 0xffff_fffe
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
    fn a_text_is_its_bytes_without_the_padding_that_follows() {
        let mut reader = Reader::new(
            &[
                5, 0, 0, 0, b'h', b'e', b'l', b'l', b'o', 0, 0, 0, 9, 0, 0, 0,
            ],
            Part::Strings,
        );

        assert_eq!(reader.text(), Ok(&b"hello"[..]));
        assert_eq!(reader.u32(), Ok(9));
    }

    #[test]
    fn padding_that_is_not_zero_is_refused_at_its_byte() {
        let mut reader = Reader::new(&[1, 0, 0, 0, b'h', 0, 7, 0], Part::Symbols);

        assert_eq!(
            reader.text(),
            Err(ProgramError::Padding {
                part: Part::Symbols,
                at: 6
            })
        );
    }

    #[test]
    fn a_text_is_utf_8_and_may_hold_a_lone_surrogate() {
        for text in [
            &b""[..],
            b"Hi.",
            "h\u{e9}llo \u{1f600}".as_bytes(),
            &[0xed, 0xa0, 0x80],
            &[0xed, 0xb0, 0x80, 0xed, 0xa0, 0x80],
            &[0],
            &[0xef, 0xbb, 0xbf],
        ] {
            assert!(is_text(text), "{text:?}");
        }
        for bytes in [
            &[0xff][..],
            &[0x80],
            &[0xc3],
            &[0xc0, 0x80],
            &[0xe0, 0x80, 0x80],
            &[0xf4, 0x90, 0x80, 0x80],
            &[0xe9, 0x41, 0x80],
            &[0xed, 0xa0, 0x80, 0xed, 0xb0, 0x80],
        ] {
            assert!(!is_text(bytes), "{bytes:?}");
        }
    }

    #[test]
    fn bytes_that_are_no_text_are_refused_where_they_begin() {
        let mut reader = Reader::new(&[1, 0, 0, 0, 0xff, 0, 0, 0], Part::Strings);

        assert_eq!(
            reader.text(),
            Err(ProgramError::Text {
                part: Part::Strings,
                at: 4
            })
        );
    }

    #[test]
    fn a_byte_string_is_read_by_its_length_without_the_mark() {
        let mut reader = Reader::new(&[1, 0, 0, 0x80, 0xff, 0, 0, 0], Part::Strings);

        assert_eq!(reader.packed_string(), Ok(Packed::Bytes(&[0xff][..])));
        assert_eq!(reader.left(), 0);
    }

    #[test]
    fn a_byte_string_with_no_byte_above_7f_is_refused_and_a_text_takes_no_byte_string() {
        let ascii = [2, 0, 0, 0x80, b'h', b'i', 0, 0];

        assert_eq!(
            Reader::new(&ascii, Part::Strings).packed_string(),
            Err(ProgramError::ByteString {
                part: Part::Strings,
                at: 4
            })
        );
        assert_eq!(
            Reader::new(&[1, 0, 0, 0x80, 0xff, 0, 0, 0], Part::Symbols).text(),
            Err(ProgramError::ByteStringForText {
                part: Part::Symbols,
                at: 0
            })
        );
    }

    #[test]
    fn nan_has_one_form() {
        let number = |bits: u64| Reader::new(&bits.to_le_bytes(), Part::Numbers).f64();

        assert!(number(0x7ff8_0000_0000_0000).unwrap().is_nan());
        assert_eq!(number(0xfff0_0000_0000_0000), Ok(f64::NEG_INFINITY));
        for bits in [0xfff8_0000_0000_0000, 0x7ff8_0000_0000_0001] {
            assert_eq!(
                number(bits),
                Err(ProgramError::Nan {
                    part: Part::Numbers,
                    at: 0
                })
            );
        }
    }

    #[test]
    fn a_list_is_the_entries_after_those_its_table_holds() {
        let list = [3, 0, 0, 0, 2, 0, 0, 0, 7, 0, 0, 0, 9, 0, 0, 0];

        assert_eq!(
            Reader::new(&list, Part::Symbols).list(3, 4, Reader::u32),
            Ok(vec![7, 9])
        );
        assert_eq!(
            Reader::new(&list, Part::Strings).list(0, 4, Reader::u32),
            Err(ProgramError::ListBase {
                part: Part::Strings,
                base: 3,
                held: 0
            })
        );
    }

    #[test]
    fn a_part_that_goes_on_after_its_last_field_is_refused() {
        let list = [0, 0, 0, 0, 1, 0, 0, 0, 7, 0, 0, 0, 9, 0, 0, 0];

        assert_eq!(
            Reader::new(&list, Part::Symbols).list(0, 4, Reader::u32),
            Err(ProgramError::TrailingBytes {
                part: Part::Symbols,
                at: 12,
                left: 4
            })
        );
    }

    /// The keys a keyed section of `words` removes, and the keys it gives a record of.
    fn keys(section: &[i32]) -> Result<(Vec<u32>, Vec<u32>), ProgramError> {
        Reader::new(&words(section), Part::Chunks)
            .changes()
            .map(|changes| {
                let given = changes.records.into_iter().map(|(key, _)| key);
                (changes.removed, given.collect())
            })
    }

    #[test]
    fn a_keyed_section_gives_each_key_a_reader_over_its_own_body() {
        let section = [
            0, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0, 8, 0, 0, 0, 2, 0, 0, 0, 7, 0, 0, 0, 9,
            9, 0, 0,
        ];

        let changes = Reader::new(&section, Part::Sequences).changes().unwrap();

        let mut read = changes
            .records
            .into_iter()
            .map(|(key, mut body)| (key, body.left(), body.u32()));
        assert_eq!(read.next(), Some((3, 4, Ok(7))));
        assert_eq!(read.next().map(|(key, left, _)| (key, left)), Some((8, 2)));
        assert_eq!(read.next(), None);
    }

    #[test]
    fn a_keyed_section_removes_keys_and_gives_records_of_others() {
        assert_eq!(keys(&[2, 1, 3, 9, 5, 0]), Ok((vec![3, 9], vec![5])));
        assert_eq!(
            keys(&[1, 1, 5, 5, 0]),
            Err(ProgramError::RemovedAndGiven {
                part: Part::Chunks,
                key: 5
            })
        );
    }

    #[test]
    fn keys_that_do_not_ascend_are_refused() {
        for section in [&[0, 2, 5, 0, 5, 0][..], &[2, 0, 5, 5]] {
            assert_eq!(
                keys(section),
                Err(ProgramError::KeysOutOfOrder {
                    part: Part::Chunks,
                    key: 5,
                    after: 5
                })
            );
        }
    }

    #[test]
    fn a_keyed_section_ends_with_its_last_record() {
        assert_eq!(
            keys(&[0, 1, 3, 2, 9, 0]),
            Err(ProgramError::TrailingBytes {
                part: Part::Chunks,
                at: 20,
                left: 4
            })
        );
    }
}
