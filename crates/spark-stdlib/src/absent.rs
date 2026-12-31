//! The names of Luau's and Roblox's libraries that the language knows and a story does not have.
//!
//! The data file lists them so that a call of one is a call of a library function, which raises an error that says it is not there, and not of a variable that holds nothing. A story keeps its threads and its waiting itself, so there is no `coroutine` and no `task`, and it holds no `buffer` and no `vector`.

use spark_vm::native::{Builtin, Library, NativeContext, NativeFault};

/// The names.
const ABSENT: [&str; 18] = [
    "buffer.create",
    "buffer.fromstring",
    "buffer.len",
    "buffer.tostring",
    "coroutine.close",
    "coroutine.create",
    "coroutine.isyieldable",
    "coroutine.resume",
    "coroutine.running",
    "coroutine.status",
    "coroutine.wrap",
    "coroutine.yield",
    "task.cancel",
    "task.defer",
    "task.delay",
    "task.spawn",
    "task.wait",
    "vector.create",
];

/// Holds a function under each of the names in `library`.
pub(crate) fn define(library: &mut Library) {
    for name in ABSENT {
        library.define(name, Builtin::new(absent));
    }
}

/// Raises an error that says the library function a script called is not there.
fn absent(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let name = context.library_name().unwrap_or_default();
    Err(context.error(format_args!("{name}: not yet implemented in sparkdown")))
}

#[cfg(test)]
mod tests {
    use spark_corpus::Code;

    use super::ABSENT;
    use crate::fixture::returned;

    #[test]
    fn a_call_of_a_name_a_story_does_not_have_says_so() {
        for name in ABSENT {
            assert_eq!(
                returned(&[], &[Code::call_std(name, 0), Code::Return]),
                Err(alloc::format!("{name}: not yet implemented in sparkdown"))
            );
        }
    }
}
