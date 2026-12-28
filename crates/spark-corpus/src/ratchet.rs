//! The ratchet: the lists that name the cases the VM passes, one for each area of the corpus.
//!
//! `ratchet/<area>.txt` names the cases of an area that the VM passes, one name on each line, in order. [`judge`] plays every case of the corpus and holds the lists to what it finds, both ways: a case on a list that fails is a [`Violation`], and so is a case that passes and is on no list. So a list only grows, by the change that makes its new cases pass. An area with no passing case has no list, and every file among the lists is the list of an area.

use core::fmt;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use spark_program::Program;

use crate::case::{Area, areas, program};
use crate::error::CorpusError;
use crate::play::{Failure, play};

/// What the name of a list ends with, after its area's name.
const LIST_SUFFIX: &str = ".txt";

/// A way the ratchet lists and the corpus disagree.
#[derive(Clone, Debug, PartialEq)]
pub enum Violation {
    /// A case on its area's list does not pass.
    ListedFails {
        /// The case, as `<area>/<name>`.
        case: String,
        /// Why it does not pass.
        failure: Failure,
    },
    /// A case passes and its area's list does not name it.
    UnlistedPasses {
        /// The case, as `<area>/<name>`.
        case: String,
    },
    /// A list names a case that its area does not hold.
    UnknownCase {
        /// The case, as `<area>/<name>`.
        case: String,
    },
    /// A list names a case at or before the name on the line before it, and a list's names ascend.
    OutOfOrder {
        /// The case, as `<area>/<name>`.
        case: String,
    },
    /// A list names no case, and an area with no passing case has no list.
    EmptyList {
        /// The area the list is for.
        area: String,
    },
    /// A file among the lists is the list of no area of the corpus.
    UnknownArea {
        /// The file's name.
        file: String,
    },
}

impl fmt::Display for Violation {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ListedFails { case, failure } => {
                write!(f, "{case} is on its ratchet list and fails: {failure}.")
            }
            Self::UnlistedPasses { case } => write!(
                f,
                "{case} passes and is on no ratchet list: add it to its area's list."
            ),
            Self::UnknownCase { case } => write!(
                f,
                "{case} is on a ratchet list, and its area holds no such case."
            ),
            Self::OutOfOrder { case } => write!(
                f,
                "{case} is listed at or before the name on the line before it, and a list's names ascend."
            ),
            Self::EmptyList { area } => write!(
                f,
                "The ratchet list of {area} names no case, and an area with no passing case has no list: remove the file."
            ),
            Self::UnknownArea { file } => write!(
                f,
                "The file {file} among the ratchet lists is the list of no area of the corpus."
            ),
        }
    }
}

/// The folder that holds the ratchet lists.
fn lists() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("ratchet")
}

/// The names on the list of `area`, in the order the list holds them, or `None` when the area has no list.
///
/// # Errors
///
/// [`CorpusError::Read`] when the list is there and cannot be read.
pub fn listed(area: &str) -> Result<Option<Vec<String>>, CorpusError> {
    let path = lists().join(format!("{area}{LIST_SUFFIX}"));
    match fs::read_to_string(&path) {
        Ok(list) => Ok(Some(list.lines().map(str::to_owned).collect())),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(CorpusError::Read { path, error }),
    }
}

/// Holds the list of one area to the outcome of each of its cases. `list` is the names the list holds, or `None` for an area with no list.
#[must_use]
pub fn violations(
    area: &str,
    list: Option<&[String]>,
    outcomes: &[(String, Result<(), Failure>)],
) -> Vec<Violation> {
    let case = |name: &str| format!("{area}/{name}");
    let listed = list.unwrap_or_default();
    let mut violations = Vec::new();
    if list.is_some_and(<[String]>::is_empty) {
        violations.push(Violation::EmptyList {
            area: area.to_owned(),
        });
    }
    for (before, name) in listed.iter().zip(listed.iter().skip(1)) {
        if name <= before {
            violations.push(Violation::OutOfOrder { case: case(name) });
        }
    }
    for name in listed {
        if !outcomes.iter().any(|(played, _)| played == name) {
            violations.push(Violation::UnknownCase { case: case(name) });
        }
    }
    for (name, outcome) in outcomes {
        match (outcome, listed.contains(name)) {
            (Err(failure), true) => violations.push(Violation::ListedFails {
                case: case(name),
                failure: failure.clone(),
            }),
            (Ok(()), false) => violations.push(Violation::UnlistedPasses { case: case(name) }),
            (Ok(()), true) | (Err(_), false) => {}
        }
    }
    violations
}

