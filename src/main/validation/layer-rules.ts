import { Ajv2020 } from 'ajv/dist/2020';
import schema from '../../shared/model/project.schema.json';

// The page and the menu format numbers and lists in the saved language, and Intl throws on a tag it does not take.
const isLanguageTag = (tag: string): boolean => {
  try {
    Intl.getCanonicalLocales(tag);
    return true;
  } catch {
    return false;
  }
};

/** Knows the project's layer rules by their address, so a payload and a stored file can point at them; each is compiled on first use. */
export const ajv = new Ajv2020({ discriminator: true, strict: true, formats: { 'language-tag': isLanguageTag } }).addSchema(schema);
