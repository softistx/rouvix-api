import { describe, expect, test } from "bun:test";
import { composeFiles } from "./compose-files";

// The two compose files, read as YAML (anchors and merges resolved): what the
// owner's rules require of every stack, so a service added later cannot slip by.
type Service = {
  deploy?: { resources?: { limits?: { cpus?: string; memory?: string } } };
  healthcheck?: { test?: unknown; interval?: string };
  ports?: unknown;
  restart?: string;
  profiles?: string[];
  environment?: Record<string, string>;
  networks?: string[];
  read_only?: boolean;
  volumes?: string[];
};

const load = async (path: string) => {
  const parsed = Bun.YAML.parse(await Bun.file(path).text()) as {
    services: Record<string, Service>;
  };
  return Object.entries(parsed.services);
};

const files = {
  local: "docker-compose.yml",
  deploy: "deploy/docker-compose.yaml",
};

describe.each(Object.entries(files))("the %s compose file", (_, path) => {
  test("has a CPU and a memory limit on every service", async () => {
    const missing = (await load(path))
      .filter(([, service]) => {
        const limits = service.deploy?.resources?.limits;
        return !limits?.cpus || !limits.memory;
      })
      .map(([name]) => name);
    expect(missing).toEqual([]);
  });

  test("every long-running service has a healthcheck that is not a frequent one", async () => {
    const heavy = (await load(path))
      .filter(([, service]) => service.restart !== "no" && !service.profiles)
      .filter(([name, service]) => {
        if (name === "api") return false; // the image's own HEALTHCHECK
        const interval = Number.parseInt(
          service.healthcheck?.interval ?? "0",
          10,
        );
        return !service.healthcheck?.test || interval < 30;
      })
      .map(([name]) => name);
    expect(heavy).toEqual([]);
  });
});

describe("the deploy compose file, identity", () => {
  test("api and api-migrate read the Clavix secret files, read-only", async () => {
    const services = Object.fromEntries(await load(files.deploy));
    for (const name of ["api", "api-migrate"]) {
      const env = services[name]?.environment ?? {};
      expect(env["CLAVIX_ISSUER"]).toBeDefined();
      expect(env["CLAVIX_MACHINE_SECRET_FILE"]).toBe(
        "/run/secrets/rouvix-machine-client",
      );
      expect(env["CLAVIX_WEBHOOK_SECRET_FILE"]).toBe(
        "/run/secrets/rouvix-webhook-secret",
      );
      const mounts = services[name]?.volumes ?? [];
      for (const file of [
        "rouvix-machine-client-secret:",
        "rouvix-webhook-secret:",
      ]) {
        expect(
          mounts.some(
            (m) =>
              m.includes(`.config/secrets/rouvix-clavix/${file}`) &&
              m.endsWith(":ro"),
          ),
        ).toBe(true);
      }
    }
  });
});

describe("the deploy compose file", () => {
  test("publishes no port and runs no database without a secret", async () => {
    const services = await load(files.deploy);
    expect(services.filter(([, s]) => s.ports !== undefined)).toEqual([]);
    const text = await Bun.file(files.deploy).text();
    for (const name of [
      "MONGO_ROOT_PASSWORD",
      "MONGO_KEYFILE",
      "MONGO_APP_PASSWORD",
      "REDIS_PASSWORD",
      "API_PROXY_SECRET",
      "S3_ACCESS_KEY",
      "S3_SECRET_KEY",
      "ID_FIELDS_KEY",
      "MONGO_BACKUP_PASSWORD",
      "BACKUP_MEDIA_ACCESS_KEY",
      "BACKUP_MEDIA_SECRET_KEY",
      "BACKUP_S3_ACCESS_KEY",
      "BACKUP_S3_SECRET_KEY",
    ]) {
      expect(text).toContain(`\${${name}:?}`);
    }
  });

  test("the API runs Africa's Talking unless the log adapter is opted into", async () => {
    const api = (await load(files.deploy)).find(
      ([name]) => name === "api",
    )?.[1];
    expect(api?.environment?.["SMS_PROVIDER"]).toBe(
      "${SMS_PROVIDER:-africastalking}",
    );
    expect(api?.environment?.["SMS_LOG_IN_PRODUCTION"]).toBe(
      "${SMS_LOG_IN_PRODUCTION:-}",
    );
  });

  test("the OCR, which reads ID documents, is on the internal network alone, read-only", async () => {
    const services = Object.fromEntries(await load(files.deploy));
    expect(services["ocr"]?.networks).toEqual(["internal"]);
    expect(services["ocr"]?.read_only).toBe(true);
    expect(services["api"]?.environment?.["OCR_URL"]).toBe(
      "http://rouvix-ocr:8884",
    );
    const parsed = Bun.YAML.parse(await Bun.file(files.deploy).text()) as {
      networks: Record<string, { internal?: boolean }>;
    };
    expect(parsed.networks["internal"]?.internal).toBe(true);
  });

  test("the embedder sees listing text only: on the internal network, no port, a model pulled by a one-shot on the edge", async () => {
    const services = Object.fromEntries(await load(files.deploy));
    expect(services["ollama-embed"]?.networks).toEqual(["internal"]);
    expect(services["ollama-embed-pull"]?.networks).toEqual(["edge"]);
    expect(services["ollama-embed-pull"]?.restart).toBe("no");
    expect(services["api"]?.environment?.["OLLAMA_URL"]).toBe(
      "http://rouvix-ollama:11434",
    );
  });

  test("a model pull that fails does not fail the deploy: Ollama is optional", async () => {
    const parsed = Bun.YAML.parse(await Bun.file(files.deploy).text()) as {
      services: Record<string, { entrypoint?: string[] }>;
    };
    const script = parsed.services["ollama-embed-pull"]?.entrypoint?.join("\n");
    expect(script).toContain("ollama pull nomic-embed-text ||");
    expect(script).not.toMatch(/exit [1-9]/);
  });

  test("the example env file holds no real secret", async () => {
    const text = await Bun.file("deploy/.env.example").text();
    const values = text
      .split("\n")
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => line.slice(line.indexOf("=") + 1));
    for (const value of values) {
      expect(value.length < 60 || value.includes("CHANGE_ME")).toBe(true);
    }
    expect(text).not.toMatch(/\+237\s*6\s*\d/);
  });
});

