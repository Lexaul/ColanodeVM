import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { I18nProvider, useI18n } from '@colanode/ui/contexts/i18n';
import enMessages from '@colanode/ui/i18n/en.json';
import zhTwMessages from '@colanode/ui/i18n/zh-TW.json';

const collectKeysAndPlaceholders = (
  obj: Record<string, unknown>,
  prefix = ''
): Map<string, string[]> => {
  const result = new Map<string, string[]>();
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [subKey, subVal] of collectKeysAndPlaceholders(
        value as Record<string, unknown>,
        fullKey
      )) {
        result.set(subKey, subVal);
      }
    } else if (typeof value === 'string') {
      const placeholders = Array.from(
        value.matchAll(/\{\{(\w+)\}\}/g),
        (match) => match[1]!
      ).sort();
      result.set(fullKey, placeholders);
    }
  }
  return result;
};

const createMemoryStorage = (): Storage => {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
};

describe('i18n parity and neutral AI copy', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    window,
    'localStorage'
  );

  beforeEach(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
  });

  afterEach(() => {
    if (originalDescriptor) {
      Object.defineProperty(window, 'localStorage', originalDescriptor);
    } else {
      Reflect.deleteProperty(window, 'localStorage');
    }
  });

  it('keeps strict key and placeholder parity between en.json and zh-TW.json', () => {
    const enMap = collectKeysAndPlaceholders(enMessages);
    const zhMap = collectKeysAndPlaceholders(zhTwMessages);

    expect(Array.from(zhMap.keys()).sort()).toEqual(
      Array.from(enMap.keys()).sort()
    );

    for (const [key, enPlaceholders] of enMap.entries()) {
      expect(zhMap.get(key), `placeholder mismatch at ${key}`).toEqual(
        enPlaceholders
      );
    }
  });

  it('uses neutral provider-agnostic copy in ai.* strings', () => {
    const enAiText = JSON.stringify(enMessages.ai).toLowerCase();
    const zhAiText = JSON.stringify(zhTwMessages.ai);
    expect(enAiText).not.toContain('local ai');
    expect(zhAiText).not.toContain('本地 ai');
    expect(zhAiText).not.toContain('本地ai');
  });

  it('loads stored locale dynamically and falls back to en for unknown values', () => {
    window.localStorage.setItem('colanode.locale', 'zh-TW');
    const { result, unmount } = renderHook(() => useI18n(), {
      wrapper: I18nProvider,
    });
    expect(result.current.locale).toBe('zh-TW');
    expect(result.current.t('ai.title')).toBe('筆記 AI 助理');

    act(() => {
      result.current.setLocale('en');
    });
    expect(result.current.locale).toBe('en');
    unmount();

    window.localStorage.setItem('colanode.locale', 'xx-INVALID');
    const fallback = renderHook(() => useI18n(), {
      wrapper: I18nProvider,
    });
    expect(fallback.result.current.locale).toBe('en');
  });
});
