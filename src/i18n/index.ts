import { createContext, useContext } from "react";
import type { Language } from "../types/ipc";
import { zh, type Messages } from "./zh";
import { en } from "./en";

export const dictionaries: Record<Language, Messages> = { zh, en };

export function formatTemplate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`,
  );
}

export interface I18nContextValue {
  lang: Language;
  messages: Messages;
  fmt: (template: string, params?: Record<string, string | number>) => string;
}

export const I18nContext = createContext<I18nContextValue>({
  lang: "zh",
  messages: zh,
  fmt: formatTemplate,
});

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
