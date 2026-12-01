import { requireOrgAgent } from "@/auth/guards";
import type { Context } from "@/http/context";

// The guard-then-service call of every operation: an agent of the
// organisation the slug names (404 for an unknown one and for one the viewer
// is no member of alike), then the register. Every entry is read through the
// organisation's scope, so another organisation's id is `entry-not-found`.
export async function agent(ctx: Context, slug: string) {
  const { viewer, organisation } = await requireOrgAgent(ctx, slug);
  return { viewer, organisation, register: ctx.services.register };
}
