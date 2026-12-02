import { mongo } from "@/config/db";
import { ReportsService } from "@/modules/moderation";

// The moderators' store of reports, wired for a spec that builds a service
// writing to it (the chat's message reports): its targets are never asked.
export const reportsStore = () =>
  new ReportsService(mongo, {
    access: { isOrgAgent: async () => false },
    targets: {
      listing: async () => undefined,
      account: async () => false,
      organisation: async () => false,
    },
    now: () => new Date(),
  });
