//! The library held to the data file the compiler reads.
//!
//! `packages/sparkdown/language/sparkdown.stdlib.json` lists the functions and the constants of the standard library, and the compiler writes a call of a name because it is there. So a library that is written holds each name the file lists for it and no other. A library of a namespace is written when it is in [`WRITTEN`], and one that is not there yet holds nothing.

#![cfg(test)]

extern crate alloc;

use alloc::collections::BTreeSet;

use serde_json::Value;

/// The data file.
const DATA: &str = include_str!("../../../packages/sparkdown/language/sparkdown.stdlib.json");

/// The namespaces whose libraries are written.
const WRITTEN: [&str; 13] = [
    "bit32",
    "buffer",
    "coroutine",
    "count",
    "debug",
    "math",
    "os",
    "plural",
    "string",
    "table",
    "task",
    "utf8",
    "vector",
];

/// The names with no dot that the library does not hold yet: the builtins that make and walk definitions.
const WAITING: [&str; 8] = [
    "__amend",
    "__def",
    "__definition",
    "__defs",
    "__new",
    "iinstances",
    "instances",
    "props",
];

/// The functions that a function of the library hands out and no program calls by name, which the data file does not list.
const HANDED_OUT: [&str; 5] = [
    "__codes_step",
    "__gmatch_step",
    "__ipairs_step",
    "__loop_step",
    "__pairs_step",
];

/// What the name of a built-in method begins with in the library, before the name the data file lists it under.
const METHOD: &str = "__method_";

/// The built-in methods that the library does not hold yet: those of tables, and those of strings that no function of `string` answers.
const WAITING_METHODS: [&str; 20] = [
    "at",
    "clone",
    "concat",
    "difference",
    "every",
    "intersection",
    "ipairs",
    "keys",
    "max",
    "min",
    "padend",
    "padstart",
    "pairs",
    "random",
    "remove",
    "some",
    "sort",
    "sortby",
    "union",
    "values",
];

type Names = BTreeSet<String>;

/// The names of `names` that a written library holds: those with no dot, except the built-in methods, and those of a written namespace.
fn written<'name>(names: impl IntoIterator<Item = &'name str>) -> Names {
    let names = names.into_iter().filter(|name| match name.split_once('.') {
        Some((namespace, _)) => WRITTEN.contains(&namespace),
        None => !name.starts_with(METHOD),
    });
    names.map(str::to_owned).collect()
}

fn listed_functions() -> Vec<String> {
    let data: Value = serde_json::from_str(DATA).unwrap();
    data["functions"]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect()
}

/// The names that the data file lists as constants, or as built-in methods, under `key`.
fn listed_names(key: &str) -> Vec<String> {
    let data: Value = serde_json::from_str(DATA).unwrap();
    let names = data[key].as_array().unwrap().iter();
    names
        .map(|name| name.as_str().unwrap().to_owned())
        .collect()
}

fn names(names: &[&str]) -> Names {
    names.iter().copied().map(str::to_owned).collect()
}

/// What `listed` and `held` do not share, each name with the side that lacks it.
fn disagreements(listed: &Names, held: &Names) -> Vec<String> {
    let missing = listed.difference(held);
    let missing = missing.map(|name| format!("the library lacks {name}"));
    let unlisted = held.difference(listed);
    let unlisted = unlisted.map(|name| format!("the data file lacks {name}"));
    missing.chain(unlisted).collect()
}

#[test]
fn a_written_library_holds_the_functions_the_data_file_lists_and_no_other() {
    let library = spark_stdlib::library();
    let listed = listed_functions();
    let listed = written(listed.iter().map(String::as_str));
    let functions = library.functions();
    let held = written(functions.filter(|name| !name.starts_with(METHOD)));

    let waiting = names(&WAITING);
    assert!(waiting.is_subset(&listed) && waiting.is_disjoint(&held));
    let handed_out = names(&HANDED_OUT);
    assert!(handed_out.is_subset(&held));

    let expected = &listed - &waiting;
    let called = &held - &handed_out;
    assert_eq!(disagreements(&expected, &called), Vec::<String>::new());
}

#[test]
fn a_built_in_method_the_library_holds_is_one_the_data_file_lists() {
    let data: Value = serde_json::from_str(DATA).unwrap();
    let listed = data["methods"].as_array().unwrap().iter();
    let listed: Names = listed
        .map(|name| name.as_str().unwrap().to_owned())
        .collect();
    let library = spark_stdlib::library();
    let methods = library.functions();
    let methods = methods.filter_map(|name| name.strip_prefix(METHOD));
    let held: Names = methods.map(str::to_owned).collect();

    assert!(held.contains("insert"));
    assert_eq!(&held - &listed, Names::new());
}

#[test]
fn a_library_that_is_not_written_holds_nothing() {
    let library = spark_stdlib::library();
    let constants = library.constants().map(|(name, _)| name);
    let all: Names = library
        .functions()
        .filter(|name| !name.starts_with(METHOD))
        .chain(constants)
        .map(str::to_owned)
        .collect();

    assert_eq!(
        &all - &written(all.iter().map(String::as_str)),
        Names::new()
    );
}

#[test]
fn a_written_library_holds_the_constants_the_data_file_lists_and_no_other() {
    let library = spark_stdlib::library();
    let listed = listed_names("constants");
    let listed = written(listed.iter().map(String::as_str));
    let held = written(library.constants().map(|(name, _)| name));

    assert_eq!(disagreements(&listed, &held), Vec::<String>::new());
}

#[test]
fn a_built_in_method_that_a_written_library_answers_is_held_under_the_name_the_data_file_lists() {
    let library = spark_stdlib::library();
    let listed: Names = listed_names("methods").into_iter().collect();
    let held = library.functions();
    let held = held.filter_map(|name| name.strip_prefix(METHOD).map(str::to_owned));

    let waiting = names(&WAITING_METHODS);
    assert!(waiting.is_subset(&listed));
    assert_eq!(
        disagreements(&(&listed - &waiting), &held.collect()),
        Vec::<String>::new()
    );
}

#[test]
fn a_function_on_one_side_alone_is_a_disagreement() {
    let both = names(&["math.abs", "print"]);

    assert_eq!(disagreements(&both, &both), Vec::<String>::new());
    assert_eq!(
        disagreements(&names(&["math.abs", "math.new", "print"]), &both),
        ["the library lacks math.new"]
    );
    assert_eq!(
        disagreements(&both, &names(&["math.abs", "print", "say"])),
        ["the data file lacks say"]
    );
}
