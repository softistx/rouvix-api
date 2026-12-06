import { describe, expect, test } from "bun:test";
import { AVATAR_MAX_BYTES, readAvatar } from "./avatar";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const answering = (init: { body?: BodyInit; type?: string; status?: number }) =>
  (async () =>
    new Response(init.body ?? PNG, {
      status: init.status ?? 200,
      headers: { "content-type": init.type ?? "image/png" },
    })) as unknown as typeof fetch;
const viewer = { pictureUrl: "https://clavix.test/a.png" };

describe("readAvatar", () => {
  test("reads the picture of the viewer", async () => {
    const avatar = await readAvatar(viewer, answering({}));
    expect(avatar?.type).toBe("image/png");
    expect(avatar?.bytes.byteLength).toBe(4);
  });

  test("none without a picture, a viewer or an https URL", async () => {
    expect(await readAvatar({ pictureUrl: null }, answering({}))).toBeNull();
    expect(await readAvatar(null, answering({}))).toBeNull();
    expect(
      await readAvatar(
        { pictureUrl: "http://clavix.test/a.png" },
        answering({}),
      ),
    ).toBeNull();
  });

  test("none for a redirect, a failure, a non-image or an oversize file", async () => {
    expect(await readAvatar(viewer, answering({ status: 302 }))).toBeNull();
    expect(await readAvatar(viewer, answering({ status: 500 }))).toBeNull();
    expect(
      await readAvatar(viewer, answering({ type: "text/html" })),
    ).toBeNull();
    expect(
      await readAvatar(
        viewer,
        answering({ body: new Uint8Array(AVATAR_MAX_BYTES + 1) }),
      ),
    ).toBeNull();
  });

  test("none when Clavix is unreachable", async () => {
    const down = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    expect(await readAvatar(viewer, down)).toBeNull();
  });
});
