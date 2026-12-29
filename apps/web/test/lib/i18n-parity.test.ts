import { describe, expect, it } from 'vitest';

import enMessages from '@colanode/ui/i18n/en.json';
import zhTwMessages from '@colanode/ui/i18n/zh-TW.json';

const collectLeafKeys = (
  obj: Record<string, unknown>,
  prefix = ''
): Map<string, string> => {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [childKey, childVal] of collectLeafKeys(
        value as Record<string, unknown>,
        fullKey
      )) {
        result.set(childKey, childVal);
      }
    } else {
      result.set(fullKey, typeof value === 'string' ? value : '');
    }
  }
  return result;
};

describe('i18n locale parity', () => {
  it('keeps identical non-empty leaf keys between en.json and zh-TW.json', () => {
    const enLeaves = collectLeafKeys(enMessages);
    const zhLeaves = collectLeafKeys(zhTwMessages);

    const enKeys = Array.from(enLeaves.keys()).sort();
    const zhKeys = Array.from(zhLeaves.keys()).sort();

    expect(zhKeys).toEqual(enKeys);

    for (const [key, value] of enLeaves) {
      expect(value.trim().length, `empty en key: ${key}`).toBeGreaterThan(0);
    }
    for (const [key, value] of zhLeaves) {
      expect(value.trim().length, `empty zh-TW key: ${key}`).toBeGreaterThan(0);
    }
  });
});
