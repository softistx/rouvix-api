import { describe, expect, test } from "bun:test";
import {
  FRESH_FOR_MS,
  firstAdminInvitation,
  isFresh,
  organisationFilter,
} from "./platform.rules";

describe("isFresh", () => {
  const now = new Date("2026-12-28T12:00:00Z");
  const before = (ms: number) => new Date(now.getTime() - ms);

  test("holds up to ten minutes, and not one millisecond more", () => {
    expect(isFresh(before(0), now)).toBe(true);
    expect(isFresh(before(FRESH_FOR_MS), now)).toBe(true);
    expect(isFresh(before(FRESH_FOR_MS + 1), now)).toBe(false);
  });

  test("an unknown sign-in time is not recent", () => {
    expect(isFresh(null, now)).toBe(false);
    expect(isFresh(undefined, now)).toBe(false);
  });
});

describe("organisationFilter", () => {
  test("no filter reads everything", () => {
    expect(organisationFilter({})).toEqual({});
  });

  test("the free plan includes a document that states none", () => {
    expect(organisationFilter({ plan: "FREE" })).toEqual({
      $and: [{ plan: { $in: ["FREE", null] } }],
    });
    expect(organisationFilter({ plan: "PRO" })).toEqual({
      $and: [{ plan: "PRO" }],
    });
  });

  test("the status reads the suspension's date", () => {
    expect(organisationFilter({ status: "ACTIVE" })).toEqual({
      $and: [{ suspendedAt: null }],
    });
    expect(organisationFilter({ status: "SUSPENDED" })).toEqual({
      $and: [{ suspendedAt: { $ne: null } }],
    });
  });

  test("a searched pattern is matched as text", () => {
    const filter = JSON.stringify(organisationFilter({ search: "a.*(" }));
    expect(filter).toContain("$and");
    expect(filter).not.toContain('"a.*("');
  });
});

describe("firstAdminInvitation", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const at = (day: number) => new Date(`2026-12-0${day}T12:00:00Z`);
  const invited = (expiresAt: Date | null) => ({
    status: "INVITED" as const,
    expiresAt,
  });

  test("tells the latest pending invitation, expired or not", () => {
    expect(firstAdminInvitation([invited(at(3)), invited(at(5))], now)).toEqual(
      {
        expiresAt: at(5),
        expired: false,
      },
    );
    expect(firstAdminInvitation([invited(at(1))], at(2))).toEqual({
      expiresAt: at(1),
      expired: true,
    });
  });

  test("is null once an administrator is active, or with none pending", () => {
    const active = { status: "ACTIVE" as const, expiresAt: null };
    expect(firstAdminInvitation([active, invited(at(5))], now)).toBeNull();
    expect(firstAdminInvitation([], now)).toBeNull();
  });
});
