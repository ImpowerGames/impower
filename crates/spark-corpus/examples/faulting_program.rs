//! Writes the packed program of a case with one instruction changed so that an error ends its story: the first table of two pairs the program makes takes three, which is more than the stack holds.
//!
//! `cargo run -p spark-corpus --example faulting_program -- <area> <name> <file>` writes the program to `<file>`, for a program in another language to be held to what it does with a story that an error ends. The ratchet lists name no case whose story an error ends, so the workflow plays this program.

use std::env;
use std::fs;
use std::process::ExitCode;

/// The two words of an instruction that makes a table of two pairs, as the display table of a line of plain text is made.
const MAKE_TABLE: [u8; 8] = [10, 0, 0, 0, 2, 0, 0, 0];

/// Where those words hold the low byte of the number of pairs.
const PAIRS: usize = 4;

fn main() -> ExitCode {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let [area, name, file] = arguments.as_slice() else {
        eprintln!("usage: faulting_program <area> <name> <file>");
        return ExitCode::FAILURE;
    };
    let program = match spark_corpus::program(area, name) {
        Ok(program) => program,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::FAILURE;
        }
    };
    let Some(faulting) = faulting(program) else {
        eprintln!("The program of {area}/{name} makes no table of two pairs.");
        return ExitCode::FAILURE;
    };
    if let Err(error) = fs::write(file, faulting) {
        eprintln!("The program cannot be written to {file}: {error}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

/// `program` with the first table of two pairs it makes given three, or `None` when it makes no such table.
fn faulting(mut program: Vec<u8>) -> Option<Vec<u8>> {
    let makes_table = program
        .windows(MAKE_TABLE.len())
        .position(|words| words == MAKE_TABLE)?;
    *program.get_mut(makes_table.checked_add(PAIRS)?)? = 3;
    Some(program)
}
