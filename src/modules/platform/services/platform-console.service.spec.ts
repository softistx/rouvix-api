import { beforeEach, describe, expect, test } from "bun:test";
import { actorOf } from "@softistx/alxia-operators";
import { mongo } from "@/config/db";
import { clavixIssuer } from "@/shared/clavix-issuer";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { operatorOf, platformOf } from "~/platform";
import { refusal } from "~/refusals";
import { PlatformConsoleService } from "./platform-console.service";
import { PlatformOrganisationsService } from "./platform-organisations.service";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

const consoleOf = () =>
  new PlatformConsoleService(
    platformOf(kit),
    clavixIssuer(),
    kit.identity,
    new PlatformOrganisationsService(mongo, () => new Date()),
  );

describe("PlatformConsoleService", () => {
  test("lists the operators with their names, the viewer marked", async () => {
    const owner = await operatorOf(kit, 1, "owner");
    await operatorOf(kit, 2, "viewer");
    const listed = await consoleOf().list(owner.account.id);
    expect(
      listed.map(({ name, role, isSelf }) => [name, role, isSelf]).sort(),
    ).toEqual([
      ["Operator 1", "OWNER", true],
      ["Operator 2", "VIEWER", false],
    ]);
  });

  test("an unknown token is refused as the API's own error", async () => {
    const error = await refusal(
      consoleOf().accept("nope", {
        subject: "sub-1",
        email: "a@rouvix.test",
        emailVerified: true,
      }),
    );
    expect(error.extensions["code"]).toBe("platform.errors.invitation-invalid");
  });

  test("the log names its operator, and pages", async () => {
    const owner = await operatorOf(kit, 1, "owner");
    const service = consoleOf();
    const platform = platformOf(kit);
    const actor = actorOf(service.keyOf(owner.account.id));
    for (const id of ["a", "b"]) {
      await platform.log.record({
        actor,
        action: "tenant.plan",
        target: { type: "organisation", id },
      });
      kit.clock.advance(1000);
    }
    const first = await service.log(owner.account.id, {
      actor,
      action: "tenant.plan",
      limit: 1,
    });
    expect(first.items).toMatchObject([
      { target: { id: "b" }, operator: { name: "Operator 1" } },
    ]);
    const next = await service.log(owner.account.id, {
      actor,
      action: "tenant.plan",
      after: first.nextCursor,
      limit: 1,
    });
    expect(next.items).toMatchObject([{ target: { id: "a", operator: null } }]);
    await platform.log.record({
      actor,
      action: "operator.role",
      target: { type: "operator", id: actor },
    });
    const about = await service.log(owner.account.id, {
      action: "operator.role",
      limit: 1,
    });
    expect(about.items).toMatchObject([
      { target: { id: actor, operator: { name: "Operator 1" } } },
    ]);
    const wrong = await refusal(
      service.log(owner.account.id, { after: first.nextCursor, limit: 1 }),
    );
    expect(wrong.extensions["code"]).toBe("validation.errors.invalid-input");
  });
});
