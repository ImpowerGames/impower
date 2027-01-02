//! Loading over texts that no VM wrote: the stored saves of the corpus and saves written of its stories, cut short, with a bit changed or with a part changed for another, and texts that `proptest` makes up in the shape of a save, of its values and of its places. Saves are loaded into programs of other stories as well. Each is refused with an error, which leaves the story as it stood, or it is loaded and the story plays on within limits, and none makes the VM panic.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;
use core::panic::AssertUnwindSafe;
use std::panic::{catch_unwind, resume_unwind};

use proptest::collection::vec;
use proptest::prelude::{Just, ProptestConfig, Strategy, any, prop_oneof, proptest};
use serde_json::{Map, Value, json};

use spark_corpus::{Area, CorpusHost, areas, program};
use spark_program::Program;
use spark_vm::{
    Literal, RunOptions, Save, SaveHistory, SaveReadError, SaveValue, SaveValues, SnapshotKind,
    StartTarget, Status, Vm, VmOptions,
};

/// How many places each text is cut at, how many of its bits are changed, and how many of its parts.
const SAMPLES: usize = 24;

/// How many instructions each run of a loaded story may execute.
const STEPS: u64 = 200;

/// A text and the packed program it is a save of.
struct Saved {
    case: String,
    program: Vec<u8>,
    text: String,
}

/// Some saves of every kind: the stored ones of the corpus, and one of every fiftieth of its stories.
fn saves() -> Vec<Saved> {
    let mut saves = Vec::new();
    for area in areas().unwrap() {
        let area = Area::read(&area).unwrap();
        for (place, name) in area.case_names().enumerate() {
            let case = format!("{}/{name}", area.name());
            let written = area.case(name).unwrap().saves;
            let is_played = place % 50 == 7;
            if !is_played && written.is_empty() {
                continue;
            }
            let packed = program(area.name(), name).unwrap();
            saves.extend(written.into_values().map(|text| Saved {
                case: case.clone(),
                program: packed.clone(),
                text,
            }));
            if let Some(mut vm) = vm(&packed).filter(|_| is_played) {
                for _ in 0..3 {
                    play(&mut vm);
                }
                let snapshot = vm.capture_beat(SnapshotKind::Delta);
                let text = vm.to_save_at(snapshot, "", SaveHistory::History);
                saves.push(Saved {
                    case,
                    program: packed,
                    text: text.unwrap(),
                });
            }
        }
    }
    saves
}

/// A VM of the program `packed`, or `None` for one that the VM does not run.
fn vm(packed: &[u8]) -> Option<Vm<CorpusHost>> {
    let program = Arc::new(Program::from_bytes(packed).unwrap());
    let library = Arc::new(spark_stdlib::library());
    let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
    made.ok().map(|(vm, _)| vm)
}

/// Runs the story, once a choice was taken where it shows a menu.
fn play(vm: &mut Vm<CorpusHost>) {
    if vm.standing().status == Status::Choosing {
        vm.choose(0).unwrap();
    }
    let mut options = RunOptions::default();
    options.steps = Some(STEPS);
    options.callback_steps = Some(STEPS);
    vm.run(&options);
}

/// Loads the values of `save` into a sibling of `vm`. Where they are loaded they are listed and each is written back, and the story plays from its beginning, and where they are refused the sibling has to stand as it stood.
fn load_values(vm: &Vm<CorpusHost>, save: &Save) {
    let (mut vm, _) = vm.sibling(CorpusHost::new(), VmOptions::default());
    let (standing, values) = (vm.standing(), vm.save_values());
    if vm.load_save_values(save).is_err() {
        assert_eq!((vm.standing(), vm.save_values()), (standing, values));
        return;
    }
    assert_eq!(vm.standing().status, Status::Stopped);
    let SaveValues { values, frames, .. } = vm.save_values();
    vm.apply_save_values(&values);
    let locals = (0..).zip(&frames).flat_map(|(place, frame)| {
        let locals = frame.scopes.iter().flatten();
        locals.map(move |local| SaveValue {
            key: format!("local:{place}:{}", local.name),
            value: Literal::Bool(true),
        })
    });
    let locals: Vec<SaveValue> = locals.collect();
    vm.apply_save_values(&locals);
    vm.start(&StartTarget::Beginning, None).unwrap();
    play(&mut vm);
}

