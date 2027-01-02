# Operations

## The stack

`deploy/docker-compose.yaml` runs eleven containers on the VPS: `mongo` (a one-node replica set,
auth on), `mongo-init` (creates the three users), `redis`, `s3` (the private bucket's gateway), `s3-init` (the buckets), `backup` (the
daily backup),
`ocr` (the Tesseract sidecar, built from `docker/ocr`), `ollama-embed` (the embedder) with its
one-shot `ollama-embed-pull`, `api-migrate` (db:sync then db:migrate) and `api`. Every service, one-shots included, has
`deploy.resources.limits`; the healthchecks are a TCP or HTTP check in the image's own tools
(`deploy/compose.spec.ts` keeps both true of every service added later). No service publishes a
port and the API has no hostname: rouvix-ui's container joins the external `edge` network and
calls `http://rouvix-api:3000/graphql` with the proxy secret in `x-rouvix-proxy-secret`.

```sh
docker network create rouvix-edge          # once
cp deploy/.env.example deploy/.env         # fill every CHANGE_ME, chmod 600
bun deploy/deploy.ts                       # build, migrate, up, prune the old image tags
```

Before the first deployment, also put these in place on the host:

- the two Clavix secrets ("Identity: Clavix") and the mail key ("Mail") below: three files the
  containers mount;
- the read token of the `@softistx` packages, for the image build only: `NPM_SOFTISTX_READ_TOKEN`,
  or the file `~/.config/secrets/npm-sofistx-read-token`. It is a build secret, never in a layer.

`bun deploy/deploy.ts` is idempotent: a rerun with nothing changed rebuilds from cache, migrates
nothing and recreates no container. The `api` refuses to start on a pending migration, so a
deployment is not zero-downtime.

## Identity: Clavix

Sign-in and accounts are Clavix's. The API verifies its access tokens and calls it as a machine
client. The compose file holds the production values; another installation sets its own in
`deploy/.env`:

| Variable                   | Default                        |
| -------------------------- | ------------------------------ |
| `CLAVIX_ISSUER`            | `https://rouvix.clavixid.com`  |
| `CLAVIX_AUDIENCE`          | `https://rouvix.softistx.com/` |
| `CLAVIX_API_ORIGIN`        | `https://rouvix.softistx.com`  |
| `CLAVIX_SCOPE`             | `rouvix:api`                   |
| `CLAVIX_MACHINE_CLIENT_ID` | `rouvix-machine`               |

Two secrets are files, never variables, in `~/.config/secrets/rouvix-clavix/` of the user who
deploys, owned by uid 1000 (the image's user), mode 0400, mounted read-only:

- `rouvix-machine-client-secret`: the machine client's secret;
- `rouvix-webhook-secret`: what signs Clavix's webhooks (an account disabled, deleted, its photo
  changed).

Create both before `deploy.ts`: docker makes a folder in place of a missing file it mounts.

## Mail

Mail goes through bumail's Mail API. Its service key is the file `deploy/secrets/bumail-key`, owned
by 1000:1000, mode 0600; `deploy/.env.example` gives the command that writes it from a prompt.
`MAIL_FROM` and `MAIL_FROM_NAME` are the sender (default `Rouvix <rouvix@softistx.com>`), whose
domain bumail must have verified.

## Backups

The `backup` service (`rouvix-backup`, `deploy/backup/`) runs every day at `BACKUP_HOUR` (UTC,
default 03): a gzip `mongodump` of the database and a mirror of the media bucket. Run one now:

```sh
docker compose -f deploy/docker-compose.yaml --env-file deploy/.env exec backup backup-run
```

- **Copies**: the dumps are in the `backup-data` volume and under `mongo/` in the
  `rouvix-backup` bucket; the photos are under `media/` in that bucket.
