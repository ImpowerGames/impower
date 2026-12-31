//! The work a library function does itself, counted with the instructions the story executes.
//!
//! A search through a string can take longer than any script it calls back, and no instruction runs while it does. A library function whose work can grow past the size of what it is given counts it with a [`Meter`], each step as one more instruction: the step is part of the run's steps and of what one instruction may take in its library functions, and the host hears that the VM is still running. So a run that limits its instructions ends such a search as it ends a callback that never returns.

use core::fmt;

use spark_program::Address;

use super::Story;
use crate::heap::Heap;
use crate::host::{Host, PROGRESS_STEPS};
use crate::native::VmAbort;
use crate::value::Value;

/// The strings of a story, lent to a library function beside its [`Meter`], so that it reads a string where the story holds it while it counts.
#[derive(Clone, Copy, Debug)]
pub struct Strings<'vm> {
    heap: &'vm Heap,
}

impl<'vm> Strings<'vm> {
    /// The bytes of `value`, or `None` when it is no string.
    #[must_use]
    pub fn bytes(&self, value: Value) -> Option<&'vm [u8]> {
        if let Value::String(string) = value {
            self.heap.string(string)
        } else {
            None
        }
    }
}

/// The count of a library function's own work, which [`NativeContext::meter`](crate::native::NativeContext::meter) lends.
pub struct Meter<'vm> {
    host: &'vm mut dyn Host,
    executed: &'vm mut u64,
    left: &'vm mut Option<u64>,
    limit: Option<u64>,
    abort: &'vm mut Option<VmAbort>,
    at: Option<Address>,
}

impl fmt::Debug for Meter<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Meter")
            .field("executed", &self.executed)
            .field("left", &self.left)
            .finish_non_exhaustive()
    }
}

impl Meter<'_> {
    /// Counts `steps` more steps of the function's work, each as one instruction, and tells the host that the VM is still running once in every 1,024 instructions.
    ///
    /// # Errors
    ///
    /// [`VmAbort::Work`] when the instruction that called the function has no such number of steps left. It ends the story, whatever the function makes of it.
    pub fn count(&mut self, steps: u64) -> Result<(), VmAbort> {
        if let Some(abort) = self.abort {
            return Err(abort.clone());
        }
        if let Some(left) = self.left {
            let Some(rest) = left.checked_sub(steps) else {
                let limit = self.limit.unwrap_or(0);
                return Err(self.abort.insert(VmAbort::Work { limit }).clone());
            };
            *left = rest;
        }
        let told = *self.executed / PROGRESS_STEPS;
        *self.executed = self.executed.saturating_add(steps);
        for _ in told..*self.executed / PROGRESS_STEPS {
            self.host.progress(self.at);
        }
        Ok(())
    }
}

impl Story {
    /// The story's strings, and the count of the work of the library function that is running.
    pub(crate) fn meter<'vm>(&'vm mut self, host: &'vm mut dyn Host) -> (Strings<'vm>, Meter<'vm>) {
        let meter = Meter {
            host,
            executed: &mut self.executed,
            left: &mut self.callback_left,
            limit: self.callback_limit,
            abort: &mut self.abort,
            at: self.running,
        };
        (Strings { heap: &self.heap }, meter)
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::{String, ToString};
    use alloc::vec::Vec;

    use spark_corpus::{Code, Packed};
    use spark_program::Address;

    use crate::fixture;
    use crate::native::{Builtin, NativeContext, NativeFault, VmAbort};
    use crate::value::Value;
    use crate::vm::{Ending, RunOptions, Stop};

    /// `works(steps)`: counts the steps 100 at a time, and goes on past an error that says there are none left.
    fn works(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let steps = context.number(context.value(0)).unwrap() as u64;
        let (_, mut meter) = context.meter();
        for _ in 0..steps / 100 {
            let _ = meter.count(100);
        }
        Ok(0)
    }

    /// `reads(text)`: returns how long the text is, which it reads while it counts.
    fn reads(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let given = context.value(0);
        let (strings, mut meter) = context.meter();
        let bytes = strings.bytes(given).unwrap_or_default();
        meter.count(1)?;
        let length = bytes.len();
        assert_eq!(strings.bytes(Value::Number(1.0)), None);
        context.push(Value::Number(length as f64));
        Ok(1)
    }

    /// A run of a story whose one instruction of a library function counts 5,000 steps, with the messages of its errors.
    fn worked(options: &RunOptions) -> (Stop, u64, Vec<String>) {
        let mut library = fixture::library();
        library.define("works", Builtin::new(works));
        let story = Packed::of_scene(&[
            Code::Int(5_000),
            Code::call_std("works", 1),
            Code::Pop,
            Code::Done,
        ]);
        let mut vm = fixture::vm_with(&story, library);
        let ran = vm.run(options);
        let messages = ran.diagnostics.into_iter().map(|each| each.message);
        (ran.stop, ran.steps, messages.collect())
    }

    #[test]
    fn a_step_of_work_counts_as_an_instruction_and_ends_a_story_that_has_none_left() {
        let limited = |limit| RunOptions {
            callback_steps: Some(limit),
            ..RunOptions::default()
        };

        let (stop, steps, messages) = worked(&RunOptions::default());
        assert!(matches!(
            stop,
            Stop::Ended {
                ending: Some(Ending::Out),
                ..
            }
        ));
        assert!((5_004..5_010).contains(&steps), "{steps}");
        assert!(messages.is_empty());

        assert_eq!(worked(&limited(5_000)).2, messages);

        let (stop, steps, messages) = worked(&limited(4_999));
        assert!(matches!(
            stop,
            Stop::Ended {
                ending: Some(Ending::Error),
                ..
            }
        ));
        assert!(steps < 5_000, "{steps}");
        assert_eq!(messages, [VmAbort::Work { limit: 4_999 }.to_string()]);
    }

    #[test]
    fn a_function_reads_a_string_while_it_counts() {
        let mut library = fixture::library();
        library.define("reads", Builtin::new(reads));
        let code = [Code::str("four"), Code::call_std("reads", 1), Code::Return];
        let story = fixture::story(&[fixture::main(&code)]);

        assert_eq!(
            fixture::called(&mut fixture::vm_with(&story, library), "main"),
            Ok(Vec::from([fixture::number(4.0)]))
        );
    }

    #[test]
    fn the_host_hears_of_work_once_in_every_1024_steps() {
        #[derive(Default)]
        struct Counts(Vec<Option<Address>>);

        impl crate::Host for Counts {
            fn log(
                &mut self,
                _: crate::LogLevel,
                _: &str,
                _: Option<Address>,
                _: &[crate::Diagnostic],
            ) {
            }
            fn unix_time(&mut self) -> f64 {
                0.0
            }
            fn clock(&mut self) -> f64 {
                0.0
            }
            fn local_offset(&mut self, _: f64) -> i32 {
                0
            }
            fn toggle_console(&mut self, _: crate::Console) {}

            fn progress(&mut self, at: Option<Address>) {
                self.0.push(at);
            }
        }

        let mut vm = fixture::vm(&fixture::story(&[]));
        let mut host = Counts::default();
        let (_, mut meter) = vm.story.meter(&mut host);
        for steps in [1_000, 1_000, 3_000] {
            meter.count(steps).unwrap();
        }

        assert_eq!(host.0.len(), 4);
    }
}
