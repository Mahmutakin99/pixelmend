import {describe, expect, it} from 'vitest';
import {actualPixelsScale, clampPan, fittedSize, stageToImage, wheelFactor, zoomAt} from './camera';

describe('camera', () => {
  it('fits large images inside the stage and never enlarges small ones', () => {
    expect(fittedSize({width: 4000, height: 2000}, {width: 1096, height: 696})).toEqual({width: 1000, height: 500});
    expect(fittedSize({width: 100, height: 50}, {width: 1096, height: 696})).toEqual({width: 100, height: 50});
  });
  it('keeps the point under the cursor fixed while zooming', () => {
    const image = {width: 4000, height: 2000}, fitted = {width: 1000, height: 500};
    const before = {scale: 1, x: 0, y: 0}, cursor = {x: 200, y: -100};
    const after = zoomAt(before, 2.5, cursor);
    expect(stageToImage(cursor, after, image, fitted).x).toBeCloseTo(stageToImage(cursor, before, image, fitted).x);
    expect(stageToImage(cursor, after, image, fitted).y).toBeCloseTo(stageToImage(cursor, before, image, fitted).y);
  });
  it('maps 100% to one image pixel per CSS pixel and bounds panning', () => {
    expect(actualPixelsScale({width: 4000, height: 2000}, {width: 1000, height: 500})).toBe(4);
    const clamped = clampPan({scale: 1, x: 5000, y: -5000}, {width: 1000, height: 500}, {width: 1200, height: 800});
    expect(Math.abs(clamped.x)).toBeLessThan(1200);
    expect(Math.abs(clamped.y)).toBeLessThan(800);
  });
  it('turns pinch deltas into bounded multiplicative zoom', () => {
    expect(wheelFactor(-40, 1)).toBeGreaterThan(1);
    expect(wheelFactor(40, 1)).toBeLessThan(1);
    expect(wheelFactor(-1e6, 1)).toBeCloseTo(wheelFactor(-100, 1));
  });
});