- **Default target: the same disk** as the data (this stack's `s3`). It protects against a
  mistake or a corruption, not against the loss of the host.
- **Keys**: the database user can only read; the photos are read with a key that cannot write or
  delete them; the target key sees the backup bucket alone.
- **Retention, 14 days** (`BACKUP_RETENTION_DAYS`), erasure included: an older dump is deleted
  from both places, the newest too, and a photo that left the media bucket is deleted from the
  backup within 14 days. This needs the service to run: keep it healthy. Losing the
  `backup-data` volume restarts the count for the photos already deleted. Copies taken by hand
  are not covered.
- **A failed dump** is logged: the last 20 lines `mongodump` wrote, with every
  connection string, user, password and secret query value shown as `***`
  (a password of one or two characters is masked inside its URI only). A
  successful run stays quiet.
- **Retries**: a failed run, whatever its step, is tried again 10 minutes later,
  3 times at most and only before the next
  daily run, which keeps its time. A success ends them. Retries are not kept
  across a restart of the container. A run is stopped after 6 h, or earlier when
  the next daily run is due.
- **No alert**: the container turns `unhealthy` once the last good backup is older than 26 h.
  Check `docker ps` and `docker logs rouvix-backup`.
- No `--oplog`: writes made during the dump may be half there.
- `ID_FIELDS_KEY` is in no backup: without it the sealed fields of a restored dump are unreadable.

### Restore

```sh
bun deploy/restore.ts                      # newest dump into rouvix_scratch_<time>, live untouched
docker stop rouvix-api                     # before a live restore
bun deploy/restore.ts --file mongo-<ts>.archive.gz --live --media
```

`--from-target` fetches the dump from the bucket when `backup-data` is lost. `--live` drops and
replaces the collections in the dump; `--media` copies the photos back with the API's key. A
restore brings back what was erased since the dump (up to 14 days): erase it again before
`docker start rouvix-api`. Drop a scratch database when done.

### MongoDB's version

The image is pinned (`mongo:9.0.9`) in `deploy/docker-compose.yaml`, `deploy/backup/Dockerfile`, the
development `docker-compose.yml` and `test/setup.ts`: change the four together. MongoDB also keeps a
feature compatibility version (FCV) in the data, which a new image does not change. Read it with
`db.adminCommand({ getParameter: 1, featureCompatibilityVersion: 1 })`.

- While the FCV is still 8.0, going back is deploying `mongo:8.0` again on the same volume.
- After a quiet period, `db.adminCommand({ setFeatureCompatibilityVersion: "9.0", confirm: true })`
  turns the new version's features on. Treat it as one way: run a backup first.

A development volume must be at FCV 8.0 or 8.3 before 9.0 opens it.

### Another target

Any S3-compatible target works, but **an ID document's photo must never leave the VPS** (below),
and the mirror holds them: do not point the backup off this host without the owner's decision.
If it is taken: create the bucket and its key there, set `BACKUP_S3_ENDPOINT`,
`BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY` and `BACKUP_S3_SECRET_KEY` in `deploy/.env`, give
`backup` a network with egress (add `edge` to its `networks`), deploy, then run a backup.

## Label translation key

The API can translate the category labels and country names into the missing language with
Claude. It is off without its key file, and it has its own key: `ANTHROPIC_API_KEY` (the photo
suggestions) does not turn it on, and it does not turn the suggestions on.

The key is `deploy/secrets/translation-anthropic-key` on the host (git-ignored and
docker-ignored), mode 0600, owned by uid 1000 (the image runs as `bun`). From the repository's
root, as root, typing the key at the prompt:

```sh
mkdir -p deploy/secrets
(umask 077; read -rs -p 'Key: ' k && printf '%s' "$k" > deploy/secrets/translation-anthropic-key.new \
  && chown 1000:1000 deploy/secrets/translation-anthropic-key.new \
  && mv -f deploy/secrets/translation-anthropic-key.new deploy/secrets/translation-anthropic-key; unset k)
bun deploy/deploy.ts
```

`deploy.ts` adds `deploy/docker-compose.translation.yaml` only when the file exists: it mounts it
read-only on `api` alone and sets `TRANSLATION_ENABLED` and `TRANSLATION_ANTHROPIC_API_KEY_FILE`.
A file that cannot be read, or holds no Anthropic key (`sk-ant-...`), stops the API at start.
`TRANSLATION_MONTHLY_TOKEN_CAP` in `deploy/.env` (default 1,000,000) is the platform's budget of
tokens per UTC month. To turn it off, remove the file and redeploy; translations already stored
keep showing. After replacing the key, run `docker restart rouvix-api`: a redeploy alone does not
recreate the container when only the file's content changed.

## ID documents

An ID document's photo never leaves the VPS (spec §4.2): the API reads it with the `ocr` sidecar
(Tesseract, French and English, `POST /ocr` with a PNG, on the `internal` network alone, which has
no egress; read-only, the photo on standard input, never written) and blurs it whole in its own
process. `OCR_URL` must name a private service (localhost, a private address or a container name):
the API refuses to start otherwise. What the OCR read is sealed with `ID_FIELDS_KEY` (32 random
bytes, `openssl rand -base64 32`, in `deploy/.env`); keep a copy of it apart, since what it sealed
cannot be read without it, and numbers are hashed with it for matching. With the sidecar down, a
document's photo is still blurred and its listing opens with no number; an object's photo the OCR
could not check is treated as an ID's (shown blurred).

## Web Push

Notices reach a browser through Web Push (`@softistx/push`), signed with the key of one VAPID key
file, per environment. It is optional: with no file the API starts, the in-app centre and the e-mail
copies go on, `notificationPreferences.push.available` is false and `subscribePush` answers
`notifications.errors.push-unavailable`.

1. On the host, in `deploy/`, generate the file once (it is a secret: never commit, print or copy it):
   `bunx push-keys generate --file ./secrets/push-vapid.json --subject mailto:<contact>`.
2. Give it to the image's user: `chown 1000:1000 secrets/push-vapid.json` and
   `chmod 600 secrets/push-vapid.json`.
3. In `deploy/.env`, set `PUSH_VAPID_FILE=/run/secrets/push-vapid.json` and
   `PUSH_VAPID_HOST_FILE=./secrets/push-vapid.json`, then redeploy.

Losing or replacing the file invalidates the subscriptions made with its key: browsers subscribe again.
Notices are sent in the background through Redis queues, run by the API process itself.

## Claude and the embeddings

Two AI services, both optional: the API runs, the declare form and the search work, without either.

- **Claude** suggests an object's description from its photo (`suggestFromPhoto`, spec §4.3). Set
  `ANTHROPIC_API_KEY` in `deploy/.env` (empty means no suggestion: `ai.errors.suggestion-unavailable`).
  The model is `claude-sonnet-5-6`, the default of `ANTHROPIC_MODEL`; the compose file does not pass
  that variable, so setting it in `deploy/.env` changes nothing. The call is
  counted in `aiUsage` (one document per UTC day: calls and tokens) and refused past
  `CLAUDE_DAILY_CAP` calls a day for the whole platform (default 200, `0` turns it off), and each
  account may ask 20 times a day, 5 at once (`suggestion-write`, refused while redis is down). Read the day's
  use with `db.aiUsage.find().sort({_id: -1})`. Only an object's photo goes to Claude, through the
  remote photo guard: a document category, an ID photo's key or a photo the local OCR finds ID-like
  is refused first, and an OCR that is down refuses the photo too (fail closed).
- **Ollama** (`ollama-embed`, `nomic-embed-text`, 768 dimensions) embeds each open listing's title,
  description and attributes (never an ID document's) in the background, and the search embeds its text
  query, to re-rank the matches by meaning. It sees text only and sits on `internal` with no egress; the
  model comes from `ollama-embed-pull`, a one-shot on `edge`, into the `ollama-data` volume. Down, a
  listing simply has no vector yet and a search ranks by its words. A listing published while Ollama was
  down is embedded, and matched, by the hourly `embeddings` retention job (minute 35, at most 200 a
  run; it stops at the first failure and logs it). The same job re-embeds every open listing after the
  embedding model changes.

## Probes

- `GET /health`: the process is up.
- `GET /ready`: MongoDB answers a ping within a second, Redis too (when `REDIS_URL` is set), and
  the error catalogues have loaded. 503 until then. The image's `HEALTHCHECK` asks it.

## Migrations

`src/migrations/index.ts` lists them in execution order. A migration that only adds messages has a
`down` that deletes exactly the keys its `up` created; none other deletes anything
(`src/migrations/no-delete.spec.ts`). The server refuses to start while one is pending or recorded
but unknown to the build, and, outside production, applies them itself.

## The first platform admin

```sh
docker compose -f deploy/docker-compose.yaml --env-file deploy/.env run --rm api-migrate \
  bun --no-install src/scripts/admin-create/index.ts <email> --name Owner
```

It makes the Clavix user of that address (or finds it) and its account, and names it the platform's
admin. The person then signs in with Clavix as usual. `--phone "+237 ..."` adds a contact phone and
`--country CM` the country.

## The first platform operator

Operators run the platform console (organisations, suspension, plan, quotas, the first
administrator's invitation sent again while nobody has joined). They are not the
platform admin: neither role gives the other. The first one is made from a verified address of an
account that already signed in:

```sh
docker compose -f deploy/docker-compose.yaml --env-file deploy/.env run --rm api-migrate \
  bun --no-install src/scripts/operators-grant.ts --email <address>
```

It makes the account an `owner` (`--role admin|viewer` for another role) and sends nothing. Every
later operator is invited from the console by an owner. Exit 0 done, 1 refused, 2 bad arguments.
`bun run db:sync` (the `api-migrate` step) prepares the operators' and the log's collections.

## Suspending an organisation

`suspendOrganisation` in the console makes an organisation read-only: its members read, and every
write for it is refused (`organisations.errors.suspended`). A citizen who claimed one of its items
keeps their own side (chat, withdrawal, review). Retention proposes no destruction of its register
entries meanwhile. `restoreOrganisation` opens everything again; nothing was changed or removed.
Both write a line in the platform log, with identifiers only.
