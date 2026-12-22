import DataLoader from "dataloader";
import type { Directory } from "@/modules/conversations";

// The display names of claimants, one read per account however many entries of
// a page wait for it: the name their conversation shows its finder side. Built
// per request, with the services.
export function claimantNameLoader(directory: Pick<Directory, "profile">) {
  return new DataLoader(async (accountIds: readonly string[]) =>
    Promise.all(
      accountIds.map(
        async (id) => (await directory.profile(id))?.displayName ?? null,
      ),
    ),
  );
}
