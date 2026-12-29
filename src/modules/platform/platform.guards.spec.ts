import { describe, expect, test } from "bun:test";
import { OperatorError } from "@softistx/alxia-operators";
import { refusal } from "~/refusals";
import { memoryThrottle } from "~/throttle";
import {
  operatorAccountOf,
  requireFreshManager,
  requireOperator,
  throttleOperatorInvitation,
} from "./platform.guards";

const NOW = new Date("2026-12-28T12:00:00Z");

type Ctx = Parameters<typeof requireFreshManager>[0];

function ctx(require: () => Promise<unknown>, authenticatedAt = NOW) {
  return {
    viewer: { id: "sub-1", authenticatedAt, suspendedAt: null },
    services: {
      platform: {
        console: {
          keyOf: (subject: string) => ({ issuer: "i", subject }),
          actorOf: (subject: string) => `i ${subject}`,
          operators: { require },
        },
      },
    },
  } as unknown as Ctx;
}

const codeOf = async (promise: Promise<unknown>) =>
  (await refusal(promise)).extensions["code"];

describe("the platform's guards", () => {
  const operator = async () => ({ role: "owner" });
  const refused = (reason: string) => async () => {
    throw new OperatorError("FORBIDDEN", undefined, reason as never);
  };

  test("an account that is no operator finds nothing", async () => {
    expect(
      await codeOf(requireOperator(ctx(refused("not-operator")), "view")),
    ).toBe("platform.errors.not-found");
  });

  test("a role that does not allow it is forbidden", async () => {
    expect(await codeOf(requireOperator(ctx(refused("role")), "manage"))).toBe(
      "platform.errors.forbidden",
    );
  });

  test("a change of operators needs a recent sign-in", async () => {
    await requireFreshManager(ctx(operator), NOW);
    const stale = new Date(NOW.getTime() - 11 * 60_000);
    expect(await codeOf(requireFreshManager(ctx(operator, stale), NOW))).toBe(
      "platform.errors.sign-in-again",
    );
  });

  test("invitations are counted per account", async () => {
    const throttle = memoryThrottle(1);
    await throttleOperatorInvitation({ throttle }, "sub-1");
    expect(
      await codeOf(throttleOperatorInvitation({ throttle }, "sub-1")),
    ).toBe("throttle.errors.too-many");
    expect(throttle.keys()).toEqual(["invitation-write:sub-1"]);
  });
});

describe("operatorAccountOf", () => {
  const platform = {
    issuer: "i",
    operators: {
      roleOf: async (key: { subject: string }) =>
        key.subject === "viewer-op" ? "viewer" : null,
      list: async () => [
        { id: "o1", issuer: "i", subject: "sub-1" },
        { id: "o2", issuer: "elsewhere", subject: "sub-2" },
      ],
    },
  } as unknown as Parameters<typeof operatorAccountOf>[0];
  const asked = (viewer: string, id: string) =>
    operatorAccountOf(platform, { id: viewer }, id);

  test("tells any operator the account of another", async () => {
    expect(await asked("viewer-op", "o1")).toBe("sub-1");
  });

  test("tells nothing to the rest, or of an unknown or foreign one", async () => {
    expect(await asked("sub-9", "o1")).toBeNull();
    expect(await asked("viewer-op", "nope")).toBeNull();
    expect(await asked("viewer-op", "o2")).toBeNull();
  });
});
