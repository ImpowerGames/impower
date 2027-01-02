//! A story played natively: where it stands, how it starts over, how it ends, and what its host hears.

extern crate alloc;

#[cfg(test)]
mod story {
    use alloc::sync::Arc;

    use spark_corpus::CorpusHost;
    use spark_program::{Address, ChunkId, Program};
    use spark_vm::{
        Console, Diagnostic, Ending, Host, LinkError, LogLevel, RunOptions, Severity, Standing,
        StartTarget, Status, Stop, Vm, VmOptions,
    };

    /// The two words of the instruction that makes the display table of the story's line, of two pairs.
    const MAKE_TABLE: [u8; 8] = [10, 0, 0, 0, 2, 0, 0, 0];

    /// A host that keeps every address it is told the VM is at.
    #[derive(Default)]
    struct Listening {
        heard: Vec<Option<Address>>,
    }

    impl Host for Listening {
        fn log(
            &mut self,
            _level: LogLevel,
            _text: &str,
            _at: Option<Address>,
            _warned_before: &[Diagnostic],
        ) {
        }

        fn unix_time(&mut self) -> f64 {
            0.0
        }

        fn clock(&mut self) -> f64 {
            0.0
        }

        fn local_offset(&mut self, _unix_time: f64) -> i32 {
            0
        }

        fn toggle_console(&mut self, _console: Console) {}

        fn progress(&mut self, at: Option<Address>) {
            self.heard.push(at);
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
        let library = Arc::new(spark_stdlib::library());
        Vm::new(program, library, host, VmOptions::default())
            .unwrap()
            .0
    }

    fn at(chunk: u32, offset: u32) -> Option<Address> {
        Some(Address::new(ChunkId::new(chunk), offset))
    }

    #[test]
    fn a_made_story_stands_ready_and_untouched_at_its_beginning() {
        let vm = vm_of(&plain_line(), CorpusHost::new());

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
        let mut vm = vm_of(&plain_line(), CorpusHost::new());
        let first = vm.run(&RunOptions::default()).stop;
        assert!(matches!(
            vm.run(&RunOptions::default()).stop,
            Stop::Ended {
                ending: Some(Ending::Out),
                ..
            }
        ));

        vm.start(&StartTarget::Beginning, None).unwrap();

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
        assert_eq!(vm.run(&RunOptions::default()).stop, first);
    }

    #[test]
    fn a_start_touches_a_story_that_has_not_run() {
        let mut vm = vm_of(&plain_line(), CorpusHost::new());

        vm.start(&StartTarget::Beginning, None).unwrap();

        assert!(!vm.standing().untouched);
    }

    #[test]
    fn a_run_on_a_stopped_story_executes_nothing_and_ends_nothing() {
        let mut vm = vm_of(&plain_line(), CorpusHost::new());
        vm.run(&RunOptions::default());
        vm.run(&RunOptions::default());

        let run = vm.run(&RunOptions::default());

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
        let mut vm = vm_of(&plain_line(), CorpusHost::new());

        assert_eq!(
            [
                vm.run(&RunOptions::default()).steps,
                vm.run(&RunOptions::default()).steps
            ],
            [7, 1]
        );
    }

    #[test]
    fn the_host_hears_progress_once_in_every_1024_instructions_and_its_caller_reaches_it() {
        let mut vm = vm_of(&plain_line(), Listening::default());

        for _ in 0..256 {
            vm.run(&RunOptions::default());
            vm.run(&RunOptions::default());
            vm.start(&StartTarget::Beginning, None).unwrap();
        }

        assert_eq!(vm.host_mut().heard, [at(2, 0), at(2, 0)]);
    }

    #[test]
    fn an_instruction_that_takes_more_than_the_stack_holds_ends_the_story_with_an_error() {
        let mut program = plain_line();
        let makes_table = program
            .windows(MAKE_TABLE.len())
            .position(|words| words == MAKE_TABLE)
            .unwrap();
        program[makes_table + 4] = 3;
        let mut vm = vm_of(&program, CorpusHost::new());

        let run = vm.run(&RunOptions::default());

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
        assert_eq!(vm.run(&RunOptions::default()).steps, 0);
    }

    #[test]
    fn a_program_with_an_instruction_the_vm_does_not_run_makes_no_vm() {
        let mut program = plain_line();
        let done = [13, 0, 0, 0, 0, 0, 0, 0];
        let root_slot = [35, 1, 0, 0, 0, 0, 0, 0];
        let at = program.windows(8).rposition(|words| words == done).unwrap();
        program[at..at + 8].copy_from_slice(&root_slot);
        let program = Arc::new(Program::from_bytes(&program).unwrap());
        let last = program.chunks().last().unwrap();
        let end = last.address(u32::try_from(last.code().len() - 1).unwrap());

        let refused = Vm::new(
            program.clone(),
            Arc::new(spark_stdlib::library()),
            CorpusHost::new(),
            VmOptions::default(),
        );

        assert_eq!(
            refused.unwrap_err(),
            LinkError::Instruction { address: end }
        );
    }

    #[test]
    fn a_call_that_takes_more_arguments_than_the_stack_holds_ends_the_story_with_an_error() {
        let mut program = plain_line();
        let makes_table = program
            .windows(MAKE_TABLE.len())
            .position(|words| words == MAKE_TABLE)
            .unwrap();
        program[makes_table + 10] = 2;
        let mut vm = vm_of(&program, CorpusHost::new());

        let run = vm.run(&RunOptions::default());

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
