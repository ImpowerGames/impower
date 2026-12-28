//! The VM as a C caller holds it: a handle, and the calls that take one.
//!
//! A [`SparkVm`] owns a VM and the buffer of the last result that VM returned. A handle is used by one call at a time: while a call runs, the handle is busy, and a call that a host function makes on the same handle answers [`SparkStatus::Busy`] and touches nothing. Every call returns a [`SparkStatus`], catches a panic of the VM's own as [`SparkStatus::Panic`], and hands a structured result back in the wire form of `spark-wire`, as bytes that belong to the handle until the next call on it.

use alloc::sync::Arc;
use core::cell::{Cell, UnsafeCell};
use core::panic::AssertUnwindSafe;
use core::{ptr, slice};
use std::panic::catch_unwind;

use spark_program::Program;
use spark_vm::Vm;
use spark_wire::{ProgramFailure, result};

use crate::bytes::{SparkBytes, SparkErrorBuffer};
use crate::host::{Callbacks, SparkHost};
use crate::status::SparkStatus;

/// A story VM that a C caller made with [`spark_vm_new`] and frees with [`spark_vm_free`].
#[derive(Debug)]
pub struct SparkVm {
    busy: Cell<bool>,
    state: UnsafeCell<State>,
}

/// What a handle owns: the VM, and the bytes of the result its last call returned.
#[derive(Debug)]
struct State {
    vm: Vm<Callbacks>,
    answer: Vec<u8>,
}

/// Why no VM was made.
enum Unmade {
    Null,
    Failed(ProgramFailure),
}

/// Makes a VM that plays a packed program and reaches its environment through `host`.
///
/// On success `*out_vm` is the new VM and `*out_declared` is what the program's declarations raised and decided, in wire form, as bytes of the new VM. Otherwise `*out_vm` is null, `*out_declared` is empty, and the status says why: `SPARK_STATUS_MALFORMED` and `SPARK_STATUS_UNKNOWN_FUNCTION` also write a message that says what was refused into `*error`, when `error` is not null.
///
/// # Safety
///
/// `program` points to `program_len` bytes that may be read, or is null with `program_len` 0. `host`, `out_vm` and `out_declared` are each null or point to a value of their type that may be read, and the two `out` values written. `error` is null or points to a buffer whose `data` is null or has room for `capacity` bytes. Each function of `*host` may be called with its `user_data` until the VM is freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spark_vm_new(
    program: *const u8,
    program_len: usize,
    host: *const SparkHost,
    out_vm: *mut *mut SparkVm,
    out_declared: *mut SparkBytes,
    error: *mut SparkErrorBuffer,
) -> SparkStatus {
    if out_vm.is_null() || out_declared.is_null() {
        return SparkStatus::NullPointer;
    }
    // SAFETY: the caller promised that `program` and `host` are null or may be read as this call reads them.
    let made = catch_unwind(|| unsafe { make(program, program_len, host) });
    let (vm, declared, status) = match made {
        Ok(Ok(state)) => {
            let vm = Box::into_raw(Box::new(SparkVm {
                busy: Cell::new(false),
                state: UnsafeCell::new(state),
            }));
            // SAFETY: `vm` was made on the line above, and nothing else holds it yet.
            let declared = SparkBytes::of(unsafe { &(*(*vm).state.get()).answer });
            (vm, declared, SparkStatus::Ok)
        }
        Ok(Err(Unmade::Null)) => (ptr::null_mut(), SparkBytes::EMPTY, SparkStatus::NullPointer),
        Ok(Err(Unmade::Failed(failure))) => {
            // SAFETY: the caller promised that `error` is null or points to a buffer that may be written.
            if let Some(error) = unsafe { error.as_mut() } {
                // SAFETY: the caller promised that the buffer's `data` is null or has room for its `capacity`.
                unsafe { error.write(failure.message().as_bytes()) };
            }
            let status = match failure {
                ProgramFailure::Malformed { .. } => SparkStatus::Malformed,
                ProgramFailure::UnknownFunction { .. } => SparkStatus::UnknownFunction,
            };
            (ptr::null_mut(), SparkBytes::EMPTY, status)
        }
        Err(_) => (ptr::null_mut(), SparkBytes::EMPTY, SparkStatus::Panic),
    };
    // SAFETY: neither pointer is null, and the caller promised that each may be written.
    unsafe {
        out_vm.write(vm);
        out_declared.write(declared);
    }
    status
}

