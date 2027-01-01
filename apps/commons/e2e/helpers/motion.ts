import type { Page } from "@playwright/test";

// Text still fading in has too little contrast, so an accessibility check waits
// for running animations first. Ones that never end by themselves are left out:
// loops, paused ones, and those driven by scrolling. The wait is capped, so a
// stuck animation shows up as the check's own result, not as a hung test.
export const motionSettled = (page: Page) => page.evaluate(async () => {
  const ending = document.getAnimations().filter((animation) => animation.timeline === document.timeline
    && animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity);
  await Promise.race([
    Promise.all(ending.map((animation) => animation.finished.catch(() => undefined))),
    new Promise((resolve) => setTimeout(resolve, 3_000)),
  ]);
});
