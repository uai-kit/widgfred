// Last review round: accessible names and error wiring (L1), live regions (L2), response region (L4), host message (L5).
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { WidgetDefinition } from "@widgfred/schema";
import { describe, expect, it } from "vitest";
import { KeyValueRows } from "../src/editor/KeyValueRows.tsx";
import { SourceModal } from "../src/editor/SourceModal.tsx";
import { WebApiEditor } from "../src/editor/WebApiEditor.tsx";
import { blankDefinition } from "../src/editor/nodeSpec.ts";
import { checkDraft, checkUrl, newHttpDraft, newRegisteredDraft, rowsFromRecord, type HttpDraft } from "../src/lib/sourceDraft.ts";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");
const none = new Set<string>();
const web = (patch: Partial<HttpDraft> = {}): HttpDraft => ({ ...newHttpDraft(none), name: "weather", nameTouched: true, url: "https://api.example.com/w", ...patch });
const editor = (d: HttpDraft) => html(createElement(WebApiEditor, { draft: d, check: checkDraft(d, none), taken: none, onChange: () => {}, secrets: [] }));
const attr = (tag: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];
const tagWith = (out: string, needle: string) => new RegExp(`<[a-z]+ [^>]*${needle}[^>]*>`).exec(out)?.[0] ?? "";

