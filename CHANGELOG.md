# Changelog

## Unreleased — PixelMend 2.0 (branch feat/pixelmend-2)

- New macOS-native interface: unified title-bar toolbar, tool rail, inspector, floating apply bar with a before/after divider, zoom HUD, shortcut sheet, light/dark tokens, Turkish and English.
- Viewport no longer re-renders React on pointer moves, zoom or pan; translucent strokes composite once (no beading).
- Warm launch reaches model readiness in ~0.4 s instead of ~25 s; idle CPU 2.7% → 0.5%; installed size ~1.4 GB → ~0.8 GB.
- Prompt translation runs in the engine on CTranslate2 (no PyTorch), identical output on the 60-prompt corpus.
- Mac helper (Swift): HEIC/HEIF import and export, Apple Vision background removal and one-click object selection.
- Adjust & Crop (rotate, flip, straighten, crop, light/colour, Auto), export to PNG/JPEG/HEIC/AVIF/WebP/TIFF, batch processing, drag-and-drop, Finder/Dock opening, crash recovery for the engine.
- FLUX best-quality removal is implemented but disabled until it passes the quality gate.

## 1.1.0-alpha.3

- Enable the existing Balanced generative profile on the measured M4 Mac mini at the owner’s explicit request after visual review.
- Retain the 28/36 edit quality result and measured memory requirements, live resource checks and original 768/1024 resolutions.
- Preserve Alpha2 installers in their existing directory.

## 1.1.0-alpha.2

- Keep verified generative packages installed when a loading check is deferred or cancelled.
- Show current and required generation memory in the idle panel and finish failed preflight states.
- Use one “Modeli kontrol et” action with separate package integrity and loading results.
- Prepare verified ZIP64 development backups and versioned model download assets.
- Preserve alpha.1 and previous RC artifacts in separate release directories.

PixelMend uses Semantic Versioning. Release candidates use `1.0.0-rc.N`; model artifacts and release signing are published separately.

## 1.0.0-rc.4

- Open the editor before model verification completes; keep basic editing available while AI prepares in the background.
- Wait for model readiness in diagnostics and preserve partial reports on startup errors or cancellation.
- Show the packaged application version in About.

## 1.0.0-rc.2

- Native vector-stroke masks and paint exports avoid full-resolution renderer canvases.
- Export removes EXIF, GPS, XMP and embedded thumbnails while retaining normalized sRGB ICC and alpha semantics.
- Sidecar sessions are marked, ephemeral and TTL-cleaned; no user image recovery occurs after restart.

## 1.0.0-rc.1

- Local Apple Silicon Electron candidate with authenticated Python sidecar.
- OpenCV Telea/Navier-Stokes, LaMa object removal and Lanczos 2×/4× paths.
- Normalized image import, metadata-sanitized export, mask strokes, undo/redo and result preview.
- Test build only: no Developer ID signature, notarization, Real-ESRGAN or Stable Diffusion runtime.
