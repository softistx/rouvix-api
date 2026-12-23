import type { Notice } from "@softistx/notify";
import type { Language } from "./notifications.texts";

// A value of a notice's `data` read as a string; one that is not is the empty
// one, so a render never throws.
export const textOf = (data: Notice["data"], key: string) => {
  const value = data[key];
  return typeof value === "string" ? value : "";
};

// The notice's language: the recipient's, French unless it is English.
export const languageOf = (locale: string): Language =>
  locale.toLowerCase().startsWith("en") ? "en" : "fr";

// The notify service names a person by (iss, sub): Clavix's issuer and the
// account's id. Never an argument of a request.
export const recipientOf = (issuer: string, accountId: string) => ({
  iss: issuer,
  sub: accountId,
});

const TO_CHANNEL = { IN_APP: "inApp", PUSH: "push", MAIL: "mail" } as const;
const FROM_CHANNEL = { inApp: "IN_APP", push: "PUSH", mail: "MAIL" } as const;

type Choices = Record<
  string,
  Partial<Record<"inApp" | "push" | "mail", boolean | null>>
>;

// The input's rows as the service's nested choices (null clears one).
export function choicesOf(
  rows: readonly {
    type: string;
    channel: keyof typeof TO_CHANNEL;
    enabled?: boolean | null | undefined;
  }[],
): Choices {
  const value: Choices = {};
  for (const row of rows) {
    const own = value[row.type] ?? {};
    own[TO_CHANNEL[row.channel]] = row.enabled ?? null;
    value[row.type] = own;
  }
  return value;
}

// The effective choices as the schema's rows, one per type and channel.
export function preferenceRows(
  value: Readonly<
    Record<string, Readonly<Record<"inApp" | "push" | "mail", boolean>>>
  >,
) {
  return Object.entries(value).flatMap(([type, channels]) =>
    (Object.entries(channels) as ["inApp" | "push" | "mail", boolean][]).map(
      ([channel, enabled]) => ({
        type,
        channel: FROM_CHANNEL[channel],
        enabled,
      }),
    ),
  );
}
