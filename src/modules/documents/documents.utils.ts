import { createHash, randomBytes } from "node:crypto";
import { i18n } from "@/i18n";
import type { ErrorCode } from "@/i18n/codes";

// A new verification token: 32 random bytes, base64url. High entropy, so a
// plain hash of it is enough to store.
export const newToken = (): string => randomBytes(32).toString("base64url");

export const hashToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

// The texts the documents carry are translations of the database (a migration
// writes both languages), not error codes: `i18n.t` is typed to the inventory,
// hence the cast, which the key's own namespace (`documents.receipt`,
// `documents.poster`) keeps out of the error catalogue.
const text = (key: string) => i18n.t(key as ErrorCode);

// The receipt's declaration: a rouvix declaration, not an official document.
export const declarationText = () => text("documents.receipt.declaration");

// What the poster calls a listing of each kind: "Lost", "Found".
export const kindLabel = (kind: "LOST" | "FOUND") =>
  text(kind === "LOST" ? "documents.poster.lost" : "documents.poster.found");
