import type { CodegenConfig } from "@graphql-codegen/cli";
import {
  clientCodegenScalars,
  codegenScalars,
} from "@softistx/graphql-scalars";

// `bun run generate` writes, from every src/**/*.graphqls and the SDL of
// @softistx/graphql-scalars and @constraint (generated/graphql/):
// - src/generated/graphql/resolvers.ts: the schema's types and `Resolvers`,
//   whose context is the app's own (`Context`, src/http/context.ts). A module
//   maps a type to the document its model stores with `mappers`.
// - src/generated/graphql/zod.ts: the Zod schemas of the inputs.
// - test/generated/graphql/: `graphql()`, which types each operation written
//   in a test/**/*.spec.ts, its variables and its result.
const schema = ["src/**/*.graphqls", "generated/graphql/**/*.graphqls"];

const config: CodegenConfig = {
  schema,
  ignoreNoDocuments: true,
  generates: {
    "src/generated/graphql/resolvers.ts": {
      plugins: ["typescript", "typescript-resolvers"],
      config: {
        contextType: "@/http/context#Context",
        scalars: codegenScalars,
        useTypeImports: true,
        useIndexSignature: true,
        // Enums as unions of their values: what the models store.
        enumsAsTypes: true,
        mappers: {
          // The signed-in account's view: the viewer janus authenticated.
          Viewer: "@/auth/access#Viewer as ViewerModel",
          Account: "@/auth/access#Viewer as AccountModel",
          // An organisation and a member, from their documents.
          Organisation: "@/modules/organisations#OrganisationDocument",
          RegisterEntry: "@/modules/register#RegisterEntryDocument",
          PublicOrganisation: "@/modules/organisations#OrganisationDocument",
          Member: "@/modules/organisations#MemberDocument",
          // The config module's documents.
          Listing: "@/modules/listings#ListingDocument",
          PublicListing: "@/modules/listings#ListingDocument",
          // A page of a search carries its filter, for its chip counts.
          PublicListingConnection: "@/modules/search#SearchPage",
          Country: "@/modules/config#CountryDocument",
          Category: "@/modules/config#CategoryDocument",
          SafePlace: "@/modules/config#SafePlaceDocument",
          // A match as one of its sides reads it, and a saved alert.
          Match: "@/modules/matching#MatchView",
          MatchingSettings: "@/modules/matching#MatchTuning",
          Claim: "@/modules/claims#ClaimDocument",
          ClaimedListing: "@/modules/listings#ListingDocument",
          // The moderators' own views: a report, an organisation asking for
          // the badge, a line of the audit log.
          Report: "@/modules/moderation#ReportDocument",
          Moderator: "@/modules/moderation#ModeratorRef",
          VerificationRequest: "@/modules/organisations#OrganisationDocument",
          AuditEntry: "@/modules/moderation#AuditDocument",
          ClaimReview: "@/modules/claims#ClaimDocument",
          // The chat and the handover, from their documents.
          Conversation: "@/modules/conversations#ConversationDocument",
          Message: "@/modules/conversations#MessageDocument",
          Handover: "@/modules/handovers#HandoverDocument",
          // The loss receipt, with its token when this call issued it.
          LossReceipt: "@/modules/documents#ReceiptView",
          Review: "@/modules/handovers#ReviewDocument",
          SavedAlert: "@/modules/alerts#AlertDocument",
          // A notice from its document; the settings as the service views them.
          Notification: "@/modules/notifications#NotificationDocument",
          Settings: "@/modules/notifications#SettingsView",
          // The error catalogue of a language: its version, the messages read
          // when selected; a message as the catalogue holds it.
          ErrorCatalogue: "@/modules/translations#CatalogueView",
          ErrorMessage: "@/modules/translations#ErrorMessageView",
        },
      },
    },
    "src/generated/graphql/zod.ts": {
      plugins: ["@softistx/graphql-codegen-zod"],
      config: { scalarSchemas: "@softistx/graphql-scalars" },
    },
    "test/generated/graphql/": {
      documents: ["test/**/*.spec.ts"],
      preset: "client",
      presetConfig: { fragmentMasking: false },
      config: {
        scalars: clientCodegenScalars,
        useTypeImports: true,
        enumsAsTypes: true,
      },
    },
  },
};

export default config;
