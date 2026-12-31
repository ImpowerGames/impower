//! The host a C caller gives a VM: six functions and the pointer each is called with.
//!
//! A [`SparkHost`] is plain C data, and its functions may be null there. A VM takes a host only whole, as [`Callbacks`], so no call of the VM meets a function that is not there.

use core::ffi::c_void;

use spark_program::Address;
use spark_vm::{Console, Diagnostic, Host, LogLevel};
use spark_wire::result;

use crate::bytes::SparkBytes;

/// The level of a line that `print` wrote, as `log` is given it.
pub const SPARK_LOG_INFO: u32 = 0;

/// What `toggle_console` is given where the script asks for the console to close.
pub const SPARK_CONSOLE_CLOSED: u32 = 0;

/// What `toggle_console` is given where the script asks for the console to open.
pub const SPARK_CONSOLE_OPEN: u32 = 1;

/// The functions a VM asks of, and tells, its environment, and the pointer it passes each of them.
///
/// Every function is called with `user_data` as its first argument, on the thread that called the VM, and only while a call of that VM is running. A function returns its answer and calls nothing on the VM that is calling it: such a call answers `SPARK_STATUS_BUSY`. A function returns by returning, and never by unwinding or jumping out of the VM's call, as a C++ exception or `longjmp` would.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct SparkHost {
    /// The caller's own pointer, which the VM hands back and never reads.
    pub user_data: *mut c_void,
    /// Takes a line the script printed: its level, its text as UTF-8, the address of the instruction that printed it, and the warnings raised since the line before it, as a list of diagnostics in wire form. The bytes and the address are the VM's and last for the call. `text` has no bytes when the line is empty, `at` is null when no instruction printed the line, and `warned_before` has no bytes when there was no warning.
    pub log: Option<
        unsafe extern "C" fn(
            user_data: *mut c_void,
            level: u32,
            text: SparkBytes,
            at: *const i64,
            warned_before: SparkBytes,
        ),
    >,
    /// Seconds since the Unix epoch.
    pub unix_time: Option<unsafe extern "C" fn(user_data: *mut c_void) -> f64>,
    /// Seconds on a clock that never goes back.
    pub clock: Option<unsafe extern "C" fn(user_data: *mut c_void) -> f64>,
    /// Seconds east of UTC in effect at `unix_time`.
    pub local_offset: Option<unsafe extern "C" fn(user_data: *mut c_void, unix_time: f64) -> i32>,
    /// Hears that the script asks for the player's console to be as `console` says, which is [`SPARK_CONSOLE_OPEN`] or [`SPARK_CONSOLE_CLOSED`]. The host decides whether to act on it.
    pub toggle_console: Option<unsafe extern "C" fn(user_data: *mut c_void, console: u32)>,
    /// Hears that the VM is still running, once in every 1,024 instructions: `at` points to the address of the instruction the VM is at, for the call, or is null when there is none.
    pub progress: Option<unsafe extern "C" fn(user_data: *mut c_void, at: *const i64)>,
}

/// A host all of whose functions are there.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Callbacks {
    user_data: *mut c_void,
    log: unsafe extern "C" fn(*mut c_void, u32, SparkBytes, *const i64, SparkBytes),
    unix_time: unsafe extern "C" fn(*mut c_void) -> f64,
    clock: unsafe extern "C" fn(*mut c_void) -> f64,
    local_offset: unsafe extern "C" fn(*mut c_void, f64) -> i32,
    toggle_console: unsafe extern "C" fn(*mut c_void, u32),
    progress: unsafe extern "C" fn(*mut c_void, *const i64),
}

impl Callbacks {
    /// The functions of `host`, or `None` when one of them is null.
    ///
    /// # Safety
    ///
    /// Each function of `host` may be called with `host.user_data` for as long as the callbacks are kept, and returns without unwinding.
    pub(crate) unsafe fn of(host: &SparkHost) -> Option<Self> {
        Some(Self {
            user_data: host.user_data,
            log: host.log?,
            unix_time: host.unix_time?,
            clock: host.clock?,
            local_offset: host.local_offset?,
            toggle_console: host.toggle_console?,
            progress: host.progress?,
        })
    }
}

impl Host for Callbacks {
    fn log(
        &mut self,
        level: LogLevel,
        text: &str,
        at: Option<Address>,
        warned_before: &[Diagnostic],
    ) {
        let level = match level {
            LogLevel::Info => SPARK_LOG_INFO,
        };
        let text = SparkBytes::of(text.as_bytes());
        let at = at.map(Address::to_number);
        let at = at.as_ref().map_or(core::ptr::null(), core::ptr::from_ref);
        let warned = if warned_before.is_empty() {
            Vec::new()
        } else {
            result::diagnostics(warned_before)
        };
        let warned = SparkBytes::of(&warned);
        // SAFETY: whoever made these callbacks promised that each may be called with `user_data`. The text and the warnings are each `len` bytes that live for the call, or null and none, and `at` is null or points to a number that lives for the call.
        unsafe { (self.log)(self.user_data, level, text, at, warned) }
    }

