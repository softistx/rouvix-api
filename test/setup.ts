import { afterAll } from "bun:test";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";

// Preloaded by `bun test` (bunfig.toml), before any spec imports src/: one
// in-memory MongoDB, a one-node replica set so that transactions work, for
// the whole run. src/config/env.ts then reads its URI as MONGO_URI.
// The binary is pinned to production's series (deploy/docker-compose.yaml,
// mongo:8.0), not the library's newer default.
const replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1, storageEngine: "wiredTiger" },
  binary: { version: "8.0.40" },
});
Bun.env["MONGO_URI"] = replSet.getUri("rouvix-test");
// Specs never reach a Redis of the developer's .env, nor a real SMS provider:
// they inject their own ports.
delete Bun.env["REDIS_URL"];
// Nor the developer's OCR sidecar: the ID document specs inject a fake OCR, and
// the vault is a key of the run.
delete Bun.env["OCR_URL"];
delete Bun.env["ID_FIELDS_KEY"];
// Nor a Claude key or an Ollama server: the AI specs inject `@softistx/ai-testing`'s fakes.
delete Bun.env["ANTHROPIC_API_KEY"];
delete Bun.env["TRANSLATION_ENABLED"];
delete Bun.env["TRANSLATION_ANTHROPIC_API_KEY_FILE"];
delete Bun.env["TRANSLATION_MONTHLY_TOKEN_CAP"];
delete Bun.env["OLLAMA_URL"];
// Nor Web Push keys: the push specs inject `fakePush`.
delete Bun.env["VAPID_PUBLIC_KEY"];
delete Bun.env["VAPID_PRIVATE_KEY"];
delete Bun.env["VAPID_SUBJECT"];
Bun.env["SMS_PROVIDER"] = "log";
// Clavix: the resource server's settings (specs build theirs against a local
// issuer, test/clavix.ts) and no secret file.
Bun.env["CLAVIX_ISSUER"] = "http://localhost:3100";
Bun.env["CLAVIX_AUDIENCE"] = "https://rouvix.test/";
Bun.env["CLAVIX_API_ORIGIN"] = "https://rouvix.test";
delete Bun.env["CLAVIX_SCOPE"];
// The module-level `app` of src/app.ts needs a webhook secret file (mode 0600):
// a fake of the run, never a real secret. Specs sign with test/clavix.ts's own.
{
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const file = join(mkdtempSync(join(tmpdir(), "rouvix-spec-")), "webhook");
  writeFileSync(
    file,
    `whsec_${Buffer.from("spec-default-secret-0000000000").toString("base64")}\n`,
    {
      mode: 0o600,
    },
  );
  Bun.env["CLAVIX_WEBHOOK_SECRET_FILE"] = file;
}

// Every collection and its indexes, before any spec, then the migrations and
// the catalogues they write: the app's (autoSync would create one on first
// use, which a transaction cannot do: a spec whose first write to a
// collection is in a transaction would hang), and janus's (relations),
// which nothing syncs alone.
{
  const { mongo } = await import("@/config/db");
  const { syncJanus } = await import("@/config/janus-sync");
  await mongo.sync();
  await syncJanus(mongo.db);
  // The translations the API speaks, as in production: the migrations, once
  // for the run (`clearDatabase` keeps what they wrote), then `loadCatalogues`.
  const { bootCatalogues } = await import("@/modules/translations");
  await bootCatalogues(mongo, { autoMigrate: true });
}

// The run's last hook: it closes the client and stops the replica set.
afterAll(async () => {
  const { mongo } = await import("@/config/db");
  await mongo.close();
  await replSet.stop();
}, 60_000);
