//! Stories that take the next version of their program: what a snapshot gives back in it.

extern crate alloc;

#[cfg(test)]
mod update {
    use alloc::sync::Arc;

    use spark_corpus::{Code, CorpusHost, Function, Packed, Scene, Statement};
    use spark_program::{NativeForm, Program};
    use spark_vm::{
        Declarations, Deps, GlobalError, OnError, Placement, RunOptions, SnapshotId, SnapshotKind,
        StartTarget, Stop, StoryPart, SurfaceValue, Tracking, VariableScope, Vm, VmOptions,
    };

    fn vm(story: &Packed) -> Vm<CorpusHost> {
        let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
        let library = Arc::new(spark_stdlib::library());
        let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
        made.unwrap().0
    }

    /// The text of the line that the story shows next.
    fn shown(vm: &mut Vm<CorpusHost>) -> String {
        let Stop::Beat { beat } = vm.run(&RunOptions::default()).stop else {
            panic!("the story shows a line")
        };
        let text = beat.parts.into_iter().map(|part| {
            let StoryPart::Text { text } = part else {
                panic!("the line holds {part:?}")
            };
            String::from_utf8_lossy(&text).into_owned()
        });
        text.collect()
    }

    fn line(words: &str) -> Statement {
        Statement::new(&[Code::text(words), Code::Newline])
    }

    /// The code that shows the variable `name` on a line.
    fn show(name: &str) -> [Code; 3] {
        [Code::get(name), Code::Out, Code::Newline]
    }

    /// The code that writes `value` to the global `name` through the table of globals.
    fn put(name: &str, value: i32) -> [Code; 4] {
        [
            Code::get("_G"),
            Code::str(name),
            Code::Int(value),
            Code::StoreIndex,
        ]
    }

    fn number(number: i32) -> SurfaceValue {
        SurfaceValue::Number(f64::from(number))
    }

    /// Goes back to `snapshot` and starts the scene `name` there.
    fn start_from(vm: &mut Vm<CorpusHost>, snapshot: SnapshotId, name: &str) {
        vm.restore(snapshot, Placement::Translated).unwrap();
        let arguments = &[];
        vm.start(&StartTarget::Flow { name, arguments }, None)
            .unwrap();
    }

    #[test]
    fn a_global_that_a_later_version_names_is_its_own_in_deltas_over_one_older_keyframe() {
        let made = [Code::text("Made."), Code::Newline];
        let mut was = Packed::new();
        was.declare(Statement::new(&[Code::Int(1), Code::global("a")]));
        let puts = [&put("x", 10)[..], &put("b", 20), &made].concat();
        was.scene(&[Statement::new(&puts), line("Then.")]);
        let mut now = was.clone();
        let puts = [&put("y", 777)[..], &made].concat();
        let writes = [&[Code::Int(55), Code::set("b")][..], &show("b")].concat();
        now.add_later(Scene::named(
            "later",
            &[
                Statement::new(&puts),
                Statement::new(&show("b")),
                Statement::new(&writes),
                line("Then."),
            ],
        ));
        let mut vm = vm(&was);
        let keyframe = vm.capture(SnapshotKind::Keyframe);
        assert_eq!(shown(&mut vm), "Made.\n");
        let older = vm.capture(SnapshotKind::Delta);
        let (declarations, _) = vm.set_program(&now.pack()).unwrap();
        assert_eq!(declarations, Declarations::Carried);
        start_from(&mut vm, keyframe, "later");
        assert_eq!(shown(&mut vm), "Made.\n");
        let newer = vm.capture(SnapshotKind::Delta);

        vm.restore(older, Placement::Translated).unwrap();
        assert_eq!(vm.global("b"), Ok(number(20)));
        vm.restore(newer, Placement::Translated).unwrap();

        assert_eq!(vm.global("b"), Err(GlobalError::UnknownGlobal));
        assert_eq!(shown(&mut vm), "nil\n");
        assert_eq!(shown(&mut vm), "55\n");
        assert_eq!(vm.global("y"), Ok(number(777)));
    }

