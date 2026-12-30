// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The functions, the constants and the two tables of the noise follow VM/src/lmathlib.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! Luau's `math` library.
//!
//! Every function takes numbers, or strings that read as numbers, and returns what Luau's returns for them. The ones that compute a curve, as `math.sin` and `math.log` do, are those of the crate `libm`, and `math.exp` is this module's own; both compute the same bits on every machine, so a story that branches on one plays alike everywhere; Luau uses the C library of its machine, whose result can be the next number up or down. `math.random` and `math.randomseed` are the story's own generator, which a save holds.
//!
//! Two functions are given more by the data file than by Luau: `math.atan` takes the two arguments of `math.atan2` as well, and `math.ult` compares two numbers as 32-bit whole numbers without a sign.

mod exp;

use core::f64::consts;

use spark_vm::native::{Builtin, Library, LibraryConstant, NativeContext, NativeFault};
use spark_vm::value::Value;

use crate::arguments;

/// How many radians a degree is.
const RADIANS_PER_DEGREE: f64 = consts::PI / 180.0;

/// How many numbers a draw of the story's generator is one of: the whole numbers from 1 to this one.
const DRAWS: f64 = 2_147_483_646.0;

/// Holds each function and each constant of this module in `library`, under the name a program knows it by.
pub(crate) fn define(library: &mut Library) {
    define_constants(library);
    define_of_one(library);
    library.define("math.atan", Builtin::new(atan));
    library.define("math.atan2", Builtin::new(atan2));
    library.define("math.clamp", Builtin::new(clamp));
    library.define("math.fmod", Builtin::new(fmod));
    library.define("math.frexp", Builtin::new(frexp));
    library.define("math.isfinite", Builtin::new(isfinite));
    library.define("math.isinf", Builtin::new(isinf));
    library.define("math.isnan", Builtin::new(isnan));
    library.define("math.ldexp", Builtin::new(ldexp));
    library.define("math.lerp", Builtin::new(lerp));
    library.define("math.log", Builtin::new(log));
    library.define("math.map", Builtin::new(map));
    library.define("math.max", Builtin::new(max));
    library.define("math.min", Builtin::new(min));
    library.define("math.modf", Builtin::new(modf));
    library.define("math.noise", Builtin::new(noise));
    library.define("math.pow", Builtin::new(pow));
    library.define("math.random", Builtin::new(random));
    library.define("math.randomseed", Builtin::new(randomseed));
    library.define("math.ult", Builtin::new(ult));
}

fn define_constants(library: &mut Library) {
    for (name, value) in [
        ("math.e", consts::E),
        ("math.huge", f64::INFINITY),
        ("math.nan", f64::NAN),
        ("math.phi", consts::GOLDEN_RATIO),
        ("math.pi", consts::PI),
        ("math.sqrt2", consts::SQRT_2),
        ("math.tau", consts::TAU),
    ] {
        library.define_constant(name, LibraryConstant::Number(value));
    }
}

/// Holds the functions that take one number and return one.
fn define_of_one(library: &mut Library) {
    library.define(
        "math.abs",
        Builtin::new(|context| of_one(context, f64::abs)),
    );
    library.define(
        "math.acos",
        Builtin::new(|context| of_one(context, libm::acos)),
    );
    library.define(
        "math.asin",
        Builtin::new(|context| of_one(context, libm::asin)),
    );
    library.define(
        "math.ceil",
        Builtin::new(|context| of_one(context, libm::ceil)),
    );
    library.define(
        "math.cos",
        Builtin::new(|context| of_one(context, libm::cos)),
    );
    library.define(
        "math.cosh",
        Builtin::new(|context| of_one(context, libm::cosh)),
    );
    library.define("math.deg", Builtin::new(|context| of_one(context, degrees)));
    library.define(
        "math.exp",
        Builtin::new(|context| of_one(context, exp::exp)),
    );
    library.define(
        "math.floor",
        Builtin::new(|context| of_one(context, libm::floor)),
    );
    library.define(
        "math.log10",
        Builtin::new(|context| of_one(context, libm::log10)),
    );
    library.define("math.rad", Builtin::new(|context| of_one(context, radians)));
    library.define(
        "math.round",
        Builtin::new(|context| of_one(context, libm::round)),
    );
    library.define("math.sign", Builtin::new(|context| of_one(context, sign)));
    library.define(
        "math.sin",
        Builtin::new(|context| of_one(context, libm::sin)),
    );
    library.define(
        "math.sinh",
        Builtin::new(|context| of_one(context, libm::sinh)),
    );
    library.define(
        "math.sqrt",
        Builtin::new(|context| of_one(context, libm::sqrt)),
    );
    library.define(
        "math.tan",
        Builtin::new(|context| of_one(context, libm::tan)),
    );
    library.define(
        "math.tanh",
        Builtin::new(|context| of_one(context, libm::tanh)),
    );
}

