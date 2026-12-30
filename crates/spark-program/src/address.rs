//! Positions in a program: a chunk id and an offset in that chunk.
//!
//! An [`Address`] is one number, the chunk's id times 2^21 plus the offset, so two addresses are equal exactly when they name the same word of the same chunk. A chunk holds fewer than 2^21 words of code, which the reader checks, so an offset never reaches the next chunk's addresses.

use core::fmt;

/// The id of a chunk, which names it for as long as its program's history lives.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ChunkId(u32);

impl ChunkId {
    /// The chunk id written as `id` in a packed program.
    #[must_use]
    pub const fn new(id: u32) -> Self {
        Self(id)
    }

    /// The id as a packed program writes it.
    #[must_use]
    pub const fn get(self) -> u32 {
        self.0
    }
}

impl fmt::Display for ChunkId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

/// A position in a program: a chunk id times 2^21 plus an offset in the chunk's code, counted in words.
///
/// ```
/// use spark_program::{Address, ChunkId};
///
/// let address = Address::new(ChunkId::new(2), 12);
/// assert_eq!(address.to_number(), 2 * 2_097_152 + 12);
/// assert_eq!(address.chunk(), ChunkId::new(2));
/// assert_eq!(address.offset(), 12);
/// ```
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Address(i64);

impl Address {
    /// How many offsets one chunk's addresses span.
    pub const OFFSETS: u32 = 1 << 21;

    /// The address of the word at `offset` of the chunk `chunk`.
    ///
    /// `offset` is below [`Address::OFFSETS`], as every offset into a chunk the reader accepted is. A larger one carries into the chunk id, so the address names a word of a later chunk.
    #[must_use]
    pub const fn new(chunk: ChunkId, offset: u32) -> Self {
        Self(chunk.0 as i64 * Self::OFFSETS as i64 + offset as i64)
    }

    /// The address that `number` is, or `None` for a number that no address of a chunk is.
    ///
    /// ```
    /// use spark_program::{Address, ChunkId};
    ///
    /// let address = Address::new(ChunkId::new(2), 12);
    /// assert_eq!(Address::from_number(address.to_number()), Some(address));
    /// assert_eq!(Address::from_number(-1), None);
    /// ```
    #[must_use]
    pub const fn from_number(number: i64) -> Option<Self> {
        let past = (u32::MAX as i64 + 1) * Self::OFFSETS as i64;
        if number >= 0 && number < past {
            Some(Self(number))
        } else {
            None
        }
    }

    /// The chunk the address is in.
    #[must_use]
    pub const fn chunk(self) -> ChunkId {
        ChunkId((self.0 / Self::OFFSETS as i64) as u32)
    }

    /// The offset in the chunk's code, counted in words.
    #[must_use]
    pub const fn offset(self) -> u32 {
        (self.0 % Self::OFFSETS as i64) as u32
    }

    /// The address as the one number that crosses the VM's boundary, which a double holds exactly.
    #[must_use]
    pub const fn to_number(self) -> i64 {
        self.0
    }
}

#[cfg(test)]
mod tests {
    use super::{Address, ChunkId};

    #[test]
    fn an_address_is_its_chunk_and_offset() {
        let address = Address::new(ChunkId::new(7), 40);

        assert_eq!(address.chunk(), ChunkId::new(7));
        assert_eq!(address.offset(), 40);
    }

    #[test]
    fn the_largest_chunk_id_and_offset_stay_a_whole_number_a_double_holds() {
        let address = Address::new(ChunkId::new(u32::MAX), Address::OFFSETS - 1);

        assert_eq!(address.to_number(), (1_i64 << 53) - 1);
        assert_eq!(address.chunk(), ChunkId::new(u32::MAX));
        assert_eq!(address.offset(), Address::OFFSETS - 1);
    }

    #[test]
    fn addresses_order_by_chunk_and_then_by_offset() {
        assert!(Address::new(ChunkId::new(1), 8) < Address::new(ChunkId::new(1), 10));
        assert!(Address::new(ChunkId::new(1), 2_000_000) < Address::new(ChunkId::new(2), 0));
    }
}
