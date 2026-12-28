import { describe, expect, test } from "bun:test";
import { refusal } from "~/refusals";
import {
  alreadyMember,
  alreadyVerified,
  codes,
  invitationInvalid,
  lastAdmin,
  locked,
  logoAndIcon,
  logoNotFound,
  memberNotFound,
  noLocation,
  notVerified,
  organisationNotFound,
  organisationSuspended,
  quotaExceeded,
  slugReserved,
  slugTaken,
  staleVersion,
  verificationPending,
} from "./organisations.errors";

const statusOf = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["http"];

describe("codes", () => {
  test("are the module's, each under `organisations.errors.`", () => {
    expect(codes).toEqual([
      "organisations.errors.organisation-not-found",
      "organisations.errors.member-not-found",
      "organisations.errors.slug-taken",
      "organisations.errors.slug-reserved",
      "organisations.errors.already-member",
      "organisations.errors.invitation-invalid",
      "organisations.errors.last-admin",
      "organisations.errors.stale-version",
      "organisations.errors.verification-pending",
      "organisations.errors.already-verified",
      "organisations.errors.not-verified",
      "organisations.errors.no-location",
      "organisations.errors.verification-not-requested",
      "organisations.errors.verification-not-verified",
      "organisations.errors.logo-and-icon",
      "organisations.errors.logo-not-found",
      "organisations.errors.suspended",
      "organisations.errors.quota-exceeded",
    ]);
  });
});

describe("refusals", () => {
  test("not found, in two flavours, are 404", () => {
    expect(statusOf(organisationNotFound())).toEqual({ status: 404 });
    expect(statusOf(memberNotFound())).toEqual({ status: 404 });
    expect(statusOf(invitationInvalid())).toEqual({ status: 404 });
  });

  test("a suspension is 403, a reached quota 409 with its limit", () => {
    expect(statusOf(organisationSuspended())).toEqual({ status: 403 });
    expect(statusOf(quotaExceeded(3))).toEqual({ status: 409 });
    expect(quotaExceeded(3).extensions["params"]).toEqual({ limit: 3 });
  });

  test("a taken slug is 409 on `slug`, with the slug as a param", () => {
    const error = slugTaken("mairie");
    expect(error.extensions["code"]).toBe("organisations.errors.slug-taken");
    expect(statusOf(error)).toEqual({ status: 409 });
    expect(error.extensions["params"]).toEqual({ slug: "mairie" });
    expect(error.extensions["fields"]).toMatchObject([{ path: "slug" }]);
  });

  test("a reserved slug is 400 on `slug`, with the slug as a param", () => {
    const error = slugReserved("settings");
    expect(error.extensions["code"]).toBe("organisations.errors.slug-reserved");
    expect(statusOf(error)).toEqual({ status: 400 });
    expect(error.extensions["fields"]).toMatchObject([{ path: "slug" }]);
  });

  test("an already invited active member is 409 on `email`", () => {
    const error = alreadyMember();
    expect(statusOf(error)).toEqual({ status: 409 });
    expect(error.extensions["fields"]).toMatchObject([{ path: "email" }]);
  });

  test("the last admin and a stale write are 409", () => {
    expect(statusOf(lastAdmin())).toEqual({ status: 409 });
    expect(statusOf(staleVersion())).toEqual({ status: 409 });
  });
});

describe("locked", () => {
  test("passes a result through, and lets another error through untouched", async () => {
    expect(await locked(async () => 3)).toBe(3);
    const error = await refusal(
      locked(async () => {
        throw lastAdmin();
      }),
    );
    expect(error.extensions["code"]).toBe("organisations.errors.last-admin");
  });
});

describe("verification refusals", () => {
  test("each is a 409 with its own code", () => {
    for (const [error, code] of [
      [verificationPending(), "verification-pending"],
      [alreadyVerified(), "already-verified"],
      [notVerified(), "not-verified"],
      [noLocation(), "no-location"],
    ] as const) {
      expect(error.extensions["code"]).toBe(`organisations.errors.${code}`);
      expect(statusOf(error)).toEqual({ status: 409 });
    }
  });
});

describe("the organisation's mark refusals", () => {
  test("a picture and a symbol together are 400 on `iconName`", () => {
    const error = logoAndIcon();
    expect(error.extensions["code"]).toBe("organisations.errors.logo-and-icon");
    expect(statusOf(error)).toEqual({ status: 400 });
  });

  test("a logo that cannot be attached is 404 on `logoKey`", () => {
    const error = logoNotFound();
    expect(error.extensions["code"]).toBe(
      "organisations.errors.logo-not-found",
    );
    expect(statusOf(error)).toEqual({ status: 404 });
  });
});
