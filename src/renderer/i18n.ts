import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { catalogOptions, numberFormatter } from '../shared/locales/catalogs';
import { textDirection } from './direction';

void i18n.use(initReactI18next).use(numberFormatter).init(catalogOptions);

export const applyLanguage = (language: string): void => {
  document.documentElement.lang = language;
  document.documentElement.dir = textDirection(language);
  void i18n.changeLanguage(language);
};
