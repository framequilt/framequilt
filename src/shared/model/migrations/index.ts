export type RawProject = Record<string, unknown>;

/** Turns a project of version N into version N + 1; migrateProject sets the new version number. */
export type MigrationStep = (project: RawProject) => RawProject;

export type MigrationError =
  | { code: 'invalid-version' }
  | { code: 'newer-version'; fileVersion: number; appVersion: number }
  | { code: 'step-failed'; fromVersion: number; message: string };

export type MigrationResult = { ok: true; value: RawProject } | { ok: false; error: MigrationError };

// steps[i] migrates version i + 1 to i + 2.
export const migrationSteps: readonly MigrationStep[] = [];

export const currentSchemaVersion = migrationSteps.length + 1;

const isRawProject = (raw: unknown): raw is RawProject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

export const migrateProject = (raw: unknown, steps: readonly MigrationStep[] = migrationSteps): MigrationResult => {
  const appVersion = steps.length + 1;
  const fileVersion = isRawProject(raw) ? raw.schemaVersion : undefined;
  if (!isRawProject(raw) || typeof fileVersion !== 'number' || !Number.isInteger(fileVersion) || fileVersion < 1) {
    return { ok: false, error: { code: 'invalid-version' } };
  }
  if (fileVersion > appVersion) return { ok: false, error: { code: 'newer-version', fileVersion, appVersion } };
  if (fileVersion === appVersion) return { ok: true, value: raw };
  // Steps get a copy so a step that throws halfway cannot leave the caller's object half migrated.
  let project = structuredClone(raw);
  for (let version = fileVersion; version < appVersion; version++) {
    const step = steps[version - 1];
    if (!step) break;
    try {
      project = { ...step(project), schemaVersion: version + 1 };
    } catch (error) {
      return { ok: false, error: { code: 'step-failed', fromVersion: version, message: error instanceof Error ? error.message : String(error) } };
    }
  }
  return { ok: true, value: project };
};