    #[test]
    fn a_library_s_name_that_a_later_version_calls_is_shadowed_after_going_back_to_a_delta() {
        let mut was = Packed::new();
        was.function(Function::named("custom").body(&[Code::str("custom"), Code::Return]));
        was.scene(&[Statement::new(&[Code::Nil, Code::set("string")])]);
        let mut now = was.clone();
        now.add_later(Scene::named(
            "later",
            &[
                line("Ready."),
                Statement::new(&[
                    Code::str("upper"),
                    Code::sym("custom"),
                    Code::MakeTable { pairs: 1 },
                    Code::set("string"),
                    Code::str("a"),
                    Code::Native {
                        name: "string.upper".into(),
                        arguments: 1,
                        form: NativeForm::Call,
                    },
                    Code::Out,
                    Code::Newline,
                ]),
                line("Then."),
            ],
        ));
        let mut vm = vm(&was);
        let keyframe = vm.capture(SnapshotKind::Keyframe);
        vm.set_program(&now.pack()).unwrap();
        start_from(&mut vm, keyframe, "later");
        assert_eq!(shown(&mut vm), "Ready.\n");
        let delta = vm.capture(SnapshotKind::Delta);

        for _ in 0..2 {
            assert_eq!(shown(&mut vm), "custom\n");
            vm.restore(delta, Placement::Translated).unwrap();
        }
        let mut options = RunOptions::default();
        options.steps = Some(1);
        assert_eq!(vm.run(&options).stop, Stop::StepLimit);
        let whole = vm.capture_beat(SnapshotKind::Keyframe);
        for _ in 0..2 {
            assert_eq!(shown(&mut vm), "custom\n");
            vm.restore(whole, Placement::Translated).unwrap();
        }
    }

    #[test]
    fn a_function_that_captured_a_global_reads_what_a_later_version_declares_it_as() {
        let reads = |name: &str| {
            let code = [
                Code::sym("reads"),
                Code::var_ptr("x"),
                Code::MakeClosure {
                    captures: 1,
                    arity: 0,
                },
                Code::global(name),
            ];
            Statement::new(&code)
        };
        let calls = |name: &str| [Code::get(name), Code::call_value(0), Code::Return];
        let body = [Code::get("x"), Code::Return];
        let mut was = Packed::new();
        was.function(Function::named("reads").parameters(&["x"]).body(&body));
        was.function(Function::named("first").body(&calls("f")));
        was.declare(reads("f"));
        let mut plain = was.clone();
        plain.declare(Statement::new(&[Code::Int(42), Code::global("x")]));
        let mut captured = plain.clone();
        captured.declare(reads("g"));
        captured.function(Function::named("second").body(&calls("g")));

        for (now, functions) in [(plain, &["first"][..]), (captured, &["first", "second"])] {
            let mut vm = vm(&was);
            let snapshot = vm.capture(SnapshotKind::Keyframe);
            let (declarations, _) = vm.set_program(&now.pack_anew(&was)).unwrap();
            assert_eq!(declarations, Declarations::Rerun);

            vm.restore(snapshot, Placement::Translated).unwrap();

            assert_eq!(vm.global("x"), Ok(number(42)));
            for function in functions {
                assert_eq!(vm.call(function, &[]).unwrap().values, [number(42)]);
            }
        }
    }

    #[test]
    fn a_function_that_a_later_version_dropped_is_shown_by_the_name_it_was_shown_by() {
        let mut was = Packed::new();
        was.function(Function::named("main.__fn$1").body(&[Code::Return]));
        let function = [Code::sym("main.__fn$1"), Code::global("f")];
        was.declare(Statement::new(&function));
        was.scene(&[Statement::new(&show("f")), line("Then.")]);
        let mut now = Packed::new();
        now.declare(Statement::new(&[Code::Nil, Code::global("f")]));
        now.scene(&[Statement::new(&show("f")), line("Then.")]);
        let mut vm = vm(&was);
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        let shown_before = shown(&mut vm);

        vm.set_program(&now.pack_anew(&was)).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_eq!(shown(&mut vm), shown_before);
        assert_eq!(shown_before, "function: main.<anonymous>\n");
    }

