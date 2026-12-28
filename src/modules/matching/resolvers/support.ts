import { isObjectIdString } from "@softistx/mongo";
import { editsOwned, requireUser, requireWritable } from "@/auth/guards";
import type { Context } from "@/http/context";
import { matchNotFound } from "../matching.errors";
import type { MatchView } from "../services";

// The match `id` names as the viewer's side reads it: the guard of the match
// operations. 404 `matching.errors.match-not-found` for an id that is none,
// for a match concerning none of the viewer's listings (an organisation's
// agents act for its register's listings), and one whose other side is gone.
export async function sideOf(ctx: Context, id: string): Promise<MatchView> {
  const viewer = requireUser(ctx);
  if (!isObjectIdString(id)) throw matchNotFound();
  const found = await ctx.services.matches.sides(id);
  if (found === undefined) throw matchNotFound();
  const { match, lost, found: foundListing } = found;
  for (const [side, listing] of [
    ["lost", lost],
    ["found", foundListing],
  ] as const) {
    if (listing && (await editsOwned(ctx, viewer, listing))) {
      await requireWritable(ctx, listing.orgId);
      return ctx.services.matches.viewOf(match, side);
    }
  }
  throw matchNotFound();
}