/// Places the story at its beginning with nothing on its stack, and leaves it ready for a run. A story whose program has no beginning is left stopped.
///
/// # Safety
///
/// `vm` is null or a VM that [`spark_vm_new`] made and that has not been freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spark_vm_start(vm: *mut SparkVm) -> SparkStatus {
    // SAFETY: the caller promised that `vm` is null or a VM that is still held.
    unsafe { call(vm, |state| state.vm.start()) }
}

/// Runs the story until it finishes a line or stops. `*out_result` is the run's result in wire form, as bytes of the VM.
///
/// # Safety
///
/// `vm` is null or a VM that [`spark_vm_new`] made and that has not been freed, and `out_result` is null or points to a value that may be written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spark_vm_run(
    vm: *mut SparkVm,
    out_result: *mut SparkBytes,
) -> SparkStatus {
    if out_result.is_null() {
        return SparkStatus::NullPointer;
    }
    // SAFETY: the caller promised that `vm` is null or a VM that is still held, and `out_result` is not null and may be written.
    unsafe {
        call(vm, |state| {
            state.answer = result::run(&state.vm.run());
            out_result.write(SparkBytes::of(&state.answer));
        })
    }
}

/// Frees a VM, and every result it returned. A null `vm` is freed already.
///
/// # Safety
///
/// `vm` is null or a VM that [`spark_vm_new`] made and that has not been freed. After a call that returned `SPARK_STATUS_OK`, `vm` and every result it returned are gone.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spark_vm_free(vm: *mut SparkVm) -> SparkStatus {
    // SAFETY: the caller promised that `vm` is null or a VM that is still held.
    match unsafe { vm.as_ref() } {
        None => SparkStatus::Ok,
        Some(held) if held.busy.get() => SparkStatus::Busy,
        Some(_) => {
            // SAFETY: `spark_vm_new` made `vm` of a box, no call is running on it, and the caller frees it once.
            drop(unsafe { Box::from_raw(vm) });
            SparkStatus::Ok
        }
    }
}

/// Reads what [`spark_vm_new`] was given and makes the VM's state of it.
///
/// # Safety
///
/// `program` and `host` are as [`spark_vm_new`] requires.
unsafe fn make(
    program: *const u8,
    program_len: usize,
    host: *const SparkHost,
) -> Result<State, Unmade> {
    let program = match (program.is_null(), program_len) {
        (true, 0) => &[],
        (true, _) => return Err(Unmade::Null),
        // SAFETY: `program` is not null, and the caller promised that it points to `program_len` bytes.
        (false, _) => unsafe { slice::from_raw_parts(program, program_len) },
    };
    // SAFETY: the caller promised that `host` is null or may be read.
    let host = unsafe { host.as_ref() }.ok_or(Unmade::Null)?;
    // SAFETY: the caller promised that the host's functions may be called until the VM is freed, and the VM is what keeps the callbacks.
    let callbacks = unsafe { Callbacks::of(host) }.ok_or(Unmade::Null)?;
    let program = Program::from_bytes(program).map_err(|error| Unmade::Failed(error.into()))?;
    let made = Vm::new(
        Arc::new(program),
        Arc::new(spark_stdlib::library()),
        callbacks,
    );
    let (vm, declared) = made.map_err(|error| Unmade::Failed(error.into()))?;
    Ok(State {
        vm,
        answer: result::declared(&declared),
    })
}

