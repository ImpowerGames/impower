//! A story played natively: where it stands, how it starts over, how it ends, and what its host hears.

extern crate alloc;

#[cfg(test)]
mod story {
    use alloc::sync::Arc;
    use std::sync::mpsc::{Sender, channel};

    use spark_corpus::CorpusHost;
    use spark_program::{Address, ChunkId, Program};
    use spark_vm::{Diagnostic, Ending, Host, LogLevel, Severity, Standing, Status, Stop, Vm};

    /// The two words of the instruction that makes the display table of the story's line, of two pairs.
    const MAKE_TABLE: [u8; 8] = [10, 0, 0, 0, 2, 0, 0, 0];

    /// A host that sends on every address it is told the VM is at.
    struct Listening(Sender<Option<Address>>);

    impl Host for Listening {
        fn log(&mut self, _level: LogLevel, _text: &str) {}

        fn unix_time(&mut self) -> f64 {
            0.0
        }

        fn clock(&mut self) -> f64 {
            0.0
        }

        fn local_offset(&mut self, _unix_time: f64) -> i32 {
            0
        }

        fn progress(&mut self, at: Option<Address>) {
            self.0.send(at).unwrap();
        }
    }

    /// The packed program of a scene that shows one line of plain text and ends.
    fn plain_line() -> Vec<u8> {
        spark_corpus::program(
            "smoke",
            "scenes-without-explicit-done-auto-terminate-cleanly",
        )
        .unwrap()
    }

    fn vm_of<H: Host>(program: &[u8], host: H) -> Vm<H> {
        let program = Arc::new(Program::from_bytes(program).unwrap());
        Vm::new(program, Arc::new(spark_stdlib::library()), host)
            .unwrap()
            .0
    }

    fn at(chunk: u32, offset: u32) -> Option<Address> {
        Some(Address::new(ChunkId::new(chunk), offset))
    }

    #[test]
    fn a_made_story_stands_ready_and_untouched_at_its_beginning() {
        let vm = vm_of(&plain_line(), CorpusHost);

        assert_eq!(
            vm.standing(),
            Standing {
                status: Status::Ready,
                untouched: true,
                at: at(1, 0),
                previous: None,
                rests_after: None,
                call_depth: 1
            }
        );
    }

    #[test]
    fn a_start_places_a_story_that_ended_at_its_beginning_again() {
        let mut vm = vm_of(&plain_line(), CorpusHost);
        let first = vm.run().stop;
        assert!(matches!(
            vm.run().stop,
            Stop::Ended {
                ending: Some(Ending::Out),
                ..
            }
        ));

        vm.start();

        assert_eq!(
            vm.standing(),
            Standing {
                status: Status::Ready,
                untouched: false,
                at: at(1, 0),
                previous: None,
                rests_after: None,
                call_depth: 1
            }
        );
        assert_eq!(vm.run().stop, first);
    }

    #[test]
    fn a_start_touches_a_story_that_has_not_run() {
        let mut vm = vm_of(&plain_line(), CorpusHost);

        vm.start();

        assert!(!vm.standing().untouched);
    }

    #[test]
    fn a_run_on_a_stopped_story_executes_nothing_and_ends_nothing() {
        let mut vm = vm_of(&plain_line(), CorpusHost);
        vm.run();
        vm.run();

        let run = vm.run();

        assert_eq!(
            run.stop,
            Stop::Ended {
                ending: None,
                last: None,
                address: None,
                tunnel_return: false
            }
        );
        assert_eq!(run.steps, 0);
        assert_eq!(run.standing.status, Status::Stopped);
    }

    #[test]
    fn a_run_counts_the_instructions_it_executed() {
        let mut vm = vm_of(&plain_line(), CorpusHost);

        assert_eq!([vm.run().steps, vm.run().steps], [7, 1]);
    }

    #[test]
    fn the_host_hears_progress_once_in_every_1024_instructions() {
        let (heard, hears) = channel();
        let mut vm = vm_of(&plain_line(), Listening(heard));

        for _ in 0..256 {
            vm.run();
            vm.run();
            vm.start();
        }

        assert_eq!(hears.try_iter().collect::<Vec<_>>(), [at(2, 0), at(2, 0)]);
    }

    #[test]
    fn an_instruction_that_takes_more_than_the_stack_holds_ends_the_story_with_an_error() {
        let mut program = plain_line();
        let makes_table = program
            .windows(MAKE_TABLE.len())
            .position(|words| words == MAKE_TABLE)
            .unwrap();
        program[makes_table + 4] = 3;
        let mut vm = vm_of(&program, CorpusHost);

        let run = vm.run();

        assert_eq!(
            run.stop,
            Stop::Ended {
                ending: Some(Ending::Error),
                last: None,
                address: None,
                tunnel_return: false
            }
        );
        assert_eq!(
            run.diagnostics,
            [Diagnostic {
                severity: Severity::Error,
                message: "The instruction takes 6 values off the stack, and the stack holds 4."
                    .to_owned(),
                address: at(1, 10),
            }]
        );
        assert_eq!(
            run.standing,
            Standing {
                status: Status::Stopped,
                untouched: false,
                at: None,
                previous: None,
                rests_after: None,
                call_depth: 1
            }
        );
        assert_eq!(vm.run().steps, 0);
    }

    #[test]
    fn a_call_that_takes_more_arguments_than_the_stack_holds_ends_the_story_with_an_error() {
        let mut program = plain_line();
        let makes_table = program
            .windows(MAKE_TABLE.len())
            .position(|words| words == MAKE_TABLE)
            .unwrap();
        program[makes_table + 10] = 2;
        let mut vm = vm_of(&program, CorpusHost);

        let run = vm.run();

        assert_eq!(
            run.diagnostics
                .iter()
                .map(|diagnostic| diagnostic.message.as_str())
                .collect::<Vec<_>>(),
            ["The instruction takes 2 values off the stack, and the stack holds 1."]
        );
        assert_eq!(
            run.diagnostics
                .first()
                .and_then(|diagnostic| diagnostic.address),
            at(1, 12)
        );
    }
}
