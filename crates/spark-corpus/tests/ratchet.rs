//! The corpus, played natively: the one case this VM was built to play, and the ratchet over every case.

use spark_corpus::{Case, judge, play};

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
