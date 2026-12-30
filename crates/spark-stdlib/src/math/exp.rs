//! `e` to a power, computed in more digits than a double holds.
//!
//! The crate `libm` gives a neighbour of that double for some powers, 1 among them, and a script may hold `math.exp(1)` to `math.e`. So [`exp`] adds its terms up in pairs of doubles, whose sum carries more than twenty bits past those of a double, and rounds that at the end. The result is the double nearest to the exact one, except where the exact one lies within a millionth of a place from the middle between two doubles, where it may be the other of the two. It uses nothing but the four operations on doubles, which every machine computes alike.

/// The logarithm of 2 in two parts, the first of which has so few digits that a whole number of them is exact.
const LN_2: [f64; 2] = [6.931_471_803_691_238e-1, 1.908_214_929_270_587_7e-10];

/// Above this power the result is past the largest double.
const GREATEST: f64 = 709.782_712_893_384;

/// Below this power the result is nearer to 0 than to any other double.
const LEAST: f64 = -745.133_219_101_941_2;

/// How often the power is halved before its terms are added up, and the sum squared after.
const HALVINGS: i32 = 8;

/// How many terms are added up, after which the next one is past the digits of a pair.
const TERMS: u8 = 9;

/// The number that parts a double into two halves of 26 digits: 2^27 + 1.
const HALVES: f64 = 134_217_729.0;

/// The sum of two doubles, the second of which holds what the first cannot.
#[derive(Clone, Copy, Debug)]
struct Pair {
    high: f64,
    low: f64,
}

impl Pair {
    const ONE: Self = Self {
        high: 1.0,
        low: 0.0,
    };

    /// `left + right`, exactly.
    fn sum(left: f64, right: f64) -> Self {
        let high = left + right;
        let from_right = high - left;
        let low = (left - (high - from_right)) + (right - from_right);
        Self { high, low }
    }

    /// `left * right`, exactly.
    fn product(left: f64, right: f64) -> Self {
        let halves = |number: f64| {
            let scaled = HALVES * number;
            let high = scaled - (scaled - number);
            (high, number - high)
        };
        let high = left * right;
        let ((a, b), (c, d)) = (halves(left), halves(right));
        let low = ((a * c - high) + a * d + b * c) + b * d;
        Self { high, low }
    }

    fn plus(self, other: Self) -> Self {
        let sum = Self::sum(self.high, other.high);
        Self::sum(sum.high, sum.low + self.low + other.low)
    }

    fn times(self, other: Self) -> Self {
        let product = Self::product(self.high, other.high);
        let crossed = self.high * other.low + self.low * other.high;
        Self::sum(product.high, product.low + crossed)
    }

    fn over(self, divisor: f64) -> Self {
        let quotient = self.high / divisor;
        let taken = Self::product(quotient, divisor);
        let left = (self.high - taken.high) - taken.low + self.low;
        Self::sum(quotient, left / divisor)
    }
}

/// `e` to the power `power`.
pub(super) fn exp(power: f64) -> f64 {
    if power.is_nan() {
        return power;
    }
    if power > GREATEST {
        return f64::INFINITY;
    }
    if power < LEAST {
        return 0.0;
    }
    let [ln_2, ln_2_rest] = LN_2;
    let twos = libm::rint(power / core::f64::consts::LN_2);
    let left = Pair::sum(power - twos * ln_2, -twos * ln_2_rest);
    let part = Pair {
        high: libm::ldexp(left.high, -HALVINGS),
        low: libm::ldexp(left.low, -HALVINGS),
    };
    let mut terms = Pair::ONE;
    for divisor in (2..=TERMS).rev() {
        terms = Pair::ONE.plus(part.times(terms).over(f64::from(divisor)));
    }
    let mut above_one = part.times(terms);
    for _ in 0..HALVINGS {
        above_one = above_one.plus(above_one).plus(above_one.times(above_one));
    }
    libm::ldexp(Pair::ONE.plus(above_one).high, twos as i32)
}

#[cfg(test)]
mod tests {
    use core::f64::consts;

    use super::exp;

    #[test]
    fn e_to_each_of_these_powers_is_the_double_nearest_to_the_exact_result() {
        assert_eq!(exp(1.0), consts::E);
        assert_eq!(exp(0.0), 1.0);
        assert_eq!(exp(-0.0), 1.0);
        assert_eq!(exp(-1.0), 0.367_879_441_171_442_33);
        assert_eq!(exp(0.5), 1.648_721_270_700_128_2);
        assert_eq!(exp(10.0), 22_026.465_794_806_718);
        assert_eq!(exp(100.0), 2.688_117_141_816_135_6e43);
        assert_eq!(exp(1e-20), 1.0);
        assert_eq!(exp(f64::EPSILON), 1.0 + f64::EPSILON);
    }

    #[test]
    fn a_power_past_what_a_double_holds_is_infinite_or_0() {
        assert_eq!(exp(709.782_712_893_384), 1.797_693_134_862_273_2e308);
        assert_eq!(exp(709.782_712_893_384_1), f64::INFINITY);
        assert_eq!(exp(-745.133_219_101_941_1), 5e-324);
        assert_eq!(exp(-745.133_219_101_941_3), 0.0);
        assert_eq!(exp(f64::INFINITY), f64::INFINITY);
        assert_eq!(exp(f64::NEG_INFINITY), 0.0);
        assert!(exp(f64::NAN).is_nan());
    }
}
