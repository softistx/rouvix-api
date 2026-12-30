import { beforeEach, describe, expect, test } from "bun:test";
import { createPlatformLog } from "@softistx/alxia-operators";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { hashToken } from "@/modules/organisations/organisations.utils";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { type Actor, PlatformChangesService } from "./platform-changes.service";

const by: Actor = {
  actor: "i sub-1",
  role: "admin",
  accountId: crypto.randomUUID(),
};
const input = {
  name: "Mairie d'essai",
  kind: "TOWN_HALL" as const,
  slug: "mairie-essai",
  city: "Douala",
  countryCode: "CM",
  adminEmail: "  Admin@Rouvix.test ",
};

const now = () => new Date();
const sent: { to: string; token: string; inviterId: string | null }[] = [];
const mail = { send: (one: (typeof sent)[number]) => void sent.push(one) };
const serviceWith = (
  log: ConstructorParameters<typeof PlatformChangesService>[1],
) => new PlatformChangesService(mongo, log, mail, now);
const realLog = () => createPlatformLog({ db: mongo.db, clock: now });

beforeEach(async () => {
  await clearDatabase();
  sent.length = 0;
});

const lines = async () => (await realLog().page()).items;
const stored = (id: string) => mongo.db.organisations.getById(new ObjectId(id));

// A log whose write fails inside the transaction.
const failing = {
  prepare: async () => {},
  record: async () => {
    throw new Error("the log is down");
  },
};

