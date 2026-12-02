# rouvix-api

The GraphQL API of rouvix, a lost & found app for documents and objects, Cameroon first. Bun,
alxia, GraphQL Yoga, `@softistx/mongo`, `@softistx/redis`, `@softistx/janus`. The specification
is [docs/spec.md](docs/spec.md), the roadmap [docs/roadmap.md](docs/roadmap.md), the rules for
contributors [AGENTS.md](AGENTS.md), the glossary and the error codes [CONTEXT.md](CONTEXT.md),
the deployment [docs/operations.md](docs/operations.md).

The API has no public hostname: the UI's server (a BFF) calls it. `/graphql` is the only
entry point; `/health` and `/ready` are the probes. `schema.graphql` is the committed contract
the UI generates its client from.

## What is here (slice `skeleton`)

- janus accounts identified by e-mail and password (phone is an optional profile field), organisations as janus tenants, roles and guards
  (`src/auth`), the `viewer` query;
- organisations: `createOrganisation`, `inviteMember` (by verified e-mail), `acceptMembership`,
  `setMemberRole`, `removeMember`, the last administrator protected;
- e-mail sign-up (no password, chosen at the verify link) and sign-in: `signUpWithEmail`, `signInWithPassword`, `verifyEmail`,
  `requestEmailVerification`, `requestPasswordReset`, `resetPassword` (links mailed through bumail);
  declaring and claiming need a phone (`updateProfile`) and a verified address;
- the legacy phone sign-in: `requestSignInCode` (a six-digit code by SMS through the `SmsSender` port, the
  log adapter in development, Africa's Talking in production), `confirmSignInCode` (10 minutes, 5
  attempts; for accounts that hold a phone), `signOut` and `updateProfile`, throttled per address and per
  number and failing closed;
- the error inventory with its French and English messages, `Query.errorCatalogue`;
- `bun run admin:create <email>`, the Dockerfile, the local and deploy compose files.

Not here yet: SMS (a phone is not verified), Google sign-in.

## Run it

```sh
export NPM_SOFTISTX_READ_TOKEN=...   # read token of the @softistx registry
bun install
cp .env.example .env
bun run services:up                  # MongoDB (replica set), Redis, S3, in Docker
bun run dev                          # http://localhost:3000/graphql
bun run admin:create owner@example.com --name Owner   # the first platform admin
```

| Script                                  |                                                                            |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `bun run verify`                        | generate, `schema:print --check`, Biome, `bun check`, tests: the green bar |
| `bun run generate`                      | resolvers' types, the inputs' Zod schemas, the typed e2e client            |
| `bun run schema:print`                  | rewrites `schema.graphql` (commit it)                                      |
| `bun run db:sync`, `bun run db:migrate` | the deployment steps, in that order                                        |
| `bun run fix`                           | Biome, fixing format                                                       |

`bun test` needs no service: it starts an in-memory MongoDB replica set.