/// Returns `function` of the first argument.
fn of_one(context: &mut NativeContext<'_>, function: fn(f64) -> f64) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    context.push(Value::Number(function(number)));
    Ok(1)
}

/// The degrees of an angle of `radians`.
fn degrees(radians: f64) -> f64 {
    radians / RADIANS_PER_DEGREE
}

/// The radians of an angle of `degrees`.
fn radians(degrees: f64) -> f64 {
    degrees * RADIANS_PER_DEGREE
}

/// 1 for a number above zero, -1 for one below it, and 0 for zero and NaN.
fn sign(number: f64) -> f64 {
    if number > 0.0 {
        1.0
    } else if number < 0.0 {
        -1.0
    } else {
        0.0
    }
}

/// `math.atan(y)` returns the angle whose tangent is `y`, and `math.atan(y, x)` what `math.atan2` does.
fn atan(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if context.value(1).is_nil() {
        of_one(context, libm::atan)
    } else {
        atan2(context)
    }
}

/// `math.atan2(y, x)` returns the angle from the direction of the `x` axis to the point at `x` and `y`.
fn atan2(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let y = arguments::number(context, 0)?;
    let x = arguments::number(context, 1)?;
    context.push(Value::Number(libm::atan2(y, x)));
    Ok(1)
}

/// `math.clamp(number, least, most)` returns the number, or the bound it is past. A `least` above `most` raises an error.
fn clamp(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    let least = arguments::number(context, 1)?;
    let most = arguments::number(context, 2)?;
    if !matches!(least.partial_cmp(&most), Some(order) if order.is_le()) {
        let problem = "max must be greater than or equal to min";
        return Err(arguments::refused(context, 2, problem));
    }
    let raised = if number < least { least } else { number };
    let within = if raised > most { most } else { raised };
    context.push(Value::Number(within));
    Ok(1)
}

/// `math.fmod(a, b)` returns what is left of `a` when `b` is taken from it as often as it fits, with the sign of `a`.
fn fmod(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    let divisor = arguments::number(context, 1)?;
    context.push(Value::Number(libm::fmod(number, divisor)));
    Ok(1)
}

/// `math.frexp(number)` returns a number from 0.5 up to 1 and a whole exponent of 2, whose product is the number.
fn frexp(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    let (fraction, exponent) = if number.is_finite() {
        libm::frexp(number)
    } else {
        (number, 0)
    };
    context.push(Value::Number(fraction));
    context.push(Value::Number(f64::from(exponent)));
    Ok(2)
}

/// `math.isfinite(number)` returns whether the number is neither infinite nor NaN.
fn isfinite(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    context.push(Value::Bool(number.is_finite()));
    Ok(1)
}

/// `math.isinf(number)` returns whether the number is infinite.
fn isinf(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    context.push(Value::Bool(number.is_infinite()));
    Ok(1)
}

/// `math.isnan(number)` returns whether the number is NaN.
fn isnan(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    context.push(Value::Bool(number.is_nan()));
    Ok(1)
}

/// `math.ldexp(number, exponent)` returns the number times 2 to the power of the whole part of the exponent.
fn ldexp(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    let exponent = arguments::integer(context, 1)?;
    context.push(Value::Number(libm::ldexp(number, exponent)));
    Ok(1)
}

/// `math.lerp(a, b, t)` returns the number that is `t` of the way from `a` to `b`, which is `b` itself where `t` is 1.
#[expect(
    clippy::float_cmp,
    reason = "Luau gives `b` for a `t` that is exactly 1"
)]
fn lerp(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let from = arguments::number(context, 0)?;
    let to = arguments::number(context, 1)?;
    let part = arguments::number(context, 2)?;
    let between = if part == 1.0 {
        to
    } else {
        from + (to - from) * part
    };
    context.push(Value::Number(between));
    Ok(1)
}

