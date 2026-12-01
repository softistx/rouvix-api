import type { Access, Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import { DOCUMENT_KIND } from "../organisations.media";

// The rules of the `/media/organisation-documents` kind, for one request: who
// reads a verification document. Its uploader until it is attached to a
// request, then the administrators of the organisation that carries it and the
// moderators; nobody else, a visitor least of all.
export class OrganisationMedia {
  constructor(
    private readonly options: {
      viewer: Viewer | null;
      access: Pick<Access, "isOrgAdmin" | "isModerator">;
      mongo: AppMongo;
    },
  ) {}

  async mayRead(key: string): Promise<boolean> {
    const { viewer, mongo, access } = this.options;
    if (viewer === null || viewer.suspendedAt !== null) return false;
    const carrier = await mongo.db.organisations.findFirst({
      "verificationDocuments.key": key,
    });
    if (carrier === undefined) {
      const upload = await mongo.db.listingUploads.findById(key);
      return (
        upload !== undefined &&
        upload.kind === DOCUMENT_KIND &&
        upload.accountId === viewer.id
      );
    }
    return (
      (await access.isOrgAdmin(viewer, carrier._id)) ||
      (await access.isModerator(viewer))
    );
  }
}
