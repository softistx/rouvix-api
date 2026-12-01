import { describe, expect, test } from "bun:test";
import { Glob } from "bun";

// The audit log is append-only by construction: its collection is reached
// through `AuditLog` (audit-log.service.ts) alone, whose methods only add and
// read. Nothing else, a spec aside, names `db.auditLog`.
const OWNER = "src/modules/moderation/services/audit-log.service.ts";

describe("the audit log collection", () => {
  test("is reached only through the AuditLog service", async () => {
    const offenders: string[] = [];
    for await (const path of new Glob("src/**/*.ts").scan(".")) {
      if (path.endsWith(".spec.ts") || path.startsWith("src/generated/")) {
        continue;
      }
      if (path === OWNER) continue;
      const text = await Bun.file(path).text();
      if (/\bdb\s*\.\s*auditLog\b/.test(text)) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  test("the service has no method that updates or deletes an entry", async () => {
    const text = await Bun.file(OWNER).text();
    expect(text).not.toMatch(
      /auditLog\.(raw\.)?(update|delete|replace|findOneAndUpdate|drop|bulkWrite|insertMany)/,
    );
  });
});
