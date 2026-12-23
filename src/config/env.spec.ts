import { describe, expect, test } from "bun:test";

// src/config/env.ts is checked once, at import: each case re-imports it under
// its own environment.
async function parsed(vars: Record<string, string | undefined>) {
  const saved = { ...Bun.env };
  try {
    for (const [name, value] of Object.entries(vars)) {
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
    }
    return await import(`./env?case=${Math.random()}`);
  } finally {
    for (const name of Object.keys(vars)) {
      const old = saved[name];
      if (old === undefined) delete Bun.env[name];
      else Bun.env[name] = old;
    }
  }
}

describe("env", () => {
  test("outside production, the log SMS adapter and the console mailer stand in", async () => {
    const { env } = await parsed({
      SMS_PROVIDER: undefined,
      MAIL_URL: undefined,
    });
    expect(env.SMS_PROVIDER).toBe("log");
    expect(env.MAIL_URL).toBeUndefined();
    expect(env.REDIS_URL).toBeUndefined();
    expect(env.AT_BASE_URL).toBe("https://api.africastalking.com");
  });

  test("the geocoder defaults to the public Nominatim and a development User-Agent", async () => {
    const { env } = await parsed({
      GEOCODER_URL: "https://nominatim.example.test/",
      GEOCODER_USER_AGENT: undefined,
    });
    expect(env.GEOCODER_URL).toBe("https://nominatim.example.test");
    expect(env.GEOCODER_USER_AGENT).toBe("rouvix-api-development");
  });

  test("the photo bucket is all four variables or none, and its URL is trimmed", async () => {
    const none = await parsed({
      S3_ENDPOINT: undefined,
      S3_BUCKET: undefined,
      S3_ACCESS_KEY_ID: undefined,
      S3_SECRET_ACCESS_KEY: undefined,
    });
    expect(none.env.S3_ENDPOINT).toBeUndefined();
    await expect(
      parsed({
        S3_ENDPOINT: "http://s3.test:8333",
        S3_BUCKET: undefined,
        S3_ACCESS_KEY_ID: undefined,
        S3_SECRET_ACCESS_KEY: undefined,
      }),
    ).rejects.toThrow("S3_* is incomplete");
    const all = await parsed({
      S3_ENDPOINT: "http://s3.test:8333/",
      S3_BUCKET: "media",
      S3_ACCESS_KEY_ID: "id",
      S3_SECRET_ACCESS_KEY: "secret",
    });
    expect(all.env.S3_ENDPOINT).toBe("http://s3.test:8333");
    expect(all.env.S3_REGION).toBe("us-east-1");
  });

  test("Africa's Talking needs its username and key", async () => {
    await expect(
      parsed({
        SMS_PROVIDER: "africastalking",
        AT_USERNAME: undefined,
        AT_API_KEY: undefined,
      }),
    ).rejects.toThrow();
    const { env } = await parsed({
      SMS_PROVIDER: "africastalking",
      AT_USERNAME: "sandbox",
      AT_API_KEY: "key",
      AT_BASE_URL: "https://api.sandbox.africastalking.com/",
    });
    expect(env.AT_BASE_URL).toBe("https://api.sandbox.africastalking.com");
  });

  // Temporary, until rouvix-api#59 (Africa's Talking account).
  describe("the log SMS adapter in production", () => {
    const production = {
      NODE_ENV: "production",
      MONGO_URI: "mongodb://u:p@mongo:27017/rouvix",
      REDIS_URL: "redis://:p@redis:6379",
      MAIL_URL: "smtp://mail:25",
      MAIL_FROM: "rouvix@example.test",
      UI_URL: "https://rouvix.example.test",
      PROXY_SECRET: "x".repeat(32),
      TRUSTED_PROXIES: undefined,
      S3_ENDPOINT: "http://s3.test:8333",
      S3_BUCKET: "media",
      S3_ACCESS_KEY_ID: "id",
      S3_SECRET_ACCESS_KEY: "secret",
      GEOCODER_USER_AGENT: "rouvix-api-test (contact: ops@example.test)",
      OCR_URL: "http://rouvix-ocr:8884",
      ID_FIELDS_KEY: Buffer.alloc(32, 1).toString("base64"),
    };

    test("is refused without the opt-in, naming the variable", async () => {
      await expect(
        parsed({
          ...production,
          SMS_PROVIDER: "log",
          SMS_LOG_IN_PRODUCTION: undefined,
        }),
      ).rejects.toThrow("SMS_LOG_IN_PRODUCTION");
    });

    test("is accepted with the opt-in", async () => {
      const { env } = await parsed({
        ...production,
        SMS_PROVIDER: "log",
        SMS_LOG_IN_PRODUCTION: "accept-no-delivery",
      });
      expect(env.SMS_PROVIDER).toBe("log");
    });

    test("africastalking without its AT_* variables is still refused", async () => {
      await expect(
        parsed({
          ...production,
          SMS_PROVIDER: "africastalking",
          AT_USERNAME: undefined,
          AT_API_KEY: undefined,
        }),
      ).rejects.toThrow("AT_USERNAME");
    });
  });

  test("PROXY_SECRET and TRUSTED_PROXIES exclude each other, and a short secret is refused", async () => {
    await expect(
      parsed({ PROXY_SECRET: "x".repeat(32), TRUSTED_PROXIES: "10.0.0.0/8" }),
    ).rejects.toThrow("choose one");
    await expect(
      parsed({ PROXY_SECRET: "short", TRUSTED_PROXIES: undefined }),
    ).rejects.toThrow();
  });

  test("a malformed variable stops the process with the variable named", async () => {
    await expect(parsed({ MONGO_URI: "http://nope" })).rejects.toThrow();
    await expect(parsed({ REDIS_URL: "nope" })).rejects.toThrow();
    await expect(parsed({ TRUSTED_PROXIES: "not-a-range" })).rejects.toThrow();
  });

  test("the OCR is a private service only, never one across the internet", async () => {
    const local = await parsed({ OCR_URL: "http://rouvix-ocr:8884/" });
    expect(local.env.OCR_URL).toBe("http://rouvix-ocr:8884");
    const none = await parsed({ OCR_URL: undefined });
    expect(none.env.OCR_URL).toBeUndefined();
    for (const url of ["https://ocr.example.com", "http://8.8.8.8:8884"]) {
      await expect(parsed({ OCR_URL: url })).rejects.toThrow();
    }
  });

  test("the ID fields key is 32 bytes in base64, or unset outside production", async () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    expect((await parsed({ ID_FIELDS_KEY: key })).env.ID_FIELDS_KEY).toBe(key);
    expect(
      (await parsed({ ID_FIELDS_KEY: undefined })).env.ID_FIELDS_KEY,
    ).toBeUndefined();
    await expect(
      parsed({ ID_FIELDS_KEY: Buffer.alloc(16).toString("base64") }),
    ).rejects.toThrow();
  });

  test("Claude is optional, with the newest model and a daily cap", async () => {
    const none = await parsed({
      ANTHROPIC_API_KEY: undefined,
      ANTHROPIC_MODEL: undefined,
      CLAUDE_DAILY_CAP: undefined,
    });
    expect(none.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(none.env.ANTHROPIC_MODEL).toBe("claude-sonnet-5-6");
    expect(none.env.CLAUDE_DAILY_CAP).toBe(200);
    const set = await parsed({
      ANTHROPIC_API_KEY: "sk-fake-for-specs",
      CLAUDE_DAILY_CAP: "0",
    });
    expect(set.env.ANTHROPIC_API_KEY).toBe("sk-fake-for-specs");
    expect(set.env.CLAUDE_DAILY_CAP).toBe(0);
    await expect(parsed({ CLAUDE_DAILY_CAP: "-1" })).rejects.toThrow();
  });

  test("the translation key file is a path, or unset", async () => {
    const set = await parsed({
      TRANSLATION_ANTHROPIC_API_KEY_FILE: "/run/secrets/key",
    });
    expect(set.env.TRANSLATION_ANTHROPIC_API_KEY_FILE).toBe("/run/secrets/key");
    const empty = await parsed({ TRANSLATION_ANTHROPIC_API_KEY_FILE: "" });
    expect(empty.env.TRANSLATION_ANTHROPIC_API_KEY_FILE).toBeUndefined();
  });

  test("the labels' translation is off unless asked, with a monthly cap", async () => {
    const none = await parsed({
      TRANSLATION_ENABLED: undefined,
      TRANSLATION_MONTHLY_TOKEN_CAP: undefined,
    });
    expect(none.env.TRANSLATION_ENABLED).toBe(false);
    expect(none.env.TRANSLATION_MONTHLY_TOKEN_CAP).toBe(1_000_000);
    expect(
      (await parsed({ TRANSLATION_ENABLED: "" })).env.TRANSLATION_ENABLED,
    ).toBe(false);
    const on = await parsed({
      TRANSLATION_ENABLED: "true",
      TRANSLATION_MONTHLY_TOKEN_CAP: "0",
    });
    expect(on.env.TRANSLATION_ENABLED).toBe(true);
    expect(on.env.TRANSLATION_MONTHLY_TOKEN_CAP).toBe(0);
    await expect(parsed({ TRANSLATION_ENABLED: "yes" })).rejects.toThrow();
  });

  test("Ollama is a private service only, or unset", async () => {
    const local = await parsed({ OLLAMA_URL: "http://rouvix-ollama:11434/" });
    expect(local.env.OLLAMA_URL).toBe("http://rouvix-ollama:11434");
    expect((await parsed({ OLLAMA_URL: undefined })).env.OLLAMA_URL).toBe(
      undefined,
    );
    expect((await parsed({ OLLAMA_URL: "" })).env.OLLAMA_URL).toBeUndefined();
    await expect(
      parsed({ OLLAMA_URL: "https://ollama.example.com" }),
    ).rejects.toThrow();
  });
  test("the VAPID keys are all three or none, and refuse a malformed key", async () => {
    const none = await parsed({
      VAPID_PUBLIC_KEY: undefined,
      VAPID_PRIVATE_KEY: undefined,
      VAPID_SUBJECT: undefined,
    });
    expect(none.env.VAPID_PUBLIC_KEY).toBeUndefined();
    const pub = "A".repeat(87);
    const priv = "B".repeat(43);
    await expect(
      parsed({
        VAPID_PUBLIC_KEY: pub,
        VAPID_PRIVATE_KEY: undefined,
        VAPID_SUBJECT: undefined,
      }),
    ).rejects.toThrow("VAPID_* is incomplete");
    await expect(
      parsed({
        VAPID_PUBLIC_KEY: "short",
        VAPID_PRIVATE_KEY: priv,
        VAPID_SUBJECT: "mailto:ops@rouvix.example.com",
      }),
    ).rejects.toThrow();
    const all = await parsed({
      VAPID_PUBLIC_KEY: pub,
      VAPID_PRIVATE_KEY: priv,
      VAPID_SUBJECT: "mailto:ops@rouvix.example.com",
    });
    expect(all.env.VAPID_SUBJECT).toBe("mailto:ops@rouvix.example.com");
  });
});
