import { requireUser } from "@/auth/guards";
import type { Context } from "@/http/context";
import { throttleReportWrite } from "../conversations";

// What `report` calls first: the signed-in account (not suspended), then one
// call against its daily budget of reports (fails closed, the scope the
// chat's `reportMessage` shares).
export async function requireReporter(
  ctx: Pick<Context, "viewer" | "throttle">,
) {
  const viewer = requireUser(ctx);
  await throttleReportWrite(ctx, viewer.id);
  return viewer;
}