describe("the deploy compose file, backup", () => {
  test("the backup reads the database and the media with read-only credentials", async () => {
    const services = Object.fromEntries(await load(files.deploy));
    const env = services["backup"]?.environment ?? {};
    expect(env["MONGO_URI"]).toContain("MONGO_BACKUP_PASSWORD");
    expect(env["S3_ACCESS_KEY"]).toBe("${BACKUP_MEDIA_ACCESS_KEY:?}");
    expect(env["S3_SECRET_KEY"]).toBe("${BACKUP_MEDIA_SECRET_KEY:?}");
    expect(services["backup"]?.networks).toEqual(["internal"]);
    const text = await Bun.file(files.deploy).text();
    expect(text).toContain(
      '[{ role: "read", db: process.env.MONGO_DATABASE }]',
    );
    expect(text).toContain(
      'identity rouvix-backup-media "$$BACKUP_MEDIA_ACCESS_KEY" "$$BACKUP_MEDIA_SECRET_KEY" "$$BUCKET" Read List\n',
    );
  });

  test("the API's S3 key is limited to the media bucket, so it cannot reach the backup", async () => {
    const text = await Bun.file(files.deploy).text();
    expect(text).toContain(
      'identity rouvix "$$S3_ACCESS_KEY" "$$S3_SECRET_KEY" "$$BUCKET" Admin Read Write List Tagging\n',
    );
  });

  test("the retention is 14 days unless set", async () => {
    const services = Object.fromEntries(await load(files.deploy));
    expect(services["backup"]?.environment?.["BACKUP_RETENTION_DAYS"]).toBe(
      "${BACKUP_RETENTION_DAYS:-14}",
    );
  });
});

describe("the translation overlay", () => {
  const overlay = "deploy/docker-compose.translation.yaml";

  test("is added only when the key file exists", () => {
    expect(composeFiles("/d", () => false)).toEqual([
      "-f",
      "/d/docker-compose.yaml",
    ]);
    const seen: string[] = [];
    const files = composeFiles("/d", (path) => {
      seen.push(path);
      return true;
    });
    expect(seen).toEqual(["/d/secrets/translation-anthropic-key"]);
    expect(files.at(-1)).toBe("/d/docker-compose.translation.yaml");
  });

  test("gives api alone the key file's path, never a key", async () => {
    const services = Object.fromEntries(await load(overlay));
    expect(Object.keys(services)).toEqual(["api"]);
    expect(services["api"]?.environment).toEqual({
      TRANSLATION_ENABLED: "true",
      TRANSLATION_ANTHROPIC_API_KEY_FILE:
        "/run/secrets/translation-anthropic-key",
    });
    expect(await Bun.file(overlay).text()).not.toContain("sk-ant-");
  });

  test("the base stack has no translation secret and leaves it off", async () => {
    const text = await Bun.file(files.deploy).text();
    expect(text).not.toContain("translation-anthropic-key");
    expect(text).not.toMatch(/TRANSLATION_(ENABLED|ANTHROPIC)/);
  });
});

describe("the compose files are valid YAML with no key twice", () => {
  test("no environment variable is declared twice in a file", async () => {
    for (const path of Object.values(files)) {
      const text = await Bun.file(path).text();
      const keys = [...text.matchAll(/^ {2}([A-Z][A-Z0-9_]+): /gm)].map(
        (m) => m[1],
      );
      const twice = keys.filter((key, i) => keys.indexOf(key) !== i);
      expect(twice).toEqual([]);
    }
  });
});
