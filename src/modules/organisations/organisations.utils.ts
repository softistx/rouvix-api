import { createHash, randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import { DAY_MS } from "@/shared/dates";
import { type GeoPoint, toGeoJson } from "@/shared/geo";
import type { OrganisationKind } from "./models";

// An invitation lives 7 days, then it is replaced by a resend.
export const INVITATION_DAYS = 7;

export const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

// A fresh invitation token: `<organisationId>.<32 random bytes, base64url>`,
// the organisation first so the token names its tenant. Only the sha256 is
// stored; the token goes to the administrator once, who hands it on.
export function newInvitation(organisationId: ObjectId, now: Date) {
  const token = `${organisationId.toHexString()}.${randomBytes(32).toString("base64url")}`;
  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + INVITATION_DAYS * DAY_MS),
  };
}

// The organisation a token names, or null for a token of another shape.
export function organisationOfToken(token: string): ObjectId | null {
  const [id, secret, ...rest] = token.split(".");
  if (id === undefined || secret === undefined || rest.length > 0) return null;
  return /^[0-9a-f]{24}$/.test(id) && secret.length >= 43
    ? new ObjectId(id)
    : null;
}

// The janus relation each role is held through.
export const relationOf = (role: "AGENT" | "ADMIN") =>
  role === "ADMIN" ? "admins" : "agents";

// What an administrator may change of the profile: absent leaves a field as it
// is, null clears the optional ones (the rules refuse null on the others).
export interface ProfileInput {
  name?: string | null | undefined;
  kind?: OrganisationKind | null | undefined;
  city?: string | null | undefined;
  address?: string | null | undefined;
  location?: GeoPoint | null | undefined;
  hours?: string | null | undefined;
  contactPhone?: string | null | undefined;
  contactEmail?: string | null | undefined;
  destructionDelayDays?: number | null | undefined;
  logoKey?: string | null | undefined;
  iconName?: string | null | undefined;
}

// The organisation's mark as the input states it: setting the picture clears
// the symbol and the other way round; null removes the one named; neither
// named changes nothing.
export function markChanges({ logoKey, iconName }: ProfileInput) {
  if (typeof logoKey === "string") return { logoKey, iconName: null };
  if (typeof iconName === "string") return { iconName, logoKey: null };
  return {
    ...(logoKey === null && { logoKey: null }),
    ...(iconName === null && { iconName: null }),
  };
}

// The stored fields the input states, the point as GeoJSON.
export function profileChanges(input: ProfileInput) {
  const { location, logoKey, iconName, ...rest } = input;
  return {
    ...markChanges({ logoKey, iconName }),
    ...Object.fromEntries(
      Object.entries(rest).filter(([, value]) => value !== undefined),
    ),
    ...(location !== undefined && {
      location: location === null ? null : toGeoJson(location),
    }),
  };
}