/// `math.log(number, base)` returns the logarithm of the number in the base, or the natural one where no base is given.
#[expect(
    clippy::float_cmp,
    reason = "Luau has a logarithm of its own for a base that is exactly 2 or 10"
)]
fn log(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    let logarithm = if context.value(1).is_nil() {
        libm::log(number)
    } else {
        let base = arguments::number(context, 1)?;
        if base == 2.0 {
            libm::log2(number)
        } else if base == 10.0 {
            libm::log10(number)
        } else {
            libm::log(number) / libm::log(base)
        }
    };
    context.push(Value::Number(logarithm));
    Ok(1)
}

/// `math.map(number, inMin, inMax, outMin, outMax)` returns the number that lies in the second range where the first argument lies in the first.
fn map(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    let from = arguments::number(context, 1)?;
    let to = arguments::number(context, 2)?;
    let onto = arguments::number(context, 3)?;
    let up_to = arguments::number(context, 4)?;
    let mapped = onto + (number - from) * (up_to - onto) / (to - from);
    context.push(Value::Number(mapped));
    Ok(1)
}

/// `math.max(...)` returns the largest of its arguments, of which there is at least one.
fn max(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    foremost(context, |number, largest| number > largest)
}

/// `math.min(...)` returns the smallest of its arguments, of which there is at least one.
fn min(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    foremost(context, |number, smallest| number < smallest)
}

/// Returns the argument that `is_ahead` of each one before it, or the first where none is.
fn foremost(
    context: &mut NativeContext<'_>,
    is_ahead: fn(f64, f64) -> bool,
) -> Result<usize, NativeFault> {
    let mut found = arguments::number(context, 0)?;
    for index in 1..context.arguments() {
        let number = arguments::number(context, index)?;
        if is_ahead(number, found) {
            found = number;
        }
    }
    context.push(Value::Number(found));
    Ok(1)
}

/// `math.modf(number)` returns the number's whole part and what is left of it, each with the number's sign.
fn modf(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    let whole = libm::trunc(number);
    let left = if number.is_infinite() {
        0.0
    } else {
        number - whole
    };
    context.push(Value::Number(whole));
    context.push(Value::Number(libm::copysign(left, number)));
    Ok(2)
}

/// `math.pow(a, b)` returns `a` to the power `b`.
fn pow(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let base = arguments::number(context, 0)?;
    let exponent = arguments::number(context, 1)?;
    context.push(Value::Number(libm::pow(base, exponent)));
    Ok(1)
}

/// `math.ult(a, b)` returns whether `a` is below `b` where each is taken as a 32-bit whole number without a sign, so that -1 is the largest.
fn ult(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let left = arguments::number(context, 0)?;
    let right = arguments::number(context, 1)?;
    context.push(Value::Bool(unsigned(left) < unsigned(right)));
    Ok(1)
}

/// The last 32 bits of the whole part of `number`, as a whole number without a sign. An infinite number and NaN are 0.
fn unsigned(number: f64) -> u32 {
    let range = f64::from(u32::MAX) + 1.0;
    let whole = libm::fmod(libm::trunc(number), range);
    let whole = if whole < 0.0 { whole + range } else { whole };
    whole as u32
}

/// `math.random()` returns a number from 0 up to 1 and never 1 itself, `math.random(most)` a whole number from 1 to `most`, and `math.random(least, most)` one from `least` to `most`, each from one draw of the story's generator. A range that holds no number raises an error, as does the one that holds every whole number of 32 bits, and nothing is drawn.
fn random(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let (least, most) = match context.arguments() {
        0 => {
            let drawn = context.draw().saturating_sub(1);
            context.push(Value::Number(f64::from(drawn) / DRAWS));
            return Ok(1);
        }
        1 => (1, arguments::integer(context, 0)?),
        2 => (
            arguments::integer(context, 0)?,
            arguments::integer(context, 1)?,
        ),
        _ => return Err(context.error("wrong number of arguments")),
    };
    if least > most {
        let last = context.arguments().saturating_sub(1);
        return Err(arguments::refused(context, last, "interval is empty"));
    }
    let Some(numbers) = most.abs_diff(least).checked_add(1) else {
        return Err(arguments::refused(context, 1, "interval is too large"));
    };
    let place = context.draw() % numbers;
    context.push(Value::Number(f64::from(least) + f64::from(place)));
    Ok(1)
}

