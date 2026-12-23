/**
 * The shell program restore.ts runs in the backup container (`sh -c`), in a
 * module of its own so a spec can run it with stubs first in PATH. BACKUP_LIB,
 * BACKUP_DIR and TMPBASE default to the container's paths. Secrets stay off
 * command lines: mc reads MC_HOST_*, mongorestore a 0600 file.
 */

/** DATABASE's collections into INTO; drops the replaced ones only when LIVE. */
export const restoreScript = `
set -eu
bdir="\${BACKUP_DIR:-/backups}"
. "\${BACKUP_LIB:-/usr/local/bin/backup-lib}"
mc_aliases
dumps='^mongo-[0-9TZ]*\\.archive\\.gz$'
file="$DUMP"
if [ -n "\${FROM_TARGET:-}" ]; then
  [ "$file" != latest ] || file="$(list_keys "target/$BACKUP_S3_BUCKET/mongo" | grep "$dumps" | tail -1)"
  [ -n "$file" ] || { echo "no dump found" >&2; exit 1; }
  mc cp --quiet "target/$BACKUP_S3_BUCKET/mongo/$file" "$bdir/$file"
elif [ "$file" = latest ]; then
  file="$(ls "$bdir" | grep "$dumps" | LC_ALL=C sort | tail -1)"
fi
[ -n "$file" ] || { echo "no dump found" >&2; exit 1; }
conf="$(mktemp "\${TMPBASE:-/tmp}/restore.XXXXXX")"
trap 'rm -f "\${conf:?}"' EXIT
trap 'exit 143' TERM INT HUP
printf "uri: '%s'\\n" "$RESTORE_URI" > "$conf"
if [ -n "\${LIVE:-}" ]; then drop=--drop; else drop=; fi
echo "restore: $file into $INTO"
mongorestore --config="$conf" --gzip --archive="$bdir/$file" --nsInclude="$DATABASE.*" --nsFrom="$DATABASE.*" --nsTo="$INTO.*" $drop
if [ -n "\${MEDIA:-}" ]; then
  echo "restore: media from the backup target"
  # The backup's own key only reads the live bucket: the app's key writes it.
  MC_HOST_live="$(mc_host "$S3_ENDPOINT" "$RESTORE_S3_ACCESS_KEY" "$RESTORE_S3_SECRET_KEY")"
  export MC_HOST_live
  mc mirror --quiet --overwrite "target/$BACKUP_S3_BUCKET/media" "live/$S3_BUCKET"
fi
echo "restore: done"
`;
