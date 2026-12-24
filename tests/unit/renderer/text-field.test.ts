import { describe, expect, it } from 'vitest';
import { ownsArrows, isTextField } from '../../../src/renderer/text-field';

describe('isTextField', () => {
  it.each([
    [{ tagName: 'INPUT', type: 'text' }, true],
    [{ tagName: 'INPUT', type: '' }, true],
    [{ tagName: 'INPUT' }, true],
    [{ tagName: 'INPUT', type: 'search' }, true],
    [{ tagName: 'INPUT', type: 'url' }, true],
    [{ tagName: 'INPUT', type: 'tel' }, true],
    [{ tagName: 'INPUT', type: 'email' }, true],
    [{ tagName: 'INPUT', type: 'password' }, true],
    [{ tagName: 'INPUT', type: 'number' }, true],
    [{ tagName: 'TEXTAREA' }, true],
    [{ tagName: 'DIV', isContentEditable: true }, true],
    [{ tagName: 'INPUT', type: 'range' }, false],
    [{ tagName: 'INPUT', type: 'checkbox' }, false],
    [{ tagName: 'INPUT', type: 'radio' }, false],
    [{ tagName: 'INPUT', type: 'button' }, false],
    [{ tagName: 'BUTTON', type: 'button' }, false],
    [{ tagName: 'SELECT' }, false],
    [{ tagName: 'DIV', isContentEditable: false }, false],
    [null, false],
  ])('%o counts as a text field: %s', (element, expected) => {
    expect(isTextField(element)).toBe(expected);
  });
});

describe('ownsArrows', () => {
  it.each([
    [{ tagName: 'INPUT', type: 'range' }, true],
    [{ tagName: 'INPUT', type: 'radio' }, true],
    [{ tagName: 'SELECT' }, true],
    [{ tagName: 'INPUT', type: 'checkbox' }, false],
    [{ tagName: 'BUTTON', type: 'button' }, false],
    [{ tagName: 'DIV' }, false],
    [null, false],
  ])('%o keeps the arrow keys: %s', (element, expected) => {
    expect(ownsArrows(element)).toBe(expected);
  });
});
