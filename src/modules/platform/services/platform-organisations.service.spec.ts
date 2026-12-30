import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { scoped } from "@/tenancy";
import { clearDatabase } from "~/db";
import { PlatformOrganisationsService } from "./platform-organisations.service";

beforeEach(clearDatabase);

const service = () => new PlatformOrganisationsService(mongo, () => new Date());
const make = (slug: string, city: string) =>
  mongo.db.organisations.create({
    name: `Mairie ${slug}`,
    kind: "TOWN_HALL",
    slug,
    city,
    countryCode: "CM",
  });

describe("PlatformOrganisationsService", () => {
  test("lists by state, plan and words, with the two counts", async () => {
    const one = await make("mairie-une", "Douala");
    const two = await make("mairie-deux", "Yaounde");
    await mongo.db.organisations.update(two._id, {
      suspendedAt: new Date(),
      plan: "PRO",
    });
    await scoped(mongo.db.members, one._id).create({
      email: "a@rouvix.test",
      role: "ADMIN",
      status: "ACTIVE",
      invitedBy: crypto.randomUUID(),
    });
    const page = { first: 10, after: null };
    const slugs = async (
      filter: Parameters<PlatformOrganisationsService["list"]>[0],
    ) => (await service().list(filter, page)).edges.map((e) => e.node.slug);

    expect(await slugs({ status: "SUSPENDED" })).toEqual(["mairie-deux"]);
    expect(await slugs({ status: "ACTIVE" })).toEqual(["mairie-une"]);
    expect(await slugs({ plan: "FREE" })).toEqual(["mairie-une"]);
    expect(await slugs({ search: "douala mair" })).toEqual(["mairie-une"]);
    expect((await service().list({}, page)).totalCount).toBe(2);

    expect(await service().find(one._id.toHexString())).toMatchObject({
      status: "ACTIVE",
      plan: "FREE",
      quotas: { maxMembers: null, maxRegisterEntries: null },
      memberCount: 1,
      registerEntryCount: 0,
    });
  });

  test("finds no unknown organisation and names the known ones", async () => {
    const one = await make("mairie-une", "Douala");
    await expect(service().find("nope")).rejects.toThrow();
    const refs = await service().refs([
      one._id.toHexString(),
      new ObjectId().toHexString(),
      "nope",
    ]);
    expect([...refs.values()]).toMatchObject([{ slug: "mairie-une" }]);
  });
});
