import { type Viewer, viewerOf } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { fail } from "@/shared/errors";

// The signed-in account's own profile: its display name and language.
export class ProfileService {
  constructor(private readonly auth: Pick<Auth, "accounts">) {}

  // Writes what was given (`undefined` or null: left as it is; a display name
  // is never cleared) and answers the account as its holder sees it.
  async update(
    viewer: Viewer,
    input: { displayName?: string | null; locale?: "FR" | "EN" | null },
  ): Promise<Viewer> {
    const user = await this.auth.accounts.find(viewer.id);
    if (user === null)
      throw fail("auth.errors.unauthenticated", { status: 401 });
    const name = input.displayName?.trim();
    const locale = input.locale === "EN" ? "en" : "fr";
    const patch: { name?: string; locale?: "fr" | "en" } = {
      ...(name ? { name } : {}),
      ...(input.locale ? { locale } : {}),
    };
    const written =
      Object.keys(patch).length === 0
        ? user
        : await this.auth.accounts.update(user, patch);
    return {
      ...viewerOf(written),
      ...(viewer.sessionExpiresAt !== undefined && {
        sessionExpiresAt: viewer.sessionExpiresAt,
      }),
    };
  }
}
