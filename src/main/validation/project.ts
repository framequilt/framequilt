import { Ajv2020, type ErrorObject } from 'ajv/dist/2020';
import schema from '../../shared/model/project.schema.json';
import type { Project } from '../../shared/model/types';

export type ValidationError = { path: string; message: string };

export type ValidationResult = { ok: true; value: Project } | { ok: false; errors: ValidationError[] };

// allErrors stays off: with it, a hostile file would be walked to the end even after it breaks a size cap.
const validate = new Ajv2020({ discriminator: true, strict: true }).compile<Project>(schema);

// Points the path at the offending property, not only at the object that holds it.
const pathOf = ({ instancePath, params }: ErrorObject): string => {
  const property: unknown = params.missingProperty ?? params.additionalProperty ?? params.unevaluatedProperty ?? params.tag;
  return typeof property === 'string' ? `${instancePath}/${property}` : instancePath;
};

export const validateProject = (raw: unknown): ValidationResult => {
  if (validate(raw)) return { ok: true, value: raw };
  return { ok: false, errors: (validate.errors ?? []).map((error) => ({ path: pathOf(error), message: error.message ?? error.keyword })) };
};
