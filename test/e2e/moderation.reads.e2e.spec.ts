import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { PLATFORM } from "@/auth/access";
import { mongo } from "@/config/db";
import { maskPhone } from "@/shared/phone";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { cameroon } from "~/countries";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf } from "~/register";
import { reportsStore } from "~/reports";
import { publishFound } from "~/search";

// What a moderator reads to decide a report (spec §5.13): one report with its
// target, the queue narrowed by target, the audit log narrowed by filters.

const REPORT_QUERY = graphql(`
  query ReadsReport($id: ID!) {
    report(id: $id) {
      id
      subject {
        __typename
        ... on ReportedListing { id title photoKeys blurredPhotoKeys status }
        ... on ReportedMessage { text sentAt conversationId }
        ... on ReportedAccount { id displayName phone trustScore suspendedAt }
        ... on ReportedOrganisation { name slug verificationStatus }
      }
    }
  }
`);
const REPORTS_QUERY = graphql(`
  query ReadsReports($target: ReportTarget, $after: String) {
    reports(target: $target, first: 1, after: $after) {
      totalCount
      pageInfo { endCursor }
      edges { node { target targetId subject { __typename } } }
    }
  }
`);
const AUDIT_QUERY = graphql(`
  query ReadsAudit(
    $actorId: String
    $action: String
    $targetType: String
    $targetId: String
    $from: DateTime
    $to: DateTime
    $after: String
  ) {
    auditLog(
      actorId: $actorId
      action: $action
      targetType: $targetType
      targetId: $targetId
      from: $from
      to: $to
      first: 1
      after: $after
    ) {
      totalCount
      pageInfo { endCursor }
      edges { node { action targetId } }
    }
  }
`);
const CREATE_CLAIM = graphql(`
  mutation ReadsCreateClaim($input: CreateClaimInput!) {
    createClaim(input: $input) { id }
  }
`);
const ACCEPT_CLAIM = graphql(`
  mutation ReadsAcceptClaim($id: ID!) { acceptClaim(id: $id) { id } }
`);
const CONVERSATIONS_QUERY = graphql(`
  query ReadsConversations { myConversations { id } }
`);
const SEND = graphql(`
  mutation ReadsSend($conversationId: ID!, $text: String!) {
    sendMessage(conversationId: $conversationId, text: $text) { id }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});
afterEach(async () => {
  await kit.auth.background.settled();
});

async function moderator() {
  const person = await signedIn(kit, { phone: fakeE164(9) });
  await kit.auth.permissions.grant(PLATFORM, "moderators", {
    type: "user",
    id: person.account.id,
  });
  return person;
}

// A stored open report on `target`, and its id.
async function stored(
  target: "LISTING" | "MESSAGE" | "ACCOUNT" | "ORGANISATION",
  targetId: string,
  orgId: ObjectId | null = null,
) {
  await reportsStore().record({
    target,
    targetId,
    reason: "Suspect",
    reporterId: null,
    reportedId: null,
    orgId,
    auto: false,
  });
  const found = await mongo.db.reports.findFirst({ target, targetId });
  if (found === undefined) throw new Error("not stored");
  return found._id.toHexString();
}

const read = (token: string, id: string) =>
  kit.client(token).query(REPORT_QUERY, { variables: { id } });

const readsOfMessages = () =>
  mongo.db.auditLog.count({ action: "message.read" });

describe("report(id)", () => {
  test("is the moderators' alone, and never their own report", async () => {
    const author = await listingsAs(kit, 1);
    const listing = await publishFound(author);
    const id = await stored("LISTING", listing._id.toHexString());
    expect(codeOf(await read("", id))).toBe("auth.errors.unauthenticated");
    expect(codeOf(await read(author.token, id))).toBe("auth.errors.forbidden");
    const mod = await moderator();
    await mongo.db.reports.raw.updateOne(
      { _id: new ObjectId(id) },
      { $set: { reportedId: mod.account.id } },
    );
    expect(codeOf(await read(mod.token, id))).toBe(
      "moderation.errors.own-report",
    );
    expect(codeOf(await read(mod.token, "0".repeat(24)))).toBe(
      "moderation.errors.report-not-found",
    );
  });

  test("shows a listing, removed too, an account and an organisation", async () => {
    const author = await listingsAs(kit, 1);
    const listing = await publishFound(author);
    const { organisation } = await registerOf(kit, "poste-douala", 20);
    const listingId = listing._id.toHexString();
    const onListing = await stored("LISTING", listingId);
    const onAccount = await stored("ACCOUNT", author.viewer.id);
    const onOrganisation = await stored(
      "ORGANISATION",
      organisation._id.toHexString(),
      organisation._id,
    );
    await mongo.db.listings.raw.updateOne(
      { _id: listing._id },
      { $set: { status: "REMOVED" } },
    );
    const mod = await moderator();
    expect((await read(mod.token, onListing)).data?.report.subject).toEqual({
      __typename: "ReportedListing",
      id: listingId,
      title: listing.title,
      photoKeys: [],
      blurredPhotoKeys: [],
      status: "REMOVED",
    });
    expect(
      (await read(mod.token, onAccount)).data?.report.subject,
    ).toMatchObject({
      __typename: "ReportedAccount",
      id: author.viewer.id,
      phone: maskPhone(fakeE164(1), cameroon),
      suspendedAt: null,
    });
    expect(
      (await read(mod.token, onOrganisation)).data?.report.subject,
    ).toEqual({
      __typename: "ReportedOrganisation",
      name: organisation.name,
      slug: "poste-douala",
      verificationStatus: "NONE",
    });
  });

  test("gives a null subject for a target that is gone", async () => {
    const id = await stored("LISTING", "0".repeat(24));
    const mod = await moderator();
    const seen = await read(mod.token, id);
    expect(seen.errors).toBeUndefined();
    expect(seen.data?.report.subject).toBeNull();
  });

  test("shows the reported message alone, and writes the read", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listing = await publishFound(finder);
    const claim = await kit.client(claimant.token).query(CREATE_CLAIM, {
      variables: {
        input: {
          listingId: listing._id.toHexString(),
          answers: ["Z"],
        } as never,
      },
    });
    await kit.client(finder.token).query(ACCEPT_CLAIM, {
      variables: { id: claim.data?.createClaim.id as string },
    });
    const conversationId = (
      await kit.client(finder.token).query(CONVERSATIONS_QUERY)
    ).data?.myConversations[0]?.id as string;
    const send = (text: string) =>
      kit
        .client(finder.token)
        .query(SEND, { variables: { conversationId, text } });
    await send("Bonjour");
    const sent = await send("Venez seul");
    const messageId = sent.data?.sendMessage.id as string;
    const id = await stored("MESSAGE", messageId);
    const mod = await moderator();

    const listed = await kit.client(mod.token).query(REPORTS_QUERY, {
      variables: {},
    });
    expect(listed.data?.reports.edges[0]?.node.subject).toBeNull();
    expect(await readsOfMessages()).toBe(0);

    const seen = await read(mod.token, id);
    expect(seen.data?.report.subject).toMatchObject({
      __typename: "ReportedMessage",
      text: "Venez seul",
      conversationId,
    });
    expect(JSON.stringify(seen.data)).not.toContain("Bonjour");
    const line = await mongo.db.auditLog.findFirst({ action: "message.read" });
    expect(line).toMatchObject({
      actorId: mod.account.id,
      targetType: "message",
      targetId: messageId,
    });
  });
});

describe("reports(target:)", () => {
  test("keeps and counts one kind of target, page by page", async () => {
    await stored("ACCOUNT", "first");
    await stored("LISTING", "0".repeat(24));
    await stored("ACCOUNT", "second");
    const mod = await moderator();
    const page = (after?: string) =>
      kit.client(mod.token).query(REPORTS_QUERY, {
        variables: { target: "ACCOUNT", after: after ?? null },
      });
    const first = await page();
    expect(first.data?.reports.totalCount).toBe(2);
    expect(first.data?.reports.edges[0]?.node.targetId).toBe("first");
    const rest = await page(first.data?.reports.pageInfo.endCursor as string);
    expect(rest.data?.reports.edges[0]?.node.targetId).toBe("second");
  });
});

describe("auditLog filters", () => {
  const at = (day: number) => new Date(Date.UTC(2026, 0, day));

  async function lines() {
    const mod = await moderator();
    for (const [day, action, targetId] of [
      [1, "account.suspend", "a"],
      [2, "selfie.read", "b"],
      [3, "account.suspend", "c"],
    ] as const) {
      await mongo.db.auditLog.raw.insertOne({
        _id: new ObjectId(),
        actorId: mod.account.id,
        action,
        targetType: "account",
        targetId,
        detail: null,
        createdAt: at(day),
        updatedAt: at(day),
      });
    }
    return mod;
  }

  test("narrow and count the log before paging, `to` excluded", async () => {
    const mod = await lines();
    const query = (variables: Record<string, string>) =>
      kit.client(mod.token).query(AUDIT_QUERY, { variables });
    const suspensions = await query({
      actorId: mod.account.id,
      action: "account.suspend",
      targetType: "account",
    });
    expect(suspensions.data?.auditLog.totalCount).toBe(2);
    expect(suspensions.data?.auditLog.edges[0]?.node.targetId).toBe("c");
    const older = await query({
      action: "account.suspend",
      after: suspensions.data?.auditLog.pageInfo.endCursor as string,
    });
    expect(older.data?.auditLog.edges[0]?.node.targetId).toBe("a");
    const period = await query({
      from: at(1).toISOString(),
      to: at(3).toISOString(),
    });
    expect(period.data?.auditLog.totalCount).toBe(2);
    const one = await query({ targetId: "b" });
    expect(one.data?.auditLog.totalCount).toBe(1);
  });

  test("refuse a period read backwards at `to`", async () => {
    const mod = await moderator();
    const refused = await kit.client(mod.token).query(AUDIT_QUERY, {
      variables: { from: at(2).toISOString(), to: at(1).toISOString() },
    });
    expect(codeOf(refused)).toBe("validation.errors.invalid-input");
    expect(JSON.stringify(refused.errors)).toContain('"path":"to"');
  });
});
