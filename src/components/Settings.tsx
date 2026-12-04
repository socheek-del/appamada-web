import { useEffect, useRef } from "react";
import { type Language, LANGUAGE_OPTIONS, type MessageKey } from "../i18n";
import { type ThemeChoice, usePreferences } from "../preferences";

const THEME_OPTIONS: { value: ThemeChoice; key: MessageKey }[] = [
  { value: "system", key: "themeSystem" },
  { value: "light", key: "themeLight" },
  { value: "dark", key: "themeDark" },
];

interface SettingsProps {
  open: boolean;
  onClose: () => void;
}

export function Settings({ open, onClose }: SettingsProps) {
  const { t, theme, setTheme, language, setLanguage } = usePreferences();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={dialogRef} className="settings" aria-labelledby="settings-title" onClose={onClose}>
      <div className="settings-head">
        <h2 id="settings-title">{t("settingsTitle")}</h2>
        <button className="btn" type="button" onClick={onClose}>
          {t("close")}
        </button>
      </div>

      <fieldset className="settings-group">
        <legend>{t("appearance")}</legend>
        <div className="segmented">
          {THEME_OPTIONS.map((option) => (
            <label key={option.value} className="segment" data-checked={theme === option.value || undefined}>
              <input
                type="radio"
                name="theme"
                value={option.value}
                checked={theme === option.value}
                onChange={() => setTheme(option.value)}
              />
              <span>{t(option.key)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="settings-group">
        <legend>{t("language")}</legend>
        <div className="language-list">
          {LANGUAGE_OPTIONS.map((option: { code: Language; name: string }) => (
            <label key={option.code} className="language-option" data-checked={language === option.code || undefined}>
              <input
                type="radio"
                name="language"
                value={option.code}
                checked={language === option.code}
                onChange={() => setLanguage(option.code)}
              />
              <span lang={option.code}>{option.name}</span>
              {language === option.code && <span className="check" aria-hidden="true">✓</span>}
            </label>
          ))}
        </div>
      </fieldset>
    </dialog>
  );
}
