import type { Page } from "@playwright/test";

// Text still fading in has too little contrast, so an accessibility check waits
// for running animations first. One can start the next: a link that takes its
// colour from the text around it begins its own fade after that text's. So this
// waits until two frames in a row have none. Ones that never end by themselves
// are left out: loops, paused ones, and those driven by scrolling. The wait is
// capped, so a stuck animation shows up as the check's own result, not as a hung test.
export const motionSettled = (page: Page) => page.evaluate(async () => {
  const until = performance.now() + 3_000;
  const left = () => new Promise((resolve) => setTimeout(resolve, Math.max(0, until - performance.now())));
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  for (let still = 0; still < 2 && performance.now() < until;) {
    const ending = document.getAnimations().filter((animation) => animation.timeline === document.timeline
      && animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity);
    still = ending.length ? 0 : still + 1;
    await Promise.race([Promise.all(ending.map((animation) => animation.finished.catch(() => undefined))).then(frame), left()]);
  }
});
