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

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;

    use spark_corpus::{Code, CorpusHost, Function, Packed};
    use spark_program::Program;
    use spark_vm::heap::Tracking;
    use spark_vm::{Vm, VmOptions};

    #[test]
    fn a_call_that_the_compiler_writes_for_a_line_or_a_definition_is_not_one_of_the_story_s() {
        let named = [Code::str("axe"), Code::str("item"), Code::str("")];
        let define = [
            &[Code::MakeTable { pairs: 0 }][..],
            &named,
            &[Code::call_std("__def", 4)],
        ];
        let plural = [Code::Int(1), Code::call_std("plural.category", 1)];
        let largest = [Code::Int(1), Code::call_std("math.max", 1)];
        let mut packed = Packed::new();
        for (name, code) in [
            ("define", &define.concat()[..]),
            ("plural", &plural),
            ("largest", &largest),
        ] {
            packed.function(Function::named(name).body(&[code, &[Code::Return]].concat()));
        }
        let program = Arc::new(Program::from_bytes(&packed.pack()).unwrap());
        let library = Arc::new(super::library());
        let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
        let (mut vm, _) = made.unwrap();
        vm.track_writes(Tracking::On);

        let calls = ["define", "plural", "largest"].map(|name| {
            vm.call(name, &[]).unwrap();
            vm.take_write_summary().calls
        });

        assert_eq!(calls, [0, 0, 1]);
    }
}
