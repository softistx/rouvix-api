import { describe, expect, test } from "bun:test";
import {
  blockedContent,
  codes,
  conversationBlocked,
  notParticipant,
} from "./conversations.errors";

const shape = (error: ReturnType<typeof notParticipant>) => ({
  code: error.extensions["code"],
  http: error.extensions["http"],
});

describe("conversations errors", () => {
  test("each refusal carries its code and status", () => {
    expect(shape(notParticipant())).toEqual({
      code: "conversations.errors.not-participant",
      http: { status: 403 },
    });
    expect(shape(blockedContent())).toEqual({
      code: "conversations.errors.blocked-content",
      http: { status: 422 },
    });
    expect(shape(conversationBlocked())).toEqual({
      code: "conversations.errors.blocked",
      http: { status: 409 },
    });
  });

  test("the inventory lists exactly these codes", () => {
    expect([...codes].sort()).toEqual([
      "conversations.errors.blocked",
      "conversations.errors.blocked-content",
      "conversations.errors.not-participant",
    ]);
  });
});
