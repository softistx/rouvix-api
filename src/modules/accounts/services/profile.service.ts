import { type Viewer, viewerOf } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { fail } from "@/shared/errors";
import { normalizePhone } from "@/shared/phone";
import { invalidPhone, unknownCountry } from "../accounts.errors";
import { countryOf } from "../accounts.utils";

// The signed-in account's own profile: its language and contact
// phone (not unique, not verified until SMS exists; declaring and claiming
// need one: `accounts.errors.phone-required`).
export class ProfileService {
  constructor(private readonly auth: Pick<Auth, "accounts">) {}

  // Writes what was given (`undefined` or null: left as it is) and answers the account as its holder sees it.
  async update(
    viewer: Viewer,
    input: {
      locale?: "FR" | "EN" | null;
      phone?: string | null;
    },
  ): Promise<Viewer> {
    const user = await this.auth.accounts.find(viewer.id);
    if (user === null)
      throw fail("auth.errors.unauthenticated", { status: 401 });
    const locale = input.locale === "EN" ? "en" : "fr";
    const phone = input.phone ? normalizePhone(input.phone) : null;
    if (input.phone && phone === null) throw invalidPhone();
    const country = phone === null ? null : countryOf(phone);
    if (phone !== null && country === null) throw unknownCountry(phone);
    const patch: {
      locale?: "fr" | "en";
      contactPhone?: string;
      countryCode?: string;
    } = {
      ...(input.locale ? { locale } : {}),
      ...(phone === null ? {} : { contactPhone: phone }),
      ...(country !== null && user.countryCode === null
        ? { countryCode: country }
        : {}),
    };
    const written =
      Object.keys(patch).length === 0
        ? user
        : await this.auth.accounts.update(user, patch);
    if (written === null)
      throw fail("auth.errors.unauthenticated", { status: 401 });
    return viewerOf(written, {
      emailVerified: viewer.emailVerified,
      expiresAt: viewer.sessionExpiresAt ?? new Date(),
    });
  }
}
