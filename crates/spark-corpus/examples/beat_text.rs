//! Prints the text a case expects its beats to show, one beat after another, as a player that shows only text would.
//!
//! `cargo run -p spark-corpus --example beat_text -- <area> <name>` writes the text to standard output, for a program in another language to be held to.

use std::env;
use std::io::{self, Write};
use std::process::ExitCode;

use serde_json::Value;
use spark_corpus::Case;

fn main() -> ExitCode {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let [area, name] = arguments.as_slice() else {
        eprintln!("usage: beat_text <area> <name>");
        return ExitCode::FAILURE;
    };
    match Case::read(area, name).map(|case| expected_text(&case)) {
        Ok(text) if io::stdout().write_all(text.as_bytes()).is_ok() => ExitCode::SUCCESS,
        Ok(_) => ExitCode::FAILURE,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

/// The text of the parts of every beat that a run of `case` is expected to show: the beat a run stops with, and the last beat of a run that ends the story.
fn expected_text(case: &Case) -> String {
    let stops = case
        .steps
        .iter()
        .filter_map(|step| step.expected.get("stop"));
    let beats = stops.filter_map(|stop| stop.get("beat").or_else(|| stop.get("last")));
    let parts = beats
        .filter_map(|beat| beat.get("parts").and_then(Value::as_array))
        .flatten();
    parts
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect()
}
