//! The two ways bytes cross the C ABI: a view of bytes the VM owns, and a buffer the caller owns.
//!
//! A structured result comes back as [`SparkBytes`], a view of a buffer that belongs to the VM and stays as it is until the next call on that VM. A VM that was never made owns nothing, so the reason it was not made is copied into a [`SparkErrorBuffer`] that the caller brought. Neither form is NUL-terminated: each has its length beside it. A caller's buffer is read and written through its pointer field by field, so the one field a call sets need not hold a value before the call.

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
        if bytes.is_empty() {
            Self::EMPTY
        } else {
            Self {
                data: bytes.as_ptr(),
                len: bytes.len(),
            }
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
    /// How long the whole message is, which the call sets: 0 when it has no message. A message longer than `capacity` is cut to it.
    pub len: usize,
}

impl SparkErrorBuffer {
    /// Writes `message` into the buffer behind `buffer`, cut to the buffer's capacity, and sets the buffer's length to the message's.
    ///
    /// # Safety
    ///
    /// `buffer` points to a buffer whose `data` and `capacity` may be read and whose `len` may be written, and its `data` is null or points to `capacity` bytes that may be written.
    pub(crate) unsafe fn write(buffer: *mut Self, message: &[u8]) {
        // SAFETY: the caller promised that the two fields may be read, and reading them one by one reads nothing of `len`.
        let (data, capacity) = unsafe { ((*buffer).data, (*buffer).capacity) };
        if !data.is_null() {
            let written = message.len().min(capacity);
            // SAFETY: `data` has room for `capacity` bytes, of which `written` is at most, and the message is no part of the caller's buffer.
            unsafe { ptr::copy_nonoverlapping(message.as_ptr(), data, written) };
        }
        // SAFETY: the caller promised that `len` may be written.
        unsafe { (&raw mut (*buffer).len).write(message.len()) };
    }
}

#[cfg(test)]
mod tests {
    use core::mem::MaybeUninit;
    use core::ptr;

    use super::{SparkBytes, SparkErrorBuffer};

    #[test]
    fn a_view_of_no_bytes_is_null_and_a_view_of_bytes_points_at_the_first() {
        let bytes = b"Hi.";

        let none = SparkBytes::of(&[]);
        let some = SparkBytes::of(bytes);

        assert!(none.data.is_null());
        assert_eq!(none.len, 0);
        assert_eq!((some.data, some.len), (bytes.as_ptr(), 3));
    }

    #[test]
    fn a_message_is_copied_whole_or_cut_and_its_whole_length_is_set() {
        let mut room = [b'.'; 6];
        let mut buffer = SparkErrorBuffer {
            data: room.as_mut_ptr(),
            capacity: 6,
            len: 99,
        };

        // SAFETY: `buffer` is a live value whose `data` has room for its capacity.
        unsafe { SparkErrorBuffer::write(&raw mut buffer, b"No.") };
        assert_eq!(buffer.len, 3);
        assert_eq!(&room, b"No....");

        // SAFETY: as above.
        unsafe { SparkErrorBuffer::write(&raw mut buffer, b"Too long.") };
        assert_eq!(buffer.len, 9);
        assert_eq!(&room, b"Too lo");
    }

    #[test]
    fn a_buffer_with_no_room_is_told_the_length_alone() {
        let mut buffer = SparkErrorBuffer {
            data: ptr::null_mut(),
            capacity: 0,
            len: 99,
        };

        // SAFETY: `buffer` is a live value, and a null `data` is allowed.
        unsafe { SparkErrorBuffer::write(&raw mut buffer, b"No.") };

        assert_eq!(buffer.len, 3);
    }

    #[test]
    fn a_buffer_s_length_need_not_hold_a_value_before_the_call() {
        let mut room = [0; 4];
        let mut buffer = MaybeUninit::<SparkErrorBuffer>::uninit();
        let place = buffer.as_mut_ptr();
        // SAFETY: `place` points to room for a buffer, whose `data` and `capacity` these lines set.
        unsafe {
            (&raw mut (*place).data).write(room.as_mut_ptr());
            (&raw mut (*place).capacity).write(4);
        }

        // SAFETY: the buffer's `data` and `capacity` are set, and its `len` may be written.
        unsafe { SparkErrorBuffer::write(place, b"No.") };

        // SAFETY: the call set `len`, so every field holds a value.
        let buffer = unsafe { buffer.assume_init() };
        assert_eq!(buffer.len, 3);
        assert_eq!(room, [b'N', b'o', b'.', 0]);
    }
}
