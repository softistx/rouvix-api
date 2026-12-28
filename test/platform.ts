import { operatorsGrant, type Role } from "@softistx/alxia-operators";
import { mongo } from "@/config/db";
import { createPlatformOperators } from "@/config/operators";
import { clavixIssuer } from "@/shared/clavix-issuer";
import type { AuthApp } from "~/auth";
import { fakeE164, signedIn } from "~/fixtures";

// The platform's operators over the kit's ports.
export const platformOf = (kit: AuthApp) =>
  createPlatformOperators({
    mongo,
    issuer: clavixIssuer(),
    mailer: kit.mailer,
    from: "no-reply@rouvix.test",
    uiUrl: "http://localhost:5173",
    identity: kit.identity,
    background: kit.auth.background,
    now: () => new Date(kit.clock.now()),
  });

// A signed-in account (the fake number `n`) made a platform operator, as
// `operators:grant` makes the first one.
export async function operatorOf(kit: AuthApp, n: number, role: Role) {
  const person = await signedIn(kit, {
    phone: fakeE164(n),
    name: `Operator ${n}`,
  });
  const lines: string[] = [];
  const code = await operatorsGrant(
    ["--email", person.account.email, "--role", role],
    {
      operators: platformOf(kit).operators,
      print: (line) => lines.push(line),
    },
  );
  if (code !== 0) throw new Error(`grant refused: ${lines.join(" ")}`);
  return person;
}

// One operation sent as `token`: the data and the first error's code. For the
// sweeps, where a typed document per field would say nothing more.
export async function ask(
  kit: AuthApp,
  token: string | null,
  query: string,
  variables: Record<string, unknown> = {},
) {
  const response = await kit.app.fetch(
    new Request("http://localhost/graphql", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-rouvix-client": "spec",
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ query, variables }),
    }),
  );
  const body = (await response.json()) as {
    data?: Record<string, unknown> | null;
    errors?: { message: string; extensions?: { code?: string } }[];
  };
  const first = body.errors?.[0];
  return {
    data: body.data,
    code: first && (first.extensions?.code ?? first.message),
  };
}

// The field an answer holds; a refused one fails the spec with its code.
export function taken<T>(
  answer: { data?: Record<string, unknown> | null | undefined; code?: unknown },
  field: string,
): T {
  const value = answer.data?.[field];
  if (value === undefined || value === null) {
    throw new Error(`no ${field}: ${String(answer.code)}`);
  }
  return value as T;
}
