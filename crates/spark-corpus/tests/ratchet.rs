//! The corpus, played natively: the one case this VM was built to play, the ratchet over every case, and the reader over every program.

use spark_corpus::{Area, Case, areas, judge, play, program};
use spark_program::{Program, ProgramError};

#[test]
fn the_vm_plays_a_line_of_plain_text_and_then_the_ending() {
    let case = Case::read(
        "smoke",
        "scenes-without-explicit-done-auto-terminate-cleanly",
    )
    .unwrap();

    assert_eq!(play(&case), Ok(()));
}

#[test]
fn the_vm_passes_every_case_on_its_ratchet_lists_and_no_other() {
    let violations = judge().unwrap_or_else(|error| panic!("{error}"));

    let listed: Vec<String> = violations.iter().map(ToString::to_string).collect();
    assert!(
        violations.is_empty(),
        "{} cases break the ratchet:\n{}",
        violations.len(),
        listed.join("\n")
    );
}

#[test]
fn the_reader_refuses_a_program_of_the_corpus_only_for_what_it_does_not_read_yet() {
    let mut malformed = Vec::new();
    for area in areas().unwrap() {
        for name in Area::read(&area).unwrap().case_names() {
            match Program::from_bytes(&program(&area, name).unwrap()) {
                Ok(_)
                | Err(
                    ProgramError::UnknownInstruction { .. } | ProgramError::Declarations { .. },
                ) => {}
                Err(error) => malformed.push(format!("{area}/{name}: {error}")),
            }
        }
    }

    assert!(
        malformed.is_empty(),
        "The compiler wrote {} programs that the reader refuses as no program:\n{}",
        malformed.len(),
        malformed.join("\n")
    );
}
