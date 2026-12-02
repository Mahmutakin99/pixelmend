import {expect, it} from 'vitest';
import {IDENTITY, aspectCrop, inscribed, isIdentity, uncroppedSize} from './develop';

it('matches the engine inscribed-rectangle maths and swaps sides on quarter turns', () => {
  expect(inscribed(400, 300, 0)).toEqual({width: 400, height: 300});
  const tilted = inscribed(400, 300, 8);
  expect(tilted.width).toBeLessThan(400);
  expect(uncroppedSize({width: 400, height: 300}, {...IDENTITY, rotate: 90})).toEqual({width: 300, height: 400});
});

it('builds centred aspect crops and recognises untouched settings', () => {
  const square = aspectCrop({width: 400, height: 200}, 1)!;
  expect(square[2]).toBeCloseTo(.5);
  expect(square[0]).toBeCloseTo(.25);
  expect(isIdentity(IDENTITY)).toBe(true);
  expect(isIdentity({...IDENTITY, exposure: .1})).toBe(false);
});
