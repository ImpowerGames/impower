//! The two ways bytes cross the C ABI: a view of bytes the VM owns, and a buffer the caller owns.
//!
//! A structured result comes back as [`SparkBytes`], a view of a buffer that belongs to the VM and stays as it is until the next call on that VM. A VM that was never made owns nothing, so the reason it was not made is copied into a [`SparkErrorBuffer`] that the caller brought. Neither form is NUL-terminated: each has its length beside it.

use core::ptr;

/// A view of bytes that belong to a VM, which stay as they are until the next call on that VM.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct SparkBytes {
    /// The first byte, or null when there are none.
    pub data: *const u8,
    /// How many bytes there are.
    pub len: usize,
}

impl SparkBytes {
    /// No bytes.
    pub(crate) const EMPTY: Self = Self {
        data: ptr::null(),
        len: 0,
    };

    /// A view of `bytes`.
    pub(crate) const fn of(bytes: &[u8]) -> Self {
        Self {
            data: bytes.as_ptr(),
            len: bytes.len(),
        }
    }
}

/// A buffer of the caller's that a call writes a message into.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct SparkErrorBuffer {
    /// Where the message is written, or null when the caller wants only its length.
    pub data: *mut u8,
    /// How many bytes `data` has room for.
    pub capacity: usize,
    /// How long the whole message is, which the call sets. A message longer than `capacity` is cut to it.
    pub len: usize,
}

impl SparkErrorBuffer {
    /// Writes `message` into the buffer, cut to the buffer's capacity, and sets the buffer's length to the message's.
    ///
    /// # Safety
    ///
    /// `self.data` is null or points to `self.capacity` bytes that may be written.
    pub(crate) unsafe fn write(&mut self, message: &[u8]) {
        self.len = message.len();
        let written = message.len().min(self.capacity);
        if !self.data.is_null() {
            // SAFETY: `data` has room for `capacity` bytes, of which `written` is at most, and the message is no part of the caller's buffer.
            unsafe { ptr::copy_nonoverlapping(message.as_ptr(), self.data, written) };
        }
    }
}
