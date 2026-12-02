import type { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import type { AuthApp } from "~/auth";
import { phoneOf } from "~/fixtures";
import { listingsAs } from "~/listings";

export type Person = Awaited<ReturnType<typeof listingsAs>>;

// Douala, where the test organisations keep their register.
export const SHELF = { latitude: 4.05123, longitude: 9.70456 };

// An organisation made by an administrator (viewer `first`), with one agent
// (viewer `first + 1`) who accepted the invitation, and a map point so that it
// may publish. `slug` names it.
export async function registerOf(kit: AuthApp, slug: string, first = 1) {
  const admin = await listingsAs(kit, first);
  const organisation = await admin.services.organisations.create(admin.viewer, {
    name: `Mairie ${slug}`,
    kind: "TOWN_HALL",
    slug,
    city: "Douala",
  });
  const agent = await listingsAs(kit, first + 1);
  const { token } = await admin.services.members.invite(
    admin.viewer,
    organisation._id,
    { phone: phoneOf(agent.viewer), role: "AGENT" },
  );
  await agent.services.members.accept(agent.viewer, token);
  await mongo.db.organisations.raw.updateOne(
    { _id: organisation._id },
    {
      $set: {
        address: "Rue du Marché, Douala",
        location: {
          type: "Point",
          coordinates: [SHELF.longitude, SHELF.latitude],
        },
      },
    },
  );
  return {
    admin,
    agent,
    organisation: await mongo.db.organisations.getById(organisation._id),
    slug,
  };
}

// The state the moderator's decision (a later slice) gives an organisation.
export const verify = (id: ObjectId) =>
  mongo.db.organisations.raw.updateOne(
    { _id: id },
    { $set: { verifiedAt: new Date(), verificationStatus: "VERIFIED" } },
  );

// A drawn picture uploaded to `/media/organisation-documents` as `token`.
export async function uploadDocument(
  kit: AuthApp,
  token: string,
  bytes: Uint8Array,
) {
  const response = await kit.app.fetch(
    new Request("http://localhost/media/organisation-documents", {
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
  return {
    status: response.status,
    key: ((await response.json()) as { key?: string }).key ?? "",
  };
}
