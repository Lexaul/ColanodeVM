# Translations (i18n)

ColanodeVM uses lightweight JSON locale files under `packages/ui/src/i18n/`. Built-in locales currently include `en` (default) and `zh-TW`. Any missing key in a locale automatically falls back to `en.json`.

## 1. Download a Language Template

1. Open **Settings → Appearance → Language** in the web app.
2. Select the closest built-in language (for example, **English** or **繁體中文**).
3. Click **Download template** to export the active locale JSON file.

Alternatively, copy `packages/ui/src/i18n/en.json` directly from the repository.

## 2. Editing Rules

- Name the file using a standard BCP-47 locale code (for example, `ja.json`, `ko.json`, `de.json`, `fr.json`) and place it in `packages/ui/src/i18n/`.
- **Keep all JSON keys unchanged** — translate only the string values.
- **Keep `{{placeholder}}` names intact.** You may reposition them to match target-language grammar, but do not rename or remove them:
  ```json
  "lastSynced": "Last synced: {{time}}",
  "unsyncedCount": "Not uploaded ({{count}})"
  ```
- **Plain text only** — do not insert HTML tags or scripts (all strings are rendered as plain React text).
- Ensure valid UTF-8 JSON (no trailing commas; escape double quotes as `\"`).

## 3. Register a New Locale

Update `packages/ui/src/contexts/i18n.tsx` to register your new locale file:

```ts
import enMessages from '@colanode/ui/i18n/en.json';
import jaMessages from '@colanode/ui/i18n/ja.json';
import zhTwMessages from '@colanode/ui/i18n/zh-TW.json';

export type LocaleCode = 'en' | 'zh-TW' | 'ja';

export const LOCALE_OPTIONS: LocaleOption[] = [
  { code: 'en', label: 'English' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'ja', label: '日本語' },
];

const MESSAGES: Record<LocaleCode, Record<string, unknown>> = {
  en: enMessages,
  'zh-TW': zhTwMessages,
  ja: jaMessages,
};
```

## 4. Verify Locally

Run the web test suite to verify the build and locale imports:

```bash
npm test -w @colanode/web -- --run
```

If deploying with Docker from source, rebuild the `web` container:

```bash
cd hosting/docker
docker compose -f docker-compose.yaml -f docker-compose.build.yaml up -d --build web
```

Then switch to the new language under **Settings → Appearance → Language** to review the UI.
