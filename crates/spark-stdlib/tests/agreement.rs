//! The library held to the data file the compiler reads.
//!
//! `packages/sparkdown/language/sparkdown.stdlib.json` lists the functions, the constants and the built-in methods of the standard library, and the compiler writes a call of a name because it is there. So the library holds each name the file lists and no other, beside the few that its own functions hand out.

#![cfg(test)]

extern crate alloc;

use alloc::collections::BTreeSet;

use serde_json::Value;

/// The data file.
const DATA: &str = include_str!("../../../packages/sparkdown/language/sparkdown.stdlib.json");

/// The functions that a function of the library hands out and no program calls by name, which the data file does not list.
const HANDED_OUT: [&str; 7] = [
    "__codes_step",
    "__gmatch_step",
    "__iinstances_step",
    "__instances_step",
    "__ipairs_step",
    "__loop_step",
    "__pairs_step",
];

/// What the name of a built-in method begins with in the library, before the name the data file lists it under.
const METHOD: &str = "__method_";

type Names = BTreeSet<String>;

fn names<'name>(names: impl IntoIterator<Item = &'name str>) -> Names {
    names.into_iter().map(str::to_owned).collect()
}

/// The keys of the map that the data file holds under `key`.
fn listed_keys(key: &str) -> Vec<String> {
    let data: Value = serde_json::from_str(DATA).unwrap();
    data[key].as_object().unwrap().keys().cloned().collect()
}

/// The names that the data file lists under `key`.
fn listed_names(key: &str) -> Names {
    let data: Value = serde_json::from_str(DATA).unwrap();
    let listed = data[key].as_array().unwrap().iter();
    names(listed.map(|name| name.as_str().unwrap()))
}

/// The functions that the data file lists as other names of an instruction, each under the namespace that a script calls it by.
fn listed_aliases() -> Names {
    let data: Value = serde_json::from_str(DATA).unwrap();
    let namespaces = data["inkAliases"].as_object().unwrap().iter();
    let aliases = namespaces.flat_map(|(namespace, aliases)| {
        let aliases = aliases.as_object().unwrap().keys();
        aliases.map(move |name| format!("{namespace}.{name}"))
    });
    aliases.collect()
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
fn the_library_holds_the_functions_the_data_file_lists_and_no_other() {
    let library = spark_stdlib::library();
    let functions = library.functions();
    let held = names(functions.filter(|name| !name.starts_with(METHOD)));
    let handed_out = names(HANDED_OUT);
    assert!(handed_out.is_subset(&held));

    let mut listed: Names = listed_keys("functions").into_iter().collect();
    listed.extend(listed_aliases());
    assert_eq!(
        disagreements(&listed, &(&held - &handed_out)),
        Vec::<String>::new()
    );
}

#[test]
fn the_library_holds_the_constants_the_data_file_lists_and_no_other() {
    let library = spark_stdlib::library();
    let held = names(library.constants().map(|(name, _)| name));

    assert_eq!(
        disagreements(&listed_names("constants"), &held),
        Vec::<String>::new()
    );
}

#[test]
fn the_library_holds_the_built_in_methods_the_data_file_lists_and_no_other() {
    let library = spark_stdlib::library();
    let functions = library.functions();
    let held = names(functions.filter_map(|name| name.strip_prefix(METHOD)));

    assert_eq!(
        disagreements(&listed_names("methods"), &held),
        Vec::<String>::new()
    );
}

#[test]
fn a_function_on_one_side_alone_is_a_disagreement() {
    let both = names(["math.abs", "print"]);

    assert_eq!(disagreements(&both, &both), Vec::<String>::new());
    assert_eq!(
        disagreements(&names(["math.abs", "math.new", "print"]), &both),
        ["the library lacks math.new"]
    );
    assert_eq!(
        disagreements(&both, &names(["math.abs", "print", "say"])),
        ["the data file lacks say"]
    );
}
