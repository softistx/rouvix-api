import { describe, expect, test } from "bun:test";
import { catalogue, NOTIFICATION_KINDS } from "./notifications.catalogue";

describe("catalogue", () => {
  test("declares every kind, its in-app notice locked on", () => {
    expect(Object.keys(catalogue.types).sort()).toEqual(
      [...NOTIFICATION_KINDS].sort(),
    );
    for (const kind of NOTIFICATION_KINDS) {
      expect(catalogue.types[kind].locked).toEqual(["inApp"]);
    }
  });

  test("shows no content until the account asks for previews", () => {
    expect(catalogue.showPreviews ?? false).toBe(false);
  });
});
