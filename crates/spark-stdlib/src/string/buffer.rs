//! A string that a library function puts together piece by piece.
//!
//! A [`Buffer`] holds the bytes so far. A piece that would make it longer than a string can be, or that the machine has no memory for, raises Luau's error and is not added, so a script that asks for a huge string is told so and the VM goes on.

use alloc::vec::Vec;

use spark_vm::native::NativeFault;

use super::pattern::raised;

/// The most bytes a string has, which is Luau's limit (`MAXSSIZE`).
pub(super) const LONGEST: usize = 1 << 30;

/// The bytes of a string that is not whole yet.
#[derive(Debug, Default)]
pub(super) struct Buffer {
    bytes: Vec<u8>,
}

impl Buffer {
    /// The bytes that were added, in order.
    pub(super) fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    /// How many bytes were added.
    pub(super) const fn len(&self) -> usize {
        self.bytes.len()
    }

    /// Adds `piece`.
    ///
    /// # Errors
    ///
    /// Luau's error for a string there is no memory for.
    pub(super) fn add(&mut self, piece: &[u8]) -> Result<(), NativeFault> {
        self.make_room(piece.len())?;
        self.bytes.extend_from_slice(piece);
        Ok(())
    }

    /// Adds `piece` as many times as `times` says.
    ///
    /// # Errors
    ///
    /// Those of [`Buffer::add`].
    pub(super) fn add_times(&mut self, piece: &[u8], times: usize) -> Result<(), NativeFault> {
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

    fn make_room(&mut self, more: usize) -> Result<(), NativeFault> {
        let is_held = self.bytes.len().saturating_add(more) <= LONGEST
            && self.bytes.try_reserve(more).is_ok();
        is_held
            .then_some(())
            .ok_or_else(|| raised("not enough memory"))
    }
}

#[cfg(test)]
mod tests {
    use super::{Buffer, LONGEST};

    #[test]
    fn a_piece_that_makes_a_string_longer_than_one_can_be_is_refused() {
        let mut buffer = Buffer::default();
        buffer.add(b"ab").unwrap();

        assert!(buffer.add_times(b"cd", LONGEST / 2).is_err());
        assert!(buffer.add_times(b"c", usize::MAX).is_err());
        buffer.add_times(b"cd", 2).unwrap();
        buffer.add_times(b"", LONGEST).unwrap();
        buffer.add_times(b"e", 3).unwrap();

        assert_eq!((buffer.bytes(), buffer.len()), (&b"abcdcdeee"[..], 9));
    }
}
