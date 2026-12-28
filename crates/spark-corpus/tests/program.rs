//! The program reader over every program and every update of the corpus: each is read, an update gives the program a fresh pack gives, and an address is found where the compiler placed it.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;
use std::thread;

use spark_corpus::{Area, PackedUpdate, areas, program, updates};
use spark_program::{Instruction, Program};

/// How many addresses of a chunk are placed: every one of a chunk that has no more, and as many spread over a longer one.
const PLACED: usize = 500;

/// What a project file's uri begins with.
const PROJECT: &str = "inmemory:///";

/// What the uri of a `run` statement's wrapper holds, whose lines are those of the wrapper and not of the file.
const RUN: &str = "?run=";

/// Every case of the corpus, as its area and its name.
fn cases() -> Vec<(String, String)> {
    let areas = areas().unwrap().into_iter();
    areas
        .flat_map(|area| {
            let names: Vec<_> = Area::read(&area)
                .unwrap()
                .case_names()
                .map(str::to_owned)
                .collect();
            names.into_iter().map(move |name| (area.clone(), name))
        })
        .collect()
}

#[test]
fn every_program_of_the_corpus_is_read_and_some_instruction_of_it_is_an_operator() {
    let mut refused = Vec::new();
    let mut operators = 0;
    for (area, name) in cases() {
        match Program::from_bytes(&program(&area, &name).unwrap()) {
            Ok(program) => {
                let code = program.chunks().flat_map(|chunk| chunk.code());
                operators += code
                    .filter(|instruction| matches!(instruction, Instruction::Intrinsic(_)))
                    .count();
            }
            Err(error) => refused.push(format!("{area}/{name}: {error}")),
        }
    }

    assert!(
        refused.is_empty(),
        "The reader refuses {} programs the compiler wrote:\n{}",
        refused.len(),
        refused.join("\n")
    );
    assert!(operators > 0);
}

#[test]
fn every_update_of_the_corpus_gives_the_program_a_fresh_pack_gives_and_shares_its_other_chunks() {
    let mut applied = 0;
    for (area, name) in cases() {
        let updates = updates(&area, &name).unwrap();
        if updates.is_empty() {
            continue;
        }
        let mut held = Program::from_bytes(&program(&area, &name).unwrap()).unwrap();
        for PackedUpdate {
            step,
            update,
            program,
        } in updates
        {
            let at = format!("{area}/{name}, step {step}");
            let next = held
                .with_update(&update)
                .unwrap_or_else(|error| panic!("{at}: {error}"));
            let fresh = Program::from_bytes(&program).unwrap();
            assert!(next == fresh, "{at} makes another program than its pack");
            if next.generation() == held.generation() {
                for chunk in next.chunks() {
                    let kept = held.chunk(chunk.id()).filter(|kept| **kept == *chunk);
                    assert!(
                        kept.is_none_or(|kept| Arc::ptr_eq(kept, chunk)),
                        "{at} decodes chunk {} again",
                        chunk.id()
                    );
                }
            }
            held = next;
            applied += 1;
        }
    }

    assert!(applied > 0, "the corpus holds no update");
}

/// The addresses of the case `name` of `cases` that the reader finds elsewhere than the case's positions place them.
fn misplaced(cases: &Area, name: &str) -> Vec<String> {
    let case = cases.case(name).unwrap();
    let program = Program::from_bytes(&case.program).unwrap();
    let mut misplaced = Vec::new();
    for chunk in program.chunks() {
        let end = u32::try_from(chunk.code().len()).unwrap();
        let every = (chunk.code().len() / PLACED).saturating_add(1);
        for index in (0..=end).step_by(every) {
            let address = chunk.address(index);
            let location = program.location_of(address).unwrap();
            let script = str::from_utf8(location.script).unwrap();
            if script.contains(RUN) {
                continue;
            }
            let file = script.strip_prefix(PROJECT).unwrap();
            let line = location.start_line + 1;
            let column = location.start_column + 1;
            let found = format!("{file}:{line}:{column}");
            let placed = case.position(address);
            if placed != Some(&found) {
                misplaced.push(format!("{}/{name}: {found}, not {placed:?}", cases.name()));
            }
        }
    }
    misplaced
}

#[test]
fn an_address_is_found_where_the_compiler_placed_it() {
    let areas = areas().unwrap();
    let areas = &areas;
    let threads = thread::available_parallelism().map_or(1, usize::from);
    let misplaced: Vec<String> = thread::scope(|scope| {
        let shares: Vec<_> = (0..threads)
            .map(|first| {
                scope.spawn(move || {
                    let mut found = Vec::new();
                    for area in areas.iter().skip(first).step_by(threads) {
                        let cases = Area::read(area).unwrap();
                        for name in cases.case_names() {
                            found.extend(misplaced(&cases, name));
                        }
                    }
                    found
                })
            })
            .collect();
        shares
            .into_iter()
            .flat_map(|share| share.join().unwrap())
            .collect()
    });

    assert!(
        misplaced.is_empty(),
        "{} addresses are misplaced:\n{}",
        misplaced.len(),
        misplaced.join("\n")
    );
}