/// Makes one call on the VM behind `vm`, which is busy for as long as the call runs.
///
/// # Safety
///
/// `vm` is null or a VM that [`spark_vm_new`] made and that has not been freed.
unsafe fn call(vm: *mut SparkVm, call: impl FnOnce(&mut State)) -> SparkStatus {
    // SAFETY: the caller promised that `vm` is null or a VM that is still held, and a held VM is only ever read through shared references like this one.
    let Some(held) = (unsafe { vm.as_ref() }) else {
        return SparkStatus::NullPointer;
    };
    if held.busy.replace(true) {
        return SparkStatus::Busy;
    }
    // SAFETY: the VM was not busy and now is, so no other call holds its state until this one clears the flag.
    let state = unsafe { &mut *held.state.get() };
    let called = catch_unwind(AssertUnwindSafe(|| call(state)));
    held.busy.set(false);
    called.map_or(SparkStatus::Panic, |()| SparkStatus::Ok)
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use core::{ptr, slice};

    use spark_corpus::CorpusHost;
    use spark_program::Program;
    use spark_vm::Vm;
    use spark_wire::result;

    use super::{SparkVm, spark_vm_free, spark_vm_new, spark_vm_run, spark_vm_start};
    use crate::bytes::{SparkBytes, SparkErrorBuffer};
    use crate::fixture::{Heard, host};
    use crate::host::SparkHost;
    use crate::status::SparkStatus;

    const PLAIN_LINE: (&str, &str) = (
        "smoke",
        "scenes-without-explicit-done-auto-terminate-cleanly",
    );
    const CALLS_UNJOINED: (&str, &str) = (
        "leading-glue-intent",
        "in-a-block-body-where-the-line-break-stays-834a73d8",
    );

    fn program((area, name): (&str, &str)) -> Vec<u8> {
        spark_corpus::program(area, name).unwrap()
    }

    fn native(program: &[u8]) -> Vm<CorpusHost> {
        let program = Arc::new(Program::from_bytes(program).unwrap());
        Vm::new(program, Arc::new(spark_stdlib::library()), CorpusHost)
            .unwrap()
            .0
    }

    /// What `spark_vm_new` gave: its status, the VM, what it declared and the message it wrote into a buffer of `capacity` bytes.
    struct Made {
        status: SparkStatus,
        vm: *mut SparkVm,
        declared: Vec<u8>,
        message: Vec<u8>,
        message_length: usize,
    }

    fn make(program: &[u8], host: *const SparkHost, capacity: usize) -> Made {
        let mut vm = ptr::dangling_mut();
        let mut declared = SparkBytes {
            data: ptr::dangling(),
            len: 99,
        };
        let mut message = vec![0; capacity];
        let mut error = SparkErrorBuffer {
            data: message.as_mut_ptr(),
            capacity,
            len: 0,
        };
        // SAFETY: every pointer is to a live value of this function or of its caller.
        let status = unsafe {
            spark_vm_new(
                program.as_ptr(),
                program.len(),
                host,
                &raw mut vm,
                &raw mut declared,
                &raw mut error,
            )
        };
        message.truncate(error.len);
        Made {
            status,
            vm,
            declared: bytes(declared),
            message,
            message_length: error.len,
        }
    }

    fn bytes(view: SparkBytes) -> Vec<u8> {
        if view.data.is_null() {
            return Vec::new();
        }
        // SAFETY: a view that is not null is of `len` bytes that its VM holds until the next call on it.
        unsafe { slice::from_raw_parts(view.data, view.len) }.to_vec()
    }

    fn run(vm: *mut SparkVm) -> Vec<u8> {
        let mut result = SparkBytes::EMPTY;
        // SAFETY: `vm` is a VM this test made and has not freed.
        let status = unsafe { spark_vm_run(vm, &raw mut result) };
        assert_eq!(status, SparkStatus::Ok);
        bytes(result)
    }

    #[test]
    fn a_case_plays_through_the_c_abi_as_it_plays_natively() {
        let program = program(PLAIN_LINE);
        let heard = Heard::new();
        let mut native = native(&program);

        let made = make(&program, &host(heard), 0);
        assert_eq!(made.status, SparkStatus::Ok);
        assert_eq!(made.declared, [0; 8]);
        for _ in 0..3 {
            assert_eq!(run(made.vm), result::run(&native.run()));
        }

        // SAFETY: `made.vm` is a VM this test made and has not freed.
        assert_eq!(unsafe { spark_vm_start(made.vm) }, SparkStatus::Ok);
        native.start();
        assert_eq!(run(made.vm), result::run(&native.run()));
        // SAFETY: `made.vm` is a VM this test made, which it frees here and does not use again.
        assert_eq!(unsafe { spark_vm_free(made.vm) }, SparkStatus::Ok);
        assert!(Heard::take(heard).progress.is_empty());
    }

    #[test]
    fn bytes_that_are_no_program_make_no_vm_and_say_why() {
        let heard = Heard::new();
        let whole = "The bytes do not begin with the packed program's signature, SPARKPGM.";

        let made = make(b"a story", &host(heard), 200);
        assert_eq!(made.status, SparkStatus::Malformed);
        assert!(made.vm.is_null());
        assert!(made.declared.is_empty());
        assert_eq!(made.message, whole.as_bytes());

        let cut = make(b"a story", &host(heard), 9);
        assert_eq!(cut.message_length, whole.len());
        assert_eq!(cut.message, b"The bytes");
        Heard::take(heard);
    }

    #[test]
    fn a_program_that_calls_a_function_the_vm_lacks_makes_no_vm() {
        let heard = Heard::new();

        let made = make(&program(CALLS_UNJOINED), &host(heard), 200);

        assert_eq!(made.status, SparkStatus::UnknownFunction);
        assert!(made.vm.is_null());
        assert_eq!(
            made.message,
            b"The program calls the library function `__unjoined`, which this VM does not have."
        );
        Heard::take(heard);
    }

    #[test]
    fn a_failure_with_no_buffer_for_its_message_is_still_answered() {
        let host = host(ptr::null_mut());
        let mut vm = ptr::dangling_mut();
        let mut declared = SparkBytes::EMPTY;

        // SAFETY: every pointer is to a live value of this test, and a null error buffer is allowed.
        let status = unsafe {
            spark_vm_new(
                b"x".as_ptr(),
                1,
                &raw const host,
                &raw mut vm,
                &raw mut declared,
                ptr::null_mut(),
            )
        };

        assert_eq!(status, SparkStatus::Malformed);
        assert!(vm.is_null());
    }

    #[test]
    fn a_null_pointer_is_answered_and_nothing_is_made() {
        let program = program(PLAIN_LINE);
        let whole = host(ptr::null_mut());
        let lacking = SparkHost {
            progress: None,
            ..whole
        };
        let mut vm = ptr::null_mut();
        let mut declared = SparkBytes::EMPTY;

        // SAFETY: each pointer is null or to a live value of this test, and every call here refuses before it reads a program or calls a host.
        unsafe {
            let new = |host, out_vm, out_declared| {
                spark_vm_new(
                    program.as_ptr(),
                    program.len(),
                    host,
                    out_vm,
                    out_declared,
                    ptr::null_mut(),
                )
            };
            assert_eq!(
                new(&raw const whole, ptr::null_mut(), &raw mut declared),
                SparkStatus::NullPointer
            );
            assert_eq!(
                new(&raw const whole, &raw mut vm, ptr::null_mut()),
                SparkStatus::NullPointer
            );
            assert_eq!(
                new(ptr::null(), &raw mut vm, &raw mut declared),
                SparkStatus::NullPointer
            );
            assert_eq!(
                new(&raw const lacking, &raw mut vm, &raw mut declared),
                SparkStatus::NullPointer
            );
            assert_eq!(
                spark_vm_new(
                    ptr::null(),
                    4,
                    &raw const whole,
                    &raw mut vm,
                    &raw mut declared,
                    ptr::null_mut()
                ),
                SparkStatus::NullPointer
            );
            assert!(vm.is_null());
            assert_eq!(spark_vm_start(ptr::null_mut()), SparkStatus::NullPointer);
            assert_eq!(
                spark_vm_run(ptr::null_mut(), &raw mut declared),
                SparkStatus::NullPointer
            );
            assert_eq!(spark_vm_free(ptr::null_mut()), SparkStatus::Ok);
        }
    }

    #[test]
    fn a_run_with_nowhere_to_put_its_result_does_not_run() {
        let program = program(PLAIN_LINE);
        let heard = Heard::new();
        let mut native = native(&program);
        let made = make(&program, &host(heard), 0);

        // SAFETY: `made.vm` is a VM this test made and has not freed, and a null result is refused.
        let refused = unsafe { spark_vm_run(made.vm, ptr::null_mut()) };
        assert_eq!(refused, SparkStatus::NullPointer);

        assert_eq!(run(made.vm), result::run(&native.run()));
        // SAFETY: `made.vm` is a VM this test made, which it frees here and does not use again.
        assert_eq!(unsafe { spark_vm_free(made.vm) }, SparkStatus::Ok);
        Heard::take(heard);
    }

    #[test]
    fn the_host_hears_progress_once_in_every_1024_instructions_and_is_told_a_vm_it_calls_back_is_busy()
     {
        let program = program(PLAIN_LINE);
        let heard = Heard::new();
        let mut native = native(&program);
        let made = make(&program, &host(heard), 0);
        // SAFETY: `heard` is live, and no call of the VM is running while the test writes to it.
        unsafe { (*heard).calls_back = made.vm };

        for _ in 0..128 {
            run(made.vm);
            run(made.vm);
            // SAFETY: `made.vm` is a VM this test made and has not freed.
            assert_eq!(unsafe { spark_vm_start(made.vm) }, SparkStatus::Ok);
        }
        native.start();
        assert_eq!(run(made.vm), result::run(&native.run()));

        // SAFETY: `made.vm` is a VM this test made, which it frees here and does not use again.
        assert_eq!(unsafe { spark_vm_free(made.vm) }, SparkStatus::Ok);
        let heard = Heard::take(heard);
        assert_eq!(heard.progress, [Some(2 * 2_097_152)]);
        assert_eq!(heard.answered, [SparkStatus::Busy; 3]);
    }
}
