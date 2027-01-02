// One step of the knowledge sweep (server/pages/sweep.ts): it works until the
// deadline (epoch milliseconds) and says whether anything is left.
export type SweepStep = (now: Date, deadline: number) => Promise<{ done: boolean; count: number }>;
