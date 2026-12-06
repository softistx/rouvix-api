import type { Viewer } from "@/auth/access";
import { SYSTEM_ACTOR } from "./actors";
import type { Now } from "./dates";

// The viewer the retention jobs act as: no account, only the id that stamps
// what they write (`mongo.as(viewer.id)`). It holds no relation, so no guard
// ever lets it through: a job calls the services, never a resolver.
export function systemViewer(now: Now): Viewer {
  return {
    id: SYSTEM_ACTOR,
    type: "user",
    name: null,
    givenName: null,
    familyName: null,
    pictureUrl: null,
    phone: "",
    provenPhone: null,
    locale: "fr",
    countryCode: "CM",
    trustScore: 0,
    finderBadge: false,
    suspendedAt: null,
    email: "system@rouvix.invalid",
    emailVerified: true,
    createdAt: now(),
  };
}
