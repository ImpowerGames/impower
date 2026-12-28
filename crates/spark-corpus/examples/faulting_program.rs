//! Writes the packed program of a case with one instruction changed so that an error ends its story, as [`spark_corpus::faulting`] changes it.
//!
//! `cargo run -p spark-corpus --example faulting_program -- <area> <name> <file>` writes the program to `<file>`, for a program in another language to be held to what it does with a story that an error ends.

use std::env;
use std::fs;
use std::process::ExitCode;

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
    let Some(faulting) = spark_corpus::faulting(&program) else {
        eprintln!(
            "No table of two pairs that the program of {area}/{name} makes can be given a third so that an error ends its story."
        );
        return ExitCode::FAILURE;
    };
    if let Err(error) = fs::write(file, faulting) {
        eprintln!("The program cannot be written to {file}: {error}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}
