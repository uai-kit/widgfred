// Last review round: the small pure helpers (L3 settle/guard, L4 focus) and the pieces built on them.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { focusFirstInvalid } from "../src/editor/focusInvalid.ts";
import { FootNote } from "../src/ui/Common.tsx";
import { createCloseGuard, createSettler, runGuarded } from "../src/ui/settle.ts";
import { TemplateCard } from "../src/pages/WidgetsPage.tsx";

const html = (el: Parameters<typeof renderToString>[0]) => renderToString(el).replace(/<!-- -->/g, "");

describe("L3 createSettler (useConfirm)", () => {
  it("settles the pending promise with the answer, once", async () => {
    const s = createSettler();
    const p = new Promise<boolean>((r) => s.replace(r));
    s.settle(true);
    s.settle(false);
    expect(await p).toBe(true);
  });
  it("a new ask settles the earlier one with false", async () => {
    const s = createSettler();
    const first = new Promise<boolean>((r) => s.replace(r));
    const second = new Promise<boolean>((r) => s.replace(r));
    expect(await first).toBe(false);
    s.settle(true);
    expect(await second).toBe(true);
  });
  it("unmount (settle(false)) resolves what is pending and does nothing when idle", async () => {
    const s = createSettler();
    expect(() => s.settle(false)).not.toThrow();
    const p = new Promise<boolean>((r) => s.replace(r));
    s.settle(false);
    expect(await p).toBe(false);
  });
});

describe("L3 close guard and runGuarded (late results)", () => {
  const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
  };
  it("navigates when the modal is still open", async () => {
    const g = createCloseGuard();
    const d = deferred<string>();
    const on = { done: vi.fn(), late: vi.fn(), fail: vi.fn() };
    const run = runGuarded(g, () => d.promise, on);
    d.resolve("wd_1");
    await run;
    expect(on.done).toHaveBeenCalledWith("wd_1");
    expect(on.late).not.toHaveBeenCalled();
  });
  it("ignores the result once closed: no navigation, only the late handler", async () => {
    const g = createCloseGuard();
    const d = deferred<string>();
    const on = { done: vi.fn(), late: vi.fn(), fail: vi.fn() };
    const run = runGuarded(g, () => d.promise, on);
    g.close();
    d.resolve("wd_1");
    await run;
    expect(on.done).not.toHaveBeenCalled();
    expect(on.late).toHaveBeenCalledWith("wd_1");
  });
  it("reports a failure with whether the modal was closed", async () => {
    const g = createCloseGuard();
    const d = deferred<string>();
    const on = { done: vi.fn(), late: vi.fn(), fail: vi.fn() };
    const run = runGuarded(g, () => d.promise, on);
    d.reject(new Error("boom"));
    await run;
    expect(on.fail).toHaveBeenCalledWith(expect.any(Error), false);
  });
  it("can be reopened (StrictMode runs effects twice)", () => {
    const g = createCloseGuard();
    g.close();
    g.open();
    expect(g.isClosed()).toBe(false);
  });
});

describe("L3 template card while creating", () => {
  const card = (props: { busy?: boolean; disabled?: boolean }) => html(createElement(TemplateCard, {
    title: "Weather", description: "Shows it.", preview: createElement("i"), onPick: () => {}, ...props,
  }));
  it("is a plain enabled button when idle", () => {
    const out = card({});
    expect(out).not.toContain("disabled");
    expect(out).not.toContain("aria-busy");
    expect(out).not.toContain("Creating");
  });
  it("other cards are disabled while one is being created", () => {
    expect(card({ disabled: true })).toContain('disabled=""');
  });
  it("the chosen card shows progress", () => {
    const out = card({ busy: true, disabled: true });
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain("Creating…");
    expect(out).toContain("is-creating");
  });
});

describe("L2 FootNote", () => {
  it("is plain text referenced by the button, never a live region", () => {
    const out = html(createElement(FootNote, { id: "foot-note", children: "Enter the web address." }));
    expect(out).toBe('<span id="foot-note" class="foot-note">Enter the web address.</span>');
  });
});

describe("L4 focusFirstInvalid", () => {
  const fake = (found: { focus: () => void } | null) => ({ querySelector: vi.fn(() => found) });
  it("focuses the first invalid field and says so", () => {
    const el = { focus: vi.fn() };
    const root = fake(el);
    expect(focusFirstInvalid(root)).toBe(true);
    expect(root.querySelector).toHaveBeenCalledWith('[aria-invalid="true"]');
    expect(el.focus).toHaveBeenCalled();
  });
  it("does nothing when nothing is invalid", () => {
    expect(focusFirstInvalid(fake(null))).toBe(false);
    expect(focusFirstInvalid(null)).toBe(false);
  });
});
