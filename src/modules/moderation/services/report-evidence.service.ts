import type { Access, Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import { isOwnReport } from "../moderation.guards";

// What a report lets a moderator see beyond what anybody sees. A service of
// its own because `/media` asks it too, outside the request's services.
export class ReportEvidenceService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly access: Pick<Access, "isModerator" | "isOrgAgent">,
  ) {}

  // Whether `viewer` is a moderator with a report on this listing they may
  // open: any status, the same rule as `report`.
  async mayOpenListing(listingId: string, viewer: Viewer) {
    if (!(await this.access.isModerator(viewer))) return false;
    const reports = await this.mongo.db.reports.findMany({
      filter: { target: "LISTING", targetId: listingId },
    });
    for (const report of reports) {
      if (!(await isOwnReport(this.access, viewer, report))) return true;
    }
    return false;
  }
}
