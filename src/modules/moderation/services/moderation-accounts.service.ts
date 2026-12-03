import type { Access } from "@/auth/access";
import type { AccountsService } from "@/modules/accounts";
import { accountNotFound } from "../moderation.errors";
import type { PageRequest } from "../moderation.utils";

export interface ModerationAccountsDeps {
  accounts: Pick<AccountsService, "lookup" | "search">;
  access: Pick<Access, "moderators">;
}

// What the moderators read of accounts: find who a report or a complaint is
// about, and who the moderators are. The phone comes masked and the e-mail
// never (`Account`'s resolvers); who may call is the resolver's guard.
export class ModerationAccountsService {
  constructor(private readonly deps: ModerationAccountsDeps) {}

  // The accounts whose name or whole phone number matches `term`. A blank
  // `term` lists them all.
  accounts(term: string | null | undefined, page: PageRequest) {
    const text = term?.trim() ?? "";
    return this.deps.accounts.search(text === "" ? null : text, page);
  }

  // One account, `account-not-found` for an unknown or erased id.
  async account(id: string) {
    const found = await this.deps.accounts.lookup(id);
    if (found === null) throw accountNotFound();
    return found;
  }

  // The ids of the accounts named moderators that still exist: a relation
  // left behind by an erased account is skipped, never an error.
  async moderators() {
    const ids = await this.deps.access.moderators();
    const found = await Promise.all(
      ids.map((id) => this.deps.accounts.lookup(id)),
    );
    return ids.filter((_, index) => found[index] !== null);
  }
}
