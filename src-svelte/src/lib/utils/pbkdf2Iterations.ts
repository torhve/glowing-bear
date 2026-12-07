// The PBKDF2 iteration range the app accepts from a relay, shared by both
// transports. Both bounds are client-side choices, not protocol limits:
// WeeChat's default is 100 000 and `relay.network.password_hash_iterations`
// is operator-settable. The ceiling bounds the work the app does per login —
// measured on Node 24, 10 000 000 iterations cost ~1.1 s on the synchronous
// fallback and 1 000 000 000 cost ~112.8 s. The floor rejects a count chosen
// to weaken the hash while staying far below a relay an operator runs at
// WeeChat's default.
export const PBKDF2_ITERATIONS_MIN = 1_000;
export const PBKDF2_ITERATIONS_MAX = 10_000_000;

/** True when `n` is an integer inside the accepted iteration range. */
export function isValidIterationCount(n: unknown): n is number {
    return Number.isInteger(n)
        && (n as number) >= PBKDF2_ITERATIONS_MIN
        && (n as number) <= PBKDF2_ITERATIONS_MAX;
}