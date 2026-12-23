import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { resetConfig } from "~/db";
import { readCountries } from "./config.load";

beforeEach(resetConfig);

describe("readCountries", () => {
  test("reads every country, inactive ones included", async () => {
    await mongo.db.countries.update("SN", { active: false });
    const rows = await readCountries(mongo);
    expect(rows).toContainEqual({ code: "CM", dialCode: "+237", active: true });
    expect(rows).toContainEqual({
      code: "SN",
      dialCode: "+221",
      active: false,
    });
  });
});
