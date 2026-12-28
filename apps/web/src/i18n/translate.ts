import type { LocaleCode } from '../lib/api';
import enMessages from './locales/en.json';
import zhCnMessages from './locales/zh-CN.json';

export interface LocaleOption {
  code: LocaleCode;
  displayName: string;
  primary: boolean;
}

export const SUPPORTED_LOCALES: LocaleOption[] = [
  { code: 'en', displayName: 'English', primary: true },
  { code: 'zh-CN', displayName: '简体中文', primary: false },
  { code: 'ja', displayName: '日本語', primary: false },
  { code: 'es', displayName: 'Español', primary: false },
  { code: 'ko', displayName: '한국어', primary: false },
];

export type Dictionary = Record<string, string>;
export type I18nParams = Record<string, string | number>;

export const LOCALE_BUNDLES: Partial<Record<LocaleCode, Dictionary>> = {
  en: enMessages,
  'zh-CN': zhCnMessages,
};

const inFlightLocaleLoads = new Map<LocaleCode, Promise<boolean>>();

const LAZY_LOCALE_LOADERS: Partial<Record<LocaleCode, () => Promise<{ default: Dictionary }>>> = {
  es: () => import('./locales/es.json'),
  ja: () => import('./locales/ja.json'),
  ko: () => import('./locales/ko.json'),
};

export async function ensureLocaleLoaded(locale: LocaleCode): Promise<boolean> {
  if (LOCALE_BUNDLES[locale]) return false;
  const loader = LAZY_LOCALE_LOADERS[locale];
  if (!loader) return false;
  const existing = inFlightLocaleLoads.get(locale);
  if (existing) return existing;
  const promise = loader()
    .then((mod) => {
      LOCALE_BUNDLES[locale] = mod.default;
      return true;
    })
    .catch(() => false)
    .finally(() => {
      inFlightLocaleLoads.delete(locale);
    });
  inFlightLocaleLoads.set(locale, promise);
  return promise;
}

export function interpolate(template: string, params?: I18nParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, token: string) =>
    Object.prototype.hasOwnProperty.call(params, token) ? String(params[token]) : match,
  );
}

export function normalizeSupportedLocale(raw?: string | null): LocaleCode | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const exact = SUPPORTED_LOCALES.find((l) => l.code === trimmed);
  if (exact) return exact.code;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('zh')) return 'zh-CN';
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('ko')) return 'ko';
  if (lower.startsWith('es')) return 'es';
  if (lower.startsWith('en')) return 'en';
  return null;
}

export function translate(
  locale: LocaleCode | string | null | undefined,
  key: string,
  params?: I18nParams,
): string {
  const normalized = normalizeSupportedLocale(locale ?? 'en') ?? 'en';
  const raw = LOCALE_BUNDLES[normalized]?.[key] ?? LOCALE_BUNDLES.en?.[key] ?? key;
  return interpolate(raw, params);
}
