import { createInstance } from 'i18next';
import { catalogOptions, numberFormatter } from '../shared/locales/catalogs';

const i18n = createInstance();
void i18n.use(numberFormatter).init(catalogOptions);

export const { t } = i18n;

export const shownLanguage = (): string => i18n.language;

export const setLanguage = async (language: string): Promise<void> => {
  await i18n.changeLanguage(language);
};
