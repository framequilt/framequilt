import { Ajv2020 } from 'ajv/dist/2020';
import schema from '../../shared/model/project.schema.json';

/** Knows the project's layer rules by their address, so a payload and a stored file can point at them; each is compiled on first use. */
export const ajv = new Ajv2020({ discriminator: true, strict: true }).addSchema(schema);
