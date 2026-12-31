//! The library a VM is linked against: every function of this crate, under the name a program calls it by.

use spark_vm::native::Library;

use crate::{
    absent, base, bit32, debug, define, math, methods, os, plural, story, string, table, utf8,
};

/// The library of every function this crate has.
///
/// ```
/// use std::sync::Arc;
///
/// use spark_corpus::{Case, CorpusHost};
/// use spark_program::Program;
/// use spark_vm::{Vm, VmOptions};
///
/// let case = Case::read("smoke", "scenes-without-explicit-done-auto-terminate-cleanly")?;
/// let program = Arc::new(Program::from_bytes(&case.program)?);
///
/// let library = Arc::new(spark_stdlib::library());
/// assert!(Vm::new(program, library, CorpusHost::new(), VmOptions::default()).is_ok());
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
#[must_use]
pub fn library() -> Library {
    let mut library = Library::new();
    absent::define(&mut library);
    base::define(&mut library);
    bit32::define(&mut library);
    debug::define(&mut library);
    define::define(&mut library);
    math::define(&mut library);
    methods::define(&mut library);
    os::define(&mut library);
    plural::define(&mut library);
    story::define(&mut library);
    string::define(&mut library);
    table::define(&mut library);
    utf8::define(&mut library);
    library
}
