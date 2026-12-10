import { describe, expect, test } from "vitest";
import { PRIORITY_RUN_LIMIT, pickNext } from "../../src/services/serve";

// F-12b contract: docs/sprints/sprint-3/f-12-counters-priority.md (TEST-F12-08 and TEST-F12-09, unit part).
// pickNext(waiting, recentCalls): recentCalls is the priority class of the queue's latest calls, newest first.
const e = (number: number, priority: "NORMAL" | "PRIORITY") => ({ id: number, number, priority });

describe("TEST-F12-08 / AC-F12-08 (unit): priority first, lowest number inside a class", () => {
  test("waiting #7 normal, #8 and #9 priority: #8, then #9, then #7", () => {
    const waiting = [e(7, "NORMAL"), e(8, "PRIORITY"), e(9, "PRIORITY")];
    expect(pickNext(waiting, [])?.number).toBe(8);
    expect(pickNext(waiting.filter((w) => w.number !== 8), ["PRIORITY"])?.number).toBe(9);
    expect(pickNext(waiting.filter((w) => w.number === 7), ["PRIORITY", "PRIORITY"])?.number).toBe(7);
  });

  test("with no priority entry the lowest normal number goes first; an empty line is null", () => {
    expect(pickNext([e(5, "NORMAL"), e(3, "NORMAL")], [])?.number).toBe(3);
    expect(pickNext([], [])).toBeNull();
  });
});

describe("TEST-F12-09 / AC-F12-09 (unit): fairness after PRIORITY_RUN_LIMIT priority calls", () => {
  test("the limit is 3", () => {
    expect(PRIORITY_RUN_LIMIT).toBe(3);
  });

  // The normal entry has the higher number (#12 after #11), so only the fairness rule, not plain
  // number order, can put it first. (The contract example #10 normal, #11 priority would pass on number order alone.)
  test("after 3 priority calls the head normal entry goes first, if one waits", () => {
    const waiting = [e(11, "PRIORITY"), e(12, "NORMAL"), e(13, "NORMAL")];
    expect(pickNext(waiting, ["PRIORITY", "PRIORITY", "PRIORITY"])?.number).toBe(12);
  });

  test("2 priority calls, or a normal call in the last 3, do not trigger it", () => {
    const waiting = [e(11, "PRIORITY"), e(12, "NORMAL")];
    expect(pickNext(waiting, ["PRIORITY", "PRIORITY"])?.number).toBe(11);
    expect(pickNext(waiting, ["PRIORITY", "NORMAL", "PRIORITY"])?.number).toBe(11);
  });

  test("with no normal entry waiting, priority continues even after 3 priority calls", () => {
    expect(pickNext([e(11, "PRIORITY"), e(12, "PRIORITY")], ["PRIORITY", "PRIORITY", "PRIORITY"])?.number).toBe(11);
  });
});
