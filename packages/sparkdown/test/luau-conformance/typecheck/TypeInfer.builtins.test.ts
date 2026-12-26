import { NEW_SOLVER_GUARD_REASON, portUpstreamFile } from "./portedCases";

portUpstreamFile("TypeInfer.builtins.test.cpp", [
  {
    name: "math_things_are_defined",
    fixture: "BuiltinsFixture",
    source: `
        local a00 = math.frexp
        local a01 = math.ldexp
        local a02 = math.fmod
        local a03 = math.modf
        local a04 = math.pow
        local a05 = math.exp
        local a06 = math.floor
        local a07 = math.abs
        local a08 = math.sqrt
        local a09 = math.log
        local a10 = math.log10
        local a11 = math.rad
        local a12 = math.deg
        local a13 = math.sin
        local a14 = math.cos
        local a15 = math.tan
        local a16 = math.sinh
        local a17 = math.cosh
        local a18 = math.tanh
        local a19 = math.atan
        local a20 = math.acos
        local a21 = math.asin
        local a22 = math.atan2
        local a23 = math.ceil
        local a24 = math.min
        local a25 = math.max
        local a26 = math.pi
        local a27 = math.huge
        local a28 = math.nan
        local a29 = math.e
        local a30 = math.phi
        local a31 = math.sqrt2
        local a32 = math.tau
        local a33 = math.randomseed
        local a34 = math.random
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "next_iterator_should_infer_types_and_type_check",
    fixture: "BuiltinsFixture",
    source: `
        local a: string, b: number = next({ 1 })

        local s = "foo"
        local t = { [s] = 1 }
        local c: string?, d: number = next(t)
    `,
    expect: [{ errors: 1 }],
  },
  {
    name: "pairs_iterator_should_infer_types_and_type_check",
    fixture: "BuiltinsFixture",
    source: `
        type Map<K, V> = { [K]: V }
        local map: Map<string, number> = { ["foo"] = 1, ["bar"] = 2, ["baz"] = 3 }

        local it: (Map<string, number>, string | nil) -> (string?, number), t: Map<string, number>, i: nil = pairs(map)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "ipairs_iterator_should_infer_types_and_type_check",
    fixture: "BuiltinsFixture",
    source: `
        type Map<K, V> = { [K]: V }
        local array: Map<number, string> = { "foo", "bar", "baz" }

        local it: (Map<number, string>, number) -> (number?, string), t: Map<number, string>, i: number = ipairs(array)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_dot_remove_optionally_returns_generic",
    fixture: "BuiltinsFixture",
    source: `
        local t = { 1 }
        local n = table.remove(t, 7)
    `,
    expect: [{ errors: 0 }, { type: "n", equals: "number?" }],
  },
  {
    name: "table_concat_returns_string",
    fixture: "BuiltinsFixture",
    source: `
        local r = table.concat({1,2,3,4}, ",", 2);
    `,
    expect: [{ errors: 0 }, { type: "r", equals: "string" }],
  },
  {
    name: "sort",
    fixture: "BuiltinsFixture",
    source: `
        local t = {1, 2, 3};
        table.sort(t)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "sort_with_predicate",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        local t = {1, 2, 3}
        local function p(a: number, b: number) return a < b end
        table.sort(t, p)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "sort_with_bad_predicate",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        --!strict
        local t = {'one', 'two', 'three'}
        local function p(a: number, b: number) return a < b end
        table.sort(t, p)
    `,
    expect: [],
  },
  {
    name: "strings_have_methods",
    fixture: "Fixture",
    source: `
        local s = ("RoactHostChangeEvent(%s)"):format("hello")
    `,
    expect: [{ errors: 0 }, { type: "s", equals: "string" }],
  },
  {
    name: "math_max_variatic",
    fixture: "BuiltinsFixture",
    source: `
        local n = math.max(1,2,3,4,5,6,7,8,9,0)
    `,
    expect: [{ errors: 0 }, { type: "n", equals: "number" }],
  },
  {
    name: "math_max_checks_for_numbers",
    fixture: "BuiltinsFixture",
    source: `
        local n = math.max(1,2,"3")
    `,
    expect: [{ errors: "some" }, { error: 0, message: "Expected this to be 'number', but got 'string'" }],
  },
  {
    name: "builtin_tables_sealed",
    fixture: "BuiltinsFixture",
    source: `
        local b = bit32
    `,
    expect: [{ type: "b" }, { type: "b", kind: "TableType" }, { type: "b", tableState: "Sealed" }],
  },
  {
    name: "lua_51_exported_globals_all_exist",
    fixture: "BuiltinsFixture",
    source: `
        local v__G = _G
        local v_string_sub = string.sub
        local v_string_upper = string.upper
        local v_string_len = string.len
        local v_string_rep = string.rep
        local v_string_find = string.find
        local v_string_match = string.match
        local v_string_char = string.char
        local v_string_gmatch = string.gmatch
        local v_string_reverse = string.reverse
        local v_string_byte = string.byte
        local v_string_format = string.format
        local v_string_gsub = string.gsub
        local v_string_lower = string.lower

        local v_xpcall = xpcall

        --local v_package_loadlib = package.loadlib
        --local v_package_loaders_1_ = package.loaders[1]
        --local v_package_loaders_2_ = package.loaders[2]
        --local v_package_loaders_3_ = package.loaders[3]
        --local v_package_loaders_4_ = package.loaders[4]

        local v_tostring = tostring
        local v_print = print

        --local v_os_exit = os.exit
        --local v_os_setlocale = os.setlocale
        local v_os_date = os.date
        --local v_os_getenv = os.getenv
        local v_os_difftime = os.difftime
        --local v_os_remove = os.remove
        local v_os_time = os.time
        --local v_os_clock = os.clock
        --local v_os_tmpname = os.tmpname
        --local v_os_rename = os.rename
        --local v_os_execute = os.execute

        local v_unpack = unpack
        local v_require = require
        local v_getfenv = getfenv
        local v_setmetatable = setmetatable
        local v_next = next
        local v_assert = assert
        local v_tonumber = tonumber

        --local v_io_lines = io.lines
        --local v_io_write = io.write
        --local v_io_close = io.close
        --local v_io_flush = io.flush
        --local v_io_open = io.open
        --local v_io_output = io.output
        --local v_io_type = io.type
        --local v_io_read = io.read
        --local v_io_stderr = io.stderr
        --local v_io_stdin = io.stdin
        --local v_io_input = io.input
        --local v_io_stdout = io.stdout
        --local v_io_popen = io.popen
        --local v_io_tmpfile = io.tmpfile

        local v_rawequal = rawequal
        --local v_collectgarbage = collectgarbage
        local v_getmetatable = getmetatable
        local v_rawset = rawset

        local v_math_log = math.log
        local v_math_max = math.max
        local v_math_acos = math.acos
        local v_math_huge = math.huge
        local v_math_ldexp = math.ldexp
        local v_math_pi = math.pi
        local v_math_cos = math.cos
        local v_math_tanh = math.tanh
        local v_math_pow = math.pow
        local v_math_deg = math.deg
        local v_math_tan = math.tan
        local v_math_cosh = math.cosh
        local v_math_sinh = math.sinh
        local v_math_random = math.random
        local v_math_randomseed = math.randomseed
        local v_math_frexp = math.frexp
        local v_math_ceil = math.ceil
        local v_math_floor = math.floor
        local v_math_rad = math.rad
        local v_math_abs = math.abs
        local v_math_sqrt = math.sqrt
        local v_math_modf = math.modf
        local v_math_asin = math.asin
        local v_math_min = math.min
        --local v_math_mod = math.mod
        local v_math_fmod = math.fmod
        local v_math_log10 = math.log10
        local v_math_atan2 = math.atan2
        local v_math_exp = math.exp
        local v_math_sin = math.sin
        local v_math_atan = math.atan

        --local v_debug_getupvalue = debug.getupvalue
        --local v_debug_debug = debug.debug
        --local v_debug_sethook = debug.sethook
        --local v_debug_getmetatable = debug.getmetatable
        --local v_debug_gethook = debug.gethook
        --local v_debug_setmetatable = debug.setmetatable
        --local v_debug_setlocal = debug.setlocal
        --local v_debug_traceback = debug.traceback
        --local v_debug_setfenv = debug.setfenv
        --local v_debug_getinfo = debug.getinfo
        --local v_debug_setupvalue = debug.setupvalue
        --local v_debug_getlocal = debug.getlocal
        --local v_debug_getregistry = debug.getregistry
        --local v_debug_getfenv = debug.getfenv

        local v_pcall = pcall

        --local v_table_setn = table.setn
        local v_table_insert = table.insert
        --local v_table_getn = table.getn
        --local v_table_foreachi = table.foreachi
        local v_table_maxn = table.maxn
        --local v_table_foreach = table.foreach
        local v_table_concat = table.concat
        local v_table_sort = table.sort
        local v_table_remove = table.remove

        local v_newproxy = newproxy
        local v_type = type

        local v_coroutine_resume = coroutine.resume
        local v_coroutine_yield = coroutine.yield
        local v_coroutine_status = coroutine.status
        local v_coroutine_wrap = coroutine.wrap
        local v_coroutine_create = coroutine.create
        local v_coroutine_running = coroutine.running

        local v_select = select
        local v_gcinfo = gcinfo
        local v_pairs = pairs
        local v_rawget = rawget
        local v_loadstring = loadstring
        local v_ipairs = ipairs
        local v__VERSION = _VERSION
        --local v_dofile = dofile
        local v_setfenv = setfenv
        --local v_load = load
        local v_error = error
        --local v_loadfile = loadfile
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "setmetatable_unpacks_arg_types_correctly",
    fixture: "BuiltinsFixture",
    source: `
        setmetatable({}, setmetatable({}, {}))
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "setmetatable_on_union_of_tables",
    fixture: "BuiltinsFixture",
    source: `
        type A = {tag: "A", x: number}
        type B = {tag: "B", y: string}

        type T = A | B

        type X = typeof(
            setmetatable({} :: T, {})
        )
    `,
    expect: [{ errors: 0 }, { alias: "X", equals: "setmetatable<A, {  }> | setmetatable<B, {  }>" }],
  },
  {
    name: "table_insert_correctly_infers_type_of_array_2_args_overload",
    fixture: "BuiltinsFixture",
    source: `
        local t = {}
        table.insert(t, "foo")
        local s = t[1]
    `,
    expect: [{ errors: 0 }, { type: "s", sameAs: { builtin: "string" } }],
  },
  {
    name: "table_insert_correctly_infers_type_of_array_3_args_overload",
    fixture: "BuiltinsFixture",
    source: `
        local t = {}
        table.insert(t, 1, "foo")
        local s = t[1]
    `,
    expect: [{ errors: 0 }, { type: "s", equals: "string" }],
  },
  {
    name: "table_pack",
    fixture: "BuiltinsFixture",
    source: `
        local t = table.pack(1, "foo", true)
    `,
    expect: [{ errors: 0 }, { type: "t", equals: "{ [number]: boolean | number | string, n: number }" }],
  },
  {
    name: "table_pack_variadic",
    fixture: "BuiltinsFixture",
    source: `
--!strict
function f(): (string, ...number)
    return "str", 2, 3, 4
end

local t = table.pack(f())
    `,
    expect: [{ errors: 0 }, { type: "t", equals: "{ [number]: number | string, n: number }" }],
  },
  {
    name: "table_pack_reduce_1",
    fixture: "BuiltinsFixture",
    source: `
        local t = table.pack(1, 2, true)
    `,
    expect: [{ errors: 0 }, { type: "t", equals: "{ [number]: boolean | number, n: number }" }],
  },
  {
    name: "table_pack_reduce_2",
    fixture: "BuiltinsFixture",
    source: `
        local t = table.pack("a", "b", "c")
    `,
    expect: [{ errors: 0 }, { type: "t", equals: "{ [number]: string | string | string, n: number }" }],
  },
  {
    name: "gcinfo",
    fixture: "BuiltinsFixture",
    source: `
        local n = gcinfo()
    `,
    expect: [{ errors: 0 }, { type: "n", equals: "number" }],
  },
  {
    name: "getfenv",
    fixture: "BuiltinsFixture",
    source: `getfenv(1)`,
    expect: [{ errors: 0 }],
  },
  {
    name: "os_time_takes_optional_date_table",
    fixture: "BuiltinsFixture",
    source: `
        local n1 = os.time()
        local n2 = os.time({ year = 2020, month = 4, day = 20 })
        local n3 = os.time({ year = 2020, month = 4, day = 20, hour = 0, min = 0, sec = 0, isdst = true })
    `,
    expect: [
      { errors: 0 },
      { type: "n1", equals: "number" },
      { type: "n2", equals: "number" },
      { type: "n3", equals: "number" },
    ],
  },
  {
    name: "thread_is_a_type",
    fixture: "BuiltinsFixture",
    source: `
        local co = coroutine.create(function() end)
    `,
    expect: [{ errors: 0 }, { type: "co", equals: "thread" }],
  },
  {
    name: "buffer_is_a_type",
    fixture: "BuiltinsFixture",
    source: `
        local b = buffer.create(10)
    `,
    expect: [{ errors: 0 }, { type: "b", equals: "buffer" }],
  },
  {
    name: "coroutine_resume_anything_goes",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function nifty(x, y)
            print(x, y)
            local z = coroutine.yield(1, 2)
            print(z)
            return 42
        end

        local co = coroutine.create(nifty)
        local x, y = coroutine.resume(co, 1, 2)
        local answer = coroutine.resume(co, 3)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "coroutine_wrap_anything_goes",
    fixture: "BuiltinsFixture",
    source: `
        --!nonstrict
        local function nifty(x, y)
            print(x, y)
            local z = coroutine.yield(1, 2)
            print(z)
            return 42
        end

        local f = coroutine.wrap(nifty)
        local x, y = f(1, 2)
        local answer = f(3)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "setmetatable_should_not_mutate_persisted_types",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking on the new solver" },
    source: `
        local string = string

        setmetatable(string, {})
    `,
    expect: [],
  },
  {
    name: "string_format_arg_types_inference",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        --!strict
        function f(a, b, c)
            return string.format("%f %d %s", a, b, c)
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(number, number, string) -> string" }],
  },
  {
    name: "string_format_arg_count_mismatch",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        string.format("%f %d %s")
        string.format("%s", "hi", 42)
        string.format("%s", "hi", 42, ...)
        string.format("%s", "hi", ...)
    `,
    expect: [{ errors: 3 }, { error: 0, line: 2 }, { error: 1, line: 3 }, { error: 2, line: 4 }],
  },
  {
    name: "string_format_correctly_ordered_types",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking on the new solver: CLI-115690" },
    source: `
        --!strict
        string.format("%s", 123)
    `,
    expect: [],
  },
  {
    name: "string_format_tostring_specifier",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        string.format("%* %* %* %*", "string", 1, true, function() end)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "string_format_tostring_specifier_type_constraint",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x): string
            local _ = string.format("%*", x)
            return x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "(string) -> string" }],
  },
  {
    name: "xpcall",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local a, b, c = xpcall(
            function() return 5, true end,
            function(e) return 0, false end
        )
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "boolean" },
      { type: "b", equals: "number" },
      { type: "c", equals: "boolean" },
    ],
  },
  {
    name: "pcall_returns_at_least_two_value_but_function_returns_nothing",
    fixture: "BuiltinsFixture",
    source: `
        local function f(): () end
        local ok, res = pcall(f)
    `,
    expect: [{ errors: 0 }, { type: "ok", equals: "boolean" }, { type: "res", equals: "unknown" }],
  },
  {
    name: "trivial_select",
    fixture: "BuiltinsFixture",
    source: `
        local a:number = select(1, 42)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "see_thru_select",
    fixture: "BuiltinsFixture",
    source: `
        local a:number, b:boolean = select(2,"hi", 10, true)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "see_thru_select_count",
    fixture: "BuiltinsFixture",
    source: `
        local a = select("#","hi", 10, true)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "select_with_decimal_argument_is_rounded_down",
    fixture: "BuiltinsFixture",
    source: `
        local a: number, b: boolean = select(2.9, "foo", 1, true)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "bad_select_should_not_crash",
    fixture: "BuiltinsFixture",
    source: `
        do end
        local _ = function(l0,...)
        end
        local _ = function()
            _(_);
            _ += select(_())
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, location: [6, 17, 6, 23] },
      { error: 0, code: "CountMismatch" },
      { error: 0, code: "CountMismatch", fields: { expected: 1 } },
      { error: 0, code: "CountMismatch", fields: { actual: 0 } },
    ],
  },
  {
    name: "select_way_out_of_range",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking on the new solver: CLI-115720" },
    source: `
        select(5432598430953240958)
    `,
    expect: [],
  },
  {
    name: "select_slightly_out_of_range",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking on the new solver: CLI-115720" },
    source: `
        select(3, "a", 1)
    `,
    expect: [],
  },
  {
    name: "select_with_variadic_typepack_tail",
    fixture: "BuiltinsFixture",
    source: `
        --!nonstrict
        local function f(...)
            return ...
        end

        local foo, bar, baz, quux = select(1, f("foo", true))
    `,
    expect: [
      { errors: 0 },
      { type: "foo", equals: "any" },
      { type: "bar", equals: "any" },
      { type: "baz", equals: "any" },
      { type: "quux", equals: "any" },
    ],
  },
  {
    name: "select_with_variadic_typepack_tail_and_string_head",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking on the new solver: CLI-115720" },
    source: `
        --!nonstrict
        local function f(...)
            return ...
        end

        local foo, bar, baz, quux = select(1, "foo", f("bar", true))
    `,
    expect: [],
  },
  {
    name: "string_format_as_method",
    fixture: "Fixture",
    source: `local _ = ('%s'):format(5)`,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "string" } },
      { error: 0, code: "TypeMismatch" },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "number" } },
      { error: 0, code: "TypeMismatch" },
    ],
  },
  {
    name: "string_format_trivial_arity",
    fixture: "BuiltinsFixture",
    source: `
        string.format()
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Argument count mismatch. Function 'string.format' expects at least 1 argument, but none are specified" },
    ],
  },
  {
    name: "string_format_use_correct_argument",
    fixture: "Fixture",
    source: `
        local _ = ("%s"):format("%d", "hello")
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Argument count mismatch. Function expects 2 arguments, but 3 are specified" },
    ],
  },
  {
    name: "string_format_use_correct_argument2",
    fixture: "Fixture",
    source: `
        local _ = ("%s %d").format("%d %s", "A type error", 2)
    `,
    expect: [
      { errors: 2 },
      { error: 0, message: "Expected this to be 'number', but got 'string'" },
      { error: 1, message: "Expected this to be 'string', but got 'number'" },
    ],
  },
  {
    name: "string_format_use_correct_argument3",
    fixture: "BuiltinsFixture",
    source: `
        local s1 = string.format("%d")
        local s2 = string.format("%d", 1)
        local s3 = string.format("%d", 1, 2)
    `,
    expect: [
      { errors: 2 },
      { error: 0, message: "Argument count mismatch. Function expects 2 arguments, but only 1 is specified" },
      { error: 1, message: "Argument count mismatch. Function expects 2 arguments, but 3 are specified" },
    ],
  },
  {
    name: "debug_traceback_is_crazy",
    fixture: "BuiltinsFixture",
    source: `
        function f(co: thread)
            -- debug.traceback takes thread?, message?, level? - yes, all optional!
            debug.traceback()
            debug.traceback(nil, 1)
            debug.traceback("msg")
            debug.traceback("msg", 1)
            debug.traceback(co)
            debug.traceback(co, "msg")
            debug.traceback(co, "msg", 1)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "debug_info_is_crazy",
    fixture: "BuiltinsFixture",
    source: `
        function f(co: thread, f: () -> ())
            -- debug.info takes thread?, level, options or function, options
            debug.info(1, "n")
            debug.info(co, 1, "n")
            debug.info(f, "n")
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "aliased_string_format",
    fixture: "BuiltinsFixture",
    source: `
        local fmt = string.format
        local s = fmt("%d", "oops")
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Expected this to be 'number', but got 'string'" }],
  },
  {
    name: "string_lib_self_noself",
    fixture: "BuiltinsFixture",
    source: `
        --!nonstrict
        local a1 = string.byte("abcdef", 2)
        local a2 = string.find("abcdef", "def")
        local a3 = string.gmatch("ab ab", "%a+")
        local a4 = string.gsub("abab", "ab", "cd")
        local a5 = string.len("abc")
        local a6 = string.match("12 ab", "%d+ %a+")
        local a7 = string.rep("a", 10)
        local a8 = string.sub("abcd", 1, 2)
        local a9 = string.split("a,b,c", ",")
        local a0 = string.packsize("ff")
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "gmatch_definition",
    fixture: "BuiltinsFixture",
    source: `
        local a, b, c = ("hey"):gmatch("(.)(.)(.)")()

        for c in ("hey"):gmatch("(.)") do
            print(c:upper())
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "select_on_variadic",
    fixture: "BuiltinsFixture",
    source: `
        local function f(): (number, ...(boolean | number))
            return 100, true, 1
        end

        local a, b, c = select(f())
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "any" }, { type: "b", equals: "any" }, { type: "c", equals: "any" }],
  },
  {
    name: "string_format_report_all_type_errors_at_correct_positions",
    fixture: "BuiltinsFixture",
    source: `
        ("%s%d%s"):format(1, "hello", true)
        string.format("%s%d%s", 1, "hello", true)
    `,
    expect: [
      { errors: 6 },
      { error: 0, location: [1, 26, 1, 27] },
      { error: 0, mismatch: { wanted: { builtin: "string" }, given: { builtin: "number" } } },
      { error: 1, location: [1, 29, 1, 36] },
      { error: 1, mismatch: { wanted: { builtin: "number" }, given: { builtin: "string" } } },
      { error: 2, location: [1, 38, 1, 42] },
      { error: 2, mismatch: { wanted: { builtin: "string" }, given: { builtin: "boolean" } } },
      { error: 3, location: [2, 32, 2, 33] },
      { error: 3, mismatch: { wanted: { builtin: "string" }, given: { builtin: "number" } } },
      { error: 4, location: [2, 35, 2, 42] },
      { error: 4, mismatch: { wanted: { builtin: "number" }, given: { builtin: "string" } } },
      { error: 5, location: [2, 44, 2, 48] },
      { error: 5, mismatch: { wanted: { builtin: "string" }, given: { builtin: "boolean" } } },
    ],
  },
  {
    name: "tonumber_returns_optional_number_type",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local b: number = tonumber('asdf')
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Expected this to be 'number', but got 'number?'; \n`nil` is not a subtype of `number`" },
    ],
  },
  {
    name: "tonumber_returns_optional_number_type2",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local b: number = tonumber('asdf') or 1
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "dont_add_definitions_to_persistent_types",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking on the new solver, as the test makes no sense with type states" },
    source: `
        local f = math.sin
        local function g(x) return math.sin(x) end
        f = g
    `,
    expect: [],
  },
  {
    name: "assert_removes_falsy_types",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x: (number | boolean)?)
            return assert(x)
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "((boolean | number)?) -> number | true" }],
  },
  {
    name: "assert_removes_falsy_types2",
    fixture: "BuiltinsFixture",
    source: `
        local function f(x: (number | boolean)?): number | true
            return assert(x)
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "((boolean | number)?) -> number | true" }],
  },
  {
    name: "assert_removes_falsy_types3",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local function f(x: (number | boolean)?)
            assert(x)
            return x
        end
    `,
    expect: [{ errors: 0 }, { type: "f", equals: "((boolean | number)?) -> number | true" }],
  },
  {
    name: "assert_removes_falsy_types_even_from_type_pack_tail_but_only_for_the_first_type",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking on the new solver" },
    source: `
        local function f(...: number?)
            return assert(...)
        end
    `,
    expect: [],
  },
  {
    name: "assert_returns_false_and_string_iff_it_knows_the_first_argument_cannot_be_truthy",
    fixture: "BuiltinsFixture",
    skip: { newSolver: "upstream returns before checking on the new solver: CLI-114134 - egraph simplification" },
    source: `
        local function f(x: nil)
            return assert(x, "hmm")
        end
    `,
    expect: [],
  },
  {
    name: "table_freeze_is_generic",
    fixture: "BuiltinsFixture",
    source: `
        local t1: {a: number} = {a = 42}
        local t2: {b: string} = {b = "hello"}
        local t3: {boolean} = {false, true}

        local tf1 = table.freeze(t1)
        local tf2 = table.freeze(t2)
        local tf3 = table.freeze(t3)

        local a = tf1.a
        local b = tf2.b
        local c = tf3[2]

        local d = tf1.b

        local a2 = t1.a
        local b2 = t2.b
        local c2 = t3[2]
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Key 'b' not found in table '{ read a: number }'" },
      { error: 0, location: [13, 18, 13, 23] },
      { typeAt: [15, 19], equals: "{ read a: number }" },
      { typeAt: [16, 19], equals: "{ read b: string }" },
      { typeAt: [17, 19], equals: "{boolean}" },
      { type: "a", equals: "number" },
      { type: "b", equals: "string" },
      { type: "c", equals: "boolean" },
      { type: "d", equals: "any" },
      { type: "a2", equals: "number" },
      { type: "b2", equals: "string" },
      { type: "c2", equals: "boolean" },
    ],
  },
  {
    name: "table_freeze_does_not_retroactively_block_mutation",
    fixture: "BuiltinsFixture",
    source: `
        local t1 = {a = 42}

        t1.q = ":3"

        local tf1 = table.freeze(t1)

        local a = tf1.a
        local b = t1.a
    `,
    expect: [
      { errors: 0 },
      { type: "t1", equals: "{ read a: number, read q: string }", options: { exhaustive: true } },
      { typeAt: [3, 8], equals: "{ a: number, q: string }", options: { exhaustive: true } },
      { typeAt: [8, 18], equals: "{ read a: number, read q: string }", options: { exhaustive: true } },
      { type: "a", equals: "number" },
      { type: "b", equals: "number" },
    ],
  },
  {
    name: "table_freeze_no_generic_table",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        --!strict
        type k = {
            read k: string,
        }

        function _(): k
            return table.freeze({
                k = "",
            })
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_freeze_on_metatable",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        local meta = {
            __index = function()
                return "foo"
            end
        }

        local myTable = setmetatable({}, meta)
        table.freeze(myTable)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_freeze_errors_on_no_args",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        table.freeze()
    `,
    expect: [{ errors: 1 }, { error: 0, code: "CountMismatch" }],
  },
  {
    name: "table_freeze_errors_on_non_tables",
    fixture: "BuiltinsFixture",
    source: `
        --!strict
        table.freeze(42)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "table" } },
      { error: 0, code: "TypeMismatch", fields: { givenType: "number" } },
    ],
  },
  {
    name: "table_freeze_persistent_skip",
    fixture: "BuiltinsFixture",
    source: `
        table.freeze(table)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_clone_persistent_skip",
    fixture: "BuiltinsFixture",
    source: `
        table.clone(table)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_clone_should_support_variadic_any_in_old_solver",
    fixture: "BuiltinsFixture",
    module: "game/B",
    moduleSources: {
      "game/A": `
        --!nonstrict
        return function()
            return {}
        end
    `,
    },
    source: `
        local A = require(game.A)
        local _ = table.clone(A())
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "set_metatable_needs_arguments",
    fixture: "BuiltinsFixture",
    skip: { newSolver: NEW_SOLVER_GUARD_REASON },
    source: `
        local a = {b=setmetatable}
        a.b()
        a:b()
        a:b({})
    `,
    expect: [],
  },
  {
    name: "table_clone_intersection_of_tables",
    fixture: "BuiltinsFixture",
    source: `
        type FIRST = {
            some: string,
        }

        type SECOND = FIRST & {
            thing: string,
        }

        local b: SECOND
        -- c's type used to be FIRST, but should be the full type of SECOND
        local c = table.clone(b)
    `,
    expect: [
      { errors: 0 },
      { type: "c", equals: "{ some: string } & { thing: string }", options: { exhaustive: true } },
      { type: "c", equals: "FIRST & { thing: string }" },
    ],
  },
  {
    name: "typeof_unresolved_function",
    fixture: "Fixture",
    source: `
        local function f(a: typeof(f)) end
        `,
    expect: [{ errors: 1 }, { error: 0, message: "Unknown global 'f'; consider assigning to it first" }],
  },
  {
    name: "no_persistent_typelevel_change",
    fixture: "BuiltinsFixture",
    source: `local a = math.frexp`,
    expect: [
      { global: "math", kind: "TableType" },
      { global: "math", path: [{ property: "frexp" }], kind: "FunctionType", levelUnchanged: true },
      { errors: 0 },
    ],
  },
  {
    name: "global_singleton_types_are_sealed",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
local function f(x: string)
    local p = x:split('a')
    p = table.pack(table.unpack(p, 1, #p - 1))
    return p
end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "string_match",
    fixture: "Fixture",
    source: `
        local s: string = "hello"
        local p = s:match("foo")
    `,
    expect: [{ errors: 0 }, { type: "p", equals: "string?" }],
  },
  {
    name: "gmatch_capture_types",
    fixture: "BuiltinsFixture",
    source: `
        local a, b, c = string.gmatch("This is a string", "(.()(%a+))")()
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "string?" },
      { type: "b", equals: "number?" },
      { type: "c", equals: "string?" },
    ],
  },
  {
    name: "gmatch_capture_types2",
    fixture: "Fixture",
    source: `
        local a, b, c = ("This is a string"):gmatch("(.()(%a+))")()
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "string?" },
      { type: "b", equals: "number?" },
      { type: "c", equals: "string?" },
    ],
  },
  {
    name: "gmatch_capture_types_default_capture",
    fixture: "BuiltinsFixture",
    source: `
        local a, b, c, d = string.gmatch("T(his)() is a string", ".")()
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch" },
      { error: 0, code: "CountMismatch", fields: { context: "FunctionResult" } },
      { error: 0, code: "CountMismatch", fields: { expected: 1 } },
      { error: 0, code: "CountMismatch", fields: { actual: 4 } },
      { type: "a", equals: "string?" },
    ],
  },
  {
    name: "gmatch_capture_types_balanced_escaped_parens",
    fixture: "BuiltinsFixture",
    source: `
        local a, b, c, d = string.gmatch("T(his) is a string", "((.)%b()())")()
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch" },
      { error: 0, code: "CountMismatch", fields: { context: "FunctionResult" } },
      { error: 0, code: "CountMismatch", fields: { expected: 3 } },
      { error: 0, code: "CountMismatch", fields: { actual: 4 } },
      { type: "a", equals: "string?" },
      { type: "b", equals: "string?" },
      { type: "c", equals: "number?" },
    ],
  },
  {
    name: "gmatch_capture_types_parens_in_sets_are_ignored",
    fixture: "BuiltinsFixture",
    source: `
        local a, b, c = string.gmatch("T(his)() is a string", "(T[()])()")()
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch" },
      { error: 0, code: "CountMismatch", fields: { context: "FunctionResult" } },
      { error: 0, code: "CountMismatch", fields: { expected: 2 } },
      { error: 0, code: "CountMismatch", fields: { actual: 3 } },
      { type: "a", equals: "string?" },
      { type: "b", equals: "number?" },
    ],
  },
  {
    name: "gmatch_capture_types_set_containing_lbracket",
    fixture: "BuiltinsFixture",
    source: `
        local a, b = string.gmatch("[[[", "()([[])")()
    `,
    expect: [{ errors: 0 }, { type: "a", equals: "number?" }, { type: "b", equals: "string?" }],
  },
  {
    name: "gmatch_capture_types_leading_end_bracket_is_part_of_set",
    fixture: "BuiltinsFixture",
    source: `
        -- An immediate right-bracket following a left-bracket is included within the set;
        -- thus, '[]]'' is the set containing ']', and '[]' is an invalid set missing an enclosing
        -- right-bracket. We detect an invalid set in this case and fall back to to default gmatch
        -- typing.
        local foo = string.gmatch("T[hi%]s]]]() is a string", "([]s)")
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "() -> (...string)" }],
  },
  {
    name: "gmatch_capture_types_invalid_pattern_fallback_to_builtin",
    fixture: "BuiltinsFixture",
    source: `
        local foo = string.gmatch("T(his)() is a string", ")")
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "() -> (...string)" }],
  },
  {
    name: "gmatch_capture_types_invalid_pattern_fallback_to_builtin2",
    fixture: "BuiltinsFixture",
    source: `
        local foo = string.gmatch("T(his)() is a string", "[")
    `,
    expect: [{ errors: 0 }, { type: "foo", equals: "() -> (...string)" }],
  },
  {
    name: "match_capture_types",
    fixture: "BuiltinsFixture",
    source: `
        local a, b, c = string.match("This is a string", "(.()(%a+))")
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "string?" },
      { type: "b", equals: "number?" },
      { type: "c", equals: "string?" },
    ],
  },
  {
    name: "match_capture_types2",
    fixture: "BuiltinsFixture",
    source: `
        local a, b, c = string.match("This is a string", "(.()(%a+))", "this should be a number")
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "number?" } },
      { error: 0, code: "TypeMismatch", fields: { givenType: "string" } },
      { type: "a", equals: "string?" },
      { type: "b", equals: "number?" },
      { type: "c", equals: "string?" },
    ],
  },
  {
    name: "find_capture_types",
    fixture: "BuiltinsFixture",
    source: `
        local d, e, a, b, c = string.find("This is a string", "(.()(%a+))")
    `,
    expect: [
      { errors: 0 },
      { type: "a", equals: "string?" },
      { type: "b", equals: "number?" },
      { type: "c", equals: "string?" },
      { type: "d", equals: "number?" },
      { type: "e", equals: "number?" },
    ],
  },
  {
    name: "find_capture_types2",
    fixture: "BuiltinsFixture",
    source: `
        local d, e, a, b, c = string.find("This is a string", "(.()(%a+))", "this should be a number")
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "number?" } },
      { error: 0, code: "TypeMismatch", fields: { givenType: "string" } },
      { type: "a", equals: "string?" },
      { type: "b", equals: "number?" },
      { type: "c", equals: "string?" },
      { type: "d", equals: "number?" },
      { type: "e", equals: "number?" },
    ],
  },
  {
    name: "find_capture_types3",
    fixture: "BuiltinsFixture",
    source: `
        local d, e, a, b, c = string.find("This is a string", "(.()(%a+))", 1, "this should be a bool")
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { error: 0, code: "TypeMismatch", fields: { wantedType: "boolean?" } },
      { error: 0, code: "TypeMismatch", fields: { givenType: "string" } },
      { type: "a", equals: "string?" },
      { type: "b", equals: "number?" },
      { type: "c", equals: "string?" },
      { type: "d", equals: "number?" },
      { type: "e", equals: "number?" },
    ],
  },
  {
    name: "find_capture_types3",
    fixture: "BuiltinsFixture",
    source: `
        local d, e, a, b = string.find("This is a string", "(.()(%a+))", 1, true)
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "CountMismatch" },
      { error: 0, code: "CountMismatch", fields: { context: "FunctionResult" } },
      { error: 0, code: "CountMismatch", fields: { expected: 2 } },
      { error: 0, code: "CountMismatch", fields: { actual: 4 } },
      { type: "d", equals: "number?" },
      { type: "e", equals: "number?" },
    ],
  },
  {
    name: "string_find_should_not_crash",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    ignoreMissingAnnotations: true,
    source: `
        local function StringSplit(input, separator)
            string.find(input, separator)
            if not separator then
                separator = "%s+"
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_dot_clone_type_states",
    fixture: "BuiltinsFixture",
    source: `
        local t1 = {}
        t1.x = 5
        local t2 = table.clone(t1)
        t2.y = 6
        t1.z = 3
    `,
    expect: [
      { errors: 0 },
      { type: "t1", equals: "{ x: number, z: number }", options: { exhaustive: true } },
      { type: "t2", equals: "{ x: number, y: number }", options: { exhaustive: true } },
    ],
  },
  {
    name: "table_clone_should_not_break",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        local Immutable = {}

        function Immutable.Set(dictionary, key, value)
            local new = table.clone(dictionary)

            new[key] = value

            return new
        end

        return Immutable
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_clone_should_not_break_2",
    fixture: "BuiltinsFixture",
    ignoreMissingAnnotations: true,
    source: `
        function set(dictionary, key, value)
            local new = table.clone(dictionary)

            new[key] = value

            return new
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "string_format_should_support_any",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local x: any = "world"
        print(string.format("Hello, %s!", x))
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "string_format_should_support_any_2",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local fmt = "Hello, %s!" :: any
        local x = "world" :: any
        print(string.format(fmt, x))
        print(string.format(fmt, "hello"))
        print(string.format(fmt, 5)) -- unchecked because the format string is \`any\`!
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "string_format_should_support_singleton_types",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local fmt: "Hello, %s!" = "Hello, %s!"
        print(string.format(fmt, "hello"))
        print(string.format(fmt, 5)) -- should still produce an error since the expected type is \`string\`!
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypeMismatch" },
      { diagnosticType: [0, "wantedType"], sameAs: { builtin: "string" } },
      { error: 0, code: "TypeMismatch" },
      { diagnosticType: [0, "givenType"], sameAs: { builtin: "number" } },
      { error: 0, code: "TypeMismatch" },
    ],
  },
  {
    name: "write_only_table_assertion",
    fixture: "Fixture",
    source: `
        local function accept(t: { write foo: number })
        end

        accept({ foo = "lol", foo = true })
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_insert_into_any",
    fixture: "BuiltinsFixture",
    source: `
table.insert(1::any, 2::any)
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_insert_requires_all_fields",
    fixture: "BuiltinsFixture",
    source: `
        local function huh(): { { x: number, y: string } }
            local ret = {}
            while true do
                table.insert(ret, { x = 42 })
            end
            return ret
        end
    `,
    expect: [{ errors: "some" }],
  },
  {
    name: "read_refinements_on_persistent_tables_known_property_identity",
    fixture: "BuiltinsFixture",
    source: `
        if bit32.bnot then
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "read_refinements_on_persistent_tables_unknown_property",
    fixture: "BuiltinsFixture",
    source: `
        if bit32.scrambleEggs then
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "UnknownProperty", fields: { key: "scrambleEggs" } },
      { error: 0, code: "UnknownProperty", fields: { table: "typeof(bit32)" } },
    ],
  },
  {
    name: "read_refinements_on_persistent_tables_known_property_narrow",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local myutf8 = utf8
        if myutf8.charpattern == "lol" then
            local foobar = myutf8.charpattern
            local _ = foobar
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [4, 23], equals: "\"lol\"" }],
  },
  {
    name: "next_with_refined_any",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        --!strict
        local t: any = {"hello", "world"}
        if type(t) == "table" and next(t) then
            local foo, bar = next(t)
            local _ = foo
            local _ = bar
        end
    `,
    expect: [{ errors: 0 }, { typeAt: [5, 23], equals: "unknown?" }, { typeAt: [6, 23], equals: "unknown" }],
  },
  {
    name: "pairs_with_refined_any",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        --!strict
        local t: any = {"hello", "world"}
        if type(t) == "table" and pairs(t) then
	        local foo, bar, lorem = pairs(t)
            local _ = foo
            local _ = bar
            local _ = lorem
        end
    `,
    expect: [
      { errors: 0 },
      { typeAt: [5, 23], equals: "({+ [unknown]: unknown +}, unknown?) -> (unknown?, unknown)" },
      { typeAt: [6, 23], equals: "{+ [unknown]: unknown +}" },
      { typeAt: [7, 23], equals: "nil" },
    ],
  },
  {
    name: "vector_lerp_should_not_crash",
    fixture: "BuiltinsFixture",
    source: `
        local function half(x: number, y: number, z: number): vector
            return vector.lerp(vector.zero, vector.create(x, y, z), 0.5)
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "instantiation_works_on_builtins",
    fixture: "BuiltinsFixture",
    source: `
        local foo = table.create<<string>>(4)
        local bar = table.unpack<<string>>({})
        local baz = table.find<<string>>({}, 1) -- should error
        assert<<string>>("asd", "lol")
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Expected this to be 'string', but got 'number'" }],
  },
  {
    name: "table_freeze_on_any_should_not_error",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function foo(): any
            return true
        end

        table.freeze(foo())
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_freeze_with_type_check_should_not_error",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function maybeFreeze(t: any)
            if type(t) == "table" then
                table.freeze(t)
            end
        end
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_freeze_no_args",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        table.freeze()
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Argument count mismatch. Function 'table.freeze' expects 1 argument, but none are specified" },
    ],
  },
  {
    name: "table_freeze_with_type_pack_should_error",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        table.freeze({x = 5}, {y = "hello"})
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Argument count mismatch. Function 'table.freeze' expects 1 argument, but 2 are specified" },
    ],
  },
  {
    name: "table_freeze_with_variadic_any_should_not_error",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function bar(): ...any
            return true
        end

        table.freeze(bar())
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_freeze_with_variadic_non_error_suppressing_should_error",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function bar(): ...string
            return
        end

        table.freeze(bar())
    `,
    expect: [{ errors: 1 }, { error: 0, message: "Expected this to be 'table', but got 'string'" }],
  },
  {
    name: "variadic_return_to_single_parameter_function",
    fixture: "BuiltinsFixture",
    source: `
        local function bar(): ...string
            return
        end

        local function foo(x: string)
            print(x) -- nil
        end

        foo(bar())
    `,
    expect: [{ errors: 0 }],
  },
  {
    name: "table_freeze_generic_pack",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function foo<T...>(...: T...)
            table.freeze(...)
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, code: "TypePackMismatch" },
      { error: 0, code: "TypePackMismatch", fields: { wantedTp: "table" } },
      { error: 0, code: "TypePackMismatch", fields: { givenTp: "T..." } },
    ],
  },
  {
    name: "table_freeze_function",
    fixture: "BuiltinsFixture",
    flags: { DebugLuauForceOldSolver: false },
    source: `
        local function foo(f: () -> ())
            table.freeze(f())
        end
    `,
    expect: [
      { errors: 1 },
      { error: 0, message: "Argument count mismatch. Function 'table.freeze' expects 1 argument, but none are specified" },
    ],
  },
]);
