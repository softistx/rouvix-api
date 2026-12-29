import DataLoader from "dataloader";
import type { Directory } from "@/modules/conversations";

// The names and photo versions of claimants, one read per account however many
// entries of a page wait for it: what their conversation shows its finder side.
// Built per request, with the services.
export function claimantLoader(directory: Pick<Directory, "profile">) {
  return new DataLoader(async (accountIds: readonly string[]) =>
    Promise.all(
      accountIds.map(async (id) => {
        const profile = await directory.profile(id);
        return {
          name: profile?.displayName ?? null,
          pictureVersion: profile?.pictureVersion ?? null,
        };
      }),
    ),
  );
}
