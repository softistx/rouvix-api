import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { jpegOf } from "~/images";
import { photoOf } from "~/listings";
import { registerOf, uploadDocument } from "~/register";

// The files of a register entry, through the real janus: the agents of its
// organisation read and publish its photos, whoever uploaded them, and they
// alone read its documents.

const RECEIVE = graphql(`
  mutation RegisterFilesReceive($slug: String!, $input: RegisterIntakeInput!) {
    receiveRegisterItem(slug: $slug, input: $input) { id version photoKeys documentKeys }
  }
`);
const EDIT = graphql(`
  mutation RegisterFilesEdit($slug: String!, $id: ID!, $input: RegisterEditInput!, $version: Int!) {
    updateRegisterEntry(slug: $slug, id: $id, input: $input, version: $version) { documentKeys }
  }
`);
const PUBLISH = graphql(`
  mutation RegisterFilesPublish($slug: String!, $id: ID!, $input: RegisterPublishInput!) {
    publishRegisterEntry(slug: $slug, id: $id, input: $input) { status listingId }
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

const intake = (photoKeys: string[]) => ({
  foundAt: new Date().toISOString().slice(0, 10),
  categoryKey: "WALLET_BAG",
  title: "Portefeuille brun",
  photoKeys,
});
const publishing = {
  attributes: { colours: ["brun"], brand: null, marks: "une initiale" },
  questions: [{ prompt: "Quelle initiale est brodée ?", answer: "Z" }],
};

const read = async (kind: string, key: string, token?: string) => {
  const response = await kit.app.fetch(
    new Request(`http://localhost/media/${kind}/${key}/full`, {
      headers: {
        "x-rouvix-client": "spec",
        ...(token && { authorization: `Bearer ${token}` }),
      },
    }),
  );
  return response.status;
};

// An organisation whose administrator received an item with their own photo.
const receivedByAdmin = async () => {
  const org = await registerOf(kit, "mairie-douala");
  const photo = await photoOf(kit, org.admin.token);
  const made = await kit.client(org.admin.token).query(RECEIVE, {
    variables: { slug: org.slug, input: intake([photo]) },
  });
  expect(made.errors).toBeUndefined();
  const id = made.data?.receiveRegisterItem.id as string;
  return { ...org, photo, id };
};

describe("an entry's photos, for another agent of the organisation", () => {
  test("they are read", async () => {
    const { agent, photo } = await receivedByAdmin();
    expect(await read("listing-photos", photo, agent.token)).toBe(200);
  });

  test("they are published with the entry", async () => {
    const { agent, slug, id } = await receivedByAdmin();
    const published = await kit.client(agent.token).query(PUBLISH, {
      variables: { slug, id, input: publishing },
    });
    expect(published.errors).toBeUndefined();
    expect(published.data?.publishRegisterEntry.status).toBe("PUBLISHED");
  });
});

// An entry holding a document its administrator uploaded.
const deposit = async () => {
  const org = await registerOf(kit, "mairie-douala");
  const { key } = await uploadDocument(
    kit,
    org.admin.token,
    await jpegOf(600, 600),
  );
  const made = await kit.client(org.admin.token).query(RECEIVE, {
    variables: {
      slug: org.slug,
      input: { ...intake([]), documentKeys: [key] },
    },
  });
  expect(made.errors).toBeUndefined();
  expect(made.data?.receiveRegisterItem.documentKeys).toEqual([key]);
  const id = made.data?.receiveRegisterItem.id as string;
  return { ...org, key, id };
};

const agentAccount = async () =>
  (await signedIn(kit, { phone: fakeE164(2) })).account;

const auditsOf = (action: string) =>
  mongo.db.auditLog.findMany({ filter: { action } });

describe("an entry's documents", () => {
  test("another agent of the organisation reads them, each read audited", async () => {
    const { agent, key, id } = await deposit();
    expect(await read("organisation-documents", key, agent.token)).toBe(200);
    expect(await auditsOf("document.read")).toMatchObject([
      {
        actorId: agent.viewer.id,
        targetType: "register-entry",
        targetId: id,
      },
    ]);
  });

  test("nobody else reads them: a visitor, another organisation, a moderator", async () => {
    const { key } = await deposit();
    const other = await registerOf(kit, "mairie-yaounde", 3);
    const moderator = await signedIn(kit, { phone: fakeE164(5) });
    await kit.auth.permissions.grant(PLATFORM, "moderators", {
      type: "user",
      id: moderator.account.id,
    });
    for (const token of [
      undefined,
      other.admin.token,
      other.agent.token,
      moderator.token,
    ]) {
      expect(await read("organisation-documents", key, token)).toBe(404);
    }
    expect(await auditsOf("document.read")).toEqual([]);
  });

  test("a removed member reads neither the documents nor a photo", async () => {
    const { admin, agent, organisation, photo } = await receivedByAdmin();
    const { key } = await uploadDocument(
      kit,
      admin.token,
      await jpegOf(600, 600),
    );
    await mongo.db.registerEntries.raw.updateOne(
      { organisationId: organisation._id },
      { $set: { documentKeys: [key] } },
    );
    const member = await mongo.db.members.findFirst({
      accountId: agent.viewer.id,
    });
    await admin.services.members.remove(
      organisation._id,
      member?._id.toHexString() as string,
    );
    expect(await read("organisation-documents", key, agent.token)).toBe(404);
    expect(await read("listing-photos", photo, agent.token)).toBe(404);
  });

  test("a suspended agent reads neither the documents nor a photo", async () => {
    const { admin, agent, organisation, photo } = await receivedByAdmin();
    const { key } = await uploadDocument(
      kit,
      admin.token,
      await jpegOf(600, 600),
    );
    await mongo.db.registerEntries.raw.updateOne(
      { organisationId: organisation._id },
      { $set: { documentKeys: [key] } },
    );
    await kit.auth.accounts.update(await agentAccount(), {
      suspendedAt: new Date(kit.clock.now()),
    });
    expect(await read("organisation-documents", key, agent.token)).toBe(404);
    expect(await read("listing-photos", photo, agent.token)).toBe(404);
  });

  test("they are edited while published, and reach no listing", async () => {
    const { agent, slug, key, id } = await deposit();
    const { key: second } = await uploadDocument(
      kit,
      agent.token,
      await jpegOf(600, 600),
    );
    const published = await kit.client(agent.token).query(PUBLISH, {
      variables: { slug, id, input: publishing },
    });
    expect(published.errors).toBeUndefined();
    const entry = await mongo.db.registerEntries.getById(id);
    const edited = await kit.client(agent.token).query(EDIT, {
      variables: {
        slug,
        id,
        input: { documentKeys: [key, second] },
        version: entry.version,
      },
    });
    expect(edited.errors).toBeUndefined();
    expect(edited.data?.updateRegisterEntry.documentKeys).toEqual([
      key,
      second,
    ]);
    const listing = await mongo.db.listings.getById(
      published.data?.publishRegisterEntry.listingId as string,
    );
    expect(JSON.stringify(listing)).not.toContain(key);
  });
});

describe("an entry's photos, for anybody else", () => {
  test("a visitor and another organisation read nothing", async () => {
    const { photo } = await receivedByAdmin();
    const other = await registerOf(kit, "mairie-yaounde", 3);
    expect(await read("listing-photos", photo)).toBe(404);
    expect(await read("listing-photos", photo, other.agent.token)).toBe(404);
  });
});
