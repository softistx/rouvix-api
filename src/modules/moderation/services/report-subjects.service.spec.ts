import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { unavailable } from "@/shared/errors";
import { cameroon } from "~/countries";
import { refusal } from "~/refusals";
import {
  type ReportSubjectsDeps,
  ReportSubjectsService,
} from "./report-subjects.service";
import type { ReportDocument } from "./reports.service";

const MOD = "01944444-4444-7444-8444-444444444444";
const PERSON = "01966666-6666-7666-8666-666666666666";
const ID = new ObjectId().toHexString();

const read: string[] = [];
const service = (over: Partial<ReportSubjectsDeps> = {}) =>
  new ReportSubjectsService({
    listings: { find: async () => undefined },
    messages: { messageById: () => undefined },
    accounts: { lookup: async () => null },
    organisations: { find: async () => undefined },
    identity: {
      of: async () => ({
        name: "Awa",
        pictureUrl: "https://clavix.test/awa.png",
      }),
    },
    countries: cameroon,
    trust: { scoreOf: async () => 55 },
    audit: {
      recordRead: async (entry) => {
        read.push(`${entry.actorId} ${entry.action} ${entry.targetId}`);
      },
    },
    ...over,
  });

const report = (target: ReportDocument["target"], targetId = ID) =>
  ({ target, targetId, orgId: null }) as ReportDocument;

const message = {
  text: "Envoyez l'argent d'abord",
  createdAt: new Date("2026-01-02T10:00:00Z"),
  conversationId: new ObjectId(),
};

describe("a reported listing", () => {
  const listing = (documentType: string | null) =>
    ({
      title: "CNI de Jeanne Test",
      documentType,
      status: "REMOVED",
      photos: [
        { key: "clear", status: "READY", blurredKey: null },
        { key: "hidden", status: "READY", blurredKey: "blurred" },
      ],
    }) as never;

  test("a removed one is read, with its title, photos and status", async () => {
    const subject = await service({
      listings: { find: async () => listing(null) },
    }).of(report("LISTING"), MOD);
    expect(subject).toEqual({
      __typename: "ReportedListing",
      id: ID,
      title: "CNI de Jeanne Test",
      photoKeys: ["clear"],
      blurredPhotoKeys: ["blurred"],
      status: "REMOVED",
    });
  });

  test("an ID document gives no title and no unblurred photo", async () => {
    const subject = await service({
      listings: { find: async () => listing("CNI") },
    }).of(report("LISTING"), MOD);
    expect(subject).toMatchObject({ title: null, photoKeys: [] });
  });
});

describe("a reported message", () => {
  test("its read is in the audit log under the moderator", async () => {
    read.length = 0;
    const subject = await service({
      messages: { messageById: async () => message },
    }).of(report("MESSAGE"), MOD);
    expect(subject).toEqual({
      __typename: "ReportedMessage",
      text: message.text,
      sentAt: message.createdAt,
      conversationId: message.conversationId.toHexString(),
    });
    expect(read).toEqual([`${MOD} message.read ${ID}`]);
  });

  test("its text is refused when the audit line cannot be written", async () => {
    const error = await refusal(
      service({
        messages: { messageById: async () => message },
        audit: {
          recordRead: async () => {
            throw unavailable();
          },
        },
      }).of(report("MESSAGE"), MOD),
    );
    expect(error.extensions["code"]).toBe("auth.errors.unavailable");
  });

  test("a message that is gone gives null and no audit line", async () => {
    read.length = 0;
    expect(await service().of(report("MESSAGE"), MOD)).toBeNull();
    expect(read).toEqual([]);
  });
});

describe("a reported account and organisation", () => {
  test("the account comes with its phone masked and no e-mail", async () => {
    const subject = await service({
      accounts: {
        lookup: async () =>
          ({
            phone: "+237600000001",
            email: "awa@rouvix.test",
            suspendedAt: null,
          }) as never,
      },
    }).of(report("ACCOUNT", PERSON), MOD);
    expect(subject).toMatchObject({
      __typename: "ReportedAccount",
      id: PERSON,
      displayName: "Awa",
      pictureVersion: expect.stringMatching(/^\d+$/),
      trustScore: 55,
      suspendedAt: null,
    });
    expect(JSON.stringify(subject)).not.toContain("clavix.test");
    expect(JSON.stringify(subject)).not.toContain("600000001");
    expect(JSON.stringify(subject)).not.toContain("awa@rouvix.test");
  });

  test("the organisation comes with its name, slug and verification", async () => {
    const orgId = new ObjectId();
    const subject = await service({
      organisations: {
        find: async () =>
          ({
            name: "Mairie",
            slug: "mairie",
            verificationStatus: "REQUESTED",
            contactEmail: "a@rouvix.test",
          }) as never,
      },
    }).of({ ...report("ORGANISATION"), orgId }, MOD);
    expect(subject).toEqual({
      __typename: "ReportedOrganisation",
      name: "Mairie",
      slug: "mairie",
      verificationStatus: "REQUESTED",
    });
  });

  test("a target that no longer exists gives null", async () => {
    for (const target of ["LISTING", "ACCOUNT", "ORGANISATION"] as const) {
      expect(await service().of(report(target), MOD)).toBeNull();
    }
  });
});