/// Loads `text` into `vm`. Where it is loaded the story plays on and is saved again, and where it is refused the story has to stand as it stood. The answer is whether it was loaded.
fn load(vm: &mut Vm<CorpusHost>, text: &str) -> bool {
    let Ok(save) = Save::parse(text) else {
        return false;
    };
    let (standing, stack, history) = (vm.standing(), vm.stack(), vm.history());
    load_values(vm, &save);
    let checked = vm.check_save(&save);
    let loaded = vm.load_save(&save);
    assert_eq!(checked.err(), loaded.as_ref().err().cloned());
    if loaded.is_err() {
        assert_eq!((vm.standing(), vm.stack()), (standing, stack));
        assert_eq!(vm.history(), history);
        return false;
    }
    for _ in 0..3 {
        play(vm);
    }
    if vm.standing().status != Status::Paused {
        let again = vm.to_save("").unwrap();
        Save::parse(&again).unwrap();
    }
    true
}

/// [`load`], which says of which text a panic came.
fn load_of(vm: &mut Vm<CorpusHost>, case: &str, text: &str) -> bool {
    let loaded = catch_unwind(AssertUnwindSafe(|| load(vm, text)));
    loaded.unwrap_or_else(|panicked| {
        eprintln!("{case}: {text}");
        resume_unwind(panicked)
    })
}

/// How many values `value` holds, itself included.
fn count(value: &Value) -> usize {
    1 + match value {
        Value::Array(items) => items.iter().map(count).sum::<usize>(),
        Value::Object(members) => members.values().map(count).sum(),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => 0,
    }
}

/// The value at the place `at` of `value` and what it holds, counted in order.
fn at_mut<'value>(value: &'value mut Value, at: &mut usize) -> Option<&'value mut Value> {
    if *at == 0 {
        return Some(value);
    }
    *at -= 1;
    match value {
        Value::Array(items) => items.iter_mut().find_map(|item| at_mut(item, at)),
        Value::Object(members) => members.values_mut().find_map(|member| at_mut(member, at)),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => None,
    }
}

/// The form of the scene `start` as a save writes a value that names it.
const START: &str = r#"{"n":"start"}"#;

/// Values that a part of a save is changed for.
fn odd_values() -> Vec<Value> {
    Vec::from([
        json!(null),
        json!(true),
        json!(-1),
        json!(0),
        json!(1),
        json!(1e300),
        json!(67_108_864),
        json!(4_294_967_296_u64),
        json!("^x"),
        json!("nil"),
        json!("void"),
        json!("nanf"),
        json!("str"),
        json!("start"),
        json!([]),
        json!({}),
        json!({ "objref": 1 }),
        json!({ "objid": 1, "obj": { "1": { "objref": 1 } }, "mt": { "objref": 1 } }),
        json!({ "^var": "x", "ci": 1, "cell": 1 }),
        json!({ "^var": "x", "ci": 0 }),
        json!({ "tuple": [{ "tuple": [] }] }),
        json!({ "^symsave": START }),
        json!({ "stdfn": "print" }),
    ])
}

/// Texts that `saved` is cut short to, has one bit changed in, or has one part changed for another or taken out of, a number of each.
fn changed(saved: &Saved) -> Vec<String> {
    let bytes = saved.text.as_bytes();
    let mut texts = Vec::new();
    for sample in 0..SAMPLES {
        let place = sample * bytes.len() / SAMPLES;
        texts.extend(core::str::from_utf8(&bytes[..place]).map(str::to_owned));
        let mut flipped = bytes.to_vec();
        flipped[place] ^= 1 << (sample % 7);
        texts.extend(String::from_utf8(flipped));
    }
    let Ok(whole) = serde_json::from_str::<Value>(&saved.text) else {
        return texts;
    };
    let odd = odd_values();
    let values = count(&whole);
    for sample in 0..SAMPLES {
        let mut other = whole.clone();
        let mut at = (sample * 7919 + 1) % values;
        if let Some(part) = at_mut(&mut other, &mut at) {
            *part = odd[sample % odd.len()].clone();
            texts.push(other.to_string());
        }
        let mut without = whole.clone();
        let mut at = (sample * 6133) % values;
        if let Some(Value::Object(members)) = at_mut(&mut without, &mut at)
            && let Some(name) = members.keys().nth(sample % members.len().max(1)).cloned()
        {
            members.remove(&name);
            texts.push(without.to_string());
        }
    }
    texts
}

