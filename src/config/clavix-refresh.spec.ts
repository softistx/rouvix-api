import { describe, expect, test } from "bun:test";
import {
  PROFILE_REFRESH_MS,
  REFRESH_CAP,
  refreshClock,
} from "./clavix-refresh";

describe("refreshClock", () => {
  test("a sub is due once a minute", () => {
    let time = 0;
    const clock = refreshClock(() => time);
    expect(clock.due("a")).toBe(true);
    expect(clock.due("a")).toBe(false);
    time = PROFILE_REFRESH_MS;
    expect(clock.due("a")).toBe(true);
  });

  test("never holds more than its cap, and evicts the oldest", () => {
    const clock = refreshClock(() => 0, 2);
    clock.mark("a");
    clock.mark("b");
    clock.mark("c");
    expect(clock.size()).toBe(2);
    expect(clock.due("b")).toBe(false);
    expect(clock.due("c")).toBe(false);
    expect(clock.due("a")).toBe(true);
    expect(clock.size()).toBe(2);
  });

  test("a new read moves its sub behind the others", () => {
    let time = 0;
    const clock = refreshClock(() => time, 2);
    clock.mark("a");
    clock.mark("b");
    time = PROFILE_REFRESH_MS;
    expect(clock.due("a")).toBe(true);
    clock.mark("c");
    expect(clock.due("a")).toBe(false);
    expect(clock.due("b")).toBe(true);
  });

  test("the default cap holds under entries that are all fresh", () => {
    const clock = refreshClock(() => 0);
    for (let i = 0; i <= REFRESH_CAP + 10; i++) clock.mark(`sub-${i}`);
    expect(clock.size()).toBe(REFRESH_CAP);
  });
});
