// One step of the enterprise sweep (H7 TDD, Foundation; FRD FR-6): works
// until the deadline (epoch ms), returns how much it did and whether
// anything is left. Every step must be safe to repeat.
export type EnterpriseSweepStep = (now: Date, deadline: number) => Promise<{ count: number; done: boolean }>;
