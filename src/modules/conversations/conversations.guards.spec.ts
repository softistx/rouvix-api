import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Throttle } from "@/throttle";
import {
  otherAccountOf,
  partyAcross,
  throttleMessageWrite,
  throttleReportWrite,
} from "./conversations.guards";

const throttle = (allowed: boolean) => {
  const taken: string[] = [];
  const port = {
    take: async (scope: string, key: string) => {
      taken.push(`${scope}:${key}`);
      return { allowed, retryAfter: 42 };
    },
  } as unknown as Throttle;
  return { port, taken };
};

describe("throttleMessageWrite", () => {
  test("counts the account on the message-write scope", async () => {
    const { port, taken } = throttle(true);
    await throttleMessageWrite({ throttle: port }, "acc-1");
    expect(taken).toEqual(["message-write:acc-1"]);
  });

  test("refuses with too-many past the limit", async () => {
    const { port } = throttle(false);
    const error = await throttleMessageWrite({ throttle: port }, "acc-1").catch(
      (caught) => caught,
    );
    expect(error.extensions.code).toBe("throttle.errors.too-many");
  });
});

describe("throttleReportWrite", () => {
  test("counts the account on the report-write scope", async () => {
    const { port, taken } = throttle(true);
    await throttleReportWrite({ throttle: port }, "acc-1");
    expect(taken).toEqual(["report-write:acc-1"]);
  });

  test("refuses with too-many past the limit", async () => {
    const { port } = throttle(false);
    const error = await throttleReportWrite({ throttle: port }, "acc-1").catch(
      (caught) => caught,
    );
    expect(error.extensions.code).toBe("throttle.errors.too-many");
  });
});

const viewer = (id: string) => ({ id }) as never;
const orgId = new ObjectId();
const chat = { finderId: "finder", claimantId: "claimant", orgId: null };
const orgChat = { ...chat, orgId };
const organisationOf = async () => ({ name: "Mairie" });

describe("partyAcross", () => {
  test("is the other person, or the organisation across from its claimant", async () => {
    expect(await partyAcross("FINDER", chat, organisationOf)).toEqual({
      accountId: "claimant",
    });
    expect(await partyAcross("CLAIMANT", chat, organisationOf)).toEqual({
      accountId: "finder",
    });
    expect(await partyAcross("CLAIMANT", orgChat, organisationOf)).toEqual({
      organisation: { name: "Mairie" },
    });
    expect(await partyAcross("FINDER", orgChat, organisationOf)).toEqual({
      accountId: "claimant",
    });
  });
});

describe("otherAccountOf", () => {
  const deps = {
    access: {
      isOrgAgent: async (asked: { id: string }) => asked.id === "agent",
    },
    organisationOf,
  } as never;

  test("is the account across, for those who read the conversation", async () => {
    expect(await otherAccountOf(deps, viewer("claimant"), chat)).toBe("finder");
    expect(await otherAccountOf(deps, viewer("finder"), chat)).toBe("claimant");
    expect(await otherAccountOf(deps, viewer("agent"), orgChat)).toBe(
      "claimant",
    );
  });

  test("is nobody for an outsider or across an organisation", async () => {
    expect(await otherAccountOf(deps, viewer("stranger"), chat)).toBeNull();
    expect(await otherAccountOf(deps, viewer("claimant"), orgChat)).toBeNull();
  });
});
