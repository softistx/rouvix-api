import { ObjectId } from "mongodb";
import { type Viewer, viewerOf } from "@/auth/access";
import { mongo } from "@/config/db";
import type { OrganisationDocument } from "@/modules/organisations";
import { OrganisationRelations } from "@/modules/organisations/organisations.janus";
import { OrganisationsService } from "@/modules/organisations/services/organisations.service";
import type { RegisterDeps } from "@/modules/register/services/register.types";
import { RegisterAttachments } from "@/modules/register/services/register-attachments.service";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";

// The register's ports faked over a cleared database, for the specs beside its
// services: what the ports were told is recorded, what they answer is set by
// the spec.
export async function registerKit() {
  await clearDatabase();
  const kit: AuthApp = authApp();
  const state = {
    uploads: {} as Record<string, { accountId: string; kind: string }>,
    declared: [] as Array<{
      content: unknown;
      orgId: ObjectId | undefined;
      trusted: unknown;
    }>,
    closed: [] as string[],
    confirmed: [] as string[],
    handover: undefined as unknown as {
      _id: ObjectId;
      listingId: ObjectId;
      orgId: ObjectId | null;
      claimantId: string;
      status?: string;
    },
    open: undefined as { status: string; claimantId: string } | undefined,
    openCount: 0,
    openCounts: [] as number[],
    clock: new Date("2026-12-01T12:00:00Z"),
    claimable: [] as ObjectId[],
    waiting: [] as ObjectId[],
    waitingCount: 0,
    agreed: undefined as { claimantId: string } | undefined,
  };
  const relations = new OrganisationRelations(kit.auth);
  const organisations = new OrganisationsService(mongo, kit.auth, relations, {
    safePlaces: {
      syncPartner: async () => undefined as never,
      dropPartner: async () => undefined,
    },
    uploads: { upload: async (key: string) => state.uploads[key] },
    deposits: new RegisterAttachments(mongo),
    now: () => new Date(),
  } as never);
  const deps = {
    organisations,
    listings: {
      declare: async (
        _viewer: Viewer,
        input: unknown,
        orgId?: ObjectId,
        trusted?: unknown,
      ) => {
        state.declared.push({ content: input, orgId, trusted });
        return { _id: new ObjectId() };
      },
      close: async (_viewer: Viewer, id: string) => {
        state.closed.push(id);
      },
      upload: async (key: string) => state.uploads[key],
      discardUnlisted: async () => {},
      countOpenOfOrganisation: async () =>
        state.openCounts.shift() ?? state.openCount,
      claimableIdsOfOrganisation: async () => state.claimable,
    },
    handovers: {
      openOfListing: async () => state.open,
      agreedOfListing: async () => state.agreed,
      find: async (id: string) =>
        id === state.handover?._id.toHexString() ? state.handover : undefined,
      confirm: async (_viewer: Viewer, h: { _id: ObjectId }, code: string) => {
        state.confirmed.push(code);
        return { ...h, claimantId: state.handover?.claimantId };
      },
    },
    categories: { list: async () => [] },
    claims: () => ({
      countWaiting: async () => state.waitingCount,
      waitingListingIds: async () => state.waiting,
    }),
    directory: {
      profile: async (id: string) => ({ displayName: id, finderBadge: null }),
    },
    now: () => state.clock,
  } as unknown as RegisterDeps;

  const viewerAt = async (n: number) =>
    viewerOf((await signedIn(kit, { phone: fakeE164(n) })).account, cameroon);

  async function orgOf(
    viewer: Viewer,
    slug: string,
    located = true,
  ): Promise<OrganisationDocument> {
    const created = await organisations.create(viewer, {
      name: `Mairie ${slug}`,
      kind: "TOWN_HALL",
      slug,
      city: "Douala",
    });
    if (located) {
      await mongo.db.organisations.raw.updateOne(
        { _id: created._id },
        {
          $set: {
            location: { type: "Point", coordinates: [9.7, 4.05] },
            address: "Rue 1",
          },
        },
      );
    }
    const fresh = await mongo.db.organisations.findById(created._id);
    if (fresh === undefined) throw new Error("organisation missing");
    return fresh;
  }
  return { state, deps, viewerAt, orgOf };
}

export type RegisterKit = Awaited<ReturnType<typeof registerKit>>;

export const intake = (title = "Sac noir") => ({
  foundAt: "2026-11-30",
  categoryKey: "BAG",
  title,
  photoKeys: [] as string[],
  storage: { shelf: "A", box: "3" },
});

export const extra = {
  documentType: null,
  attributes: { colour: "NOIR" },
  questions: [{ prompt: "Marque ?", answer: "Nike" }],
} as never;