#[test]
fn a_damaged_save_is_refused_or_loaded_and_never_makes_the_vm_panic() {
    let saves = saves();
    assert!(saves.len() > 150, "only {} saves", saves.len());
    let (mut loaded, mut refused) = (0, 0);
    for saved in &saves {
        let Some(mut vm) = vm(&saved.program) else {
            continue;
        };
        for text in changed(saved) {
            if load_of(&mut vm, &saved.case, &text) {
                loaded += 1;
            } else {
                refused += 1;
            }
        }
    }
    let counted = format!("{loaded} loaded, {refused} refused");
    assert!(loaded > 1000 && refused > 1000, "{counted}");
}

#[test]
fn a_save_of_one_story_loaded_into_another_is_refused_or_loaded_and_never_makes_the_vm_panic() {
    let saves = saves();
    let (mut loaded, mut refused) = (0, 0);
    for (place, saved) in saves.iter().enumerate() {
        for away in [1, 7, 30] {
            let other = &saves[(place + away) % saves.len()];
            let Some(mut vm) = vm(&other.program) else {
                continue;
            };
            let case = format!("{} into {}", saved.case, other.case);
            let damaged = changed(saved).into_iter().step_by(11);
            for text in damaged.chain([saved.text.clone()]) {
                if load_of(&mut vm, &case, &text) {
                    loaded += 1;
                } else {
                    refused += 1;
                }
            }
        }
    }
    let counted = format!("{loaded} loaded, {refused} refused");
    assert!(loaded > 200 && refused > 200, "{counted}");
}

#[test]
fn a_save_cut_short_anywhere_is_refused_as_unreadable() {
    let saves = saves();
    let whole = saves.iter().map(|saved| &saved.text);
    let whole = whole.filter(|text| Save::parse(text).is_ok());
    let whole = whole.min_by_key(|text| text.len()).unwrap();
    let cuts = (0..whole.len()).filter_map(|end| whole.get(..end));
    for cut in cuts {
        let refused = Save::parse(cut);
        let is_unreadable = matches!(refused, Err(SaveReadError::Unreadable { .. }));
        assert!(is_unreadable, "{cut}");
    }
}

/// The programs that made-up saves are loaded into: one with variables, and one whose definitions hold others and change them.
const PROGRAMS: [(&str, &str); 2] = [
    (
        "saves",
        "continues-to-the-beats-and-state-the-story-had-when-it-was-written",
    ),
    (
        "held-definition-saves-4443",
        "loads-to-the-changed-values-and-leaves-the-definition-alone",
    ),
];

/// Ways to what the declarations of those programs made, some of which lead nowhere.
const ANCHORS: [&str; 8] = [
    r#"["weapon"]"#,
    r#"["$weapon_bow"]"#,
    r#"["$weapon_bow","@mt"]"#,
    r#"["$soldier_max"]"#,
    r#"["$soldier_max",".held"]"#,
    r#"["$soldier_max",".held","@mt",".__changes"]"#,
    r#"["soldier",".held",".power"]"#,
    "[]",
];

/// The functions of the library that take the steps of a walk.
const STEPS_OF_WALKS: [&str; 5] = [
    "__loop_step",
    "__gmatch_step",
    "__codes_step",
    "__instances_step",
    "__iinstances_step",
];

/// The members that say what a table is to a definition, or nearly.
fn of_definitions() -> impl Strategy<Value = Map<String, Value>> {
    let name = prop_oneof![
        Just("weapon"),
        Just("weapon.bow"),
        Just("soldier.max"),
        Just("bow"),
        Just("weapon.power.x"),
        Just(""),
    ];
    let keys = vec(prop_oneof![Just("held"), Just("power"), Just("1")], 0..4);
    let within = (name.clone(), keys.clone(), any::<bool>());
    let beside = prop_oneof![
        name.clone().prop_map(|name| json!({ "defself": name })),
        name.clone().prop_map(|name| json!({ "defref": name })),
        (name, vec(keys, 0..3))
            .prop_map(|(name, changed)| json!({ "defref": name, "changed": changed })),
        within.prop_map(|(name, keys, is_named)| {
            let names = is_named.then_some(name).into_iter().chain(keys);
            json!({ "within": names.collect::<Vec<_>>() })
        }),
        Just(json!({ "library": "math" })),
    ];
    beside.prop_map(|beside| beside.as_object().unwrap().clone())
}

