export type Lang = 'ar' | 'en';
export const LANGS: Lang[] = ['ar', 'en'];

export function dirFor(lang: Lang): 'rtl' | 'ltr' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

export function pick(lang: Lang, ar: string, en: string): string {
  return lang === 'ar' ? ar : en;
}

export function nextLang(lang: Lang): Lang {
  return lang === 'ar' ? 'en' : 'ar';
}

export function isRtl(lang: Lang): boolean {
  return dirFor(lang) === 'rtl';
}