/// Holds the names of the files among the lists to the corpus's areas: each is `<area>.txt` for an area the corpus holds.
fn misnamed(files: &[String], areas: &[String]) -> Vec<Violation> {
    let is_a_list = |file: &String| {
        let area = file.strip_suffix(LIST_SUFFIX);
        area.is_some_and(|area| areas.iter().any(|known| known == area))
    };
    let strays = files.iter().filter(|file| !is_a_list(file));
    strays
        .map(|file| Violation::UnknownArea { file: file.clone() })
        .collect()
}

/// Plays every case of the corpus and holds every ratchet list to the outcomes.
///
/// # Errors
///
/// A [`CorpusError`] when a file of the corpus, of its build folder or of the lists cannot be read.
pub fn judge() -> Result<Vec<Violation>, CorpusError> {
    let areas = areas()?;
    let mut found = Vec::new();
    for name in &areas {
        let area = Area::read(name)?;
        let mut outcomes = Vec::new();
        for case in area.case_names() {
            outcomes.push((case.to_owned(), outcome(&area, case)?));
        }
        found.extend(violations(name, listed(name)?.as_deref(), &outcomes));
    }
    let folder = lists();
    let read = |error| CorpusError::Read {
        path: folder.clone(),
        error,
    };
    let mut files = Vec::new();
    for entry in fs::read_dir(&folder).map_err(read)? {
        files.push(
            entry
                .map_err(read)?
                .file_name()
                .to_string_lossy()
                .into_owned(),
        );
    }
    files.sort();
    found.extend(misnamed(&files, &areas));
    Ok(found)
}

/// Whether the case `name` of `area` passes. The case's steps and positions are read only once the reader has accepted its program, which a case that fails there has no use for.
fn outcome(area: &Area, name: &str) -> Result<Result<(), Failure>, CorpusError> {
    match Program::from_bytes(&program(area.name(), name)?) {
        Ok(_) => Ok(play(&area.case(name)?)),
        Err(error) => Ok(Err(Failure::Refused {
            reason: error.to_string(),
        })),
    }
}

#[cfg(test)]
mod tests {
    use super::{Violation, misnamed, violations};
    use crate::play::Failure;

    fn fails() -> Failure {
        Failure::Refused {
            reason: "an instruction the reader does not know yet".to_owned(),
        }
    }

    fn names(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| (*name).to_owned()).collect()
    }

    #[test]
    fn a_list_that_names_exactly_the_cases_that_pass_holds() {
        let outcomes = [
            ("plays".to_owned(), Ok(())),
            ("waits".to_owned(), Err(fails())),
        ];

        assert_eq!(violations("smoke", Some(&names(&["plays"])), &outcomes), []);
    }

    #[test]
    fn a_listed_case_that_fails_breaks_the_ratchet() {
        let outcomes = [("plays".to_owned(), Err(fails()))];

        assert_eq!(
            violations("smoke", Some(&names(&["plays"])), &outcomes),
            [Violation::ListedFails {
                case: "smoke/plays".to_owned(),
                failure: fails()
            }]
        );
    }

    #[test]
    fn a_case_that_passes_off_the_list_breaks_the_ratchet() {
        let outcomes = [("plays".to_owned(), Ok(()))];

        assert_eq!(
            violations("smoke", None, &outcomes),
            [Violation::UnlistedPasses {
                case: "smoke/plays".to_owned()
            }]
        );
    }

    #[test]
    fn a_list_names_only_cases_of_its_area_each_once_and_in_order() {
        let outcomes = [("a".to_owned(), Ok(())), ("b".to_owned(), Ok(()))];

        assert_eq!(
            violations("smoke", Some(&names(&["b", "a", "a", "gone"])), &outcomes),
            [
                Violation::OutOfOrder {
                    case: "smoke/a".to_owned()
                },
                Violation::OutOfOrder {
                    case: "smoke/a".to_owned()
                },
                Violation::UnknownCase {
                    case: "smoke/gone".to_owned()
                },
            ]
        );
    }

    #[test]
    fn an_area_with_no_passing_case_has_no_list_and_not_an_empty_one() {
        let outcomes = [("waits".to_owned(), Err(fails()))];

        assert_eq!(violations("smoke", None, &outcomes), []);
        assert_eq!(
            violations("smoke", Some(&[]), &outcomes),
            [Violation::EmptyList {
                area: "smoke".to_owned()
            }]
        );
    }

    #[test]
    fn every_file_among_the_lists_is_the_list_of_an_area() {
        let files = names(&["glue.txt", "notes.md", "smoke.txt", "smoked.txt", "smoke"]);

        assert_eq!(
            misnamed(&files, &names(&["glue", "smoke"])),
            [
                Violation::UnknownArea {
                    file: "notes.md".to_owned()
                },
                Violation::UnknownArea {
                    file: "smoked.txt".to_owned()
                },
                Violation::UnknownArea {
                    file: "smoke".to_owned()
                },
            ]
        );
    }
}
