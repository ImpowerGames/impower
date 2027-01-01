//! The cases of the corpus, as `corpus/README.md` lays them out.
//!
//! An [`Area`] is the file `cases/<area>.jsonl`, whose lines hold the area's cases one after another. A [`Case`] is one of them, read whole: its stored saves and its steps with the record each expects, from the area's file, and its packed program with the position of every address, from the build folder that the pack step writes.

use alloc::collections::BTreeMap;
use core::ops::Range;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::Value;
use spark_program::Address;

use crate::compare::Tolerance;
use crate::error::CorpusError;

/// The characters that begin the first line of a case, and no other line.
const CASE_LINE: &str = r#"{"case":"#;

/// The folder that holds the corpus, in a checkout of the repository.
#[must_use]
fn corpus_root() -> PathBuf {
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

/// One update of a case: what a `setProgram` step gives the VM, and the program the step leaves it with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PackedUpdate {
    /// The number of the step, counted from 1.
    pub step: usize,
    /// The packed update.
    pub update: Vec<u8>,
    /// The packed program after the step, whole.
    pub program: Vec<u8>,
}

/// Reads the packed updates of the case `name` of the area `area` from the build folder, in the order of their steps.
///
/// # Errors
///
/// [`CorpusError::NotPacked`] when the build folder does not hold the case, or the program that one of its updates makes, and [`CorpusError::Read`] when it cannot be listed.
pub fn updates(area: &str, name: &str) -> Result<Vec<PackedUpdate>, CorpusError> {
    let folder = build(area, name);
    let unread = |error: std::io::Error| {
        let path = folder.clone();
        if error.kind() == ErrorKind::NotFound {
            CorpusError::NotPacked { path }
        } else {
            CorpusError::Read { path, error }
        }
    };
    let mut steps: Vec<usize> = Vec::new();
    for entry in fs::read_dir(&folder).map_err(unread)? {
        let file = entry.map_err(unread)?.file_name();
        let step = file.to_str().and_then(|file| {
            let step = file.strip_prefix("update-")?.strip_suffix(".bin")?;
            step.parse::<usize>().ok()
        });
        steps.extend(step);
    }
    steps.sort_unstable();
    let updates = steps.into_iter().map(|step| {
        Ok(PackedUpdate {
            step,
            update: built(&folder.join(format!("update-{step}.bin")))?,
            program: built(&folder.join(format!("program-{step}.bin")))?,
        })
    });
    updates.collect()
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
        let first = lines.start.checked_sub(1);
        let first = first.and_then(|first| self.lines.get(first));
        let marks = first.map(|line| parse(line, &self.path)).transpose()?;
        let tolerance = marks.as_ref();
        let tolerance = tolerance.and_then(|marks| marks.pointer("/marks/tolerance"));
        let tolerance = match tolerance.map(Value::as_str) {
            None => Tolerance::Exact,
            Some(Some("one-ulp")) => Tolerance::OneUlp,
            Some(_) => {
                return Err(format_error(
                    &self.path,
                    "marks a case with a tolerance other than one-ulp",
                ));
            }
        };
        let mut steps = Vec::new();
        let mut saves = BTreeMap::new();
        for line in self.lines.get(lines.clone()).unwrap_or_default() {
            let mut line: Value = parse(line, &self.path)?;
            if let Some(save) = line.get("save").and_then(Value::as_str) {
                let text = line.get("text").and_then(Value::as_str);
                let text =
                    text.ok_or_else(|| format_error(&self.path, "holds a save with no text"))?;
                saves.insert(save.to_owned(), text.to_owned());
            }
            if let Some(step) = line.get_mut("step").map(Value::take) {
                let expected = line.get_mut("expected").map(Value::take);
                let expected = expected.ok_or_else(|| {
                    format_error(&self.path, "holds a step with no expected record")
                })?;
                steps.push(Step { step, expected });
            }
        }
        let folder = build(&self.name, name);
        let mut updates = Vec::new();
        for (number, line) in (1..).zip(&steps) {
            if line.step.get("op").and_then(Value::as_str) == Some("setProgram") {
                let update = folder.join(format!("update-{number}.bin"));
                updates.push(CaseUpdate {
                    step: number,
                    update: built(&update)?,
                    positions: Positions::read(&update.with_extension("positions.json"))?,
                });
            }
        }
        Ok(Case {
            area: self.name.clone(),
            name: name.to_owned(),
            program: program(&self.name, name)?,
            saves,
            steps,
            tolerance,
            positions: Positions::read(&folder.join("program.positions.json"))?,
            updates,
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
    /// The texts of the saves that were written before the case, by their names.
    pub saves: BTreeMap<String, String>,
    /// The case's steps, in the order they are performed.
    pub steps: Vec<Step>,
    /// How closely the story's own numbers have to match the expected ones.
    pub tolerance: Tolerance,
    /// The position of each address of that program.
    pub(crate) positions: Positions,
    /// What each `setProgram` step gives the VM, in the order of the steps.
    pub(crate) updates: Vec<CaseUpdate>,
}

/// What a `setProgram` step gives the VM, with the positions of the program it makes.
#[derive(Clone, Debug)]
pub(crate) struct CaseUpdate {
    /// The number of the step, counted from 1.
    pub(crate) step: usize,
    /// The packed update.
    pub(crate) update: Vec<u8>,
    /// The position of each address of the program after the step.
    pub(crate) positions: Positions,
}

/// The place in the source where each instruction of one program begins, by its address.
#[derive(Clone, Debug, Default)]
pub(crate) struct Positions(BTreeMap<i64, String>);

impl Positions {
    /// Reads a positions file: one object whose keys are addresses in decimal and whose values are their positions.
    fn read(path: &Path) -> Result<Self, CorpusError> {
        let unreadable =
            || format_error(path, "is not one object of addresses and their positions");
        let positions: BTreeMap<String, String> =
            serde_json::from_slice(&built(path)?).map_err(|_| unreadable())?;
        let positions = positions.into_iter().map(|(address, position)| {
            let address = address.parse().map_err(|_| unreadable())?;
            Ok((address, position))
        });
        positions.collect::<Result<_, _>>().map(Self)
    }

    /// The position a record writes `address` as.
    pub(crate) fn of(&self, address: Address) -> Option<&str> {
        self.0.get(&address.to_number()).map(String::as_str)
    }

    /// The address a step names by `position`: the first of the program's addresses with that position.
    pub(crate) fn address_at(&self, position: &str) -> Option<Address> {
        let mut positions = self.0.iter();
        let (address, _) = positions.find(|(_, held)| *held == position)?;
        Address::from_number(*address)
    }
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

    /// The position a record writes `address` as, an address of the program that the case begins with: the place in the source where its instruction begins.
    #[must_use]
    pub fn position(&self, address: Address) -> Option<&str> {
        self.positions.of(address)
    }

    /// The text a player shows that plays the case's story from its beginning to its end and shows text alone: the text of each beat, one after another.
    ///
    /// `None` when the case's steps are no such play, so that its records do not say what that player shows. They are one when the first step is a `createVm`, every other step is a `standing` or a `run`, no step sets an option, every run but the last stops with a beat whose parts are all text, and the last run ends a story that ran out and left no last beat.
    #[must_use]
    pub fn played_text(&self) -> Option<String> {
        let mut steps = self.steps.iter();
        if !steps.next()?.performs("createVm") {
            return None;
        }
        let mut text = String::new();
        let mut ended = false;
        for step in steps.filter(|step| !step.performs("standing")) {
            if ended || !step.performs("run") {
                return None;
            }
            let stop = step.expected.get("stop")?;
            match stop.get("kind")?.as_str()? {
                "beat" => {
                    for part in stop.pointer("/beat/parts")?.as_array()? {
                        if part.get("kind")?.as_str()? != "text" {
                            return None;
                        }
                        text.push_str(part.get("text")?.as_str()?);
                    }
                }
                "ended" => {
                    if stop.get("ending")?.as_str()? != "out" || !stop.get("last")?.is_null() {
                        return None;
                    }
                    ended = true;
                }
                _ => return None,
            }
        }
        ended.then_some(text)
    }
}

impl Step {
    /// Whether the step performs the operation `op` and sets no option of it.
    fn performs(&self, op: &str) -> bool {
        self.step.as_object().is_some_and(|step| {
            step.len() == 1 && step.get("op").and_then(Value::as_str) == Some(op)
        })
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

#[cfg(test)]
mod tests {
    use alloc::collections::BTreeMap;

    use serde_json::{Value, json};

    use super::{Case, Positions, Step};
    use crate::Tolerance;

    fn case_of(steps: &[(Value, Value)]) -> Case {
        let steps = steps.iter().cloned();
        Case {
            area: "area".to_owned(),
            name: "name".to_owned(),
            program: Vec::new(),
            saves: BTreeMap::new(),
            steps: steps
                .map(|(step, expected)| Step { step, expected })
                .collect(),
            tolerance: Tolerance::Exact,
            positions: Positions::default(),
            updates: Vec::new(),
        }
    }

    #[test]
    fn a_long_number_is_read_as_the_double_nearest_to_it() {
        let numbers = [
            "134652177032337711395982011889559911",
            "141818424298712893562787997864719411",
        ];
        for number in numbers {
            let read: Value = serde_json::from_str(number).unwrap();
            assert_eq!(read.as_f64(), number.parse().ok(), "{number}");
        }
    }

    fn made() -> (Value, Value) {
        (
            json!({ "op": "createVm" }),
            json!({ "op": "createVm", "ok": true, "diagnostics": [] }),
        )
    }

    fn stood() -> (Value, Value) {
        (
            json!({ "op": "standing" }),
            json!({ "op": "standing", "status": "ready" }),
        )
    }

    fn text(text: &str) -> Value {
        json!({ "kind": "text", "text": text })
    }

    fn beat(parts: &[Value]) -> (Value, Value) {
        let beat = json!({ "parts": parts, "tags": [], "display": [] });
        (
            json!({ "op": "run" }),
            json!({ "op": "run", "stop": { "kind": "beat", "beat": beat } }),
        )
    }

    fn ended(ending: &Value, last: &Value) -> (Value, Value) {
        let stop = json!({ "kind": "ended", "ending": ending, "last": last, "address": null, "tunnelReturn": false });
        (json!({ "op": "run" }), json!({ "op": "run", "stop": stop }))
    }

    fn ran_out() -> (Value, Value) {
        ended(&json!("out"), &Value::Null)
    }

    #[test]
    fn a_story_played_to_its_end_gives_the_text_of_its_beats() {
        let case = case_of(&[
            made(),
            stood(),
            beat(&[text("One "), text("line.\n")]),
            stood(),
            beat(&[text("Two.\n")]),
            ran_out(),
        ]);

        assert_eq!(case.played_text().as_deref(), Some("One line.\nTwo.\n"));
    }

    #[test]
    fn steps_that_stop_before_the_story_ends_give_no_text() {
        let stops_early = case_of(&[made(), beat(&[text("One.\n")])]);
        let runs_nothing = case_of(&[made(), stood()]);

        assert_eq!(stops_early.played_text(), None);
        assert_eq!(runs_nothing.played_text(), None);
    }

    #[test]
    fn a_story_that_did_not_run_out_or_left_a_last_beat_gives_no_text() {
        let last = json!({ "parts": [text("Got")], "tags": [], "display": [] });
        let ends = [
            ended(&json!("error"), &Value::Null),
            ended(&Value::Null, &Value::Null),
            ended(&json!("out"), &last),
        ];

        for end in ends {
            assert_eq!(case_of(&[made(), end]).played_text(), None);
        }
    }

    #[test]
    fn a_part_that_is_no_text_gives_no_text() {
        let parts = [
            json!({ "kind": "raw", "text": "<b>" }),
            json!({ "kind": "tag", "name": "b" }),
        ];

        for part in parts {
            let case = case_of(&[made(), beat(&[text("One."), part]), ran_out()]);
            assert_eq!(case.played_text(), None);
        }
    }

    #[test]
    fn a_step_that_is_no_plain_createvm_standing_or_run_gives_no_text() {
        let started = (
            json!({ "op": "start", "target": { "kind": "beginning" } }),
            json!({ "op": "start", "ok": true }),
        );
        let limited = (json!({ "op": "run", "stepLimit": 1 }), ran_out().1);
        let seeded = (json!({ "op": "createVm", "seed": 1 }), made().1);
        let plays = [
            vec![made(), started, ran_out()],
            vec![made(), limited],
            vec![seeded, ran_out()],
            vec![stood(), made(), ran_out()],
            vec![made(), ran_out(), ran_out()],
        ];

        for steps in plays {
            assert_eq!(case_of(&steps).played_text(), None);
        }
    }
}
