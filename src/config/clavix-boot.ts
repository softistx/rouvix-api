import { type ClavixEnv, ClavixEnvError } from "@softistx/alxia-clavix/env";

// The machine client is built on first use, so its two variables are checked
// at boot. `clavixEnv()` already refuses one without the other, and a secret
// file it cannot read. Production also refuses neither being set. Elsewhere
// the API boots without them.
export function assertMachineClient(
  settings: Pick<ClavixEnv, "machineClientId" | "machineSecretFile">,
  production: boolean = Bun.env.NODE_ENV === "production",
) {
  if (!production) return;
  const missing = [
    ["CLAVIX_MACHINE_CLIENT_ID", settings.machineClientId],
    ["CLAVIX_MACHINE_SECRET_FILE", settings.machineSecretFile],
  ].flatMap(([name, value]) =>
    value === undefined && name !== undefined
      ? [{ name, message: "required: the API reads Clavix's user profiles" }]
      : [],
  );
  if (missing.length > 0) throw new ClavixEnvError(missing);
}
