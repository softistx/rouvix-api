import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The `-f` arguments of every `docker compose` call of the deploy: the base
 * file, and the translation overlay only when its key file exists. The key file
 * is only tested for existence, never opened.
 */
export function composeFiles(
  dir: string,
  exists: (path: string) => boolean = existsSync,
): string[] {
  const files = ["-f", join(dir, "docker-compose.yaml")];
  if (exists(join(dir, "secrets/translation-anthropic-key"))) {
    files.push("-f", join(dir, "docker-compose.translation.yaml"));
  }
  return files;
}
