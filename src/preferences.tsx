import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { deviceLanguage, interpolate, Language, MESSAGES, type MessageKey } from "./i18n";

export type ThemeChoice = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const THEME_KEY = "appamada.theme";
const LANGUAGE_KEY = "appamada.language";
const DARK_QUERY = "(prefers-color-scheme: dark)";

interface Preferences {
  theme: ThemeChoice;
  resolvedTheme: ResolvedTheme;
  language: Language;
  setTheme: (theme: ThemeChoice) => void;
  setLanguage: (language: Language) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

const PreferencesContext = createContext<Preferences | null>(null);

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable in private modes; the choice then lasts for this session only.
  }
}

function readTheme(): ThemeChoice {
  const stored = readStored(THEME_KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
}

function readLanguage(): Language {
  const stored = readStored(LANGUAGE_KEY);
  if (stored === "en" || stored === "my") return stored;
  return deviceLanguage(navigator.languages ?? [navigator.language]);
}

function systemPrefersDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeChoice>(readTheme);
  const [language, setLanguageState] = useState<Language>(readLanguage);
  const [systemDark, setSystemDark] = useState(systemPrefersDark);

  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY);
    const onChange = () => setSystemDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const resolvedTheme: ResolvedTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme;

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setTheme = useCallback((next: ThemeChoice) => {
    writeStored(THEME_KEY, next);
    setThemeState(next);
  }, []);

  const setLanguage = useCallback((next: Language) => {
    writeStored(LANGUAGE_KEY, next);
    setLanguageState(next);
  }, []);

  const value = useMemo<Preferences>(() => {
    const messages = MESSAGES[language];
    return {
      theme,
      resolvedTheme,
      language,
      setTheme,
      setLanguage,
      t: (key, vars) => interpolate(messages[key], vars),
    };
  }, [theme, resolvedTheme, language, setTheme, setLanguage]);

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): Preferences {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error("usePreferences must be used inside PreferencesProvider");
  return value;
}
