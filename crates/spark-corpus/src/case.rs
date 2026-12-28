//! The cases of the corpus, as `corpus/README.md` lays them out.
//!
//! An [`Area`] is the file `cases/<area>.jsonl`, whose lines hold the area's cases one after another. A [`Case`] is one of them, read whole: its steps with the record each expects, from the area's file, and its packed program with the position of every address, from the build folder that the pack step writes.

use alloc::collections::BTreeMap;
use core::ops::Range;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::Value;
use spark_program::Address;

use crate::error::CorpusError;

/// The characters that begin the first line of a case, and no other line.
const CASE_LINE: &str = r#"{"case":"#;

/// The folder that holds the corpus, in a checkout of the repository.
#[must_use]
pub fn corpus_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus")
}

/// Reads the packed program of the case `name` of the area `area` from the build folder, and nothing else of the case.
///
/// # Errors
///
/// [`CorpusError::NotPacked`] when the build folder does not hold the program.
pub fn program(area: &str, name: &str) -> Result<Vec<u8>, CorpusError> {
    built(&build(area, name).join("program.bin"))
}

/// The folder the pack step writes the case `name` of the area `area` into.
fn build(area: &str, name: &str) -> PathBuf {
    corpus_root().join("build").join(area).join(name)
}

/// The names of the corpus's areas, in order.
///
/// # Errors
///
/// [`CorpusError::Read`] when the folder of the areas' files cannot be listed.
pub fn areas() -> Result<Vec<String>, CorpusError> {
    let folder = corpus_root().join("cases");
    let read = |error| CorpusError::Read {
        path: folder.clone(),
        error,
    };
    let mut areas = Vec::new();
    for entry in fs::read_dir(&folder).map_err(read)? {
        let file = entry.map_err(read)?.file_name();
        if let Some(area) = file.to_str().and_then(|file| file.strip_suffix(".jsonl")) {
            areas.push(area.to_owned());
        }
    }
    areas.sort();
    Ok(areas)
}

/// The cases of one area.
#[derive(Clone, Debug)]
pub struct Area {
    name: String,
    path: PathBuf,
    lines: Vec<String>,
    cases: Vec<(String, Range<usize>)>,
}

impl Area {
    /// Reads the file of the area `name`.
    ///
    /// # Errors
    ///
    /// [`CorpusError::Read`] when the corpus holds no such area, and [`CorpusError::Format`] when the file's first line, or the first line of a case, is not a case's.
    pub fn read(name: &str) -> Result<Self, CorpusError> {
        let path = corpus_root().join("cases").join(format!("{name}.jsonl"));
        let text = fs::read_to_string(&path).map_err(|error| CorpusError::Read {
            path: path.clone(),
            error,
        })?;
        let lines: Vec<String> = text.lines().map(str::to_owned).collect();
        let mut firsts: Vec<(String, usize)> = Vec::new();
        for (number, line) in lines.iter().enumerate() {
            if line.starts_with(CASE_LINE) {
                let first = parse(line, &path)?;
                let case = first.get("case").and_then(Value::as_str);
                let case = case.ok_or_else(|| format_error(&path, "names a case with no name"))?;
                firsts.push((case.to_owned(), number));
            } else if firsts.is_empty() {
                return Err(format_error(
                    &path,
                    "begins with a line that is not a case's",
                ));
            }
        }
        let ends = firsts
            .iter()
            .skip(1)
            .map(|(_, first)| *first)
            .chain([lines.len()]);
        let cases = firsts
            .iter()
            .zip(ends)
            .map(|((case, first), end)| (case.clone(), first.saturating_add(1)..end));
        let cases = cases.collect();
        Ok(Self {
            name: name.to_owned(),
            path,
            lines,
            cases,
        })
    }

    /// The area's name.
    #[must_use]
    pub fn name(&self) -> &str {
        &self.name
    }

    /// The names of the area's cases, in the order the file holds them.
    pub fn case_names(&self) -> impl Iterator<Item = &str> {
        self.cases.iter().map(|(name, _)| name.as_str())
    }