/// A value as a save writes one, or nearly.
fn token() -> impl Strategy<Value = Value> {
    let id = 0..6_i64;
    let name = prop_oneof![
        Just("a"),
        Just("1"),
        Just("\"1"),
        Just("__closure_fn"),
        Just("x~1"),
        Just("held"),
        Just("power"),
        Just("__index"),
    ];
    let story_text = r#"[{"kind":"text","text":"a"}]"#;
    let leaf = prop_oneof![
        any::<i64>().prop_map(|number| json!(number)),
        any::<f64>().prop_map(|number| json!(number)),
        any::<bool>().prop_map(|boolean| json!(boolean)),
        r#"[\^#/a-z0-9.~"-]{0,6}"#.prop_map(|text| json!(text)),
        id.clone().prop_map(|id| json!({ "objref": id })),
        id.clone()
            .prop_map(|id| json!({ "^var": "x", "ci": 1, "cell": id })),
        name.clone()
            .prop_map(|name| json!({ "^var": name, "ci": 0 })),
        Just(json!({ "^symsave": START })),
        Just(json!({ "^runs": story_text })),
    ];
    leaf.prop_recursive(4, 40, 5, move |inner| {
        let entries = vec((name.clone(), inner.clone()), 0..4);
        let entries = entries.prop_map(|entries| {
            let entries = entries.into_iter();
            let entries = entries.map(|(name, value)| (name.to_owned(), value));
            entries.collect::<Map<String, Value>>()
        });
        let sizes = (any::<u32>(), 0..5_u32, any::<u32>());
        let unnamed = vec(vec(inner.clone(), 0..4), 0..3);
        let table = (id.clone(), entries.clone(), inner.clone());
        let sized = (id.clone(), entries.clone(), sizes, unnamed);
        let defined = (id.clone(), entries, 0..ANCHORS.len());
        let variable = (id.clone(), inner.clone());
        let iterator = (id.clone(), vec(inner.clone(), 0..4));
        prop_oneof![
            table.prop_map(|(id, entries, mt)| json!({ "objid": id, "obj": entries, "mt": mt })),
            sized.prop_map(|(id, entries, (cap, bnd, hash), unnamed)| {
                json!({
                    "objid": id, "obj": entries, "cap": cap, "bnd": bnd, "hash": hash,
                    "unnamed": unnamed, "frz": 1,
                })
            }),
            vec(inner.clone(), 0..4).prop_map(|values| json!({ "tuple": values })),
            variable.prop_map(|(id, held)| {
                json!({ "^var": "x", "ci": 1, "cell": id, "closed": 1, "cv": held })
            }),
            (iterator, 0..STEPS_OF_WALKS.len()).prop_map(|((id, state), step)| {
                let step = format!("^{}", STEPS_OF_WALKS[step]);
                json!({
                    "objid": id, "is": "iterator",
                    "obj": { "__iter_step": step, "__iter_state": { "tuple": state } },
                })
            }),
            (defined, of_definitions()).prop_map(|((id, entries, anchor), beside)| {
                let mut token = json!({ "objid": id, "anchor": ANCHORS[anchor], "obj": entries });
                let members = token.as_object_mut().unwrap();
                members.extend(beside);
                token
            }),
            (id.clone(), inner)
                .prop_map(|(id, mt)| json!({ "objid": id, "is": "userdata", "obj": {}, "mt": mt })),
        ]
    })
}

/// An entry of a beat's list of changed variables: one of a few variables that a frame holds or that has a value, itself or another's as well, or no entry of the list's form.
fn changed_variable() -> impl Strategy<Value = Vec<Value>> {
    let id = 1_i64..5;
    prop_oneof![
        vec(token(), 0..6),
        (id.clone(), 0_i64..2, 0_i64..2).prop_map(|(id, depth, scope)| vec![id, 0, depth, scope]
            .into_iter()
            .map(Value::from)
            .collect()),
        (id.clone(), token()).prop_map(|(id, held)| vec![
            json!(id),
            json!(1),
            json!(1),
            json!(-1),
            held
        ]),
        (id.clone(), token(), id).prop_map(|(id, held, other)| {
            let other = json!({ "^var": "x", "ci": 1, "cell": other });
            vec![json!(id), json!(1), json!(1), json!(-1), held, other]
        }),
    ]
}

