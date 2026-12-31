//! What the test modules of this crate share: a call of a function whose body a test writes out, linked against the crate's whole library.

use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_corpus::{Code, CorpusHost, Function, Packed};
use spark_program::Program;
use spark_vm::{CallError, Called, SurfaceValue, Vm, VmOptions};

/// A VM of a program that holds `functions` and the function `main`, whose body is `code`.
pub(crate) fn vm(functions: &[Function], code: &[Code]) -> Vm<CorpusHost> {
    let mut story = Packed::new();
    for function in functions {
        story.function(function.clone());
    }
    story.function(Function::named("main").body(code));
    let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
    let library = Arc::new(crate::library());
    let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
    made.unwrap().0
}

/// What a call of the function `main` did, whose body is `code`, in a program that holds `functions` beside it.
pub(crate) fn called(functions: &[Function], code: &[Code]) -> Result<Called, CallError> {
    vm(functions, code).call("main", &[])
}

/// What `main` returned, or the message of the error it raised.
pub(crate) fn returned(functions: &[Function], code: &[Code]) -> Result<Vec<SurfaceValue>, String> {
    match called(functions, code) {
        Ok(called) => Ok(called.values),
        Err(CallError::Raised { diagnostics, .. }) => Err(diagnostics
            .last()
            .map(|raised| raised.message.clone())
            .unwrap_or_default()),
        Err(error) => panic!("{error}"),
    }
}

/// A number as a call returns it.
pub(crate) const fn number(number: f64) -> SurfaceValue {
    SurfaceValue::Number(number)
}

/// A string as a call returns it.
pub(crate) fn text(text: &str) -> SurfaceValue {
    SurfaceValue::String(text.as_bytes().into())
}
