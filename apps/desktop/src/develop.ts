import type {DevelopSettings} from './bridge';

export const IDENTITY: Required<Omit<DevelopSettings, 'crop'>> & {crop: DevelopSettings['crop']} = {
  crop: null, rotate: 0, flip: false, straighten: 0, exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, temperature: 0, tint: 0,
};
export type Develop = typeof IDENTITY;

export const isIdentity = (value: Develop) => (Object.keys(IDENTITY) as Array<keyof Develop>).every(key => key === 'crop' ? !value.crop : value[key] === IDENTITY[key]);

/** Largest upright rectangle inside a width×height image rotated by degrees (mirrors engine/develop.py). */
export function inscribed(width: number, height: number, degrees: number) {
  const angle = Math.abs(degrees) * Math.PI / 180;
  if (!angle) return {width, height};
  const long = Math.max(width, height), short = Math.min(width, height), sin = Math.sin(angle), cos = Math.cos(angle);
  let w: number, h: number;
  if (short <= 2 * sin * cos * long || Math.abs(sin - cos) < 1e-10) {
    const x = short / 2;
    [w, h] = width >= height ? [x / sin, x / cos] : [x / cos, x / sin];
  } else {
    const cos2 = cos * cos - sin * sin;
    [w, h] = [(width * cos - height * sin) / cos2, (height * cos - width * sin) / cos2];
  }
  return {width: Math.max(1, Math.floor(w)), height: Math.max(1, Math.floor(h))};
}

/** Size after rotation and straightening, before cropping. */
export function uncroppedSize(photo: {width: number; height: number}, value: Develop) {
  const turned = value.rotate % 180 ? {width: photo.height, height: photo.width} : {width: photo.width, height: photo.height};
  return inscribed(turned.width, turned.height, value.straighten);
}

/** Crop rectangle (normalized) of a given aspect ratio, centred and as large as possible. */
export function aspectCrop(size: {width: number; height: number}, ratio: number | null): [number, number, number, number] | null {
  if (!ratio) return null;
  const current = size.width / size.height;
  const [w, h] = current > ratio ? [ratio / current, 1] : [1, current / ratio];
  return [(1 - w) / 2, (1 - h) / 2, w, h];
}
