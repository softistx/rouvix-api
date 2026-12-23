import { type Viewer, viewerOf } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { type CountryDirectory, countryNotFound } from "@/modules/config";
import { fail } from "@/shared/errors";
import { normalizePhone } from "@/shared/phone";
import { invalidPhone, unknownCountry } from "../accounts.errors";

// The signed-in account's own profile: its language, country and contact
// phone (not unique, not verified until SMS exists; declaring and claiming
// need one: `accounts.errors.phone-required`).
export class ProfileService {
  constructor(
    private readonly auth: Pick<Auth, "accounts">,
    private readonly countries: CountryDirectory,
  ) {}

  // Writes what was given (`undefined` or null: left as it is) and answers the account as its holder sees it.
  async update(
    viewer: Viewer,
    input: {
      locale?: "FR" | "EN" | null;
      phone?: string | null;
      countryCode?: string | null;
    },
  ): Promise<Viewer> {
    const user = await this.auth.accounts.find(viewer.id);
    if (user === null)
      throw fail("auth.errors.unauthenticated", { status: 401 });
    const locale = input.locale === "EN" ? "en" : "fr";
    const phone = input.phone ? normalizePhone(input.phone) : null;
    if (input.phone && phone === null) throw invalidPhone();
    await this.countries.loaded();
    const country = phone === null ? null : this.countries.ofPhone(phone);
    if (phone !== null && country === null) throw unknownCountry(phone);
    const chosen = input.countryCode || null;
    if (chosen !== null && !this.countries.isActive(chosen))
      throw countryNotFound(chosen);
    // The holder's choice wins; a number's country only fills an unset one.
    const countryCode = chosen ?? (user.countryCode === null ? country : null);
    const patch: {
      locale?: "fr" | "en";
      contactPhone?: string;
      countryCode?: string;
    } = {
      ...(input.locale ? { locale } : {}),
      ...(phone === null ? {} : { contactPhone: phone }),
      ...(countryCode === null ? {} : { countryCode }),
    };
    const written =
      Object.keys(patch).length === 0
        ? user
        : await this.auth.accounts.update(user, patch);
    if (written === null)
      throw fail("auth.errors.unauthenticated", { status: 401 });
    return viewerOf(written, this.countries, {
      emailVerified: viewer.emailVerified,
      expiresAt: viewer.sessionExpiresAt ?? new Date(),
    });
  }
}
