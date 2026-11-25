"use client";

import { useState, type KeyboardEvent } from "react";
import { icons } from "../../components/icons";
import { useClientValue } from "../../components/use-client-value";
import { savePublicTheme } from "../../lib/theme";
import type { AppearanceMode } from "../../lib/types";

const themeChoices: [AppearanceMode, string, keyof typeof icons][] = [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["system", "Auto", "system"]];

export function ThemeToggle() {
  // The bootstrap script already painted the stored theme; the checked radio follows it until a choice is made here.
  const painted = useClientValue<AppearanceMode>(() => {
    const theme = document.documentElement.dataset.theme;
    return theme === "light" || theme === "dark" || theme === "system" ? theme : "system";
  }, "system");
  const [chosen, setChosen] = useState<AppearanceMode | null>(null);
  const mode = chosen ?? painted;

  const choose = (m: AppearanceMode) => {
    setChosen(m);
    savePublicTheme(m);
  };

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const current = themeChoices.findIndex(([m]) => m === mode);
    const next = (current + step + themeChoices.length) % themeChoices.length;
    choose(themeChoices[next][0]);
    (event.currentTarget.querySelectorAll('[role="radio"]')[next] as HTMLElement).focus();
  };

  return (
    <div role="radiogroup" aria-label="Appearance" className="public-theme" onKeyDown={move}>
      {themeChoices.map(([m, label, icon]) => (
        <button key={m} type="button" role="radio" aria-checked={m === mode} tabIndex={m === mode ? 0 : -1} onClick={() => choose(m)}>
          {icons[icon]}<span className="public-theme-label">{label}</span>
        </button>
      ))}
    </div>
  );
}