/// `math.randomseed(seed)` seeds the story's generator with the whole part of `seed`, so that every draw after it follows from the seed. The generator takes a seed of 64 bits, so two times in milliseconds are two seeds.
fn randomseed(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let seed = arguments::number(context, 0)?;
    context.seed(seed as i64);
    Ok(0)
}

/// `math.noise(x, y, z)` returns a number near -1 to 1 that changes smoothly with each of the three, which are 0 where they are not given: Perlin's noise, which is 0 at every whole number and repeats every 256. It is computed in 32-bit numbers, as Luau computes it, so it is 0 for every number too large for one to hold its fraction.
fn noise(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let mut place = [0.0_f32; 3];
    for (index, along) in place.iter_mut().enumerate() {
        if index == 0 || !context.value(index).is_nil() {
            *along = arguments::number(context, index)? as f32;
        }
    }
    context.push(Value::Number(f64::from(perlin(place))));
    Ok(1)
}

/// The order in which the corners of the noise's grid take their slopes, each number below 256 once.
const CORNERS: [u8; 256] = [
    151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69,
    142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219,
    203, 117, 35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175,
    74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211, 133, 230,
    220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216, 80, 73, 209, 76,
    132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173,
    186, 3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206,
    59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163,
    70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232,
    178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162,
    241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157, 184, 84, 204,
    176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141,
    128, 195, 78, 66, 215, 61, 156, 180,
];

/// The slope of the noise at a corner of its grid, along each direction, by the last four bits of the corner's number.
const SLOPES: [[f32; 3]; 16] = [
    [1.0, 1.0, 0.0],
    [-1.0, 1.0, 0.0],
    [1.0, -1.0, 0.0],
    [-1.0, -1.0, 0.0],
    [1.0, 0.0, 1.0],
    [-1.0, 0.0, 1.0],
    [1.0, 0.0, -1.0],
    [-1.0, 0.0, -1.0],
    [0.0, 1.0, 1.0],
    [0.0, -1.0, 1.0],
    [0.0, 1.0, -1.0],
    [0.0, -1.0, -1.0],
    [1.0, 1.0, 0.0],
    [0.0, -1.0, 1.0],
    [-1.0, 1.0, 0.0],
    [0.0, -1.0, -1.0],
];

/// The number of the corner numbered `corner`, where the numbers go around after 256.
fn corner(corner: u32) -> u32 {
    let held = CORNERS.get((corner & 255) as usize);
    u32::from(held.copied().unwrap_or(0))
}

/// How far the noise at a place `x`, `y` and `z` from the corner numbered `number` follows the corner's slope.
fn along_slope(number: u32, [x, y, z]: [f32; 3]) -> f32 {
    let slope = SLOPES.get((corner(number) & 15) as usize);
    let [by_x, by_y, by_z] = slope.copied().unwrap_or_default();
    by_x * x + by_y * y + by_z * z
}

/// How much of the way from one corner to the next the noise has gone at `part` of the way, so that it is level at both.
fn eased(part: f32) -> f32 {
    part * part * part * (part * (part * 6.0 - 15.0) + 10.0)
}

/// The number that is `part` of the way from `from` to `to`.
fn between(part: f32, from: f32, to: f32) -> f32 {
    from + part * (to - from)
}

