import DataLoader from "dataloader";
import type { AccountsService } from "@/modules/accounts";

// The accounts behind ids (`Moderator.account`, `moderationAccount`), read in
// one batch per request; null for an unknown or erased one.
export function accountLoader(accounts: Pick<AccountsService, "lookupMany">) {
  return new DataLoader((ids: readonly string[]) => accounts.lookupMany(ids));
}
