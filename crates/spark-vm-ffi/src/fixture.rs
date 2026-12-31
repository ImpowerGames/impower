//! A host for this crate's tests, whose functions write down what they were called with.

use core::ffi::c_void;
use core::{ptr, slice};

use crate::bytes::SparkBytes;
use crate::host::SparkHost;
use crate::status::SparkStatus;
use crate::vm::{SparkVm, spark_vm_free, spark_vm_run, spark_vm_start};

/// What the functions of a test's host were called with, and what they were told when they called the VM back.
#[derive(Debug)]
pub(crate) struct Heard {
    /// Each logged line: its level, its text, the address that printed it and the bytes of the warnings before it.
    pub(crate) logged: Vec<(u32, String, Option<i64>, Vec<u8>)>,
    /// Each time `local_offset` was asked for.
    pub(crate) offsets_asked: Vec<f64>,
    /// What each `toggle_console` call was given.
    pub(crate) consoles: Vec<u32>,
    /// The address each `progress` call was given.
    pub(crate) progress: Vec<Option<i64>>,
    /// The VM that `progress` calls back, or null for none.
    pub(crate) calls_back: *mut SparkVm,
    /// What each call back was answered.
    pub(crate) answered: Vec<SparkStatus>,
    /// Whether each run called back was given no bytes for its result.
    pub(crate) emptied: Vec<bool>,
}

impl Heard {
    /// A record of nothing heard yet, on the heap, which the test frees with [`Heard::take`].
    pub(crate) fn new() -> *mut Self {
        Box::into_raw(Box::new(Self {
            logged: Vec::new(),
            offsets_asked: Vec::new(),
            consoles: Vec::new(),
            progress: Vec::new(),
            calls_back: ptr::null_mut(),
            answered: Vec::new(),
            emptied: Vec::new(),
        }))
    }

    /// Takes back a record that [`Heard::new`] made.
    pub(crate) fn take(heard: *mut Self) -> Self {
        // SAFETY: `Heard::new` made the pointer of a box, and a test takes it back once, after the VM that used it is freed.
        *unsafe { Box::from_raw(heard) }
    }
}

/// A place for bytes that no call has written yet.
pub(crate) const fn unwritten() -> SparkBytes {
    SparkBytes {
        data: ptr::dangling(),
        len: 99,
    }
}

/// Whether a place for bytes holds none, as a call that had none to give leaves it.
pub(crate) const fn is_empty(view: SparkBytes) -> bool {
    view.data.is_null() && view.len == 0
}

/// A host whose functions write to `heard`.
pub(crate) fn host(heard: *mut Heard) -> SparkHost {
    SparkHost {
        user_data: heard.cast(),
        log: Some(log),
        unix_time: Some(unix_time),
        clock: Some(clock),
        local_offset: Some(local_offset),
        toggle_console: Some(toggle_console),
        progress: Some(progress),
    }
}

unsafe extern "C" fn log(
    user_data: *mut c_void,
    level: u32,
    text: SparkBytes,
    at: *const i64,
    warned_before: SparkBytes,
) {
    let read = |view: SparkBytes| {
        if view.data.is_null() {
            &[]
        } else {
            // SAFETY: the VM gives `len` bytes at a pointer that is not null, which last for the call.
            unsafe { slice::from_raw_parts(view.data, view.len) }
        }
    };
    // SAFETY: the VM hands back the `Heard` its host was made with, and `at` is null or points to a number.
    let (heard, at) = unsafe { (&mut *user_data.cast::<Heard>(), at.as_ref().copied()) };
    let text = String::from_utf8_lossy(read(text)).into_owned();
    heard
        .logged
        .push((level, text, at, read(warned_before).to_vec()));
}

unsafe extern "C" fn unix_time(_: *mut c_void) -> f64 {
    1_779_148_800.0
}

unsafe extern "C" fn clock(_: *mut c_void) -> f64 {
    12.5
}

unsafe extern "C" fn local_offset(user_data: *mut c_void, unix_time: f64) -> i32 {
    // SAFETY: the VM hands back the `Heard` its host was made with.
    unsafe { &mut *user_data.cast::<Heard>() }
        .offsets_asked
        .push(unix_time);
    3600
}

unsafe extern "C" fn toggle_console(user_data: *mut c_void, console: u32) {
    // SAFETY: the VM hands back the `Heard` its host was made with.
    unsafe { &mut *user_data.cast::<Heard>() }
        .consoles
        .push(console);
}

unsafe extern "C" fn progress(user_data: *mut c_void, at: *const i64) {
    // SAFETY: the VM hands back the `Heard` its host was made with, and `at` is null or points to a number.
    let (heard, at) = unsafe { (&mut *user_data.cast::<Heard>(), at.as_ref().copied()) };
    heard.progress.push(at);
    if !heard.calls_back.is_null() {
        let mut result = unwritten();
        // SAFETY: the test set `calls_back` to a VM it has not freed.
        let answers = unsafe {
            [
                spark_vm_run(heard.calls_back, &raw mut result),
                spark_vm_start(heard.calls_back),
                spark_vm_free(heard.calls_back),
            ]
        };
        heard.answered.extend(answers);
        heard.emptied.push(is_empty(result));
    }
}