/// The programs that saves of made-up places are loaded into: one with a loop, a menu with loops and a tunnel, one whose scene forks threads and one whose functions are written in loops.
const PLACED: [(&str, &str); 4] = [
    (
        "save-placement",
        "after-an-edit-unwrapped-the-lines-around-it-from-a-loop",
    ),
    (
        "save-placement",
        "of-the-parameters-of-a-scene-that-a-tunnel-entered-leaves-the-t-980c7931",
    ),
    (
        "save-placement",
        "begins-the-scene-again-in-the-thread-that-runs-it-which-then-re-da5c7ce8",
    ),
    (
        "save-placement",
        "of-a-loop-that-a-function-was-made-in-leaves-a-call-of-the-func-b1c2eeb3",
    ),
];

/// A name of a flow or a function of those programs, or of none.
fn name() -> impl Strategy<Value = &'static str> {
    let names = [
        "start",
        "s",
        "helper",
        "merchant",
        "show",
        "gone",
        "gone.s",
        "",
        "$include:main%2Esd",
    ];
    (0..names.len()).prop_map(move |place| names[place])
}

/// The kind of a list of parts, or nearly.
fn kind() -> impl Strategy<Value = &'static str> {
    prop_oneof![
        Just("functions"),
        Just("alternators"),
        Just("choices"),
        Just("heads"),
        Just("parts")
    ]
}

/// The bodies on the way to a place.
fn levels() -> impl Strategy<Value = Value> {
    let names = vec(
        prop_oneof![Just("a"), Just("b"), Just("first"), Just("x")],
        0..3,
    );
    let outer = (
        0..4_u32,
        0..8_u32,
        name(),
        names.clone(),
        proptest::option::of(names),
    );
    let outer = outer.prop_map(|(listing, at, flow, bound, scene)| {
        let mut level = json!({ "s": listing, "at": at, "flow": flow, "params": bound });
        if let Some(scene) = scene {
            level["scene"] = json!(scene);
        }
        level
    });
    let scopes = proptest::option::of(prop_oneof![0..4_u64, Just(u64::from(u32::MAX))]);
    let inner = (
        0..4_u32,
        0..8_u32,
        0..3_u32,
        kind(),
        0..3_u32,
        any::<bool>(),
        scopes,
    );
    let inner = inner.prop_map(|(listing, at, part, kind, index, is_loop, scopes)| {
        let mut level = json!({ "s": listing, "at": at, "p": part, "k": kind, "i": index });
        if is_loop {
            level["loop"] = json!("0123456789abcdef");
        }
        if let Some(scopes) = scopes {
            level["scopes"] = json!(scopes);
        }
        level
    });
    (outer, vec(inner, 0..4)).prop_map(|(outer, inner)| {
        json!({ "levels": core::iter::once(outer).chain(inner).collect::<Vec<_>>() })
    })
}

/// A place as a save writes one.
fn place() -> impl Strategy<Value = Value> {
    let part = (0..3_u32, kind(), 0..3_u32);
    let part = part.prop_map(|(list, kind, index)| json!([list, kind, index]));
    let of_part = (prop_oneof![Just("after"), Just("brk"), Just("ch")], part);
    let anchor = prop_oneof![
        Just(json!("start")),
        Just(json!("end")),
        Just(json!("done")),
        (0..40_u32, 0..3_u32).prop_map(|(at, more)| json!([at, "0123456789abcdef", more])),
        of_part.prop_map(|(name, part)| json!({ name: part })),
    ];
    let place =
        (levels(), anchor).prop_map(|(levels, anchor)| json!({ "st": levels, "a": anchor }));
    prop_oneof![8 => place, 1 => Just(json!(null))]
}

/// What names a symbol in a save.
fn symbol() -> impl Strategy<Value = Value> {
    let part = (levels(), 0..3_u32, kind(), 0..3_u32);
    prop_oneof![
        name().prop_map(|name| json!({ "n": name })),
        name().prop_map(|name| json!({ "gone": name })),
        part.prop_map(|(levels, list, kind, index)| {
            json!({ "st": levels, "pl": list, "k": kind, "i": index })
        }),
    ]
}

