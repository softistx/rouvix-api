import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mediaObjectKey } from "@softistx/alxia-media";
import { mongo } from "@/config/db";
import { LOGO_KIND } from "@/modules/organisations";
import { retentionJob } from "@/modules/retention";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { jpegWithMetadata, webpChunks } from "~/images";
import { registerOf } from "~/register";
import { afterDays, retentionOf } from "~/retention";

// An organisation's picture through the real routes: written, attached, read by
// the members alone, replaced, and kept by the retention jobs while worn.

const MARK = graphql(`
  mutation OrganisationMark($slug: String!, $input: UpdateOrganisationInput!, $version: Int!) {
    updateOrganisation(slug: $slug, input: $input, version: $version) {
      logoKey
      iconName
      version
    }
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

const upload = async (token: string) => {
  const bytes = await jpegWithMetadata(900, 600);
  const response = await kit.app.fetch(
    new Request(`http://localhost/media/${LOGO_KIND}`, {
      method: "PUT",
      headers: {
        "content-type": "image/jpeg",
        "content-length": String(bytes.length),
        authorization: `Bearer ${token}`,
        "x-rouvix-client": "spec",
      },
      body: bytes as BodyInit,
    }),
  );
  expect(response.status).toBeLessThan(300);
  return ((await response.json()) as { key: string }).key;
};

const read = async (key: string, token?: string) => {
  const response = await kit.app.fetch(
    new Request(`http://localhost/media/${LOGO_KIND}/${key}/full`, {
      headers: {
        "x-rouvix-client": "spec",
        ...(token && { authorization: `Bearer ${token}` }),
      },
    }),
  );
  return response.status;
};

const objectOf = (key: string) => mediaObjectKey(LOGO_KIND, key, "full");

describe("an organisation's picture", () => {
  test("is read by its members alone, and its object goes when it is replaced", async () => {
    const org = await registerOf(kit, "mairie-douala");
    const other = await registerOf(kit, "mairie-kribi", 3);
    const mark = (input: object, version: number) =>
      kit.client(org.admin.token).query(MARK, {
        variables: {
          slug: org.slug,
          input,
          version,
        },
      });

    const first = await upload(org.admin.token);
    expect(
      webpChunks(kit.storage.bytesOf(objectOf(first)) as Uint8Array),
    ).toEqual([expect.stringMatching(/^VP8/)]);
    const made = await mark({ logoKey: first }, org.organisation.version);
    expect(made.errors).toBeUndefined();
    expect(made.data?.updateOrganisation.logoKey).toBe(first);

    expect(await read(first, org.admin.token)).toBe(200);
    expect(await read(first, org.agent.token)).toBe(200);
    for (const token of [other.admin.token, other.agent.token, undefined]) {
      expect(await read(first, token)).toBe(404);
    }

    const second = await upload(org.admin.token);
    const version = made.data?.updateOrganisation.version as number;
    const replaced = await mark({ logoKey: second }, version);
    expect(replaced.errors).toBeUndefined();
    expect(kit.storage.objects.has(objectOf(first))).toBe(false);
    expect(await mongo.db.listingUploads.findById(first)).toBeUndefined();
    expect(await read(second, org.agent.token)).toBe(200);
  });

  test("every retention job keeps a worn one, and takes one never attached", async () => {
    const org = await registerOf(kit, "mairie-douala");
    const worn = await upload(org.admin.token);
    const loose = await upload(org.admin.token);
    const made = await kit.client(org.admin.token).query(MARK, {
      variables: {
        slug: org.slug,
        input: { logoKey: worn },
        version: org.organisation.version,
      },
    });
    expect(made.errors).toBeUndefined();

    afterDays(kit, 1000);
    const { retention } = retentionOf(kit, org.admin);
    for (const job of retentionJob.options) await retention.run(job);

    expect(kit.storage.objects.has(objectOf(worn))).toBe(true);
    expect(await mongo.db.listingUploads.findById(worn)).toBeDefined();
    expect(kit.storage.objects.has(objectOf(loose))).toBe(false);
    expect(await mongo.db.listingUploads.findById(loose)).toBeUndefined();
  });
});
