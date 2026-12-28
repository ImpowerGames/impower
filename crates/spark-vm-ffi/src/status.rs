//! The answer every call of the C ABI gives.
//!
//! No call reports a failure any other way: nothing unwinds across the boundary, and a call that does not return [`SparkStatus::Ok`] has changed nothing unless its documentation says otherwise.

/// What a call did, or why it did nothing.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SparkStatus {
    /// The call did what it was asked.
    Ok = 0,
    /// A pointer the call needs is null.
    NullPointer = 1,
    /// The bytes are not a packed program this VM reads.
    Malformed = 2,
    /// The program calls a library function the VM does not have.
    UnknownFunction = 3,
    /// The VM is in the middle of another call: a host function called the VM that is calling it.
    Busy = 4,
    /// The call stopped at a fault of the VM's own and did not finish. The VM stays safe to call and to free, and what its story holds from then on is not defined.
    Panic = 5,
}