/// Perlin's noise at a place, in 32-bit numbers as Luau computes it.
fn perlin([x, y, z]: [f32; 3]) -> f32 {
    let cell = |along: f32| (libm::floorf(along) as i32).cast_unsigned();
    let (cell_x, cell_y, cell_z) = (cell(x), cell(y), cell(z));
    let within = |along: f32| along - libm::floorf(along);
    let (x, y, z) = (within(x), within(y), within(z));
    let face = |near_x: u32, far_z: u32, z: f32| {
        let column = corner(cell_x.wrapping_add(near_x)).wrapping_add(cell_y);
        let x = if near_x == 0 { x } else { x - 1.0 };
        [0_u32, 1].map(|far_y| {
            let y = if far_y == 0 { y } else { y - 1.0 };
            let row = corner(column.wrapping_add(far_y)).wrapping_add(cell_z);
            along_slope(row.wrapping_add(far_z), [x, y, z])
        })
    };
    let layer = |far_z: u32, z: f32| {
        let [near_low, near_high] = face(0, far_z, z);
        let [far_low, far_high] = face(1, far_z, z);
        let low = between(eased(x), near_low, far_low);
        let high = between(eased(x), near_high, far_high);
        between(eased(y), low, high)
    };
    between(eased(z), layer(0, z), layer(1, z - 1.0))
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::Code;
    use spark_vm::SurfaceValue;

    use crate::fixture::{called, number, returned};

    fn call(name: &str, arguments: &[f64]) -> SurfaceValue {
        let mut code: Vec<Code> = arguments.iter().copied().map(Code::Num).collect();
        let passed = u16::try_from(arguments.len()).unwrap();
        code.extend([Code::call_std(name, passed), Code::Return]);
        returned(&[], &code).unwrap().remove(0)
    }

    /// What `math.random` returns for `arguments`, twice, after a seed of 1, and how often the call drew.
    fn drawn(arguments: &[f64]) -> (Vec<SurfaceValue>, u32) {
        let mut code = Vec::from([
            Code::Num(1.9),
            Code::call_std("math.randomseed", 1),
            Code::Pop,
        ]);
        let passed = u16::try_from(arguments.len()).unwrap();
        for _ in 0..2 {
            code.extend(arguments.iter().copied().map(Code::Num));
            code.push(Code::call_std("math.random", passed));
        }
        code.extend([Code::Pack(2), Code::Return]);
        let called = called(&[], &code).unwrap();
        (called.values, called.draws)
    }

    /// What `math.random()` returns first after the seed `seed`.
    fn first_after(seed: f64) -> SurfaceValue {
        let code = [
            Code::Num(seed),
            Code::call_std("math.randomseed", 1),
            Code::Pop,
            Code::call_std("math.random", 0),
            Code::Return,
        ];
        returned(&[], &code).unwrap().remove(0)
    }

    #[test]
    fn a_random_number_is_the_story_s_next_draw_brought_into_the_range() {
        let brought = |into: fn(f64) -> f64| ([48_271.0, 182_654_065.0].map(into).map(number), 2);
        let drawn = |arguments: &[f64]| {
            let (values, draws) = drawn(arguments);
            (<[SurfaceValue; 2]>::try_from(values).unwrap(), draws)
        };

        assert_eq!(drawn(&[]), brought(|draw| (draw - 1.0) / 2_147_483_646.0));
        assert_eq!(drawn(&[6.0]), brought(|draw| draw % 6.0 + 1.0));
        assert_eq!(drawn(&[-3.0, 3.9]), brought(|draw| draw % 7.0 - 3.0));
        assert_eq!(
            drawn(&[f64::NEG_INFINITY, 2_147_483_646.0]),
            brought(|draw| draw - 2_147_483_648.0)
        );
    }

    #[test]
    fn a_range_that_holds_no_number_draws_nothing() {
        let code = [
            Code::get("math.random"),
            Code::Int(0),
            Code::call_std("pcall", 2),
            Code::Return,
        ];

        assert_eq!(called(&[], &code).unwrap().draws, 0);
    }

    #[test]
    fn a_random_number_from_0_to_1_is_0_for_the_lowest_draw_and_below_1_for_the_highest() {
        assert_eq!(first_after(1_899_818_559.0), number(0.0));
        assert_eq!(
            first_after(247_665_088.0),
            number(2_147_483_645.0 / 2_147_483_646.0)
        );
    }

    #[test]
    fn two_seeds_past_32_bits_draw_two_numbers() {
        assert_ne!(
            first_after(1_779_148_800_000.0),
            first_after(1_779_148_800_001.0)
        );
    }

    #[test]
    fn an_angle_is_given_by_its_tangent_or_by_a_point() {
        assert_eq!(
            call("math.atan", &[1.0]),
            number(core::f64::consts::FRAC_PI_4)
        );
        assert_eq!(
            call("math.atan", &[1.0, -1.0]),
            call("math.atan2", &[1.0, -1.0])
        );
    }

    #[test]
    fn two_numbers_are_compared_as_32_bit_whole_numbers_without_a_sign() {
        let below = |left, right| call("math.ult", &[left, right]) == SurfaceValue::Bool(true);

        assert!(below(1.0, 2.0) && below(1.0, -1.0) && below(-2.0, -1.0));
        assert!(!below(2.0, 1.0) && !below(-1.0, 1.0) && !below(1.0, 1.0));
        assert!(below(4_294_967_296.0, 1.0) && below(f64::INFINITY, 1.0) && below(f64::NAN, 1.0));
    }
}
