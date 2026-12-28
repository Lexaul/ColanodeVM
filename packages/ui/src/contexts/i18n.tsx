import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';

import enMessages from '@colanode/ui/i18n/en.json';
import zhTwMessages from '@colanode/ui/i18n/zh-TW.json';

export type LocaleCode = 'en' | 'zh-TW';

export interface LocaleOption {
  code: LocaleCode;
  label: string;
}

export const LOCALE_OPTIONS: LocaleOption[] = [
  { code: 'en', label: 'English' },
  { code: 'zh-TW', label: '繁體中文' },
];

const MESSAGES: Record<LocaleCode, Record<string, unknown>> = {
  en: enMessages,
  'zh-TW': zhTwMessages,
};

const STORAGE_KEY = 'colanode.locale';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const getLocaleLabel = (locale: LocaleCode): string => {
  return LOCALE_OPTIONS.find((option) => option.code === locale)?.label ?? locale;
};

export const readStoredLocale = (): LocaleCode => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw && Object.prototype.hasOwnProperty.call(MESSAGES, raw)) {
      return raw as LocaleCode;
    }
  } catch {
    // ignore storage errors
  }
  return 'en';
};

const lookupMessage = (
  dict: Record<string, unknown>,
  key: string
): string | null => {
  const parts = key.split('.');
  let current: unknown = dict;

  for (const part of parts) {
    if (FORBIDDEN_KEYS.has(part)) {
      return null;
    }
    if (
      current === null ||
      typeof current !== 'object' ||
      !Object.prototype.hasOwnProperty.call(current, part)
    ) {
      return null;
    }
    current = (current as Record<string, unknown>)[part];
  }

  return typeof current === 'string' ? current : null;
};

const interpolate = (
  template: string,
  vars?: Record<string, string | number>
): string => {
  if (!vars) {
    return template;
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (
      FORBIDDEN_KEYS.has(name) ||
      !Object.prototype.hasOwnProperty.call(vars, name)
    ) {
      return '';
    }
    return String(vars[name]);
  });
};

export const downloadLocaleTemplate = (locale: LocaleCode = 'en') => {
  const safeLocale: LocaleCode = Object.prototype.hasOwnProperty.call(
    MESSAGES,
    locale
  )
    ? locale
    : 'en';
  const content = JSON.stringify(MESSAGES[safeLocale], null, 2);
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeLocale}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

interface I18nContextValue {
  locale: LocaleCode;
  setLocale: (locale: LocaleCode) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nProvidedContext = createContext<boolean>(false);

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => {},
  t: (key, vars) => {
    const raw = lookupMessage(MESSAGES.en, key) ?? key;
    return interpolate(raw, vars);
  },
});

export const I18nProvider = ({ children }: { children: ReactNode }) => {
  const hasParentProvider = useContext(I18nProvidedContext);
  if (hasParentProvider) {
    return <>{children}</>;
  }

  return <I18nProviderInner>{children}</I18nProviderInner>;
};

const I18nProviderInner = ({ children }: { children: ReactNode }) => {
  const [locale, setLocaleState] = useState<LocaleCode>(() =>
    readStoredLocale()
  );

  const setLocale = useCallback((next: LocaleCode) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const activeDict = Object.prototype.hasOwnProperty.call(MESSAGES, locale)
        ? MESSAGES[locale]
        : MESSAGES.en;
      const raw =
        lookupMessage(activeDict, key) ?? lookupMessage(MESSAGES.en, key) ?? key;
      return interpolate(raw, vars);
    },
    [locale]
  );

  const value = useMemo(
    () => ({
      locale,
      setLocale,
      t,
    }),
    [locale, setLocale, t]
  );

  return (
    <I18nProvidedContext.Provider value={true}>
      <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
    </I18nProvidedContext.Provider>
  );
};

export const useI18n = () => {
  return useContext(I18nContext);
};
