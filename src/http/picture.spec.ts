import { describe, expect, test } from "bun:test";
import { mayViewPicture, pictureAuthorizer } from "./picture";

describe("mayViewPicture", () => {
  test("only the signed-in caller sees their own picture", () => {
    expect(mayViewPicture({ id: "a" }, "a")).toBe(true);
    expect(mayViewPicture({ id: "a" }, "b")).toBe(false);
    expect(mayViewPicture(null, "a")).toBe(false);
  });
});

describe("pictureAuthorizer", () => {
  test("reads the viewer remembered for the request", () => {
    const { remember, authorize } = pictureAuthorizer();
    const own = new Request("https://api.test/media/accounts/a/picture");
    const other = new Request("https://api.test/media/accounts/a/picture");
    remember(own, { id: "a" });
    remember(other, { id: "b" });
    expect(authorize(own, "a")).toBe(true);
    expect(authorize(other, "a")).toBe(false);
    expect(authorize(new Request("https://api.test/x"), "a")).toBe(false);
  });
});
