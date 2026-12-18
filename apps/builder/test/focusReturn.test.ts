// Where focus goes when a dialog closes: the pure chooser and the index rule for "next row after a delete".
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { chooseReturnFocus, focusIndexAfterRemoval, needsSecondPass } from "../src/ui/focusReturn.ts";
import { ConfirmDialog, Modal } from "../src/ui/Modal.tsx";

const el = (name: string, over: { isConnected?: boolean; disabled?: boolean } = {}) => ({ name, isConnected: true, ...over });
const body = { name: "body", isConnected: true };

describe("chooseReturnFocus", () => {
  it("prefers the opener while it is still on the page", () => {
    const opener = el("opener");
    expect(chooseReturnFocus([opener, el("fallback")], body)).toBe(opener);
  });
  it("falls back when the opener is gone", () => {
    const fallback = el("fallback");
    expect(chooseReturnFocus([el("opener", { isConnected: false }), fallback], body)).toBe(fallback);
  });
  it("treats <body> (or nothing) as no opener", () => {
    const fallback = el("fallback");
    expect(chooseReturnFocus([body, null, fallback], body)).toBe(fallback);
    expect(chooseReturnFocus([undefined, fallback], body)).toBe(fallback);
  });
  it("skips disabled and detached fallbacks, in order, down to the container", () => {
    const region = el("region");
    const picked = chooseReturnFocus(
      [el("opener", { isConnected: false }), el("explicit", { disabled: true }), el("detached", { isConnected: false }), region, el("heading")],
      body,
    );
    expect(picked).toBe(region);
  });
  it("returns nothing when no candidate is usable", () => {
    expect(chooseReturnFocus([body, null, el("x", { isConnected: false })], body)).toBeUndefined();
  });
});

describe("needsSecondPass", () => {
  // The first restore can run mid-commit, before the caller's fallback (e.g. a re-mounted Add button) exists.
  const body = { isConnected: true };
  const region = { isConnected: true };
  const button = { isConnected: true };
  it("retries when focus was lost", () => {
    expect(needsSecondPass(body, body, [region])).toBe(true);
    expect(needsSecondPass(null, body, [region])).toBe(true);
    expect(needsSecondPass({ isConnected: false }, body, [region])).toBe(true);
  });
  it("retries when focus only reached a generic page fallback", () => {
    expect(needsSecondPass(region, body, [region])).toBe(true);
  });
  it("keeps focus on a specific target", () => {
    expect(needsSecondPass(button, body, [region])).toBe(false);
  });
});

describe("focusIndexAfterRemoval", () => {
  it("picks the next row, which slid into the removed row's place", () => expect(focusIndexAfterRemoval(1, 3)).toBe(1));
  it("picks the previous row when the last one was removed", () => expect(focusIndexAfterRemoval(2, 2)).toBe(1));
  it("is -1 when nothing is left", () => expect(focusIndexAfterRemoval(0, 0)).toBe(-1));
});

describe("dialogs accept a focus fallback", () => {
  it("renders with returnFocus given as a selector, a ref or a function", () => {
    for (const returnFocus of ["#x", { current: null }, () => null] as const) {
      expect(renderToString(createElement(Modal, { title: "T", onClose: () => {}, returnFocus }))).toContain("T");
      expect(renderToString(createElement(ConfirmDialog, { title: "C", message: "m", onConfirm: () => {}, onCancel: () => {}, returnFocus }))).toContain("C");
    }
  });
});