/// A call frame as a save writes one.
fn frame() -> impl Strategy<Value = Value> {
    let names = ["a", "b", "first", "__forIdx$", "__varargs$"];
    let scopes = vec(vec(0..names.len(), 0..3), 0..5);
    let scopes = scopes.prop_map(move |scopes| {
        let scope = |held: &Vec<usize>| {
            let held = held
                .iter()
                .map(|place| (names[*place].to_owned(), json!(1)));
            Value::Object(held.collect())
        };
        scopes.iter().map(scope).collect::<Value>()
    });
    let entered = proptest::option::of((symbol(), proptest::option::of(Just("none"))));
    (0..2_u32, scopes, entered, place()).prop_map(|(kind, scopes, entered, place)| {
        let mut frame = json!({ "type": kind, "height": 0, "temps": scopes, "returnTo": place });
        if let Some((symbol, bound)) = entered {
            frame["fn"] = symbol;
            if let Some(bound) = bound {
                frame["bound"] = json!(bound);
            }
        }
        frame
    })
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 3000, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn a_made_up_save_is_refused_or_loaded_and_never_makes_the_vm_panic(
        stack in vec(token(), 0..3),
        output in vec(token(), 0..3),
        globals in vec(token(), 2),
        locals in vec(token(), 2),
        borrowed in vec(token(), 0..2),
        unnamed in token(),
        changes in vec(changed_variable(), 0..4),
        is_typed in any::<bool>(),
        played in 0..PROGRAMS.len(),
    ) {
        let (area, name) = PROGRAMS[played];
        let packed = program(area, name).unwrap();
        let mut vm = vm(&packed).unwrap();
        vm.run(&RunOptions::default());
        let text = vm.to_save("").unwrap();
        let mut save: Value = serde_json::from_str(&text).unwrap();
        if !is_typed {
            save.as_object_mut().unwrap().remove("vm");
        }
        let newest = save["beats"].as_array_mut().unwrap().last_mut().unwrap();
        newest["evalStack"] = json!(stack);
        newest["output"] = json!(output);
        newest["globals"] = json!({ "a": globals[0], "b": globals[1] });
        newest["frames"][0]["temps"] = json!([{ "x": locals[0] }, { "x": locals[1] }]);
        newest["frames"][0]["upvalues"] = json!([{ "^var": "x", "ci": 1, "cell": 1, "si": 1 }]);
        newest["frames"][0]["borrowedUpvalues"] = json!(borrowed);
        newest["globalsTable"] = json!({ "obj": {}, "unnamed": [[0, unnamed, true]] });
        newest["tables"] = json!([globals[1]]);
        newest["cells"] = json!(changes);
        load_of(&mut vm, "a made-up save", &save.to_string());
    }

    #[test]
    fn a_save_of_made_up_places_is_refused_or_loaded_and_never_makes_the_vm_panic(
        position in place(),
        frames in vec(frame(), 1..4),
        threads in vec((vec(frame(), 1..3), place()), 0..3),
        choices in vec((vec(frame(), 1..3), place()), 0..3),
        decisions in vec(place(), 0..2),
        counts in vec(symbol(), 0..4),
        chosen in place(),
        flow in name(),
        is_shifted in any::<bool>(),
        played in 0..PLACED.len(),
    ) {
        let (area, name) = PLACED[played];
        let packed = program(area, name).unwrap();
        let mut vm = vm(&packed).unwrap();
        for _ in 0..3 {
            play(&mut vm);
        }
        let snapshot = vm.capture_beat(SnapshotKind::Delta);
        let text = vm.to_save_at(snapshot, "", SaveHistory::History).unwrap();
        let mut save: Value = serde_json::from_str(&text).unwrap();
        if is_shifted {
            for listing in save["listings"].as_array_mut().unwrap() {
                let prints = listing["windows"][0].as_array_mut().unwrap();
                prints.insert(1, json!("0123456789abcdef"));
                listing["n"] = json!(listing["n"].as_u64().unwrap() + 1);
            }
        }
        let held = |(frames, position): &(Vec<Value>, Value), at: &str| {
            json!({ "frames": frames, at: position, "text": "a", "tags": [] })
        };
        let newest = save["beats"].as_array_mut().unwrap().last_mut().unwrap();
        newest["position"] = position;
        newest["frames"] = json!(frames);
        newest["threads"] = threads.iter().map(|thread| held(thread, "position")).collect();
        newest["choices"] = choices.iter().map(|choice| held(choice, "target")).collect();
        newest["decisions"] = json!(decisions);
        newest["counts"] = counts.iter().map(|count| json!([count, 2, 0])).collect();
        newest["previousFlow"] = json!(flow);
        save["chosen"] = chosen;
        load_of(&mut vm, "a save of made-up places", &save.to_string());
    }
}
