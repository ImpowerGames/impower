//! Prints the text a case expects its beats to show, one beat after another, as a player that shows only text would, as [`Case::played_text`] gives it.
//!
//! `cargo run -p spark-corpus --example beat_text -- <area> <name>` writes the text to standard output, for a program in another language to be held to. It fails for a case whose steps are no play of its story from the beginning to the end in text alone, since the records of such a case do not say what that program shows.

use std::env;
use std::io::{self, Write};
use std::process::ExitCode;

use spark_corpus::Case;

fn main() -> ExitCode {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let [area, name] = arguments.as_slice() else {
        eprintln!("usage: beat_text <area> <name>");
        return ExitCode::FAILURE;
    };
    let case = match Case::read(area, name) {
        Ok(case) => case,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::FAILURE;
        }
    };
    let Some(text) = case.played_text() else {
        eprintln!(
            "The steps of {area}/{name} are no play of its story from the beginning to the end in text alone, so its records do not say what a player shows."
        );
        return ExitCode::FAILURE;
    };
    let mut output = io::stdout();
    match output
        .write_all(text.as_bytes())
        .and_then(|()| output.flush())
    {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("The text cannot be written: {error}");
            ExitCode::FAILURE
        }
    }
}
