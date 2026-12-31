//! The story's definitions: what a `define` and an `override` make, and how the VM gives them as plain data.
//!
//! Each test packs the declarations that the compiler writes for a script and reads what stands once they ran. The corpus holds what a script reads of its definitions; what is here is what no script can tell alone, or what no compiler writes.

extern crate alloc;

#[cfg(test)]
mod define {
    use alloc::sync::Arc;

    use spark_corpus::{Code, CorpusHost, Function, Packed, Statement};
    use spark_program::Program;
    use spark_vm::{Define, DefineError, DefineName, SurfaceValue, Vm, VmOptions};

    /// A value that a script writes in a definition.
    #[derive(Clone, Debug)]
    enum Written {
        Number(i32),
        /// The mark of a property that an `override` clears.
        Cleared,
        /// The definition of this kind and name.
        Definition(&'static str, &'static str),
        /// A table of fields.
        Table(Vec<(&'static str, Self)>),
    }

    use Written::{Cleared, Definition, Number, Table};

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
        let mut code = table(fields, false);
        code.extend([
            Code::str(name),
            Code::str(kind),
            Code::str("merge"),
            Code::Nil,
            Code::Nil,
            Code::True,
            Code::call_std("__amend", 7),
            Code::Pop,
        ]);
        Statement::new(&code)
    }

    fn vm(declarations: Vec<Statement>, functions: Vec<Function>) -> Vm<CorpusHost> {
        let mut story = Packed::new();
        for declaration in declarations {
            story.declare(declaration);
        }
        for function in functions {
            story.function(function);
        }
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

    #[test]
    fn a_changed_definition_follows_the_definition_it_changes_when_a_later_block_writes_that() {
        let vm = vm(
            vec![
                define("item", "", "", &[]),
                define(
                    "axe",
                    "item",
                    "",
                    &[("edge", Number(3)), ("weight", Number(1))],
                ),
                define(
                    "hero",
                    "",
                    "",
                    &[
                        ("tool", Definition("item", "axe")),
                        ("__storeProps", Table(vec![])),
                    ],
                ),
                amend("axe", "item", &[("edge", Number(8)), ("weight", Cleared)]),
            ],
            vec![],
        );

        assert_eq!(levels(&vm, "axe"), [map(&[("edge", number(8))]), map(&[])]);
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
}
