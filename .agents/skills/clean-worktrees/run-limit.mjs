export const RUN_LIMIT_MS = 90_000;
export const FETCH_SHARE_MS = 45_000;

const seconds = (ms) => `${Math.round(ms / 1000)} s`;

export function limitRun(deps, runAsync, limitMs = RUN_LIMIT_MS) {
  const clock = deps.clock ?? Date.now;
  const deadline = clock() + limitMs;
  const why = `this run reached its ${seconds(limitMs)} limit`;
  let spent = false;
  const over = () => {
    if (clock() >= deadline) spent = true;
    return spent;
  };
  const stopped = () => ({ status: null, out: "", err: why });
  const share = (timeout) => {
    const left = Math.max(1, Math.ceil(deadline - clock()));
    return timeout === undefined || timeout > left ? { ms: left, cut: true } : { ms: timeout, cut: false };
  };
  const settled = (result, cut) => {
    if (cut && result.status === null && /ETIMEDOUT/.test(result.err)) spent = true;
    return over() ? stopped() : result;
  };
  const exec = (cmd, args, cwd, timeout, input) => {
    if (over()) return stopped();
    const { ms, cut } = share(timeout);
    return settled(deps.exec(cmd, args, cwd, ms, input), cut);
  };
  const execAsync = async (cmd, args, cwd, timeout) => {
    if (over()) return stopped();
    const { ms, cut } = share(timeout);
    return settled(await runAsync(deps, cmd, args, cwd, ms), cut);
  };
  return {
    limit: { over, why, seconds: seconds(limitMs) },
    deps: { ...deps, exec, execAsync, processes: () => deps.processes(exec), scan: (dir) => deps.scan(dir, { sizes: false, stop: over }) },
  };
}
