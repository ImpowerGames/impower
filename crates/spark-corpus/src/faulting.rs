//! A program changed so that an error ends its story.
//!
//! [`faulting`] changes one instruction of a program, one that makes a table of two pairs, to take three, which is more than the stack holds, and the VM answers that with an error that ends the story. The ratchet lists name no case whose story an error ends, so a player in another language is held to this program for what it does with one. The change is made in the program's bytes, where the words of the instruction can also stand in a place that holds no instruction. So `faulting` keeps a change only when the change is what ends the story with an error: no error ends the story of the program as it was, and one ends the story of the changed program.

use alloc::sync::Arc;

use spark_program::Program;
use spark_vm::{Ending, RunOptions, Stop, Vm, VmOptions};

use crate::host::CorpusHost;

/// The two words of an instruction that makes a table of two pairs, as the display table of a line of plain text is made.
const MAKE_TABLE: [u8; 8] = [10, 0, 0, 0, 2, 0, 0, 0];

/// Where those words hold the low byte of the number of pairs.
const PAIRS: usize = 4;

/// `program` with the words of an instruction that makes a table of two pairs changed, in one place, to those of one that takes three: the first such change that ends the story with an error.
///
/// `None` when no change does: for a program the reader refuses, for one that makes no table of two pairs, and for one whose story an error already ends, since no change is what ends that story.
#[must_use]
pub fn faulting(program: &[u8]) -> Option<Vec<u8>> {
    if an_error_ends(program)? {
        return None;
    }
    let words = program.windows(MAKE_TABLE.len()).enumerate();
    let places = words.filter_map(|(at, words)| (words == MAKE_TABLE).then_some(at));
    let mut changes = places.filter_map(|at| {
        let mut changed = program.to_vec();
        *changed.get_mut(at.checked_add(PAIRS)?)? = 3;
        Some(changed)
    });
    changes.find(|changed| an_error_ends(changed) == Some(true))
}

/// Whether an error ends the story the VM makes of `program`, or `None` when the VM makes no story of it.
fn an_error_ends(program: &[u8]) -> Option<bool> {
    let program = Program::from_bytes(program).ok()?;
    let library = Arc::new(spark_stdlib::library());
    let options = VmOptions::default();
    let (mut vm, _) = Vm::new(Arc::new(program), library, CorpusHost::new(), options).ok()?;
    loop {
        if let Stop::Ended { ending, .. } = vm.run(&RunOptions::default()).stop {
            return Some(ending == Some(Ending::Error));
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;

    use spark_program::Program;
    use spark_vm::{RunOptions, Vm, VmOptions};

    use super::{MAKE_TABLE, PAIRS, faulting};
    use crate::case::program;
    use crate::host::CorpusHost;

    /// Where a program's directory holds the offset of its chunks section.
    const CHUNKS: usize = 108;

    /// The byte of a chunk at which its fingerprint begins, which the reader takes as it is written.
    const FINGERPRINT: usize = 24;

    /// The packed program of a scene that shows one line of plain text and ends.
    fn plain_line() -> Vec<u8> {
        program(
            "smoke",
            "scenes-without-explicit-done-auto-terminate-cleanly",
        )
        .unwrap()
    }

    /// Where each occurrence of the instruction's words begins.
    fn tables_made(program: &[u8]) -> Vec<usize> {
        let words = program.windows(MAKE_TABLE.len()).enumerate();
        words
            .filter_map(|(at, words)| (words == MAKE_TABLE).then_some(at))
            .collect()
    }

    /// Writes the instruction's words over the fingerprint of a program's first chunk, where no instruction is, and says where that is.
    fn plant(program: &mut [u8]) -> usize {
        let word = |at: usize| {
            let word = u32::from_le_bytes(program[at..at + 4].try_into().unwrap());
            usize::try_from(word).unwrap()
        };
        let chunks = word(CHUNKS);
        let first = chunks + 8 + 8 * word(chunks + 4);
        let fingerprint = first + FINGERPRINT;
        program[fingerprint..fingerprint + MAKE_TABLE.len()].copy_from_slice(&MAKE_TABLE);
        fingerprint
    }

    /// Where two programs of one length differ.
    fn differences(one: &[u8], other: &[u8]) -> Vec<usize> {
        let bytes = one.iter().zip(other).enumerate();
        bytes
            .filter_map(|(at, (one, other))| (one != other).then_some(at))
            .collect()
    }

    /// What the first run of a program's story raised.
    fn raised(program: &[u8]) -> Vec<String> {
        let program = Arc::new(Program::from_bytes(program).unwrap());
        let library = Arc::new(spark_stdlib::library());
        let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
        let diagnostics = made.unwrap().0.run(&RunOptions::default()).diagnostics;
        diagnostics
            .into_iter()
            .map(|diagnostic| diagnostic.message)
            .collect()
    }

    #[test]
    fn a_table_given_a_third_pair_ends_the_story_with_an_error() {
        let program = plain_line();
        let made = tables_made(&program);

        let changed = faulting(&program).unwrap();

        assert_eq!(made.len(), 1);
        assert_eq!(differences(&program, &changed), [made[0] + PAIRS]);
        assert_eq!(
            raised(&changed),
            ["The instruction takes 6 values off the stack, and the stack holds 4."]
        );
    }

    #[test]
    fn the_instruction_s_words_where_no_instruction_is_are_passed_over() {
        let mut program = plain_line();
        let instruction = tables_made(&program)[0];
        let planted = plant(&mut program);

        let changed = faulting(&program).unwrap();

        assert_eq!(tables_made(&program), [planted, instruction]);
        assert_eq!(differences(&program, &changed), [instruction + PAIRS]);
    }

    #[test]
    fn a_program_whose_story_an_error_already_ends_gives_none() {
        let mut faulted = faulting(&plain_line()).unwrap();
        let planted = plant(&mut faulted);

        assert_eq!(tables_made(&faulted), [planted]);
        assert_eq!(faulting(&faulted), None);
    }

    #[test]
    fn a_program_that_no_change_makes_fault_gives_none() {
        let mut one_pair = plain_line();
        let instruction = tables_made(&one_pair)[0];
        one_pair[instruction + PAIRS] = 1;

        assert_eq!(faulting(&one_pair), None);
        assert_eq!(faulting(&MAKE_TABLE), None);
        assert_eq!(faulting(&[]), None);
    }
}
