//! The story's definitions: what a `define` and an `override` make, and how the VM gives them as plain data.
//!
//! Each test packs the declarations that the compiler writes for a script and reads what stands once they ran. The corpus holds what a script reads of its definitions; what is here is what no script can tell alone, or what no compiler writes.

extern crate alloc;

#[cfg(test)]
mod define {
    use alloc::sync::Arc;

    use spark_corpus::{Code, CorpusHost, Function, Packed, Statement};
    use spark_program::Program;
    use spark_vm::refs::{Argument, Scalar, ValueRef};
    use spark_vm::{
        Define, DefineError, DefineName, OnError, Placement, SnapshotKind, SurfaceValue, Tracking,
        Vm, VmOptions,
    };

    /// A value that a script writes in a definition.
    #[derive(Clone, Debug)]
    enum Written {
        Number(i32),
        Text(&'static str),
        /// The mark of a property that an `override` clears.
        Cleared,
        /// The definition of this kind and name.
        Definition(&'static str, &'static str),
        /// A table of fields.
        Table(Vec<(&'static str, Self)>),
        /// What the names of the path lead to.
        Read(&'static [&'static str]),
        /// A table with these fields that `new` makes from what the names of the path lead to.
        New(&'static [&'static str], Vec<(&'static str, Self)>),
    }

    use Written::{Cleared, Definition, New, Number, Read, Table, Text};

    /// The instruction that makes a table of `pairs` pairs, which is a part of a definition where `is_part`.
    fn make_table(pairs: usize, is_part: bool) -> Code {
        Code::Raw {
            opcode: 10,
            flags: if is_part { 2 } else { 0 },
            aux: 0,
            arg: i32::try_from(pairs).unwrap(),
        }
    }

    /// The code that pushes the table of `fields`.
    fn table(fields: &[(&'static str, Written)], is_part: bool) -> Vec<Code> {
        let mut code = Vec::new();
        for (name, value) in fields {
            code.push(Code::str(name));
            match value {
                Number(number) => code.push(Code::Int(*number)),
                Text(text) => code.push(Code::str(text)),
                Cleared => code.push(Code::Raw {
                    opcode: 9,
                    flags: 0,
                    aux: 4,
                    arg: 0,
                }),
                Definition(kind, name) => code.extend([
                    Code::str(kind),
                    Code::str(name),
                    Code::call_std("__definition", 2),
                ]),
                Table(fields) => code.extend(table(fields, true)),
                Read(path) => code.extend(read(path)),
                New(path, fields) => {
                    code.extend(read(path));
                    code.extend(table(fields, false));
                    code.push(Code::call_std("__new", 2));
                }
            }
        }
        code.push(make_table(fields.len(), is_part));
        code
    }

    /// `define name { … }`, or `define kind.name as parent { … }`.
    fn define(
        name: &str,
        kind: &str,
        parent: &str,
        fields: &[(&'static str, Written)],
    ) -> Statement {
        let mut code = table(fields, false);
        code.extend([
            Code::str(name),
            Code::str(kind),
            Code::str(parent),
            Code::call_std("__def", 4),
            if kind.is_empty() {
                Code::global(name)
            } else {
                Code::Pop
            },
        ]);
        Statement::new(&code)
    }

    /// `override kind.name { … }`.
    fn amend(name: &str, kind: &str, fields: &[(&'static str, Written)]) -> Statement {
        amend_listed(name, kind, fields, &[])
    }

    /// `override kind.name { … }`, where `listed` has the fields whose values are written out, which `fields` leaves out.
    fn amend_listed(
        name: &str,
        kind: &str,
        fields: &[(&'static str, Written)],
        listed: &[(&'static str, Written)],
    ) -> Statement {
        Statement::new(&amending(name, kind, fields, listed))
    }

    /// The code of `override kind.name { … }`.
    fn amending(
        name: &str,
        kind: &str,
        fields: &[(&'static str, Written)],
        listed: &[(&'static str, Written)],
    ) -> Vec<Code> {
        let mut code = table(fields, false);
        code.extend([Code::str(name), Code::str(kind), Code::str("merge")]);
        if listed.is_empty() {
            code.push(Code::Nil);
        } else {
            code.extend(table(listed, false));
        }
        code.extend([
            Code::Nil,
            Code::True,
            Code::call_std("__amend", 7),
            Code::Pop,
        ]);
        code
    }

    fn story(declarations: Vec<Statement>, functions: Vec<Function>) -> Packed {
        let mut story = Packed::new();
        for declaration in declarations {
            story.declare(declaration);
        }
        for function in functions {
            story.function(function);
        }
        story
    }

    fn vm(declarations: Vec<Statement>, functions: Vec<Function>) -> Vm<CorpusHost> {
        vm_of(&story(declarations, functions))
    }

    fn vm_of(story: &Packed) -> Vm<CorpusHost> {
        let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
        let library = Arc::new(spark_stdlib::library());
        let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
        let (vm, declared) = made.unwrap();
        assert_eq!(declared.diagnostics, []);
        vm
    }

    fn found(vm: &Vm<CorpusHost>, name: &str) -> Define {
        let mut defines = vm.defines().into_iter();
        defines
            .find(|define| *define.name == *name.as_bytes())
            .unwrap()
    }

    fn map(fields: &[(&str, SurfaceValue)]) -> SurfaceValue {
        let fields = fields.iter();
        SurfaceValue::Map(
            fields
                .map(|(name, value)| (name.as_bytes().into(), value.clone()))
                .collect(),
        )
    }

    fn number(number: i32) -> SurfaceValue {
        SurfaceValue::Number(f64::from(number))
    }

    fn text(text: &str) -> SurfaceValue {
        SurfaceValue::String(text.as_bytes().into())
    }

    /// The levels of the definition `name`, each as a map.
    fn levels(vm: &Vm<CorpusHost>, name: &str) -> Vec<SurfaceValue> {
        let levels = found(vm, name).levels.into_iter();
        levels
            .map(|level| SurfaceValue::Map(level.to_vec()))
            .collect()
    }

    /// The names of the fields of the map `value`, in their order.
    fn names(value: &SurfaceValue) -> Vec<&str> {
        let SurfaceValue::Map(fields) = value else {
            panic!("a map");
        };
        let fields = fields.iter();
        fields
            .map(|(name, _)| core::str::from_utf8(name).unwrap())
            .collect()
    }

    /// The value at `path` in the map `value`.
    fn at(value: &SurfaceValue, path: &[&str]) -> SurfaceValue {
        path.iter().fold(value.clone(), |value, name| {
            let SurfaceValue::Map(fields) = value else {
                panic!("a map");
            };
            let mut fields = fields.into_iter();
            let field = fields.find(|(key, _)| **key == *name.as_bytes());
            field.unwrap().1
        })
    }

    #[test]
    fn a_definition_is_given_with_its_kind_the_kinds_that_list_it_and_its_levels() {
        let vm = vm(
            vec![
                define("item", "", "", &[("weight", Number(2))]),
                define("axe", "item", "", &[("edge", Number(3))]),
                define("saw", "item", "axe", &[("teeth", Number(9))]),
            ],
            vec![],
        );

        let item = found(&vm, "item");
        assert_eq!((item.kind, item.within), (None, vec![]));
        let saw = found(&vm, "saw");
        assert_eq!(saw.kind, Some(b"item"[..].into()));
        assert_eq!(saw.within, [b"item"[..].into()]);
        assert_eq!(
            levels(&vm, "saw"),
            [
                map(&[("teeth", number(9))]),
                map(&[("edge", number(3))]),
                map(&[("weight", number(2))]),
            ]
        );
        let [item, _, saw] = &vm.defines()[..] else {
            panic!("three definitions");
        };
        assert!(Arc::ptr_eq(&saw.levels[2], &item.levels[0]));
    }

    #[test]
    fn a_block_is_in_its_level_with_the_fields_it_states_and_reads_the_rest_from_above() {
        let stats = |fields: &[(&'static str, Written)]| [("stats", Table(fields.to_vec()))];
        let above = stats(&[("luck", Number(5)), ("speed", Number(1))]);
        let own = stats(&[("luck", Number(9))]);
        let reads = Function::named("reads").body(&[
            Code::get("item"),
            Code::str("axe"),
            Code::Index,
            Code::str("stats"),
            Code::Index,
            Code::str("speed"),
            Code::Index,
            Code::Return,
        ]);
        let mut vm = vm(
            vec![
                define("item", "", "", &above),
                define("axe", "item", "", &own),
            ],
            vec![reads],
        );

        assert_eq!(
            levels(&vm, "axe"),
            [
                map(&[("stats", map(&[("luck", number(9))]))]),
                map(&[("stats", map(&[("luck", number(5)), ("speed", number(1))]))]),
            ]
        );
        assert_eq!(vm.call("reads", &[]).unwrap().values, [number(1)]);
    }

    #[test]
    fn a_field_can_hold_a_definition_that_comes_after_it() {
        let vm = vm(
            vec![
                define("hero", "", "", &[("tool", Definition("item", "axe"))]),
                define("item", "", "", &[]),
                define("axe", "item", "", &[("edge", Number(3))]),
                define("lost", "", "", &[("tool", Definition("item", "none"))]),
            ],
            vec![],
        );

        let names = |name| map(&[("$type", text("item")), ("$name", text(name))]);
        assert_eq!(levels(&vm, "hero"), [map(&[("tool", names("axe"))])]);
        assert_eq!(levels(&vm, "lost"), [map(&[("tool", names("none"))])]);
        assert_eq!(
            vm.define_of("hero", &["tool"]),
            Ok(DefineName {
                kind: Some(b"item"[..].into()),
                name: b"axe"[..].into(),
            })
        );
        assert_eq!(
            vm.define_of("lost", &["tool"]),
            Err(DefineError::NotDefined)
        );
    }

    /// The code that pushes what the names of `path` lead to, from the global that the first one names.
    fn read(path: &[&'static str]) -> Vec<Code> {
        let (global, fields) = path.split_first().unwrap();
        let mut code = vec![Code::get(global)];
        code.extend(
            fields
                .iter()
                .flat_map(|field| [Code::str(field), Code::Index]),
        );
        code
    }

    /// The declarations that make `item.axe`, and `hero.bob` with a tool that is the axe with another edge and has a reach of its own, which an item stores.
    fn bob_with_a_changed_axe() -> Vec<Statement> {
        vec![
            define(
                "item",
                "",
                "",
                &[
                    ("weight", Number(5)),
                    ("__storeProps", Table(vec![("1", Text("reach"))])),
                ],
            ),
            define(
                "axe",
                "item",
                "",
                &[("edge", Number(3)), ("reach", Number(2))],
            ),
            define(
                "hero",
                "",
                "",
                &[
                    ("tool", Definition("item", "axe")),
                    ("__storeProps", Table(vec![("1", Text("tool"))])),
                ],
            ),
            define(
                "bob",
                "hero",
                "",
                &[("tool", Table(vec![("edge", Number(7))]))],
            ),
        ]
    }

    #[test]
    fn a_changed_definition_follows_the_definition_it_changes_when_a_later_block_writes_that() {
        let mut declarations = bob_with_a_changed_axe();
        declarations.push(amend(
            "axe",
            "item",
            &[
                ("edge", Number(8)),
                ("reach", Number(9)),
                ("weight", Cleared),
            ],
        ));
        let tool = ["hero", "bob", "tool"];
        let reads = |field: &'static str| {
            let mut code = read(&[&tool[..], &[field]].concat());
            code.push(Code::Return);
            Function::named(field).body(&code)
        };
        let mut vm = vm(
            declarations,
            vec![reads("edge"), reads("reach"), reads("weight")],
        );

        assert_eq!(vm.call("edge", &[]).unwrap().values, [number(7)]);
        assert_eq!(vm.call("reach", &[]).unwrap().values, [number(9)]);
        assert_eq!(vm.call("weight", &[]).unwrap().values, [number(5)]);
    }

    #[test]
    fn an_override_with_the_name_of_a_picture_replaces_the_table_or_the_definition_there() {
        let held = [
            ("tool", Definition("item", "axe")),
            ("stats", Table(vec![("luck", Number(5))])),
        ];
        let picture = Table(vec![("$type", Text("image")), ("$name", Text("paper"))]);
        let given = [("tool", picture.clone()), ("stats", picture)];
        let vm = vm(
            vec![
                define("item", "", "", &[]),
                define("axe", "item", "", &[("edge", Number(3))]),
                define("hero", "", "", &held),
                define("bob", "hero", "", &held),
                amend("hero", "", &given),
                amend("bob", "hero", &given),
            ],
            vec![],
        );

        let paper = map(&[("$type", text("image")), ("$name", text("paper"))]);
        let given = map(&[("tool", paper.clone()), ("stats", paper)]);
        assert_eq!(levels(&vm, "hero")[0], given);
        assert_eq!(levels(&vm, "bob")[0], given);
        for path in [&["tool"][..], &["bob", "tool"]] {
            assert_eq!(vm.define_of("hero", path), Err(DefineError::NotDefined));
        }
    }

    #[test]
    fn a_table_replaces_the_name_of_a_picture_with_options_and_changes_a_plain_picture() {
        let picture = |kind, name| Table(vec![("$type", Text(kind)), ("$name", Text(name))]);
        let look = picture("filteredimage", "mia:sad");
        let held = [("look", look), ("face", picture("image", "mia"))];
        let luck = || Table(vec![("luck", Number(5))]);
        let vm = vm(
            vec![
                define("hero", "", "", &held),
                define("bob", "hero", "", &held),
                amend("bob", "hero", &[("look", luck()), ("face", luck())]),
                define("ann", "hero", "", &[("look", luck()), ("face", luck())]),
            ],
            vec![],
        );

        let (bob, ann) = (levels(&vm, "bob"), levels(&vm, "ann"));
        let luck = map(&[("luck", number(5))]);
        assert_eq!(at(&bob[0], &["look"]), luck);
        assert_eq!(at(&bob[0], &["face", "$name"]), text("mia"));
        assert_eq!(at(&ann[0], &["look"]), luck);
        let mia = map(&[("$type", text("image")), ("$name", text("mia"))]);
        assert_eq!(ann[1], map(&[("look", SurfaceValue::Nil), ("face", mia)]));
    }

    #[test]
    fn a_field_that_a_definition_writes_again_keeps_the_place_it_has() {
        let picture = Table(vec![
            ("$type", Text("filteredimage")),
            ("$name", Text("mia:sad")),
        ]);
        let held = [
            ("num", Number(1)),
            ("block", Table(vec![("x", Number(1)), ("y", Number(2))])),
            ("face", picture),
            ("held", Definition("weapon", "axe")),
            ("last", Number(9)),
        ];
        let written = [
            ("held", Definition("weapon", "bow")),
            ("fresh", Number(1)),
            ("face", Table(vec![("luck", Number(5))])),
            ("block", Table(vec![("z", Number(3)), ("y", Number(5))])),
            ("num", Number(2)),
        ];
        let vm = vm(
            vec![
                define("weapon", "", "", &[("power", Number(1))]),
                define("axe", "weapon", "", &[("power", Number(2))]),
                define("bow", "weapon", "", &[("power", Number(3))]),
                define("look", "", "", &[]),
                define("base", "look", "", &held),
                define("kid", "look", "base", &written),
                define("lone", "look", "", &held),
                amend("lone", "look", &written),
            ],
            vec![],
        );

        let (lone, kid) = (levels(&vm, "lone"), levels(&vm, "kid"));
        assert_eq!(
            names(&lone[0]),
            ["num", "block", "face", "held", "last", "fresh"]
        );
        assert_eq!(names(&kid[0]), ["num", "block", "face", "held", "fresh"]);
        assert_eq!(names(&kid[1]), ["num", "block", "face", "held", "last"]);
        assert_eq!(at(&kid[1], &["face"]), SurfaceValue::Nil);
        assert_eq!(names(&at(&lone[0], &["block"])), ["x", "y", "z"]);
    }

    #[test]
    fn a_restored_snapshot_gives_a_definition_the_order_it_had() {
        let given = [
            ("num", Number(3)),
            ("fresh", Number(1)),
            ("word", Number(2)),
        ];
        let mut vm = vm(
            vec![
                define("look", "", "", &[]),
                define(
                    "base",
                    "look",
                    "",
                    &[("word", Number(1)), ("num", Number(1))],
                ),
            ],
            vec![does("change", &amending("base", "look", &given, &[]))],
        );
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        for _ in 0..2 {
            assert_eq!(names(&levels(&vm, "base")[0]), ["word", "num"]);
            vm.call("change", &[]).unwrap();
            assert_eq!(names(&levels(&vm, "base")[0]), ["word", "num", "fresh"]);
            vm.restore(snapshot, Placement::Translated).unwrap();
        }
    }

    #[test]
    fn a_table_that_clears_the_name_of_a_picture_with_options_leaves_nothing_of_it() {
        let kind = ("$type", Text("filteredimage"));
        let look = Table(vec![kind, ("$name", Text("mia:sad"))]);
        let given = Table(vec![("$name", Cleared), ("luck", Number(5))]);
        let vm = vm(
            vec![
                define("hero", "", "", &[("look", Number(7))]),
                define("bob", "hero", "", &[("look", look)]),
                amend("bob", "hero", &[("look", given)]),
            ],
            vec![],
        );

        let look = at(&levels(&vm, "bob")[0], &["look"]);
        assert_eq!(look, map(&[("luck", number(5))]));
    }

    #[test]
    fn a_table_joins_one_that_has_a_name_with_a_colon_and_names_no_picture() {
        let custom = Table(vec![("$type", Text("custom")), ("$name", Text("a:b"))]);
        let more = Table(vec![("$name", Text("a:b")), ("luck", Number(1))]);
        let given = Table(vec![("edge", Number(2))]);
        let vm = vm(
            vec![
                define("hero", "", "", &[]),
                define("bob", "hero", "", &[("look", custom), ("face", more)]),
                amend("bob", "hero", &[("look", given.clone()), ("face", given)]),
            ],
            vec![],
        );

        let bob = &levels(&vm, "bob")[0];
        assert_eq!(at(bob, &["look", "$type"]), text("custom"));
        assert_eq!(at(bob, &["look", "edge"]), number(2));
        assert_eq!(at(bob, &["face", "luck"]), number(1));
        assert_eq!(at(bob, &["face", "edge"]), number(2));
    }

    #[test]
    fn a_block_of_a_style_replaces_a_picture_and_reads_what_every_style_is_given() {
        let picture = |kind, name| Table(vec![("$type", Text(kind)), ("$name", Text(name))]);
        let block = |field, value| ("image", Table(vec![(field, Number(value))]));
        let mut declarations = vec![
            define("image", "", "", &[]),
            define("frame", "image", "", &[("src", Text("frame.png"))]),
            define("style", "", "", &[]),
            amend("style", "", &[block("opacity", 5)]),
        ];
        let boxes = [
            ("plain", picture("image", "paper")),
            ("look", picture("filteredimage", "mia:sad")),
            ("defined", Definition("image", "frame")),
        ];
        let mut functions = Vec::new();
        for (name, held) in boxes.clone() {
            declarations.push(define(name, "style", "", &[("image", held)]));
            declarations.push(amend(name, "style", &[block("color", 7)]));
            let mut code = read(&["style", name, "image", "opacity"]);
            code.push(Code::Return);
            functions.push(Function::named(name).body(&code));
        }
        let mut vm = vm(declarations, functions);

        for (name, _) in boxes {
            let image = at(&levels(&vm, name)[0], &["image"]);
            assert_eq!(image, map(&[("color", number(7))]));
            assert_eq!(vm.call(name, &[]).unwrap().values, [number(5)]);
            assert_eq!(
                vm.define_of("style", &[name, "image"]),
                Err(DefineError::NotDefined)
            );
        }
    }

    #[test]
    fn a_block_of_a_style_reads_nothing_of_the_picture_that_every_style_has() {
        let color = || Table(vec![("color", Number(7))]);
        let picture = || Definition("image", "frame");
        let labelled = Table(vec![("image", picture())]);
        let given = [
            ("image", color()),
            ("label", Table(vec![("image", color())])),
        ];
        let mut code = read(&["style", "card", "image", "src"]);
        code.push(Code::Return);
        let mut vm = vm(
            vec![
                define("image", "", "", &[]),
                define("frame", "image", "", &[("src", Text("frame.png"))]),
                define("style", "", "", &[]),
                amend("style", "", &[("image", picture())]),
                amend("style", "", &[("label", labelled)]),
                define("card", "style", "", &given),
            ],
            vec![Function::named("src").body(&code)],
        );

        for path in [&["card", "image"][..], &["card", "label", "image"]] {
            assert_eq!(vm.define_of("style", path), Err(DefineError::NotDefined));
        }
        assert_eq!(vm.call("src", &[]).unwrap().values, [SurfaceValue::Nil]);
    }

    /// The declarations that make `image.framed`, `hold.it` with a picture that is that one with another source, and the kind `style`.
    fn framed_and_held() -> Vec<Statement> {
        vec![
            define("image", "", "", &[]),
            define("framed", "image", "", &[("src", Text("framed.png"))]),
            define(
                "hold",
                "",
                "",
                &[
                    ("pic", Definition("image", "framed")),
                    ("__storeProps", Table(vec![("1", Text("pic"))])),
                ],
            ),
            define(
                "it",
                "hold",
                "",
                &[("pic", Table(vec![("src", Text("other.png"))]))],
            ),
            define("style", "", "", &[]),
        ]
    }

    /// A picture that a style holds, what it is copied as and the definition it belongs to.
    struct Picture {
        held: Written,
        copy: SurfaceValue,
        names: DefineName,
    }

    /// A definition, one with changes, and a table that `new` made from the definition and one that it made from the kind.
    fn pictures() -> Vec<Picture> {
        let other = || vec![("src", Text("other.png"))];
        let src = || ("src", text("other.png"));
        let kind = || ("$type", text("image"));
        let name = || ("$name", text("framed"));
        let framed = || DefineName {
            kind: Some(b"image"[..].into()),
            name: b"framed"[..].into(),
        };
        vec![
            Picture {
                held: Definition("image", "framed"),
                copy: map(&[kind(), name()]),
                names: framed(),
            },
            Picture {
                held: Read(&["hold", "it", "pic"]),
                copy: map(&[kind(), name(), src()]),
                names: framed(),
            },
            Picture {
                held: New(&["image", "framed"], other()),
                copy: map(&[kind(), name(), src()]),
                names: framed(),
            },
            Picture {
                held: New(&["image"], other()),
                copy: map(&[kind(), ("$name", SurfaceValue::Nil), src()]),
                names: DefineName {
                    kind: None,
                    name: b"image"[..].into(),
                },
            },
        ]
    }

    /// The ways that a script puts `over` where a style has `under`, each with the path that leads to what is there then.
    fn placings(under: &Written, over: &Written) -> Vec<(Vec<Statement>, Vec<&'static str>)> {
        let image = |value: &Written| [("image", value.clone())];
        let label = |value: &Written| [("label", Table(image(value).to_vec()))];
        vec![
            (
                vec![
                    define("card", "style", "", &image(under)),
                    amend("card", "style", &image(over)),
                ],
                vec!["card", "image"],
            ),
            (
                vec![
                    define("card", "style", "", &image(under)),
                    define("card", "style", "", &image(over)),
                ],
                vec!["card", "image"],
            ),
            (
                vec![
                    amend("style", "", &image(under)),
                    amend("style", "", &image(over)),
                ],
                vec!["image"],
            ),
            (
                vec![
                    amend("style", "", &label(under)),
                    amend("style", "", &label(over)),
                ],
                vec!["label", "image"],
            ),
            (
                vec![
                    amend("style", "", &image(under)),
                    define("card", "style", "", &image(over)),
                ],
                vec!["card", "image"],
            ),
            (
                vec![
                    define("frame", "style", "", &image(under)),
                    define("card", "style", "frame", &image(over)),
                ],
                vec!["card", "image"],
            ),
            (
                vec![
                    amend("style", "", &label(under)),
                    define("card", "style", "", &label(over)),
                ],
                vec!["card", "label", "image"],
            ),
        ]
    }

    /// What the style that `path` leads to a field of gives for that field.
    fn styled(vm: &Vm<CorpusHost>, path: &[&str]) -> SurfaceValue {
        match path {
            ["card", field @ ..] => at(&levels(vm, "card")[0], field),
            field => at(&levels(vm, "style")[0], field),
        }
    }

    #[test]
    fn a_block_of_a_style_replaces_every_table_that_names_a_definition() {
        let block = Table(vec![("color", Number(7))]);
        for picture in pictures() {
            for (placing, path) in placings(&picture.held, &block) {
                let mut code = read(&["style"]);
                for field in &path {
                    code.extend([Code::str(field), Code::Index]);
                }
                code.extend([Code::str("src"), Code::Index, Code::Return]);
                let declarations = [framed_and_held(), placing].concat();
                let mut vm = vm(declarations, vec![Function::named("src").body(&code)]);

                assert_eq!(styled(&vm, &path), map(&[("color", number(7))]));
                assert_eq!(vm.define_of("style", &path), Err(DefineError::NotDefined));
                assert_eq!(vm.call("src", &[]).unwrap().values, [SurfaceValue::Nil]);
            }
        }
    }

    #[test]
    fn every_table_that_names_a_definition_replaces_a_block_of_a_style() {
        let block = Table(vec![("color", Number(7))]);
        for picture in pictures() {
            for (placing, path) in placings(&block, &picture.held) {
                let declarations = [framed_and_held(), placing].concat();
                let mut vm = vm(declarations, vec![]);
                let snapshot = vm.capture(SnapshotKind::Keyframe);

                for _ in 0..2 {
                    assert_eq!(styled(&vm, &path), picture.copy);
                    assert_eq!(vm.define_of("style", &path), Ok(picture.names.clone()));
                    vm.restore(snapshot, Placement::Translated).unwrap();
                }
            }
        }
    }

    /// The ways that the style `card`, which is written as another, has `over` where a style above it or every style has `under`.
    fn descents(under: &Written, over: &Written) -> Vec<Vec<Statement>> {
        let image = |value: &Written| [("image", value.clone())];
        let plain = |name, parent| define(name, "style", parent, &[("padding", Number(1))]);
        let every = amend("style", "", &image(under));
        let low = define("frame", "style", "", &image(under));
        let high = define("frame", "style", "", &image(over));
        let changed = amend("frame", "style", &image(over));
        let middle = define("sheet", "style", "frame", &image(over));
        let sheet = plain("sheet", "frame");
        let own = amend("card", "style", &image(over));
        vec![
            vec![low.clone(), changed, plain("card", "frame")],
            vec![low.clone(), middle, plain("card", "sheet")],
            vec![low, plain("card", "frame"), own],
            vec![every.clone(), high.clone(), plain("card", "frame")],
            vec![every, high, sheet, plain("card", "sheet")],
        ]
    }

    /// What the nearest level of the style `card` that has the property `image` gives for it.
    fn nearest_image(vm: &Vm<CorpusHost>) -> SurfaceValue {
        let levels = found(vm, "card").levels.into_iter();
        let mut fields = levels.flat_map(|level| level.to_vec());
        let image = fields.find(|(name, _)| **name == b"image"[..]);
        image.unwrap().1
    }

    #[test]
    fn a_style_written_as_another_has_the_picture_or_the_block_that_is_nearest_to_it() {
        let block = Table(vec![("color", Number(7))]);
        let mut code = read(&["style", "card", "image", "color"]);
        code.push(Code::Return);
        for picture in pictures() {
            let held = &picture.held;
            let shown = map(&[("color", number(7))]);
            let pictured = (descents(&block, held), picture.copy, [SurfaceValue::Nil]);
            let blocked = (descents(held, &block), shown, [number(7)]);
            for (descents, image, color) in [pictured, blocked] {
                for descent in descents {
                    let declarations = [framed_and_held(), descent].concat();
                    let reads = Function::named("color").body(&code);
                    let mut vm = vm(declarations, vec![reads]);
                    let snapshot = vm.capture(SnapshotKind::Keyframe);

                    for _ in 0..2 {
                        assert_eq!(nearest_image(&vm), image);
                        assert_eq!(vm.call("color", &[]).unwrap().values, color);
                        vm.restore(snapshot, Placement::Translated).unwrap();
                    }
                }
            }
        }
    }

    #[test]
    fn every_table_that_names_a_definition_leaves_the_scheme_variants_without_the_property() {
        for picture in pictures() {
            let scheme = Table(vec![("image", Definition("image", "framed"))]);
            let fields = [
                ("image", Table(vec![("color", Number(7))])),
                ("@theme(dark)", scheme),
            ];
            let mut declarations = framed_and_held();
            declarations.push(define("card", "style", "", &fields));
            declarations.push(amend("card", "style", &[("image", picture.held)]));
            let vm = vm(declarations, vec![]);

            assert_eq!(levels(&vm, "card")[0], map(&[("image", picture.copy)]));
        }
    }

    #[test]
    fn a_block_that_only_lists_what_is_written_replaces_every_table_that_names_a_definition() {
        for picture in pictures() {
            let written = [("image", Table(vec![("color", Number(1))]))];
            let block = [("image", Table(vec![]))];
            let mut declarations = framed_and_held();
            declarations.push(define("card", "style", "", &[("image", picture.held)]));
            declarations.push(amend_listed("card", "style", &block, &written));
            let vm = vm(declarations, vec![]);

            assert_eq!(styled(&vm, &["card", "image"]), map(&[]));
            assert_eq!(
                vm.define_of("style", &["card", "image"]),
                Err(DefineError::NotDefined)
            );
        }
    }

    /// The tables that a script writes in a style with the names of a picture and a field beside them.
    fn named_tables() -> [Written; 2] {
        let named = |kind, name| {
            Table(vec![
                ("$type", Text(kind)),
                ("$name", Text(name)),
                ("color", Number(7)),
            ])
        };
        [
            named("image", "framed"),
            named("filteredimage", "ui_box:shape.action"),
        ]
    }

    #[test]
    fn a_block_over_a_named_table_joins_the_block_of_every_style_alone() {
        let image = |fields: &[(&'static str, Written)]| [("image", Table(fields.to_vec()))];
        let border = image(&[("border", Number(2))]);
        let stored = amend("card", "style", &border);
        let listed = amend_listed("card", "style", &image(&[]), &border);
        let bordered = map(&[("border", number(2))]);
        let blocks = [(stored, bordered), (listed, map(&[]))];
        let every = map(&[("image", map(&[("opacity", number(5))]))]);
        for table in named_tables() {
            for (block, own) in &blocks {
                let mut declarations = framed_and_held();
                declarations.push(amend("style", "", &image(&[("opacity", Number(5))])));
                declarations.push(define("card", "style", "", &[("image", table.clone())]));
                declarations.push(block.clone());
                let mut vm = vm(declarations, vec![]);
                let snapshot = vm.capture(SnapshotKind::Keyframe);

                let own = map(&[("image", own.clone())]);
                for _ in 0..2 {
                    assert_eq!(levels(&vm, "card"), [own.clone(), every.clone()]);
                    vm.restore(snapshot, Placement::Translated).unwrap();
                }
            }
        }
    }

    #[test]
    fn a_named_table_reads_nothing_of_the_block_of_every_style() {
        let every = [("image", Table(vec![("opacity", Number(5))]))];
        for table in named_tables() {
            let mut code = read(&["style", "card", "image", "opacity"]);
            code.push(Code::Return);
            let mut declarations = framed_and_held();
            declarations.push(amend("style", "", &every));
            declarations.push(define("card", "style", "", &[("image", table)]));
            let mut vm = vm(declarations, vec![Function::named("faded").body(&code)]);

            let faded = vm.call("faded", &[]).unwrap();
            assert_eq!(faded.values, [SurfaceValue::Nil]);
        }
    }

    /// The declarations that make `hand.it` with a block of the fields `block` over the picture of a file, which is a table of its names.
    fn held_over_a_file(block: &[(&'static str, Written)]) -> Vec<Statement> {
        let paper = Table(vec![("$type", Text("image")), ("$name", Text("paper"))]);
        let mut declarations = framed_and_held();
        declarations.extend([
            define("hand", "", "", &[("art", paper)]),
            define("it", "hand", "", &[("art", Table(block.to_vec()))]),
        ]);
        declarations
    }

    /// A style that holds a definition's block over the picture of a file, with the levels it has, what a scene then writes, and the levels and what two paths lead to after that.
    struct OverFile {
        written: Vec<Statement>,
        before: [SurfaceValue; 2],
        writes: Vec<Code>,
        after: [SurfaceValue; 2],
        paths: [&'static [&'static str]; 2],
        reads: [SurfaceValue; 2],
    }

    /// The ways that a style and every style hold `hand.it.art`, whose color is 7, with a block over it, a block beneath it or another property beside it.
    fn over_a_file() -> Vec<OverFile> {
        const COLOR: &[&str] = &["style", "card", "image", "color"];
        const OPACITY: &[&str] = &["style", "card", "image", "opacity"];
        const ABOVE: &[&str] = &["style", "image", "color"];
        let held = || [("image", Read(&["hand", "it", "art"]))];
        let block = |field, value| [("image", Table(vec![(field, Number(value))]))];
        let shown = |field, value| map(&[("image", map(&[(field, number(value))]))]);
        let picture = |color| {
            map(&[
                ("$type", text("image")),
                ("$name", text("paper")),
                ("color", number(color)),
            ])
        };
        let beside = |color| map(&[("image", picture(color)), ("padding", number(1))]);
        let mut paints = read(&["hand", "it", "art"]);
        paints.extend([Code::str("color"), Code::Int(9), Code::StoreIndex]);
        let mut fades = vec![Code::get("style"), Code::str("image")];
        fades.extend(table(&[("opacity", Number(5))], false));
        fades.push(Code::StoreIndex);
        vec![
            OverFile {
                written: vec![
                    define("card", "style", "", &held()),
                    amend("card", "style", &block("border", 2)),
                ],
                before: [shown("border", 2), map(&[])],
                writes: fades,
                after: [shown("border", 2), shown("opacity", 5)],
                paths: [COLOR, OPACITY],
                reads: [SurfaceValue::Nil, number(5)],
            },
            OverFile {
                written: vec![
                    define("card", "style", "", &held()),
                    amend("card", "style", &[("padding", Number(1))]),
                ],
                before: [beside(7), map(&[])],
                writes: paints.clone(),
                after: [beside(9), map(&[])],
                paths: [COLOR, OPACITY],
                reads: [number(9), SurfaceValue::Nil],
            },
            OverFile {
                written: vec![
                    amend("style", "", &held()),
                    define("card", "style", "", &block("border", 2)),
                ],
                before: [shown("border", 2), map(&[("image", SurfaceValue::Nil)])],
                writes: paints.clone(),
                after: [shown("border", 2), map(&[("image", SurfaceValue::Nil)])],
                paths: [COLOR, ABOVE],
                reads: [SurfaceValue::Nil, number(9)],
            },
            OverFile {
                written: vec![
                    amend("style", "", &block("opacity", 5)),
                    define("card", "style", "", &held()),
                    amend("card", "style", &block("border", 2)),
                ],
                before: [shown("border", 2), shown("opacity", 5)],
                writes: paints,
                after: [shown("border", 2), shown("opacity", 5)],
                paths: [COLOR, OPACITY],
                reads: [SurfaceValue::Nil, number(5)],
            },
        ]
    }

    #[test]
    fn a_block_of_a_definition_over_the_picture_of_a_file_is_a_value_in_a_style() {
        for case in over_a_file() {
            let held = held_over_a_file(&[("color", Number(7))]);
            let [first, second] = case.paths.map(|path| {
                let mut code = read(path);
                code.push(Code::Return);
                code
            });
            let mut vm = vm(
                [held, case.written].concat(),
                vec![
                    does("writes", &case.writes),
                    Function::named("first").body(&first),
                    Function::named("second").body(&second),
                ],
            );
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            for _ in 0..2 {
                assert_eq!(levels(&vm, "card"), case.before);
                vm.call("writes", &[]).unwrap();
                assert_eq!(levels(&vm, "card"), case.after);
                let reads = ["first", "second"].map(|name| vm.call(name, &[]).unwrap().values);
                assert_eq!(reads.concat(), case.reads);
                assert_eq!(
                    vm.define_of("style", &["card", "image"]),
                    Err(DefineError::NotDefined)
                );
                vm.load_snapshot(snapshot).unwrap();
            }
        }
    }

    #[test]
    fn a_table_that_new_made_in_a_block_over_a_picture_gives_its_own_fields_alone_in_a_style() {
        let origins: [&'static [&'static str]; 2] = [&["image", "framed"], &["image"]];
        for origin in origins {
            let tint = New(origin, vec![("src", Text("other.png"))]);
            let mut declarations = held_over_a_file(&[("color", Number(7)), ("tint", tint)]);
            let held = [("image", Read(&["hand", "it", "art"]))];
            declarations.push(define("card", "style", "", &held));
            let mut vm = vm(declarations, vec![]);
            let snapshot = vm.capture(SnapshotKind::Keyframe);

            let copy = map(&[
                ("$type", text("image")),
                ("$name", text("paper")),
                ("color", number(7)),
                ("tint", map(&[("src", text("other.png"))])),
            ]);
            for _ in 0..2 {
                assert_eq!(styled(&vm, &["card", "image"]), copy);
                vm.load_snapshot(snapshot).unwrap();
            }
        }
    }

    #[test]
    fn a_table_that_new_made_gives_its_own_fields_alone_outside_a_style() {
        let art = New(&["image", "framed"], vec![("src", Text("other.png"))]);
        let mut declarations = framed_and_held();
        declarations.push(define("hero", "", "", &[("art", art)]));
        let vm = vm(declarations, vec![]);

        assert_eq!(
            levels(&vm, "hero"),
            [map(&[("art", map(&[("src", text("other.png"))]))])]
        );
    }

    #[test]
    fn a_picture_in_a_style_that_new_made_gives_its_own_fields_alone_outside_a_style() {
        let art = New(&["image", "framed"], vec![("src", Text("other.png"))]);
        let worn = New(&["style", "card"], vec![("image", art)]);
        let mut declarations = framed_and_held();
        declarations.push(define("card", "style", "", &[("color", Number(7))]));
        declarations.push(define("hero", "", "", &[("worn", worn)]));
        let vm = vm(declarations, vec![]);

        let image = map(&[("src", text("other.png"))]);
        assert_eq!(
            levels(&vm, "hero"),
            [map(&[("worn", map(&[("image", image)]))])]
        );
    }

    #[test]
    fn a_name_replaces_a_field_that_the_parent_changed_in_the_definition_both_hold() {
        let tool = |art: Written| [("tool", Table(vec![("art", art)]))];
        let picture = Table(vec![("$type", Text("image")), ("$name", Text("paper"))]);
        let reads = |function: &str, name: &'static str, field: &'static str| {
            let mut code = read(&["hero", name, "tool"]);
            code.extend([Code::str("art"), Code::Index, Code::str(field)]);
            code.extend([Code::Index, Code::Return]);
            Function::named(function).body(&code)
        };
        let mut declarations = framed_and_held();
        declarations.extend([
            define("item", "", "", &[]),
            define("axe", "item", "", &[("art", Definition("image", "framed"))]),
            define(
                "hero",
                "",
                "",
                &[
                    ("tool", Definition("item", "axe")),
                    ("__storeProps", Table(vec![("1", Text("tool"))])),
                ],
            ),
            define("bob", "hero", "", &tool(Table(vec![("luck", Number(1))]))),
            define("tim", "hero", "bob", &tool(picture)),
            define(
                "tom",
                "hero",
                "bob",
                &tool(Table(vec![("speed", Number(2))])),
            ),
        ]);
        let mut vm = vm(
            declarations,
            vec![
                reads("named", "tim", "src"),
                reads("lost", "tim", "luck"),
                reads("joined", "tom", "luck"),
                reads("below", "tom", "src"),
            ],
        );

        assert_eq!(vm.call("named", &[]).unwrap().values, [SurfaceValue::Nil]);
        assert_eq!(vm.call("lost", &[]).unwrap().values, [SurfaceValue::Nil]);
        assert_eq!(vm.call("joined", &[]).unwrap().values, [number(1)]);
        assert_eq!(vm.call("below", &[]).unwrap().values, [text("framed.png")]);
    }

    #[test]
    fn an_override_with_the_name_of_a_picture_replaces_a_field_of_a_held_definition() {
        let picture = Table(vec![("$type", Text("image")), ("$name", Text("paper"))]);
        let mut code = read(&["hero", "bob", "tool"]);
        code.extend([Code::str("art"), Code::Index, Code::str("src")]);
        code.extend([Code::Index, Code::Return]);
        let mut vm = vm(
            vec![
                define("image", "", "", &[]),
                define("frame", "image", "", &[("src", Text("frame.png"))]),
                define("item", "", "", &[]),
                define("axe", "item", "", &[("art", Definition("image", "frame"))]),
                define("hero", "", "", &[("tool", Definition("item", "axe"))]),
                define("bob", "hero", "", &[("tool", Definition("item", "axe"))]),
                amend("bob", "hero", &[("tool", Table(vec![("art", picture)]))]),
            ],
            vec![Function::named("src").body(&code)],
        );

        assert_eq!(
            vm.define_of("hero", &["bob", "tool", "art"]),
            Err(DefineError::NotDefined)
        );
        assert_eq!(vm.call("src", &[]).unwrap().values, [SurfaceValue::Nil]);
    }

    #[test]
    fn a_clone_of_a_changed_definition_keeps_the_fields_that_an_override_cleared() {
        let mut declarations = bob_with_a_changed_axe();
        declarations.push(amend(
            "bob",
            "hero",
            &[("tool", Table(vec![("weight", Cleared)]))],
        ));
        let reads = |name: &str, copies: bool, field: &'static str| {
            let mut code = read(&["hero", "bob", "tool"]);
            if copies {
                code.push(Code::call_std("table.clone", 1));
            }
            code.extend([Code::str(field), Code::Index, Code::Return]);
            Function::named(name).body(&code)
        };
        let mut vm = vm(
            declarations,
            vec![
                reads("held", false, "weight"),
                reads("cloned", true, "weight"),
                reads("other", true, "reach"),
            ],
        );

        assert_eq!(vm.call("held", &[]).unwrap().values, [SurfaceValue::Nil]);
        assert_eq!(vm.call("cloned", &[]).unwrap().values, [SurfaceValue::Nil]);
        assert_eq!(vm.call("other", &[]).unwrap().values, [number(2)]);
    }

    #[test]
    fn a_field_whose_key_no_map_holds_takes_the_place_of_no_field_of_the_levels_above() {
        let keyed = |own: &[Code], ends: &[Code]| {
            let mut code = vec![Code::get("key")];
            code.extend(own.iter().cloned());
            code.extend(ends.iter().cloned());
            Statement::new(&code)
        };
        let held =
            |field: &str, value: i32| [Code::str(field), Code::Int(value), make_table(1, true)];
        let item = [
            &held("b", 2)[..],
            &[Code::str("")],
            &held("a", 1),
            &[make_table(2, false)],
        ];
        let list = [Code::Int(1), Code::Int(10), make_table(1, true)];
        let axe = [&list[..], &[make_table(1, false)]];
        let ends = |name: &str, kind: &str, last: Code| {
            [
                Code::str(name),
                Code::str(kind),
                Code::str(""),
                Code::call_std("__def", 4),
                last,
            ]
        };
        let vm = vm(
            vec![
                Statement::new(&[make_table(0, false), Code::global("key")]),
                keyed(&item.concat(), &ends("item", "", Code::global("item"))),
                keyed(&axe.concat(), &ends("axe", "item", Code::Pop)),
            ],
            vec![],
        );

        assert_eq!(
            levels(&vm, "axe"),
            [map(&[]), map(&[("", map(&[("a", number(1))]))])]
        );
    }

    #[test]
    fn a_walk_through_a_block_goes_on_from_a_key_that_it_cleared() {
        let stats = |fields: &[(&'static str, Written)]| [("stats", Table(fields.to_vec()))];
        let block = || read(&["item", "axe", "stats"]);
        let mut code = block();
        code.extend([Code::str("edge"), Code::Nil, Code::StoreIndex]);
        code.extend(block());
        code.extend([Code::str("edge"), Code::call_std("next", 2), Code::Return]);
        let mut vm = vm(
            vec![
                define("item", "", "", &stats(&[("luck", Number(5))])),
                define(
                    "axe",
                    "item",
                    "",
                    &stats(&[
                        ("edge", Number(3)),
                        ("luck", Number(6)),
                        ("speed", Number(1)),
                    ]),
                ),
            ],
            vec![Function::named("clears").body(&code)],
        );

        assert_eq!(
            vm.call("clears", &[]).unwrap().values,
            [text("speed"), number(1)]
        );
    }

    #[test]
    fn a_path_that_leads_to_no_definition_says_why() {
        let vm = vm(
            vec![define("item", "", "", &[("weight", Number(2))])],
            vec![],
        );

        assert_eq!(
            vm.define_of("item", &[]),
            Ok(DefineName {
                kind: None,
                name: b"item"[..].into()
            })
        );
        assert_eq!(vm.define_of("tool", &[]), Err(DefineError::UnknownGlobal));
        assert_eq!(
            vm.define_of("item", &["weight"]),
            Err(DefineError::NotDefined)
        );
        assert_eq!(
            vm.define_of("item", &["weight", "unit"]),
            Err(DefineError::NotTable { depth: 1 })
        );
    }

    #[test]
    fn definitions_that_inherit_from_one_another_or_hold_one_another_come_to_an_end() {
        let vm = vm(
            vec![
                define("item", "", "", &[]),
                define(
                    "axe",
                    "item",
                    "saw",
                    &[("other", Definition("item", "saw"))],
                ),
                define(
                    "saw",
                    "item",
                    "axe",
                    &[("other", Definition("item", "axe"))],
                ),
                amend(
                    "axe",
                    "item",
                    &[("other", Table(vec![("edge", Number(1))]))],
                ),
                amend(
                    "saw",
                    "item",
                    &[("other", Table(vec![("edge", Number(2))]))],
                ),
            ],
            vec![],
        );

        assert!(!levels(&vm, "axe").is_empty());
        assert!(!levels(&vm, "saw").is_empty());
    }

    #[test]
    fn a_field_nested_past_what_a_definition_follows_is_taken_as_it_is() {
        let nested = |statement: &[Code]| {
            let mut code = vec![Code::str("deep")];
            code.extend((0..4000).map(|_| Code::str("in")));
            code.push(Code::Int(1));
            code.extend((0..4000).map(|_| make_table(1, true)));
            code.push(make_table(1, false));
            code.extend(statement.iter().cloned());
            Statement::new(&code)
        };
        let ends = |name: &str, kind: &str, ends: &[Code]| {
            let mut code = vec![Code::str(name), Code::str(kind)];
            code.extend(ends.iter().cloned());
            nested(&code)
        };
        let defined = [Code::Nil, Code::call_std("__def", 4)];
        let amended = [Code::str("merge"), Code::call_std("__amend", 4), Code::Pop];
        let vm = vm(
            vec![
                ends(
                    "item",
                    "",
                    &[&defined[..], &[Code::global("item")]].concat(),
                ),
                ends("axe", "item", &[&defined[..], &[Code::Pop]].concat()),
                ends("axe", "item", &amended),
            ],
            vec![],
        );

        assert_eq!(found(&vm, "axe").levels.len(), 2);
    }

    /// The function `name`, which does what `statement` does.
    fn does(name: &str, code: &[Code]) -> Function {
        Function::named(name).body(&[code, &[Code::Nil, Code::Return]].concat())
    }

    /// `define kind.name as parent { … }` where the kind can have others beneath it, as code.
    fn define_beneath(
        name: &str,
        kind: &str,
        parent: &str,
        fields: &[(&'static str, Written)],
    ) -> Vec<Code> {
        let mut code = table(fields, false);
        code.extend([
            Code::str(name),
            Code::str(kind),
            Code::str(parent),
            Code::call_std("__defs", 4),
            Code::Pop,
        ]);
        code
    }

    /// What a host reads of the definitions, and what a script reads of a tool that changes one.
    fn seen(vm: &mut Vm<CorpusHost>) -> (Vec<Define>, Vec<SurfaceValue>) {
        let tool = ["edge", "reach"].map(|field| vm.call(field, &[]).unwrap().values);
        (vm.defines(), tool.concat())
    }

    #[test]
    fn a_table_that_the_story_puts_in_a_held_definition_is_given_whole_beside_a_picture() {
        let picture = |name| vec![("$type", Text("image")), ("$name", Text(name))];
        let luck = || vec![("luck", Number(5))];
        let cases = [
            (picture("paper"), ("edge", Number(7)), picture("mia")),
            (luck(), ("art", Table(picture("paper"))), luck()),
        ];
        let expected = [
            map(&[("$type", text("image")), ("$name", text("mia"))]),
            map(&[("luck", number(5))]),
        ];
        for ((held, stated, put), given) in cases.into_iter().zip(expected) {
            let mut code = read(&["hero", "bob", "tool"]);
            code.push(Code::str("art"));
            code.extend(table(&put, false));
            code.push(Code::StoreIndex);
            let mut vm = vm(
                vec![
                    define(
                        "item",
                        "",
                        "",
                        &[("__storeProps", Table(vec![("1", Text("art"))]))],
                    ),
                    define("axe", "item", "", &[("art", Table(held))]),
                    define("hero", "", "", &[("tool", Definition("item", "axe"))]),
                    define("bob", "hero", "", &[("tool", Table(vec![stated]))]),
                ],
                vec![does("puts", &code)],
            );

            vm.call("puts", &[]).unwrap();
            assert_eq!(at(&levels(&vm, "bob")[0], &["tool", "art"]), given);
        }
    }

    #[test]
    fn a_story_goes_back_to_the_definitions_it_had_and_defines_again_as_it_did() {
        let reads = |field: &'static str| {
            let mut code = read(&["hero", "bob", "tool", field]);
            code.push(Code::Return);
            Function::named(field).body(&code)
        };
        let amend_axe = {
            let mut code = table(&[("edge", Cleared), ("reach", Number(9))], false);
            code.extend([
                Code::str("axe"),
                Code::str("item"),
                Code::str("merge"),
                Code::Nil,
                Code::Nil,
                Code::True,
                Code::call_std("__amend", 7),
                Code::Pop,
            ]);
            code
        };
        let change = |code: Vec<Code>| does("changes", &code);
        let changes = [
            change(amend_axe),
            change(define_beneath("axe", "item", "", &[("edge", Number(20))])),
            change(define_beneath("late", "item", "", &[("weight", Number(1))])),
            change(define_beneath(
                "saw",
                "item",
                "axe",
                &[("teeth", Number(4))],
            )),
        ];

        for kind in [SnapshotKind::Delta, SnapshotKind::Keyframe] {
            for changes in &changes {
                let mut vm = vm(
                    bob_with_a_changed_axe(),
                    vec![
                        reads("edge"),
                        reads("reach"),
                        does(
                            "waits",
                            &define_beneath("bow", "item", "late", &[("draw", Number(6))]),
                        ),
                        changes.clone(),
                    ],
                );
                vm.capture(SnapshotKind::Keyframe);
                vm.call("waits", &[]).unwrap();
                let before = seen(&mut vm);
                let snapshot = vm.capture(kind);
                let digest = |vm: &mut Vm<CorpusHost>| {
                    let kinds = [SnapshotKind::Delta, SnapshotKind::Keyframe];
                    let [near, whole] = kinds.map(|kind| {
                        let here = vm.capture(kind);
                        vm.snapshot_digest(here)
                    });
                    assert_eq!(near, whole);
                    near
                };
                let digest_before = digest(&mut vm);
                assert_eq!(vm.snapshot_digest(snapshot), digest_before);

                vm.call("changes", &[]).unwrap();
                let after = seen(&mut vm);
                assert_ne!(after, before);
                let digest_after = digest(&mut vm);
                assert_ne!(digest_after, digest_before);

                vm.restore(snapshot, Placement::Translated).unwrap();
                assert_eq!(digest(&mut vm), digest_before);
                assert_eq!(seen(&mut vm), before);

                vm.restore(snapshot, Placement::Translated).unwrap();
                vm.call("changes", &[]).unwrap();
                assert_eq!(seen(&mut vm), after);
                assert_eq!(digest(&mut vm), digest_after);
            }
        }
    }

    #[test]
    fn a_definition_that_waits_for_another_waits_again_once_the_story_went_back() {
        let late = define_beneath("late", "item", "", &[("weight", Number(1))]);
        let bow = define_beneath("bow", "item", "late", &[("draw", Number(6))]);
        let mut vm = vm(
            vec![define("item", "", "", &[("weight", Number(5))])],
            vec![does("waits", &bow), does("comes", &late)],
        );
        let alone = [map(&[("draw", number(6))]), map(&[("weight", number(5))])];
        let below = [
            map(&[("draw", number(6))]),
            map(&[("weight", number(1))]),
            map(&[("weight", number(5))]),
        ];

        vm.call("waits", &[]).unwrap();
        let snapshot = vm.capture(SnapshotKind::Keyframe);
        assert_eq!(levels(&vm, "bow"), alone);
        for _ in 0..2 {
            vm.call("comes", &[]).unwrap();
            assert_eq!(levels(&vm, "bow"), below);
            vm.restore(snapshot, Placement::Translated).unwrap();
            assert_eq!(levels(&vm, "bow"), alone);
        }
    }

    #[test]
    fn a_definition_of_a_later_version_still_waits_once_an_older_snapshot_came_back() {
        let late = define_beneath("late", "item", "", &[("weight", Number(1))]);
        let bow = define_beneath("bow", "item", "late", &[("draw", Number(6))]);
        let comes = does("comes", &late);
        let was = story(vec![], vec![comes.clone()]);
        let now = story(
            vec![
                define("item", "", "", &[("weight", Number(5))]),
                Statement::new(&bow),
            ],
            vec![comes],
        );
        let mut vm = vm_of(&was);
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&now.pack_anew(&was)).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();
        vm.call("comes", &[]).unwrap();

        let below = [
            map(&[("draw", number(6))]),
            map(&[("weight", number(1))]),
            map(&[("weight", number(5))]),
        ];
        assert_eq!(levels(&vm, "bow"), below);
    }

    #[test]
    fn a_tracked_call_lists_each_table_that_a_block_reads_its_fields_from() {
        let stats = |fields: &[(&'static str, Written)]| [("stats", Table(fields.to_vec()))];
        let axe = [Code::get("item"), Code::str("axe"), Code::Index];
        let own = [Code::str("stats"), Code::Index, Code::Return];
        let above = [Code::get("item"), Code::str("stats"), Code::Index];
        let replace = [
            Code::get("item"),
            Code::str("stats"),
            Code::str("speed"),
            Code::Int(8),
            Code::MakeTable { pairs: 1 },
            Code::StoreIndex,
            Code::Void,
            Code::Return,
        ];
        let speed = [Code::get("block.speed"), Code::Return];
        let functions = vec![
            Function::named("block").body(&[&axe[..], &own].concat()),
            Function::named("above").body(&[&above[..], &[Code::Return]].concat()),
            Function::named("replace").body(&replace),
            Function::named("speed").parameters(&["block"]).body(&speed),
        ];
        let kind = define("item", "", "", &stats(&[("speed", Number(1))]));
        let of_kind = define("axe", "item", "", &stats(&[("luck", Number(9))]));
        let mut vm = vm(vec![kind, of_kind], functions);
        vm.track_changes(Tracking::On);
        let call = |vm: &mut Vm<CorpusHost>, name: &str, arguments: &[Argument]| {
            vm.call_tracked(name, arguments, OnError::Stops).unwrap()
        };
        let table = |value: &ValueRef| {
            let ValueRef::Table(table) = value else {
                panic!("{value:?}")
            };
            *table
        };

        let above = table(&call(&mut vm, "above", &[]).values[0]);
        let block = call(&mut vm, "block", &[]).values.remove(0);
        let read = call(&mut vm, "speed", &[Argument::from(block.clone())]);
        assert_eq!(read.values, [ValueRef::Scalar(Scalar::Number(1.0))]);
        assert!(read.reads.tables.contains(&table(&block)));
        assert!(read.reads.tables.contains(&above));

        vm.take_changes();
        call(&mut vm, "replace", &[]);
        let changed = vm.take_changes().tables;
        assert!(
            changed
                .iter()
                .any(|table| read.reads.tables.contains(table))
        );
        let again = call(&mut vm, "speed", &[Argument::from(block)]);
        assert_eq!(again.values, [ValueRef::Scalar(Scalar::Number(8.0))]);
    }
}
