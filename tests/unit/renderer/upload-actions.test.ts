import { describe, expect, it } from 'vitest';
import { createEditorStore, type EditorStore } from '../../../src/renderer/state/store';
import { addFromFolder } from '../../../src/renderer/upload-actions';
import type { Asset, DeviceLayer } from '../../../src/shared/model/types';
import { deps, deviceLayer, projectWith } from './state/fixtures';

const picture = (letter: string): Asset => ({ sha256: letter.repeat(64), ext: 'png', kind: 'image', width: 10, height: 20, name: 'Home.png' });
const [first, second, third] = ['a', 'b', 'c'].map(picture) as [Asset, Asset, Asset];
const versions = [first.sha256];

const editor = (shown: Asset | null): EditorStore => {
  const project = projectWith([deviceLayer('phone', shown?.sha256 ?? null)]);
  return createEditorStore({ ...project, assets: [first] }, deps());
};
const screenshot = (store: EditorStore): string | null | undefined => (store.getState().project.slides[0]?.layers[0] as DeviceLayer).screenshotAsset;
const library = (store: EditorStore): string[] => store.getState().project.assets.map((asset) => asset.sha256.charAt(0));

describe('addFromFolder', () => {
  it('puts a changed picture in place of its earlier version as one undo step', () => {
    const store = editor(first);
    expect(addFromFolder(store, second, versions, 'g')).toBe('updated');
    expect([screenshot(store), library(store)]).toEqual([second.sha256, ['a', 'b']]);
    expect(store.undoLabel()).toBe('history.replaceAsset');
    store.undo();
    expect([screenshot(store), library(store), store.canUndo()]).toEqual([first.sha256, ['a'], false]);
  });

  it('only adds the picture when no earlier version is in use', () => {
    const store = editor(null);
    expect(addFromFolder(store, second, versions, 'g')).toBe('added');
    expect([screenshot(store), library(store)]).toEqual([null, ['a', 'b']]);
  });

  it('replaces the version that an undo brought back', () => {
    const store = editor(first);
    addFromFolder(store, second, versions, 'g');
    store.undo();
    expect(addFromFolder(store, third, [first.sha256, second.sha256], 'h')).toBe('updated');
    expect(screenshot(store)).toBe(third.sha256);
  });

  it('replaces the newest of two earlier versions that are both in use, and leaves the other', () => {
    const store = createEditorStore({ ...projectWith([deviceLayer('one', first.sha256), deviceLayer('two', second.sha256)]), assets: [first, second] }, deps());
    expect(addFromFolder(store, third, [first.sha256, second.sha256], 'g')).toBe('updated');
    expect(store.getState().project.slides[0]?.layers.map((layer) => (layer as DeviceLayer).screenshotAsset)).toEqual([first.sha256, third.sha256]);
  });

  it('shows an earlier version again when the file goes back to it', () => {
    const store = editor(first);
    addFromFolder(store, second, versions, 'g');
    expect(addFromFolder(store, first, [first.sha256, second.sha256], 'h')).toBe('updated');
    expect([screenshot(store), library(store)]).toEqual([first.sha256, ['a', 'b']]);
  });

  it('changes nothing for a picture the project has', () => {
    const store = editor(first);
    expect(addFromFolder(store, first, versions, 'g')).toBe('known');
    expect(store.canUndo()).toBe(false);
  });

  it('adds the files that come together as one undo step', () => {
    const store = editor(null);
    for (const asset of [second, third]) addFromFolder(store, asset, [], 'g');
    expect([library(store), store.undoLabel()]).toEqual([['a', 'b', 'c'], 'history.addFromFolder']);
    store.undo();
    expect([library(store), store.canUndo()]).toEqual([['a'], false]);
  });
});
