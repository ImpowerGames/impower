//! The story's random generator.
//!
//! A [`Random`] is two whole numbers, the seed and the last draw, and a save holds both, so a story that is loaded goes on drawing as the one that was saved. Each draw is one step of the generator `x * 48271 mod (2^31 - 1)` from the sum of the two, in whole-number arithmetic, so every machine draws the same. The generator also counts the draws of the operation that is running, which its result reports.

/// What each step of the generator is taken modulo, 2^31 - 1.
const MODULUS: i64 = 2_147_483_647;

/// What each step of the generator multiplies by.
const MULTIPLIER: i64 = 48_271;

/// How many seeds a story that was given none can begin with.
const FRESH_SEEDS: u32 = 100;

/// A story's random generator: its seed, the last draw, and how often the running operation drew.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Random {
    seed: i64,
    previous: u32,
    draws: u32,
}

impl Random {
    /// The generator of a story that begins with the seed `seed`.
    pub(crate) const fn new(seed: i64) -> Self {
        Self {
            seed,
            previous: 0,
            draws: 0,
        }
    }

    /// The seed of a story that is given none and begins `unix_time` seconds after the Unix epoch: one of a hundred, by the millisecond.
    pub(crate) fn fresh_seed(unix_time: f64) -> i64 {
        let milliseconds = libm::floor(unix_time * 1000.0) as i64;
        (step_from(milliseconds) % FRESH_SEEDS) as i64
    }

    /// Draws the next number, from 1 to 2^31 - 2.
    pub(crate) const fn draw(&mut self) -> u32 {
        self.draws = self.draws.saturating_add(1);
        self.previous = step_from(self.seed.saturating_add(self.previous as i64));
        self.previous
    }

    /// Begins again from `seed`, as if nothing had been drawn.
    pub(crate) const fn seed(&mut self, seed: i64) {
        self.seed = seed;
        self.previous = 0;
    }

    /// Begins an operation, whose draws are counted from none.
    pub(crate) const fn begin_count(&mut self) {
        self.draws = 0;
    }

    /// How often the running operation drew.
    pub(crate) const fn draws(&self) -> u32 {
        self.draws
    }
}

/// The step of the generator from `state`, which is first brought into the generator's own range, from 1 to 2^31 - 2.
const fn step_from(state: i64) -> u32 {
    let within = state % MODULUS;
    let within = if within <= 0 {
        within + MODULUS - 1
    } else {
        within
    };
    (within * MULTIPLIER % MODULUS) as u32
}

#[cfg(test)]
mod tests {
    use super::Random;

    #[test]
    fn a_draw_follows_from_the_seed_and_the_last_draw() {
        let mut random = Random::new(1);

        assert_eq!([random.draw(), random.draw()], [48_271, 182_654_065]);
        assert_eq!(random.draws(), 2);

        random.seed(1);
        assert_eq!(random.draw(), 48_271);
        random.begin_count();
        assert_eq!(random.draws(), 0);
    }

    #[test]
    fn a_seed_of_any_size_draws_a_number_of_the_generator_s_range() {
        for seed in [0, -1, 2_147_483_647, -2_147_483_647, i64::MAX, i64::MIN] {
            let mut random = Random::new(seed);
            for _ in 0..100 {
                assert!((1..=2_147_483_646).contains(&random.draw()), "{seed}");
            }
        }
    }

    #[test]
    fn a_story_given_no_seed_takes_one_from_the_time() {
        assert_eq!(Random::fresh_seed(1_779_148_800.0), 76);
        assert_eq!(Random::fresh_seed(f64::NAN), Random::fresh_seed(0.0));
    }
}
