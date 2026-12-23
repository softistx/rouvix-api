// Clavix's issuer as configured (`CLAVIX_ISSUER`, what access tokens are
// verified against): with an account's id, it names the recipient of a notice.
// The server and the data migration both read it here, so what is written is
// what is read.
export function clavixIssuer(
  env: Record<string, string | undefined> = Bun.env,
): string {
  const issuer = env["CLAVIX_ISSUER"]?.trim();
  if (!issuer) throw new Error("CLAVIX_ISSUER is not set");
  return issuer;
}
