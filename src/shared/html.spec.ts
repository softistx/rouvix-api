import { expect, test } from "bun:test";
import { escapeHtml } from "./html";

test("escapeHtml escapes markup", () => {
  expect(escapeHtml(`<a href="x">&'`)).toBe(
    "&lt;a href=&quot;x&quot;&gt;&amp;&#39;",
  );
});
