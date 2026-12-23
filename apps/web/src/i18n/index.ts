import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { zhCN } from './zh-CN.js';
import { en } from './en.js';

const STORAGE_KEY = 'llm-eval-hub-lang';
const initialLang =
  typeof window !== 'undefined' && window.localStorage.getItem(STORAGE_KEY) === 'en'
    ? 'en'
    : 'zh-CN';

void i18n.use(initReactI18next).init({
  resources: {
    'zh-CN': { translation: zhCN },
    en: { translation: en },
  },
  lng: initialLang,
  fallbackLng: 'zh-CN',
  interpolation: {
    escapeValue: false,
  },
});

export function setAppLanguage(lang: 'zh-CN' | 'en'): void {
  void i18n.changeLanguage(lang);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;
  }
}

export default i18n;
