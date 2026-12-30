//! The upstream Luau files whose every instruction this VM runs, played with the three library functions they call registered by the test: `assert`, `pcall` and `print`, which the library the VM is shipped with does not hold.
//!
//! Each file is a case of the corpus that wraps the file in a function, calls it in a declaration through `pcall`, and reads the global the declaration gives its result, which is `"OK"` when every assertion of the file held. The ratchet plays the same cases against the shipped library, which refuses them for the functions it lacks.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;

use spark_corpus::{Area, CorpusHost, program};
use spark_program::Program;
use spark_vm::native::{Builtin, Library, NativeContext, NativeFault, Protected};
use spark_vm::value::{SurfaceValue, Value};
use spark_vm::{LinkError, Vm, VmOptions};

/// The area of the corpus that holds the upstream files.
const AREA: &str = "luau-upstream";

/// The upstream files this VM runs whole with the test's three library functions.
const RUN: [&str; 2] = ["explicit-type-instantiations", "ifelseexpr"];

fn pcall(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let Some(arguments) = context.arguments().checked_sub(1) else {
        return Err(context.error("missing argument #1"));
    };
    let (held, returned) = match context.call_protected(arguments)? {
        Protected::Returned(returned) => (true, returned),
        Protected::Raised => (false, 1),
    };
    context.insert(0, Value::Bool(held));
    Ok(returned + 1)
}

fn assert(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if !matches!(context.value(0), Value::Nil | Value::Bool(false)) {
        return Ok(context.arguments());
    }
    let message = context.bytes(context.value(1));
    let message = message.map_or_else(
        || "assertion failed!".to_owned(),
        |bytes| String::from_utf8_lossy(bytes).into_owned(),
    );
    Err(context.error(message))
}

fn print(_context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    Ok(0)
}

fn library() -> Arc<Library> {
    let mut library = Library::new();
    library.define("pcall", Builtin::new(pcall));
    library.define("assert", Builtin::new(assert));
    library.define("print", Builtin::new(print));
    Arc::new(library)
}

/// The result the file `name` gives, or `None` when the VM is not made of its program for an instruction it does not run or a library function the test does not register.
fn result_of(name: &str) -> Option<SurfaceValue> {
    let bytes = program(AREA, name).unwrap();
    let program = Arc::new(Program::from_bytes(&bytes).unwrap());
    let (vm, declared) = match Vm::new(program, library(), CorpusHost, VmOptions::default()) {
        Ok(made) => made,
        Err(LinkError::Instruction { .. } | LinkError::UnknownFunction { .. }) => return None,
    };
    assert_eq!(declared.diagnostics, [], "{name}");
    Some(vm.global("result").unwrap())
}

#[test]
fn an_upstream_file_that_calls_only_assert_pcall_and_print_runs_whole_and_gives_ok() {
    let ok = SurfaceValue::String(b"OK"[..].into());
    let area = Area::read(AREA).unwrap();
    let mut ran = Vec::new();

    for name in area.case_names() {
        if let Some(result) = result_of(name) {
            assert_eq!(result, ok, "{name}");
            ran.push(name);
        }
    }

    assert_eq!(ran, RUN);
}
