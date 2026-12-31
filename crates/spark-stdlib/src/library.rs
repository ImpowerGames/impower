//! The library a VM is linked against: every function of this crate, under the name a program calls it by.

use spark_vm::native::Library;

use crate::{base, math, story, string, table};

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
    base::define(&mut library);
    math::define(&mut library);
    story::define(&mut library);
    string::define(&mut library);
    table::define(&mut library);
    library
}
