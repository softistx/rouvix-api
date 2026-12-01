import { describe, expect, test } from "bun:test";
import {
  accountNotFound,
  alreadySuspended,
  codes,
  notSuspended,
  ownAccount,
  ownReport,
  ownTarget,
  reportNotFound,
  reportNotOpen,
  staffAccount,
  targetNotFound,
} from "./moderation.errors";

const http = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["http"];

describe("codes", () => {
  test("are the module's, each under `moderation.errors.`", () => {
    expect(codes).toEqual([
      "moderation.errors.target-not-found",
      "moderation.errors.own-target",
      "moderation.errors.report-not-found",
      "moderation.errors.report-not-open",
      "moderation.errors.account-not-found",
      "moderation.errors.already-suspended",
      "moderation.errors.not-suspended",
      "moderation.errors.staff-account",
      "moderation.errors.own-report",
      "moderation.errors.own-account",
    ]);
  });
});

describe("refusals", () => {
  test("carry their code and status", () => {
    const refusals = [
      [targetNotFound(), "target-not-found", 404],
      [ownTarget(), "own-target", 403],
      [reportNotFound(), "report-not-found", 404],
      [reportNotOpen("DISMISSED"), "report-not-open", 409],
      [accountNotFound(), "account-not-found", 404],
      [alreadySuspended(), "already-suspended", 409],
      [notSuspended(), "not-suspended", 409],
      [staffAccount(), "staff-account", 403],
      [ownReport(), "own-report", 403],
      [ownAccount(), "own-account", 403],
    ] as const;
    for (const [error, slug, status] of refusals) {
      expect(error.extensions["code"]).toBe(`moderation.errors.${slug}`);
      expect(http(error)).toMatchObject({ status });
    }
  });

  test("report-not-open names where the report stands", () => {
    expect(reportNotOpen("ACTIONED").extensions["params"]).toEqual({
      status: "ACTIONED",
    });
  });
});
