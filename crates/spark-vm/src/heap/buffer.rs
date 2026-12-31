//! Bytes that a script's work puts together, which can be more than the machine holds.
//!
//! A script decides how long the strings it makes are, so everything that builds one asks the machine for the memory first. [`Buffer`] puts a string together piece by piece, and [`joined`] copies what is there already into one block. Either refuses what would be longer than a string can be, or what there is no memory for, with [`NoMemory`], which a script reads as Luau's error.

use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

/// The most bytes a string has, which is Luau's limit (`MAXSSIZE`).
pub const LONGEST_STRING: usize = 1 << 30;

/// A string would be longer than one can be, or the machine has no memory for it.
///
/// Its `Display` is the message Luau raises for the same string.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NoMemory;

impl fmt::Display for NoMemory {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("not enough memory")
    }
}

impl core::error::Error for NoMemory {}

/// The bytes of a string that is not whole yet.
///
/// ```
/// use spark_vm::heap::{Buffer, LONGEST_STRING, NoMemory};
///
/// let mut buffer = Buffer::default();
/// buffer.add(b"ab")?;
/// buffer.add_times(b"c", 3)?;
/// assert_eq!(buffer.add_times(b"d", LONGEST_STRING), Err(NoMemory));
/// assert_eq!(buffer.bytes(), b"abccc");
/// # Ok::<(), NoMemory>(())
/// ```
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Buffer {
    bytes: Vec<u8>,
}

impl Buffer {
    /// A buffer that holds a copy of `bytes`.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the copy.
    pub fn of(bytes: &[u8]) -> Result<Self, NoMemory> {
        let mut copy = room_for(bytes.len())?;
        copy.extend_from_slice(bytes);
        Ok(Self { bytes: copy })
    }

    /// The bytes that were added, in order.
    #[must_use]
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    /// The bytes that were added, for a caller that changes them in place.
    pub fn bytes_mut(&mut self) -> &mut [u8] {
        &mut self.bytes
    }

    /// The bytes that were added, as a vector.
    #[must_use]
    pub fn into_bytes(self) -> Vec<u8> {
        self.bytes
    }

    /// How many bytes were added.
    #[must_use]
    pub const fn len(&self) -> usize {
        self.bytes.len()
    }

    /// Whether no byte was added.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }

    /// Adds `piece`.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the longer string. The buffer is then as it was.
    pub fn add(&mut self, piece: &[u8]) -> Result<(), NoMemory> {
        self.make_room(piece.len())?;
        self.bytes.extend_from_slice(piece);
        Ok(())
    }

    /// Adds `piece` as many times as `times` says.
    ///
    /// # Errors
    ///
    /// Those of [`Buffer::add`].
    pub fn add_times(&mut self, piece: &[u8], times: usize) -> Result<(), NoMemory> {
        self.make_room(piece.len().saturating_mul(times))?;
        if let [byte] = piece {
            let length = self.bytes.len().saturating_add(times);
            self.bytes.resize(length, *byte);
        } else if !piece.is_empty() {
            for _ in 0..times {
                self.bytes.extend_from_slice(piece);
            }
        }
        Ok(())
    }

    /// Takes every byte off, and keeps the room there is.
    pub(crate) fn clear(&mut self) {
        self.bytes.clear();
    }

    fn make_room(&mut self, more: usize) -> Result<(), NoMemory> {
        let is_held = self.bytes.len().saturating_add(more) <= LONGEST_STRING
            && self.bytes.try_reserve(more).is_ok();
        is_held.then_some(()).ok_or(NoMemory)
    }
}

/// The text is refused where there is no memory for it, and the buffer keeps what came before.
impl fmt::Write for Buffer {
    fn write_str(&mut self, text: &str) -> fmt::Result {
        self.add(text.as_bytes()).map_err(|_| fmt::Error)
    }
}

/// An empty vector with room for `length` bytes.
pub(crate) fn room_for(length: usize) -> Result<Vec<u8>, NoMemory> {
    let mut bytes = Vec::new();
    if length > LONGEST_STRING || bytes.try_reserve_exact(length).is_err() {
        return Err(NoMemory);
    }
    Ok(bytes)
}

/// The bytes of `pieces`, one after another, in a block of their size.
pub(crate) fn joined(pieces: &[&[u8]]) -> Result<Box<[u8]>, NoMemory> {
    let lengths = pieces.iter().map(|piece| piece.len());
    let mut whole = room_for(lengths.fold(0, usize::saturating_add))?;
    for piece in pieces {
        whole.extend_from_slice(piece);
    }
    Ok(whole.into_boxed_slice())
}

/// `bytes` as text, in which each stretch that is no part of UTF-8 is U+FFFD.
pub(crate) fn readable(bytes: &[u8]) -> Result<String, NoMemory> {
    let mut text = Buffer::default();
    for chunk in bytes.utf8_chunks() {
        text.add(chunk.valid().as_bytes())?;
        if !chunk.invalid().is_empty() {
            text.add("\u{fffd}".as_bytes())?;
        }
    }
    String::from_utf8(text.bytes).map_err(|_| NoMemory)
}

#[cfg(test)]
mod tests {
    use alloc::string::String;

    use super::{Buffer, LONGEST_STRING, NoMemory, joined, readable, room_for};

    #[test]
    fn a_piece_that_makes_a_string_longer_than_one_can_be_is_refused() {
        let mut buffer = Buffer::default();
        buffer.add(b"ab").unwrap();

        assert_eq!(buffer.add_times(b"cd", LONGEST_STRING / 2), Err(NoMemory));
        assert_eq!(buffer.add_times(b"c", usize::MAX), Err(NoMemory));
        buffer.add_times(b"cd", 2).unwrap();
        buffer.add_times(b"", LONGEST_STRING).unwrap();
        buffer.add_times(b"e", 3).unwrap();

        assert_eq!((buffer.bytes(), buffer.len()), (&b"abcdcdeee"[..], 9));
        assert_eq!(room_for(LONGEST_STRING + 1), Err(NoMemory));
    }

    #[test]
    fn pieces_join_in_their_order() {
        assert_eq!(&*joined(&[b"a", b"", b"bc"]).unwrap(), b"abc");
        assert!(joined(&[]).unwrap().is_empty());
    }

    #[test]
    fn bytes_read_as_the_standard_library_reads_them() {
        for bytes in [
            &b"plain"[..],
            b"a\xffb",
            b"\xe2\x82",
            b"\xf0\x9f\x92x\xc3\xa9",
            b"",
        ] {
            assert_eq!(readable(bytes).unwrap(), String::from_utf8_lossy(bytes));
        }
    }
}
