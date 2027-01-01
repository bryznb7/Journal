import "./dom";
import assert from "node:assert/strict";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act, createElement, type ReactElement } from "react";
import type { Root } from "react-dom/client";
import { ShellContext, type NowmentContext } from "../components/app-shell";
import type { Vault } from "../lib/vault";

type Setup = { path: string; today: string; vault?: Vault; api(path: string, init?: RequestInit): Promise<unknown>; replace?(href: string): void };

export async function renderPage(root: Root, page: ReactElement, { path, today, vault, api, replace = () => {} }: Setup) {
  const router = { replace, push() {}, prefetch() {}, refresh() {}, back() {}, forward() {} } as unknown as AppRouterInstance;
  const shell = { userId: "1", api, setStatus() {}, today, vault } as unknown as NowmentContext;
  await act(async () => root.render(
    createElement(AppRouterContext.Provider, { value: router },
      createElement(PathnameContext.Provider, { value: path },
        createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
          createElement(ShellContext.Provider, { value: shell }, page))))
  ));
}

export function field(name: string): HTMLInputElement | HTMLTextAreaElement {
  const label = [...document.querySelectorAll("label")].find((item) => item.textContent === name);
  assert.ok(label, `a field named ${name}`);
  return document.getElementById(label.htmlFor) as HTMLInputElement | HTMLTextAreaElement;
}

export function button(name: string) {
  return [...document.querySelectorAll("button")].find((item) => item.textContent === name);
}

export async function setText(input: HTMLInputElement | HTMLTextAreaElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
