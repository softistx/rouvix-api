import { describe, expect, test } from "bun:test";
import { filterOf } from "./alerts.utils";

describe("filterOf", () => {
  test("keeps every key, null when absent", () => {
    expect(filterOf({ text: "sac", near: undefined })).toEqual({
      text: "sac",
      kind: null,
      categoryKey: null,
      documentType: null,
      city: null,
      dateFrom: null,
      dateTo: null,
      near: null,
    });
  });
});
