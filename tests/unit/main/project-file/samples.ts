import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zlibSync } from 'fflate';
import { crc32 } from 'node:zlib';
import type { ViewState } from '../../../../src/main/project-file/format';
import type { ProjectFileContent } from '../../../../src/main/project-file/write';
import type { AssetHash, Project } from '../../../../src/shared/model/types';

type Bytes = Uint8Array<ArrayBuffer>;

export const fixtures = join(import.meta.dirname, '../../../fixtures/projects/v1');

export const sha256 = (bytes: Uint8Array): AssetHash => createHash('sha256').update(bytes).digest('hex');

const chunk = (type: string, data: Uint8Array): Buffer => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const bytes = Buffer.alloc(body.length + 8);
  bytes.writeUInt32BE(data.length);
  body.copy(bytes, 4);
  bytes.writeUInt32BE(crc32(body), body.length + 4);
  return bytes;
};

/** A PNG of one grey; `declared` puts another size in its header. */
export const greyPng = (grey: number, declared = { width: 2, height: 2 }): Bytes => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(declared.width, 0);
  header.writeUInt32BE(declared.height, 4);
  header[8] = 8;
  const pixels = zlibSync(Uint8Array.of(0, grey, grey, 0, grey, grey), { level: 6 });
  return new Uint8Array(Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', new Uint8Array())]));
};

// A colour ramp of 12 by 8 pixels.
const jpg = new Uint8Array(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAIAAwDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAbEAABBAMAAAAAAAAAAAAAAAAAAQYioQMEMf/EABUBAQEAAAAAAAAAAAAAAAAAAAID/8QAGhEAAgIDAAAAAAAAAAAAAAAAAAMEMQUREv/aAAwDAQACEQMRAD8Al6bf5Cizib8EhQBB8pu7DipruLP/2Q==',
    'base64',
  ),
);
const webp = new Uint8Array(Buffer.from('UklGRiwAAABXRUJQVlA4TB8AAAAvC8ABALmM6H/sIqL/ASEBYYn/SyUDhmLwYgKQqiwBAA==', 'base64'));
// Only the signature of a font; nothing here draws with it.
const woff2 = new Uint8Array(Buffer.from('wOF2 no glyphs', 'latin1'));

export const thumbnail = greyPng(200);

export type Sample = { project: Project; files: Map<AssetHash, Bytes> };

/** A project of the JSON fixtures with real bytes behind its assets, whose hashes it then names. */
export const sample = (name: 'full' | 'minimal'): Sample => {
  let text = readFileSync(join(fixtures, `${name}.json`), 'utf8');
  const files = new Map<AssetHash, Bytes>();
  for (const [index, asset] of (JSON.parse(text) as Project).assets.entries()) {
    const bytes = asset.ext === 'png' ? greyPng(index) : asset.ext === 'jpg' ? jpg : asset.ext === 'webp' ? webp : woff2;
    files.set(sha256(bytes), bytes);
    text = text.replaceAll(asset.sha256, sha256(bytes));
  }
  return { project: JSON.parse(text) as Project, files };
};

export const viewOf = (project: Project): ViewState => ({
  sizeGroupId: project.sizeGroups[0]?.id ?? '',
  slideId: project.slides[0]?.id ?? '',
  selection: project.slides[0]?.layers.slice(0, 2).map((layer) => layer.id) ?? [],
  section: 'uploads',
  zoom: 0.75,
  scroll: { x: -120.5, y: 48 },
});

export const contentOf = ({ project, files }: Sample): ProjectFileContent => ({
  project,
  view: viewOf(project),
  thumbnail,
  appVersion: '0.1.0',
  assetBytes: (hash) => Promise.resolve(files.get(hash) ?? null),
});
