import type { Access } from "@/auth/access";
import type { AccountsService } from "@/modules/accounts";
import { accountLoader } from "../moderation.data-loader";
import { accountNotFound } from "../moderation.errors";
import type { PageRequest } from "../moderation.utils";

export interface ModerationAccountsDeps {
  accounts: Pick<AccountsService, "lookupMany" | "search">;
  access: Pick<Access, "moderators">;
}

// What the moderators read of accounts: find who a report or a complaint is
// about, and who the moderators are. The phone comes masked and the e-mail
// never (`Account`'s resolvers); who may call is the resolver's guard.
export class ModerationAccountsService {
  // One per request, as the service is.
  private readonly loader: ReturnType<typeof accountLoader>;

  constructor(private readonly deps: ModerationAccountsDeps) {
    this.loader = accountLoader(deps.accounts);
  }

  // The accounts whose whole phone number is `term`; a name is Clavix's and is
  // not searched. A blank `term` lists them all.
  accounts(term: string | null | undefined, page: PageRequest) {
    const text = term?.trim() ?? "";
    return this.deps.accounts.search(text === "" ? null : text, page);
  }

  // One account, `account-not-found` for an unknown or erased id.
  async account(id: string) {
    const found = await this.loader.load(id);
    if (found === null) throw accountNotFound();
    return found;
  }

  // The ids of the accounts named moderators that still exist: a relation
  // left behind by an erased account is skipped, never an error.
  async moderators() {
    const ids = await this.deps.access.moderators();
    const found = await Promise.all(ids.map((id) => this.loader.load(id)));
    return ids.filter((_, index) => found[index] !== null);
  }
}
