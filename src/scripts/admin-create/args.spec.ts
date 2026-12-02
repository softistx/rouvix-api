import { describe, expect, test } from "bun:test";
import { parseArgs } from "./args";

describe("parseArgs", () => {
  test("takes the e-mail, lower-cased, with a default name and no phone", () => {
    expect(parseArgs([" Admin@Rouvix.test "])).toEqual({
      args: {
        email: "admin@rouvix.test",
        name: "Admin",
        phone: undefined,
        countryCode: undefined,
      },
    });
  });

  test("takes --name, --phone and --country, in any order", () => {
    expect(
      parseArgs([
        "--country",
        "fr",
        "o@rouvix.test",
        "--phone",
        "+33 6 00 00 00 78",
        "--name",
        " Owner ",
      ]),
    ).toEqual({
      args: {
        email: "o@rouvix.test",
        name: "Owner",
        phone: "+33600000078",
        countryCode: "FR",
      },
    });
  });

  test("refuses what is missing or wrong", () => {
    expect(parseArgs([])).toEqual({ error: "the e-mail address is missing" });
    expect(parseArgs(["not-an-email"])).toHaveProperty("error");
    expect(parseArgs(["a@rouvix.test", "b@rouvix.test"])).toEqual({
      error: "one e-mail address only",
    });
    expect(parseArgs(["a@rouvix.test", "--nope"])).toEqual({
      error: "unknown option --nope",
    });
    expect(parseArgs(["a@rouvix.test", "--name"])).toEqual({
      error: "--name needs a value",
    });
    expect(
      parseArgs(["a@rouvix.test", "--phone", "0600000001"]),
    ).toHaveProperty("error");
    expect(parseArgs(["a@rouvix.test", "--country", "FRA"])).toHaveProperty(
      "error",
    );
    expect(parseArgs(["a@rouvix.test", "--name", " "])).toHaveProperty("error");
  });
});
