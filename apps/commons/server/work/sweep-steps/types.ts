// One step of the work sweep (server/work/sweep.ts): it works until the
// deadline (epoch milliseconds) and says whether anything is left.
export type WorkSweepStep = (now: Date, deadline: number) => Promise<{ done: boolean; count: number }>;
