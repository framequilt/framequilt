import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../shared/locales/en.json';

declare module 'i18next' {
  // Module augmentation needs an interface.
  interface CustomTypeOptions {
    defaultNS: 'translation';
    keySeparator: false;
    resources: { translation: typeof en };
  }
}

// Catalog keys are flat and contain dots, so dots must not split them into nested lookups.
void i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: 'en',
  fallbackLng: 'en',
  keySeparator: false,
  interpolation: { escapeValue: false },
});
