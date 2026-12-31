import {createContext, useContext, useLayoutEffect, useState, type ReactNode} from "react";
import {applyAppearance, themes, teamColors} from "./appearance";
import {defaultMarks, marksVersion, readStoredMarks} from "./notation";

const key = "dream-score.display.v1";
export const defaultPreferences = {theme:"classic", own:"red", opponent:"blue", marks:defaultMarks};
type Preferences = typeof defaultPreferences;

function load(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (!value) return defaultPreferences;
    const theme = themes.find(t => t.id === value.theme)?.id ?? "classic";
    const own = teamColors.find(c => c.id === value.own)?.id ?? "red";
    const opponent = teamColors.find(c => c.id === value.opponent && c.id !== own)?.id ?? (own === "blue" ? "red" : "blue");
    return {theme, own, opponent, marks:readStoredMarks(value.marks, value.marksVersion)};
  } catch {
    return defaultPreferences;
  }
}

const Context = createContext<{
  settings: Preferences;
  preview: (next: Preferences) => void;
  save: (next: Preferences) => boolean;
} | null>(null);

export function PreferencesProvider({children}: {children:ReactNode}) {
  const [settings, preview] = useState(load);
  const {theme, own, opponent} = settings;
  useLayoutEffect(() => applyAppearance(theme, own, opponent), [theme,own,opponent]);
  function save(next: Preferences) {
    try {
      localStorage.setItem(key, JSON.stringify({ ...next, marksVersion }));
      preview(next);
      return true;
    } catch {
      return false;
    }
  }
  return <Context.Provider value={{settings,preview,save}}>{children}</Context.Provider>;
}
export function usePreferences() {
  const value = useContext(Context);
  if (!value) throw Error("Missing PreferencesProvider");
  return value;
}
export function useMarks() { return usePreferences().settings.marks; }
