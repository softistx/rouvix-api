import type { Viewer } from "@/auth/access";

// The account's profile photo, served from the API's own origin: the photo
// lives at Clavix (`accounts.pictureUrl`, kept by the `user.avatarChanged`
// webhook), and the browser never talks to Clavix's media origin (strict CSP).
// The bytes are read server side and streamed; `GET /media/avatar` answers the
// signed-in caller's own photo, 404 when there is none.
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const AVATAR_TIMEOUT_MS = 5000;
const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export type Avatar = { bytes: Uint8Array; type: string };

// The caller's picture bytes, or null (none, not https, not an image, too big,
// unreachable): the route answers 404 then.
export async function readAvatar(
  viewer: Pick<Viewer, "pictureUrl"> | null,
  read: typeof fetch = fetch,
): Promise<Avatar | null> {
  const url = viewer?.pictureUrl;
  if (url === null || url === undefined) return null;
  // Only an https picture, never followed to another place (no SSRF hop).
  if (!url.startsWith("https://")) return null;
  try {
    const upstream = await read(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
    });
    const type = upstream.headers.get("content-type")?.split(";")[0]?.trim();
    if (!upstream.ok || type === undefined || !IMAGE_TYPES.has(type)) {
      return null;
    }
    const bytes = new Uint8Array(await upstream.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > AVATAR_MAX_BYTES) {
      return null;
    }
    return { bytes, type };
  } catch (error) {
    console.error("avatar read failed", error);
    return null;
  }
}

// The headers of a photo answer: private (the caller's own) and short, so a
// changed photo shows soon.
export const avatarHeaders = (avatar: Avatar) => ({
  "content-type": avatar.type,
  "x-content-type-options": "nosniff",
  "cache-control": "private, max-age=300",
});