    /// Reads the case `name`: its steps from the area's file, and its program and positions from the build folder.
    ///
    /// # Errors
    ///
    /// [`CorpusError::NoSuchCase`] when the area holds no such case, [`CorpusError::NotPacked`] when the build folder does not hold the case's program, and [`CorpusError::Format`] when a line of the case or its positions file is not what the format gives it.
    pub fn case(&self, name: &str) -> Result<Case, CorpusError> {
        let found = self.cases.iter().find(|(case, _)| case == name);
        let (_, lines) = found.ok_or_else(|| CorpusError::NoSuchCase {
            area: self.name.clone(),
            name: name.to_owned(),
        })?;
        let mut steps = Vec::new();
        for line in self.lines.get(lines.clone()).unwrap_or_default() {
            let mut line: Value = parse(line, &self.path)?;
            if let Some(step) = line.get_mut("step").map(Value::take) {
                let expected = line.get_mut("expected").map(Value::take);
                let expected = expected.ok_or_else(|| {
                    format_error(&self.path, "holds a step with no expected record")
                })?;
                steps.push(Step { step, expected });
            }
        }
        let positions = build(&self.name, name).join("program.positions.json");
        let positions = positions_of(&built(&positions)?, &positions)?;
        Ok(Case {
            area: self.name.clone(),
            name: name.to_owned(),
            program: program(&self.name, name)?,
            steps,
            positions,
        })
    }
}

/// One step of a case, with the record the case expects of it.
#[derive(Clone, Debug, PartialEq)]
pub struct Step {
    /// The step: its `op`, and the operation's arguments by name.
    pub step: Value,
    /// The record the step's operation is expected to return.
    pub expected: Value,
}

/// One case of the corpus.
#[derive(Clone, Debug)]
pub struct Case {
    /// The area the case is filed under.
    pub area: String,
    /// The case's name in its area.
    pub name: String,
    /// The packed program that the pack step compiled from the case's project.
    pub program: Vec<u8>,
    /// The case's steps, in the order they are performed.
    pub steps: Vec<Step>,
    positions: BTreeMap<i64, String>,
}

impl Case {
    /// Reads the case `name` of the area `area`.
    ///
    /// # Errors
    ///
    /// What [`Area::read`] and [`Area::case`] return.
    pub fn read(area: &str, name: &str) -> Result<Self, CorpusError> {
        Area::read(area)?.case(name)
    }

    /// The position a record writes `address` as: the place in the source where its instruction begins.
    #[must_use]
    pub fn position(&self, address: Address) -> Option<&str> {
        self.positions.get(&address.to_number()).map(String::as_str)
    }
}

/// Reads a file of the build folder.
fn built(path: &Path) -> Result<Vec<u8>, CorpusError> {
    let path = || path.to_owned();
    fs::read(path()).map_err(|error| {
        if error.kind() == ErrorKind::NotFound {
            CorpusError::NotPacked { path: path() }
        } else {
            CorpusError::Read {
                path: path(),
                error,
            }
        }
    })
}

/// Reads a positions file: one object whose keys are addresses in decimal and whose values are their positions.
fn positions_of(json: &[u8], path: &Path) -> Result<BTreeMap<i64, String>, CorpusError> {
    let unreadable = || format_error(path, "is not one object of addresses and their positions");
    let positions: BTreeMap<String, String> =
        serde_json::from_slice(json).map_err(|_| unreadable())?;
    positions
        .into_iter()
        .map(|(address, position)| {
            address
                .parse()
                .map(|address| (address, position))
                .map_err(|_| unreadable())
        })
        .collect()
}

fn parse(line: &str, path: &Path) -> Result<Value, CorpusError> {
    serde_json::from_str(line)
        .map_err(|error| format_error(path, &format!("holds a line that is not JSON ({error})")))
}

fn format_error(path: &Path, problem: &str) -> CorpusError {
    CorpusError::Format {
        path: path.to_owned(),
        problem: problem.to_owned(),
    }
}
