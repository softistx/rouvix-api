import { describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { preparePlatform } from "./operators";

describe("preparePlatform", () => {
  test("syncs the operators' and the log's collections, twice over", async () => {
    await preparePlatform(mongo);
    await preparePlatform(mongo);
    const names = (await mongo.db.listCollections().toArray()).map(
      (one) => one.name,
    );
    expect(names).toEqual(
      expect.arrayContaining(["_operators", "_platformLog"]),
    );
  });
});