describe("L1 key/value rows are distinguishable and tied to their errors", () => {
  const rows = rowsFromRecord({ "Bad Name": "x", Accept: "json" });
  const render = (errors: Record<string, string>) => html(createElement(KeyValueRows, {
    rows, onChange: () => {}, errors, itemLabel: "Header", namePlaceholder: "n", valuePlaceholder: "v", addLabel: "Add header",
  }));

  it("gives each row's inputs their own accessible names", () => {
    const out = render({});
    for (const label of ["Header 1 name", "Header 1 value", "Header 2 name", "Header 2 value"]) expect(out).toContain(`aria-label="${label}"`);
    expect(out).toContain('aria-label="Remove header 1 Bad Name"');
    expect(out).toContain('aria-label="Remove header 2 Accept"');
  });
  it("links a row's error to both its inputs and marks the name invalid", () => {
    const out = render({ [rows[0]!.rid]: "Header names use letters, digits and - only." });
    const alert = /<div id="([^"]+)"[^>]*role="alert"[^>]*>Header names use/.exec(out);
    expect(alert).toBeTruthy();
    const name = tagWith(out, 'aria-label="Header 1 name"');
    const value = tagWith(out, 'aria-label="Header 1 value"');
    expect(attr(name, "aria-describedby")).toBe(alert![1]);
    expect(attr(value, "aria-describedby")).toBe(alert![1]);
    expect(name).toContain('aria-invalid="true"');
    expect(tagWith(out, 'aria-label="Header 2 name"')).not.toContain("aria-describedby");
    expect(tagWith(out, 'aria-label="Header 2 name"')).not.toContain("aria-invalid");
  });
  it("error ids are unique per row", () => {
    const out = render({ [rows[0]!.rid]: "one", [rows[1]!.rid]: "two" });
    const ids = [...out.matchAll(/<div id="([^"]+)"[^>]*role="alert"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});

describe("L1 web API fields point at their error text", () => {
  it("the reshape textarea is invalid and described by the error when over the limit", () => {
    const out = editor(web({ transform: "x".repeat(4001) }));
    const area = tagWith(out, 'aria-label="Reshape expression"');
    expect(area).toContain('aria-invalid="true"');
    const id = attr(area, "aria-describedby");
    expect(id).toBeTruthy();
    expect(out).toMatch(new RegExp(`<div id="${id}"[^>]*>(?:(?!</div>).)*Too long \\(4001 of 4000 characters\\)`));
  });
  it("the reshape textarea is described by its counter when fine", () => {
    const out = editor(web({ transform: "{ 'a': 1 }" }));
    const area = tagWith(out, 'aria-label="Reshape expression"');
    expect(area).not.toContain("aria-invalid");
    const id = attr(area, "aria-describedby");
    expect(out).toMatch(new RegExp(`<div id="${id}"[^>]*>(?:(?!</div>).)*10 / 4000 characters`));
  });
  it("name and URL already point at their error alert", () => {
    const out = editor(web({ name: "1bad", url: "http://x.com" }));
    for (const [field, help] of [["src-name", "src-name-help"], ["src-url", "src-url-help"]] as const) {
      const input = tagWith(out, `id="${field}"`);
      expect(input).toContain('aria-invalid="true"');
      expect(attr(input, "aria-describedby")).toBe(help);
      expect(out).toMatch(new RegExp(`<div id="${help}"[^>]*role="alert"`));
    }
  });
});

describe("L2 no duplicated announcements", () => {
  const edit = () => {
    const d: WidgetDefinition = { ...{ id: "wd_1", ...blankDefinition() }, dataSources: [{ id: "weather", http: { url: "https://api.example.com/w" } }] };
    return html(createElement(SourceModal, { mode: { type: "edit", index: 0 }, def: d, sources: [], secrets: [], onChange: () => {}, onClose: () => {} }));
  };
  it("“Nothing has changed yet.” is plain text, not a live region", () => {
    const out = edit();
    expect(out).toContain("Nothing has changed yet.");
    expect(tagWith(out, 'id="foot-note"')).not.toMatch(/role=|aria-live/);
  });
  it("a field error is the only alert for it", () => {
    const out = editor(web({ url: "http://x.com" }));
    expect(out.match(/role="alert"[^>]*>[^<]*http:\/\/ aren/g)).toHaveLength(1);
  });
});

describe("L4 response panel and header problems", () => {
  it("the response panel is a region labelled by its heading", () => {
    const out = editor(web());
    const region = tagWith(out, 'role="region"');
    const labelled = attr(region, "aria-labelledby");
    expect(labelled).toBeTruthy();
    expect(out).toContain(`<h3 id="${labelled}">Response</h3>`);
    expect(out).not.toContain('aria-label="Response"');
  });
  it("a header problem opens the disclosure and the footer names which header", () => {
    const headers = [...rowsFromRecord({ Accept: "json" }), { rid: "bad", name: "", value: "v" }];
    const d = web({ headers });
    expect(checkDraft(d, none).blocker).toBe("Fix header 2: Give this header a name.");
    expect(editor(d)).toMatch(/<details class="disclosure" open="">(?:(?!<\/details>).)*Headers &amp; secrets/s);
  });
  it("names the parameter row for registered sources", () => {
    const reg = { ...newRegisteredDraft("ds_x", none), name: "b", params: [...rowsFromRecord({ a: "1" }), ...rowsFromRecord({ a: "2" })] };
    expect(checkDraft(reg, none).blocker).toBe("Fix parameter 2: Another parameter already has this name.");
  });
  it("Test request stays reachable (aria-disabled) so pressing it can lead to the problem", () => {
    const out = editor(web({ url: "" }));
    const test = /<button[^>]*>(?:(?!<\/button>).)*Test request/s.exec(out)![0];
    expect(test).toContain('aria-disabled="true"');
    expect(test).not.toMatch(/ disabled=""/);
  });
});

describe("L5 binding with spaces in the host", () => {
  it("explains bindings can't contain spaces in the site address", () => {
    expect(checkUrl("https://{{ user.region }}.example.com/x"))
      .toBe("Bindings in the site address can't contain spaces: write {{user.region}} without spaces");
  });
  it("keeps the plain message for other spaces and accepts a tight binding", () => {
    expect(checkUrl("https://exa mple.com")).toBe("The site name can’t contain spaces.");
    expect(checkUrl("https://{{user.region}}.example.com/x")).toBeNull();
  });
  it("spaces in a binding after the host are fine", () => {
    expect(checkUrl("https://api.example.com/{{ user.region }}")).toBeNull();
  });
});