    #[test]
    fn a_caller_that_shows_values_hears_of_what_a_later_version_writes_and_not_of_the_update() {
        let write = [
            Code::get("bag"),
            Code::Int(1),
            Code::get("gold"),
            Code::StoreIndex,
            Code::Int(8),
            Code::global("gold"),
            Code::Void,
            Code::Return,
        ];
        let read = [Code::get("bag"), Code::Int(1), Code::Index, Code::Return];
        let mut was = Packed::new();
        was.declare(Statement::new(&[Code::Int(7), Code::global("gold")]));
        was.declare(Statement::new(&[
            Code::MakeTable { pairs: 0 },
            Code::global("bag"),
        ]));
        was.function(Function::named("write").body(&write));
        was.function(Function::named("read").body(&read));
        was.scene(&[line("One."), line("Two.")]);
        let mut carried = was.clone();
        carried.add_later(Scene::named("later", &[line("Later.")]));
        let mut rerun = carried.clone();
        rerun.declare(Statement::new(&[Code::Int(1), Code::global("silver")]));

        for (update, expected) in [
            (carried.pack(), Declarations::Carried),
            (rerun.pack_anew(&was), Declarations::Rerun),
        ] {
            let mut vm = vm(&was);
            vm.track_changes(Tracking::On);
            shown(&mut vm);
            let snapshot = vm.capture(SnapshotKind::Keyframe);
            vm.call("write", &[]).unwrap();

            let (declarations, _) = vm.set_program(&update).unwrap();
            assert_eq!(declarations, expected);
            assert_eq!(vm.take_changes(), Deps::default());
            vm.restore(snapshot, Placement::Translated).unwrap();
            assert_eq!(vm.take_changes(), Deps::default());

            let before = vm.call_tracked("read", &[], OnError::Stops).unwrap();
            assert!(before.reads.globals.contains(&Box::from(&b"bag"[..])));
            vm.call_tracked("write", &[], OnError::Stops).unwrap();
            let changed = vm.take_changes();
            assert_eq!(changed.globals, [Box::from(&b"gold"[..])]);
            let written = |table| changed.tables.contains(table);
            assert!(before.reads.tables.iter().any(written));
        }
    }

    #[test]
    fn the_globals_of_a_later_version_come_after_those_that_an_older_snapshot_holds() {
        let mut was = Packed::new();
        was.declare(Statement::new(&[Code::Int(1), Code::global("b")]));
        was.scene(&[
            Statement::new(&[
                Code::Int(2),
                Code::set("a"),
                Code::text("One."),
                Code::Newline,
            ]),
            line("Two."),
        ]);
        let mut now = was.clone();
        now.declare(Statement::new(&[Code::Int(3), Code::global("d")]));
        now.declare(Statement::new(&[Code::Int(4), Code::global("c")]));
        let mut vm = vm(&was);
        shown(&mut vm);
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&now.pack_anew(&was)).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        let globals = vm.variables(VariableScope::Globals).unwrap().into_iter();
        let names: Vec<Box<[u8]>> = globals.map(|global| global.name).collect();
        assert_eq!(names, [&b"b"[..], b"a", b"d", b"c"].map(Box::from));
    }

    #[test]
    fn a_variable_that_a_global_was_bound_to_keeps_what_it_holds_where_a_later_version_declares_it()
    {
        let bind = |name: &str, to: &str| Statement::new(&[Code::var_ptr(to), Code::global(name)]);
        let mut was = Packed::new();
        was.declare(bind("x", "y"));
        let mut now = was.clone();
        now.declare(Statement::new(&[Code::Int(42), Code::global("x")]));
        let mut vm = vm(&was);
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&now.pack_anew(&was)).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_eq!(vm.global("x"), Ok(number(42)));
        assert_eq!(vm.global("y"), Err(GlobalError::UnknownGlobal));
    }

    #[test]
    fn snapshots_of_two_versions_have_two_digests_though_the_stories_stand_alike() {
        let story = |words: &str| {
            let mut story = Packed::new();
            story.scene(&[line(words)]);
            story
        };
        let was = story("Hello.");
        let mut vm = vm(&was);
        vm.reset(Some(1));
        let older = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&story("Goodbye.").pack_anew(&was)).unwrap();
        vm.reset(Some(1));
        let newer = vm.capture(SnapshotKind::Keyframe);

        assert_ne!(vm.snapshot_digest(older), vm.snapshot_digest(newer));
    }
}