describe("PlatformChangesService", () => {
  test("creates an organisation with one invited administrator and mails it", async () => {
    const id = await serviceWith(realLog()).create(by, input, "fr");
    const members = await mongo.db.members.raw.find({}).toArray();
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      email: "admin@rouvix.test",
      role: "ADMIN",
      status: "INVITED",
    });
    expect(sent).toMatchObject([{ to: "admin@rouvix.test", inviterId: null }]);
    expect(await lines()).toMatchObject([
      { action: "tenant.create", tenantId: id, actor: by.actor },
    ]);
    expect(JSON.stringify(await lines())).not.toContain("admin@");
  });

  test("refuses a reserved and a taken slug", async () => {
    const service = serviceWith(realLog());
    await service.create(by, input, "fr");
    const taken = await refusal(service.create(by, input, "fr"));
    expect(taken.extensions["code"]).toBe("organisations.errors.slug-taken");
    const reserved = await refusal(
      service.create(by, { ...input, slug: "platform" }, "fr"),
    );
    expect(reserved.extensions["code"]).toBe(
      "organisations.errors.slug-reserved",
    );
  });

  test("a line that cannot be written takes its change with it", async () => {
    await expect(serviceWith(failing).create(by, input, "fr")).rejects.toThrow(
      "the log is down",
    );
    expect(await mongo.db.organisations.count({})).toBe(0);
    expect(await mongo.db.members.raw.countDocuments({})).toBe(0);
    expect(sent).toEqual([]);

    const id = await serviceWith(realLog()).create(by, input, "fr");
    const broken = serviceWith(failing);
    await expect(broken.suspend(by, id)).rejects.toThrow("the log is down");
    await expect(broken.setPlan(by, id, "PRO")).rejects.toThrow();
    await expect(broken.setQuotas(by, id, { maxMembers: 1 })).rejects.toThrow();
    const organisation = await stored(id);
    expect(organisation.suspendedAt ?? null).toBeNull();
    expect(organisation.plan ?? "FREE").toBe("FREE");
    expect(organisation.quotas).toEqual({
      maxMembers: null,
      maxRegisterEntries: null,
    });
  });

  const invitations = async () =>
    (await mongo.db.members.raw.find({}).toArray()).filter(
      (row) => !row["deletedAt"],
    );

  test("invites the first administrator again, at the same or another address", async () => {
    const service = serviceWith(realLog());
    const id = await service.create(by, input, "fr");
    await service.resendInvitation(by, id, undefined, "fr");
    expect(sent.at(-1)?.to).toBe("admin@rouvix.test");
    expect(sent.at(-1)?.token).not.toBe(sent[0]?.token);
    await service.resendInvitation(by, id, " Other@Rouvix.test ", "en");
    const pending = await invitations();
    expect(pending).toMatchObject([
      {
        email: "other@rouvix.test",
        tokenHash: hashToken(sent[2]?.token ?? ""),
      },
    ]);
    expect((await lines()).map((line) => line.action)).toEqual([
      "tenant.invite",
      "tenant.invite",
      "tenant.create",
    ]);
    expect(JSON.stringify(await lines())).not.toContain("@rouvix");
  });

  test("two resends at once leave one invitation", async () => {
    const service = serviceWith(realLog());
    const id = await service.create(by, input, "fr");
    await Promise.all([
      service.resendInvitation(by, id, "one@rouvix.test", "fr"),
      service.resendInvitation(by, id, "two@rouvix.test", "fr"),
    ]);
    const pending = await invitations();
    expect(pending).toHaveLength(1);
    const live = sent.filter(
      (one) => hashToken(one.token) === pending[0]?.["tokenHash"],
    );
    expect(live).toHaveLength(1);
  });

  test("is refused once joined, when suspended, unknown or unwritten", async () => {
    const service = serviceWith(realLog());
    const id = await service.create(by, input, "fr");
    const resend = (on = service, organisation = id) =>
      on.resendInvitation(by, organisation, "x@rouvix.test", "fr");
    await expect(resend(serviceWith(failing))).rejects.toThrow(
      "the log is down",
    );
    expect(await invitations()).toMatchObject([{ email: "admin@rouvix.test" }]);

    const unknown = await refusal(resend(service, "nope"));
    expect(unknown.extensions["code"]).toBe(
      "organisations.errors.organisation-not-found",
    );
    await service.suspend(by, id);
    const suspended = await refusal(resend());
    expect(suspended.extensions["code"]).toBe("organisations.errors.suspended");
    await service.restore(by, id);

    await mongo.db.members.raw.updateMany({}, { $set: { status: "ACTIVE" } });
    const joined = await refusal(resend());
    expect(joined.extensions["code"]).toBe(
      "platform.errors.first-admin-joined",
    );
    expect(sent).toHaveLength(1);
  });

  test("suspends once and restores once", async () => {
    const service = serviceWith(realLog());
    const id = await service.create(by, input, "fr");
    const early = await refusal(service.restore(by, id));
    expect(early.extensions["code"]).toBe("platform.errors.not-suspended");
    await service.suspend(by, id);
    const twice = await refusal(service.suspend(by, id));
    expect(twice.extensions["code"]).toBe("platform.errors.already-suspended");
    expect((await stored(id)).suspendedAt).toBeInstanceOf(Date);
    await service.restore(by, id);
    expect((await stored(id)).suspendedAt).toBeNull();
    expect((await lines()).map((line) => line.action)).toEqual([
      "tenant.restore",
      "tenant.suspend",
      "tenant.create",
    ]);
  });

  test("two suspensions at once write one line", async () => {
    const service = serviceWith(realLog());
    const id = await service.create(by, input, "fr");
    const results = await Promise.allSettled([
      service.suspend(by, id),
      service.suspend(by, id),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (await lines()).filter((line) => line.action === "tenant.suspend"),
    ).toHaveLength(1);
  });

  test("replaces both quotas, and finds no unknown organisation", async () => {
    const service = serviceWith(realLog());
    const id = await service.create(by, input, "fr");
    await service.setQuotas(by, id, { maxMembers: 3 });
    expect((await stored(id)).quotas).toEqual({
      maxMembers: 3,
      maxRegisterEntries: null,
    });
    for (const unknown of ["nope", new ObjectId().toHexString()]) {
      const error = await refusal(service.suspend(by, unknown));
      expect(error.extensions["code"]).toBe(
        "organisations.errors.organisation-not-found",
      );
    }
  });
});
