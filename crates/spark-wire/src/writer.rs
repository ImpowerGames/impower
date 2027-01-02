//! Writing the shapes every wire form is made of, which [`crate::result`] lists.
//!
//! A [`Writer`] appends to one buffer. A length or a count is a `u32`, and a writer writes no more bytes or entries than the count it wrote before them says, so a buffer always reads back as what its counts say it holds.

use alloc::vec::Vec;

use spark_program::Address;

/// The buffer one wire form is written into.
#[derive(Clone, Debug, Default)]
pub(crate) struct Writer {
    bytes: Vec<u8>,
}

impl Writer {
    /// The bytes written.
    pub(crate) fn finish(self) -> Vec<u8> {
        self.bytes
    }

    /// A writer with room for `size` bytes, or `None` where there is no memory for them.
    pub(crate) fn with_room(size: usize) -> Option<Self> {
        let mut bytes = Vec::new();
        bytes.try_reserve_exact(size).ok()?;
        Some(Self { bytes })
    }

    pub(crate) fn u8(&mut self, value: u8) {
        self.bytes.push(value);
    }

    pub(crate) fn flag(&mut self, value: bool) {
        self.u8(u8::from(value));
    }

    pub(crate) fn u32(&mut self, value: u32) {
        self.bytes.extend(value.to_le_bytes());
    }

    /// Writes a count as a `u32`, where one that is greater than any is the greatest.
    pub(crate) fn count(&mut self, count: usize) {
        self.u32(u32::try_from(count).unwrap_or(u32::MAX));
    }

    pub(crate) fn u64(&mut self, value: u64) {
        self.bytes.extend(value.to_le_bytes());
    }

    pub(crate) fn i64(&mut self, value: i64) {
        self.bytes.extend(value.to_le_bytes());
    }

    /// Writes a number as the eight bytes of its double, where every NaN is written as the one quiet NaN.
    pub(crate) fn f64(&mut self, value: f64) {
        let number = if value.is_nan() { f64::NAN } else { value };
        self.bytes.extend(number.to_bits().to_le_bytes());
    }

    pub(crate) fn address(&mut self, address: Address) {
        self.i64(address.to_number());
    }

    pub(crate) fn bytes(&mut self, bytes: &[u8]) {
        let length = u32::try_from(bytes.len()).unwrap_or(u32::MAX);
        self.u32(length);
        self.bytes.extend(bytes.iter().take(length as usize));
    }

    pub(crate) fn list<T>(&mut self, entries: &[T], mut entry: impl FnMut(&mut Self, &T)) {
        let count = u32::try_from(entries.len()).unwrap_or(u32::MAX);
        self.u32(count);
        for value in entries.iter().take(count as usize) {
            entry(self, value);
        }
    }

    pub(crate) fn option<T>(&mut self, value: Option<T>, some: impl FnOnce(&mut Self, T)) {
        self.flag(value.is_some());
        if let Some(value) = value {
            some(self, value);
        }
    }
}

#[cfg(test)]
mod tests {
    use spark_program::{Address, ChunkId};

    use super::Writer;

    #[test]
    fn numbers_are_written_least_significant_byte_first() {
        let mut writer = Writer::default();

        writer.u8(7);
        writer.flag(true);
        writer.u32(0x1234_5678);
        writer.u64(0x0102_0304_0506_0708);
        writer.address(Address::new(ChunkId::new(1), 12));

        assert_eq!(
            writer.finish(),
            [
                7, 1, 0x78, 0x56, 0x34, 0x12, 8, 7, 6, 5, 4, 3, 2, 1, 12, 0, 0x20, 0, 0, 0, 0, 0
            ]
        );
    }

    #[test]
    fn a_number_is_the_bytes_of_its_double_and_every_nan_is_written_alike() {
        let mut writer = Writer::default();

        writer.f64(1.5);
        writer.f64(-0.0);
        writer.f64(f64::NAN);
        writer.f64(-f64::NAN);

        assert_eq!(
            writer.finish(),
            [
                [0, 0, 0, 0, 0, 0, 0xf8, 0x3f],
                [0, 0, 0, 0, 0, 0, 0, 0x80],
                [0, 0, 0, 0, 0, 0, 0xf8, 0x7f],
                [0, 0, 0, 0, 0, 0, 0xf8, 0x7f]
            ]
            .concat()
        );
    }

    #[test]
    fn bytes_and_lists_are_counted_before_they_are_written() {
        let mut writer = Writer::default();

        writer.bytes(b"Hi.");
        writer.list(&[5_u8, 6], |writer, entry| writer.u8(*entry));

        assert_eq!(
            writer.finish(),
            [3, 0, 0, 0, b'H', b'i', b'.', 2, 0, 0, 0, 5, 6]
        );
    }

    #[test]
    fn an_option_says_whether_a_value_follows() {
        let mut writer = Writer::default();

        writer.option(Some(9), |writer, value| writer.u8(value));
        writer.option(None::<u8>, |writer, value| writer.u8(value));

        assert_eq!(writer.finish(), [1, 9, 0]);
    }
}
