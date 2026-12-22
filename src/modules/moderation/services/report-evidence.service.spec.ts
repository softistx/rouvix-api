import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { ReportEvidenceService } from "./report-evidence.service";

const MOD = { id: "01999999-9999-7999-8999-999999999999" } as Viewer;
const listing = new ObjectId().toHexString();
const OWN_ORG = new ObjectId();

const service = (moderator = true) =>
  new ReportEvidenceService(mongo, {
    isModerator: async () => moderator,
    isOrgAgent: async (_, id) => id.equals(OWN_ORG),
  });
const report = (
  fields: { reportedId?: string; orgId?: ObjectId; status?: "DISMISSED" } = {},
) =>
  mongo.db.reports.create({
    target: "LISTING",
    targetId: listing,
    reason: "spam",
    reporterId: null,
    ...fields,
  });

beforeEach(clearDatabase);

describe("mayOpenListing", () => {
  test("needs a moderator and a report on that listing, handled or not", async () => {
    expect(await service().mayOpenListing(listing, MOD)).toBe(false);
    await report({ status: "DISMISSED" });
    expect(await service().mayOpenListing(listing, MOD)).toBe(true);
    expect(await service(false).mayOpenListing(listing, MOD)).toBe(false);
    const other = new ObjectId().toHexString();
    expect(await service().mayOpenListing(other, MOD)).toBe(false);
  });

  test("a report about them or their organisation opens nothing", async () => {
    await report({ reportedId: MOD.id });
    await report({ orgId: OWN_ORG });
    expect(await service().mayOpenListing(listing, MOD)).toBe(false);
  });
});
