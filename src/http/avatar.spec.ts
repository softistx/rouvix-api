import { describe, expect, test } from "bun:test";
import { AVATAR_MAX_BYTES, readAvatar } from "./avatar";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const answering = (init: { body?: BodyInit; type?: string; status?: number }) =>
  (async () =>
    new Response(init.body ?? PNG, {
      status: init.status ?? 200,
      headers: { "content-type": init.type ?? "image/png" },
    })) as unknown as typeof fetch;
const url = "https://clavix.test/a.png";

describe("readAvatar", () => {
  test("reads the picture at its URL", async () => {
    const avatar = await readAvatar(url, answering({}));
    expect(avatar?.type).toBe("image/png");
    expect(avatar?.bytes.byteLength).toBe(4);
  });

  test("none without a picture or an https URL", async () => {
    expect(
      await readAvatar("http://clavix.test/a.png", answering({})),
    ).toBeNull();
  });

  test("none for a redirect, a failure, a non-image or an oversize file", async () => {
    expect(await readAvatar(url, answering({ status: 302 }))).toBeNull();
    expect(await readAvatar(url, answering({ status: 500 }))).toBeNull();
    expect(await readAvatar(url, answering({ type: "text/html" }))).toBeNull();
    expect(
      await readAvatar(
        url,
        answering({ body: new Uint8Array(AVATAR_MAX_BYTES + 1) }),
      ),
    ).toBeNull();
  });

  test("none when Clavix is unreachable", async () => {
    const down = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    expect(await readAvatar(url, down)).toBeNull();
  });
});
