/** Pure camera math for the editor viewport. Scale 1 = image fitted to the stage. */
export type Camera = {scale: number; x: number; y: number};
export type Size = {width: number; height: number};

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 32;

export function clampScale(scale: number) {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
}

/** Size of the image when the camera scale is 1 (contained in the stage with a margin). */
export function fittedSize(image: Size, stage: Size, margin = 48): Size {
  const width = Math.max(1, stage.width - margin * 2), height = Math.max(1, stage.height - margin * 2);
  const ratio = Math.min(width / image.width, height / image.height, 1);
  return {width: image.width * ratio, height: image.height * ratio};
}

/** Keep at least a quarter of the image on screen while allowing free movement. */
export function clampPan(camera: Camera, fitted: Size, stage: Size): Camera {
  const halfW = (fitted.width * camera.scale + stage.width) / 2 - Math.min(stage.width, fitted.width * camera.scale) / 4;
  const halfH = (fitted.height * camera.scale + stage.height) / 2 - Math.min(stage.height, fitted.height * camera.scale) / 4;
  return {scale: camera.scale, x: Math.max(-halfW, Math.min(halfW, camera.x)), y: Math.max(-halfH, Math.min(halfH, camera.y))};
}

/** Zoom by a factor while keeping the stage point (relative to the stage centre) fixed. */
export function zoomAt(camera: Camera, factor: number, point: {x: number; y: number}): Camera {
  const scale = clampScale(camera.scale * factor);
  const applied = scale / camera.scale;
  return {scale, x: point.x - (point.x - camera.x) * applied, y: point.y - (point.y - camera.y) * applied};
}

/** Convert a wheel/pinch delta to a multiplicative zoom factor. */
export function wheelFactor(deltaY: number, sensitivity: number, deltaMode = 0) {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-100, Math.min(100, pixels)) * sensitivity * 0.0025);
}

/** Camera scale at which one image pixel equals one CSS pixel. */
export function actualPixelsScale(image: Size, fitted: Size) {
  return image.width / fitted.width;
}

/** Map a stage point (relative to the stage centre) to image pixel coordinates. */
export function stageToImage(point: {x: number; y: number}, camera: Camera, image: Size, fitted: Size) {
  const px = (point.x - camera.x) / camera.scale + fitted.width / 2;
  const py = (point.y - camera.y) / camera.scale + fitted.height / 2;
  return {x: px * image.width / fitted.width, y: py * image.height / fitted.height};
}
