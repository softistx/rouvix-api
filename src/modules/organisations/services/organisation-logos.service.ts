import { type MediaBucket, mediaObjectKey } from "@softistx/alxia-media";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { ListingsService } from "@/modules/listings";
import type { Now } from "@/shared/dates";
import { LOGO_FULL, LOGO_KIND } from "../organisations.media";
import {
  LOGO_ATTACH_MS,
  LOGO_SWEEP_BATCH,
  ORPHAN_LOGO_MS,
} from "../organisations.retention";

export interface OrganisationLogosDeps {
  uploads: Pick<ListingsService, "upload" | "orphanUploads" | "dropUpload">;
  bucket: MediaBucket;
  now: Now;
  // Page size of the orphan sweep (tests shrink it).
  page?: number;
}

// The pictures organisations wear: which upload may become one, and the
// removal of those none wears any more.
export class OrganisationLogos {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: OrganisationLogosDeps,
  ) {}

  // The viewer's own recent upload of the logos kind, on no organisation yet.
  async attachable(viewer: Viewer, key: string): Promise<boolean> {
    const upload = await this.deps.uploads.upload(key);
    if (
      upload === undefined ||
      upload.kind !== LOGO_KIND ||
      upload.accountId !== viewer.id ||
      upload.createdAt.getTime() <= this.deps.now().getTime() - LOGO_ATTACH_MS
    ) {
      return false;
    }
    return !(await this.carried(key));
  }

  // Removes a logo no organisation wears: its object, then its upload row. An
  // organisation's logo is left alone. Never throws: what failed is logged and
  // keeps its row, for the sweep. Answers whether it is gone.
  async drop(key: string): Promise<boolean> {
    try {
      if (await this.carried(key)) return false;
      await this.deps.bucket.delete({
        key: mediaObjectKey(LOGO_KIND, key, LOGO_FULL),
      });
      await this.deps.uploads.dropUpload(key);
      return true;
    } catch (error) {
      console.error(`rouvix-api: logo ${key} not removed:`, error);
      return false;
    }
  }

  // The retention sweep: logos uploaded over a day ago that no organisation
  // wears (never attached, or replaced while the bucket did not answer).
  async sweepOrphans(): Promise<number> {
    const before = new Date(this.deps.now().getTime() - ORPHAN_LOGO_MS);
    const page = this.deps.page ?? LOGO_SWEEP_BATCH;
    let after: string | null = null;
    let dropped = 0;
    for (;;) {
      const uploads = await this.deps.uploads.orphanUploads(
        LOGO_KIND,
        before,
        after,
        page,
      );
      for (const upload of uploads) {
        if (await this.drop(upload._id)) dropped += 1;
      }
      if (uploads.length < page) return dropped;
      after = uploads[uploads.length - 1]?._id ?? null;
    }
  }

  // Whether an organisation wears it, an archived one included.
  private async carried(key: string) {
    return (
      (await this.mongo.db.organisations.raw.countDocuments({
        logoKey: key,
      })) > 0
    );
  }
}
