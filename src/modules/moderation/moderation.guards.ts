import type { ObjectId } from "mongodb";
import type { Access, Viewer } from "@/auth/access";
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

// A report about `moderator`, or about an organisation they are an agent of,
// is another moderator's: they neither open nor decide it.
export async function isOwnReport(
  access: Pick<Access, "isOrgAgent">,
  moderator: Viewer,
  report: { reportedId: string | null; orgId: ObjectId | null },
) {
  if (report.reportedId === moderator.id) return true;
  return report.orgId !== null && access.isOrgAgent(moderator, report.orgId);
}
