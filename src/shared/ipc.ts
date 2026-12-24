export const IpcChannel = {
  appVersion: 'app:version',
} as const;

export type FramequiltApi = {
  getVersion: () => Promise<string>;
};