    fn unix_time(&mut self) -> f64 {
        // SAFETY: whoever made these callbacks promised that each may be called with `user_data`.
        unsafe { (self.unix_time)(self.user_data) }
    }

    fn clock(&mut self) -> f64 {
        // SAFETY: whoever made these callbacks promised that each may be called with `user_data`.
        unsafe { (self.clock)(self.user_data) }
    }

    fn local_offset(&mut self, unix_time: f64) -> i32 {
        // SAFETY: whoever made these callbacks promised that each may be called with `user_data`.
        unsafe { (self.local_offset)(self.user_data, unix_time) }
    }

    fn toggle_console(&mut self, console: Console) {
        let console = match console {
            Console::Open => SPARK_CONSOLE_OPEN,
            Console::Closed => SPARK_CONSOLE_CLOSED,
        };
        // SAFETY: whoever made these callbacks promised that each may be called with `user_data`.
        unsafe { (self.toggle_console)(self.user_data, console) }
    }

    fn progress(&mut self, at: Option<Address>) {
        let at = at.map(Address::to_number);
        let at = at.as_ref().map_or(core::ptr::null(), core::ptr::from_ref);
        // SAFETY: whoever made these callbacks promised that each may be called with `user_data`, and `at` is null or points to a number that lives for the call.
        unsafe { (self.progress)(self.user_data, at) }
    }
}

#[cfg(test)]
mod tests {
    use core::ffi::c_void;
    use core::ptr;

    use spark_program::{Address, ChunkId};
    use spark_vm::{Console, Diagnostic, Host, LogLevel, Severity};
    use spark_wire::result;

    use super::{Callbacks, SPARK_CONSOLE_CLOSED, SPARK_CONSOLE_OPEN, SPARK_LOG_INFO, SparkHost};
    use crate::bytes::SparkBytes;
    use crate::fixture::{Heard, host, is_empty};

    #[test]
    fn each_function_is_called_with_the_host_s_pointer_and_its_answer_comes_back() {
        let heard = Heard::new();
        // SAFETY: the functions of the fixture's host may be called with `heard` until it is taken back.
        let mut callbacks = unsafe { Callbacks::of(&host(heard)) }.unwrap();

        let warnings = [Diagnostic {
            severity: Severity::Warning,
            message: "mind".to_owned(),
            address: None,
        }];
        let at = Address::new(ChunkId::new(1), 4);
        callbacks.log(LogLevel::Info, "a line", Some(at), &warnings);
        let answers = (
            callbacks.unix_time(),
            callbacks.clock(),
            callbacks.local_offset(86_400.0),
        );
        callbacks.toggle_console(Console::Open);
        callbacks.toggle_console(Console::Closed);
        callbacks.progress(Some(Address::new(ChunkId::new(2), 0)));
        callbacks.progress(None);

        let heard = Heard::take(heard);
        assert_eq!(answers, (1_779_148_800.0, 12.5, 3600));
        let warned = result::diagnostics(&warnings);
        let line = (SPARK_LOG_INFO, "a line".to_owned(), Some(2_097_156), warned);
        assert_eq!(heard.logged, [line]);
        assert_eq!(heard.offsets_asked, [86_400.0]);
        assert_eq!(heard.consoles, [SPARK_CONSOLE_OPEN, SPARK_CONSOLE_CLOSED]);
        assert_eq!(heard.progress, [Some(2 * 2_097_152), None]);
    }

    #[test]
    fn an_empty_line_no_instruction_and_no_warning_are_each_handed_over_as_nothing() {
        type Kept = [bool; 3];
        unsafe extern "C" fn keep(
            place: *mut c_void,
            _level: u32,
            text: SparkBytes,
            at: *const i64,
            warned: SparkBytes,
        ) {
            let empty = [is_empty(text), at.is_null(), is_empty(warned)];
            // SAFETY: the test gives its own array as the host's pointer.
            unsafe { place.cast::<Kept>().write(empty) };
        }
        let mut kept: Kept = [false; 3];
        let host = SparkHost {
            user_data: (&raw mut kept).cast(),
            log: Some(keep),
            ..host(ptr::null_mut())
        };
        // SAFETY: `keep` may be called with `kept` for as long as this test runs.
        let mut callbacks = unsafe { Callbacks::of(&host) }.unwrap();

        callbacks.log(LogLevel::Info, "", None, &[]);

        assert_eq!(kept, [true; 3]);
    }

    #[test]
    fn a_host_with_a_function_left_out_is_no_host() {
        let whole = host(core::ptr::null_mut());
        let lacking = [
            SparkHost { log: None, ..whole },
            SparkHost {
                unix_time: None,
                ..whole
            },
            SparkHost {
                clock: None,
                ..whole
            },
            SparkHost {
                local_offset: None,
                ..whole
            },
            SparkHost {
                toggle_console: None,
                ..whole
            },
            SparkHost {
                progress: None,
                ..whole
            },
        ];

        for host in lacking {
            // SAFETY: nothing calls a function of a host that is refused.
            assert!(unsafe { Callbacks::of(&host) }.is_none());
        }
    }
}
