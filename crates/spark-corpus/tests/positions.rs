//! The saved forms of single places over the whole corpus: every instruction and every statement of every program is found again by its own.
//!
//! The form of a statement lists the ones around it, so the statements of a program take as long as their number squared. Of a program with more than [`MOST`] of them, a handful of the corpus, the test takes that many, spread over it. With `SPARK_POSITIONS=all` in its environment it takes every one.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;

use spark_corpus::{Area, CorpusHost, areas, program, updates};
use spark_program::{Address, Program};
use spark_vm::{Vm, VmOptions};

/// A VM of the program `packed`, or `None` where the VM does not run it.
fn vm_of(packed: &[u8]) -> Option<Vm<CorpusHost>> {
    let program = Arc::new(Program::from_bytes(packed).unwrap());
    let library = Arc::new(spark_stdlib::library());
    let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
    made.ok().map(|(vm, _)| vm)
}

/// How many statements of one program are held to their forms.
const MOST: usize = 300;

/// Every instruction of each statement of the program of `vm`.
fn statements(vm: &Vm<CorpusHost>) -> Vec<Vec<Address>> {
    let statements = vm.program().chunks().map(|chunk| {
        let instructions = u32::try_from(chunk.code().len()).unwrap();
        (0..instructions).map(|at| chunk.address(at)).collect()
    });
    statements.collect()
}

/// Holds each instruction and each statement of the program of `vm` to its saved forms.
fn round_trips(vm: &Vm<CorpusHost>, case: &str) {
    let statements = statements(vm);
    let takes_all = std::env::var("SPARK_POSITIONS").is_ok_and(|taken| taken == "all");
    let every = if takes_all {
        1
    } else {
        statements.len() / MOST + 1
    };
    for (place, instructions) in statements.iter().enumerate() {
        assert_eq!(vm.placed_instructions(instructions), *instructions);
        for address in instructions {
            let saved = vm.saved_instruction(*address).unwrap();
            let placed = vm.place_saved_instruction(&saved);
            assert_eq!(placed, Some(*address), "{case}: {saved}");
        }
        if place % every == 0
            && let (Some(first), Some(last)) = (instructions.first(), instructions.last())
        {
            let saved = vm.saved_statement(*last).unwrap();
            let placed = vm.place_saved_statement(&saved);
            assert_eq!(placed, Some(*first), "{case}: {saved}");
            let past = Address::new(first.chunk(), last.offset() + 2);
            assert_eq!(vm.saved_instruction(past), None);
            let within = Address::new(first.chunk(), last.offset() + 1);
            assert_eq!(vm.placed_instructions(&[past, within]), []);
        }
    }
}

#[test]
fn every_instruction_and_every_statement_of_the_corpus_is_found_again_by_its_saved_form() {
    let mut held = 0;
    for area in areas().unwrap() {
        let area = Area::read(&area).unwrap();
        for name in area.case_names() {
            let case = format!("{}/{name}", area.name());
            let Some(mut vm) = vm_of(&program(area.name(), name).unwrap()) else {
                continue;
            };
            held += 1;
            round_trips(&vm, &case);
            for update in updates(area.name(), name).unwrap() {
                if vm.set_program(&update.update).is_ok() {
                    round_trips(&vm, &case);
                }
            }
        }
    }
    assert!(held > 8000, "only {held} programs were held to it");
}

#[test]
fn an_instruction_is_placed_only_where_it_was_and_its_statement_wherever_it_went() {
    let (area, case) = (
        "program-updates",
        "lets-a-save-written-before-it-load-after-it-placed-exactly",
    );
    let mut vm = vm_of(&program(area, case).unwrap()).unwrap();
    let scene = vm.standing().at.unwrap();
    let (body, _) = vm.program().holder(scene.chunk()).unwrap();
    let lines = body.chunks().iter();
    let starts: Vec<Address> = lines.map(|chunk| chunk.address(0)).collect();
    let prints = |vm: &Vm<CorpusHost>, address: Address| {
        let chunk = vm.program().chunk(address.chunk()).unwrap();
        chunk.fingerprint()
    };
    let saved: Vec<_> = starts
        .iter()
        .map(|start| {
            let statement = vm.saved_statement(*start).unwrap();
            let instruction = vm.saved_instruction(*start).unwrap();
            (prints(&vm, *start), instruction, statement)
        })
        .collect();

    let update = &updates(area, case).unwrap()[0].update;
    vm.set_program(update).unwrap();

    let mut moved = 0;
    for (print, instruction, statement) in &saved {
        let placed = vm.place_saved_statement(statement).unwrap();
        assert_eq!(prints(&vm, placed), *print);
        match vm.place_saved_instruction(instruction) {
            Some(address) => assert_eq!(address, placed),
            None => moved += 1,
        }
    }
    assert!(
        (1..saved.len()).contains(&moved),
        "{moved} statements moved"
    );
}

#[test]
fn a_text_that_is_no_saved_form_and_a_place_that_is_none_are_nothing() {
    let (area, case) = (
        "smoke",
        "scenes-without-explicit-done-auto-terminate-cleanly",
    );
    let vm = vm_of(&program(area, case).unwrap()).unwrap();
    let address = vm.standing().at.unwrap();
    let forms = [
        vm.saved_instruction(address).unwrap(),
        vm.saved_statement(address).unwrap(),
    ];
    let broken = [
        "",
        "{}",
        "[]",
        "7",
        r#"{"l":[],"p":"","o":0,"f":"start"}"#,
        r#"{"l":[[-1,0]],"p":"00","o":0,"f":"start"}"#,
        r#"{"st":{"levels":[]},"listings":[],"parts":[]}"#,
        r#"{"st":{"levels":[{"s":0,"at":0,"flow":"start"}]},"listings":[],"parts":[]}"#,
    ];
    for text in broken {
        assert_eq!(vm.place_saved_instruction(text), None, "{text}");
        assert_eq!(vm.place_saved_statement(text), None, "{text}");
    }
    assert_eq!(vm.place_saved_instruction(&forms[1]), None);
    assert_eq!(vm.place_saved_statement(&forms[0]), None);
    for form in forms {
        for cut in (0..form.len()).filter_map(|end| form.get(..end)) {
            assert_eq!(vm.place_saved_instruction(cut), None);
            assert_eq!(vm.place_saved_statement(cut), None);
        }
    }
    let nowhere = Address::from_number(1 << 52).unwrap();
    assert_eq!(vm.saved_instruction(nowhere), None);
    assert_eq!(vm.saved_statement(nowhere), None);
}
