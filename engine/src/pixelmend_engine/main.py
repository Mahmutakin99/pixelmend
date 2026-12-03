"""Expose the loopback-only PixelMend sidecar HTTP boundary."""

from io import BytesIO
import shutil
from pathlib import Path
import tempfile
import re
from contextlib import asynccontextmanager
from starlette.concurrency import run_in_threadpool

from fastapi import Depends, FastAPI, File, HTTPException, Response, UploadFile, status

from .assets import AssetCapacityError, AssetInUseError, AssetNotFoundError, AssetStore
from .auth import require_session_token
from .capabilities import collect_capabilities, generative_capabilities
from .imageio import ImageIOError, ImageAsset
from .strokes import StrokeValidationError, render_paint
from .imageio import MAX_SOURCE_BYTES
from .jobs import JobQueue
from .job_api import job_router
from .model_api import model_router
from .model_manager import ModelManager
from .generative_packages import PackageManager, CombinedModelManager
from .compute import ComputeCoordinator
from .generative_process import RuntimeOwner
from .generative_service import GenerativeService, IMAGE_PACKAGE
from .generative_api import generative_router
from .paths import get_models_dir, get_generative_models_dir, get_generative_runtime, get_coreml_cache_dir, cleanup_stale_sessions, create_session_dir
from .policy import POLICY


def create_app(*, session_token: str, diagnostics: bool = False) -> FastAPI:
    """Create a production sidecar app with its private session asset store."""
    assets = AssetStore()
    coordinator = ComputeCoordinator()
    runtime = RuntimeOwner(get_generative_runtime())
    from .translator import PromptTranslator
    translator = PromptTranslator(Path(tempfile.gettempdir()) / 'PixelMend' / 'translation')

    def probe_package(definition, model_dir, cancel):
        # Translation needs no Metal runtime: probe it in-process on any platform.
        if definition.runtime == 'ctranslate2':
            return translator.probe(model_dir, definition.manifest.revision)
        return runtime.probe(definition, model_dir, cancel)
    packages = PackageManager(get_generative_models_dir(), prober=probe_package, coordinator=coordinator)
    manager = CombinedModelManager(ModelManager(get_models_dir(), prober=_probe_model, coordinator=coordinator), packages)
    session_dir = None
    generative = GenerativeService(assets, packages, runtime, session_parent=lambda: session_dir, translator=translator)
    queue = JobQueue(assets, model_manager=manager, coordinator=coordinator, generative_service=generative)
    packages.before_probe = queue.adapter_cache.close

    @asynccontextmanager
    async def lifespan(app):
        nonlocal session_dir
        try:
            cleanup_stale_sessions()
            session_dir = create_session_dir()
            from . import imageio as imageio_module
            from .native_helper import NativeHelper, helper_path
            native = NativeHelper(helper_path(), session_dir / 'native')
            app.state.native = native
            if native.available:
                imageio_module.HEIF_DECODER = native.decode
                imageio_module.HEIF_ENCODER = native.encode_heic
            await manager.start()
            async with queue:
                yield
        finally:
            if getattr(app.state, 'native', None) is not None:
                app.state.native.close()
            await run_in_threadpool(runtime.close)
            generative.close()
            await manager.close()
            assets.close()
            if session_dir is not None:
                import shutil
                shutil.rmtree(session_dir, ignore_errors=True)

    app = FastAPI(title="PixelMend Engine", docs_url=None, redoc_url=None,
                  openapi_url=None, lifespan=lifespan)
    token_dependency = require_session_token(session_token)
    app.include_router(job_router(queue, assets, token_dependency))
    app.include_router(model_router(manager, token_dependency))
    app.include_router(generative_router(queue, generative, token_dependency))
    if diagnostics:
        from .diagnostics import diagnostic_router
        app.include_router(diagnostic_router(queue, assets, token_dependency))

    @app.middleware('http')
    async def validate_request_boundary(request, call_next):
        """Reject browser origins and DNS rebinding before parsing any payload."""
        host = request.headers.get('host', '')
        if 'origin' in request.headers or not re.fullmatch(
            r'(127\.0\.0\.1|localhost)(:[0-9]{1,5})?', host
        ):
            return Response(status_code=403)
        return await call_next(request)

    @app.get("/health")
    def health(_: None = Depends(token_dependency)) -> dict[str, str]:
        """Confirm the authenticated sidecar is ready to accept requests."""
        return {"status": "ok"}

    @app.post('/shutdown')
    async def shutdown(_: None = Depends(token_dependency)):
        callback = getattr(app.state, 'request_shutdown', None)
        if callback is None:
            raise HTTPException(503, 'Server shutdown hook unavailable')
        callback()
        return {'status': 'stopping'}

    @app.get("/capabilities")
    def capabilities(_: None = Depends(token_dependency)) -> dict[str, object]:
        """Expose observed device facts without deriving unsupported budgets."""
        report = collect_capabilities().as_dict()
        report['policy'] = POLICY.as_dict()
        try:
            # The folder is created on first install; measure the volume it will live on.
            target = get_models_dir()
            while not target.exists() and target.parent != target:
                target = target.parent
            report['models_disk_free_bytes'] = shutil.disk_usage(target).free
        except OSError:
            report['models_disk_free_bytes'] = None
        report['generative'] = generative_capabilities(report['host_ram_total_bytes'], get_generative_runtime() is not None)
        native = getattr(app.state, 'native', None)
        available = bool(native and native.available)
        report['native'] = {'subjects': available, 'heic': available}
        host = generative.host_provider()
        report['generative']['accepted_profiles'] = [p['profile'] for p in packages.catalog[IMAGE_PACKAGE].accepted_profiles
            if p['hardware_class'] == host['hardware_class']]
        return report

    @app.post("/assets", status_code=status.HTTP_201_CREATED)
    async def import_asset(
        image: UploadFile = File(...),
        _: None = Depends(token_dependency),
    ) -> dict[str, object]:
        """Normalize an uploaded image once without retaining its client filename."""
        try:
            raw = await image.read(MAX_SOURCE_BYTES + 1)
            if len(raw) > MAX_SOURCE_BYTES:
                raise HTTPException(413, 'image too large')
            imported = await run_in_threadpool(assets.import_image, BytesIO(raw))
        except ImageIOError as error:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(error)) from error
        except AssetCapacityError:
            raise HTTPException(507, 'asset capacity exceeded')
        finally:
            await image.close()
        return {
            "asset_id": imported.asset_id,
            "width": imported.width,
            "height": imported.height,
            "warnings": list(imported.warnings),
        }

    @app.get("/assets/{asset_id}/preview")
    def get_asset_preview(
        asset_id: str,
        _: None = Depends(token_dependency),
    ) -> Response:
        """Return only a normalized PNG preview for an existing opaque asset id."""
        try:
            preview = assets.preview_bytes(asset_id)
        except AssetNotFoundError as error:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="asset not found") from error
        return Response(content=preview, media_type="image/png")

    @app.get('/assets/{asset_id}/export')
    def export_asset(asset_id: str, format: str = 'PNG', quality: int | None = None,
                     _: None = Depends(token_dependency)) -> Response:
        """Stream full normalized pixels for native save without a renderer canvas."""
        from .imageio import EXPORT_FORMATS, UnsupportedImageFormatError, encode_export
        if format not in EXPORT_FORMATS or (quality is not None and not 1 <= quality <= 100):
            raise HTTPException(422, 'unsupported format')
        try:
            return Response(encode_export(assets.get_image(asset_id), format, quality), media_type=f'image/{format.lower()}')
        except UnsupportedImageFormatError as error:
            raise HTTPException(422, 'unsupported_format') from error
        except AssetNotFoundError as error:
            raise HTTPException(404, 'asset not found') from error

    @app.post('/assets/{asset_id}/rendered', status_code=status.HTTP_201_CREATED)
    async def render_asset(asset_id: str, payload: dict, _: None = Depends(token_dependency)) -> dict[str, object]:
        """Create an opaque session asset by rendering paint vectors at native resolution."""
        try:
            source = assets.get_image(asset_id)
            strokes = payload.get('paint_strokes')
            if not isinstance(strokes, list):
                raise StrokeValidationError('paint_strokes must be a list')
            rgb = await run_in_threadpool(render_paint, source.rgb, strokes)
            # A rendered result is an opaque edit layer baked into normalized source pixels.
            imported = await run_in_threadpool(assets.adopt_image, ImageAsset(
                rgb=rgb, alpha=source.alpha, metadata=source.metadata, warnings=source.warnings))
        except AssetNotFoundError as error:
            raise HTTPException(404, 'asset not found') from error
        except AssetCapacityError:
            raise HTTPException(507, 'Düzenleme belleği dolu. Kullanılmayan görselleri kapatın.')
        except StrokeValidationError as error:
            raise HTTPException(422, str(error)) from error
        return {'asset_id': imported.asset_id, 'width': imported.width, 'height': imported.height,
                'warnings': list(imported.warnings)}

    @app.post('/assets/{asset_id}/background', status_code=status.HTTP_201_CREATED)
    async def remove_background(asset_id: str, _: None = Depends(token_dependency)) -> dict[str, object]:
        """Keep every salient subject and make the background transparent (Mac: Apple Vision)."""
        native = getattr(app.state, 'native', None)
        if native is None or not native.available:
            raise HTTPException(501, {'code': 'native_unavailable', 'message': 'Background removal needs the platform helper.'})
        from .imageio import encode_preview_rgb_png
        from .native_helper import NativeHelperError
        import numpy as np
        from PIL import Image
        try:
            source = assets.get_image(asset_id)
            png = await run_in_threadpool(encode_preview_rgb_png, source)
            matte = await run_in_threadpool(native.subject_matte, png)
        except AssetNotFoundError as error:
            raise HTTPException(404, 'asset not found') from error
        except NativeHelperError as error:
            raise HTTPException(502, {'code': 'native_failed', 'message': str(error)}) from error
        if matte is None:
            raise HTTPException(422, {'code': 'no_subject', 'message': 'No subject was found.'})
        alpha = np.asarray(Image.open(BytesIO(matte)).convert('L'))
        if alpha.shape != source.rgb.shape[:2]:
            alpha = np.asarray(Image.fromarray(alpha).resize((source.width, source.height), Image.Resampling.LANCZOS))
        if source.alpha is not None:
            alpha = np.minimum(alpha, source.alpha)
        try:
            imported = await run_in_threadpool(assets.adopt_image, ImageAsset(
                rgb=source.rgb, alpha=np.ascontiguousarray(alpha, dtype=np.uint8), metadata=source.metadata, warnings=source.warnings))
        except AssetCapacityError:
            raise HTTPException(507, 'asset capacity')
        return {'asset_id': imported.asset_id, 'width': imported.width, 'height': imported.height, 'warnings': list(imported.warnings)}

    instance_cache: dict[str, bytes] = {}

    @app.post('/assets/{asset_id}/subject-at')
    async def subject_at(asset_id: str, payload: dict, _: None = Depends(token_dependency)) -> dict[str, object]:
        """Selection strokes for the salient object under a click (Mac: Apple Vision instances)."""
        native = getattr(app.state, 'native', None)
        if native is None or not native.available:
            raise HTTPException(501, {'code': 'native_unavailable', 'message': 'Click selection needs the platform helper.'})
        from .imageio import encode_preview_rgb_png
        from .native_helper import NativeHelperError
        from .subject_select import instance_at, mask_to_strokes
        x, y = payload.get('x'), payload.get('y')
        try:
            source = assets.get_image(asset_id)
        except AssetNotFoundError as error:
            raise HTTPException(404, 'asset not found') from error
        if not all(isinstance(v, (int, float)) for v in (x, y)) or not (0 <= x < source.width and 0 <= y < source.height):
            raise HTTPException(422, 'point outside image')
        labels = instance_cache.get(asset_id)
        if labels is None:
            try:
                png = await run_in_threadpool(encode_preview_rgb_png, source)
                count, labels = await run_in_threadpool(native.subject_instances, png)
            except NativeHelperError as error:
                raise HTTPException(502, {'code': 'native_failed', 'message': str(error)}) from error
            labels = labels or b''
            if len(instance_cache) >= 8:
                instance_cache.pop(next(iter(instance_cache)))
            instance_cache[asset_id] = labels
        mask = await run_in_threadpool(instance_at, labels, source.width, source.height, x, y) if labels else None
        if mask is None:
            raise HTTPException(422, {'code': 'no_subject', 'message': 'No object under the click.'})
        return {'strokes': await run_in_threadpool(mask_to_strokes, mask)}

    develop_cache: dict[str, tuple] = {}

    def _develop_source(asset_id):
        """A ≤1600 px copy per asset keeps live adjustment previews well under 50 ms."""
        cached = develop_cache.get(asset_id)
        if cached is None:
            import numpy as np
            from PIL import Image
            source = assets.get_image(asset_id)
            scale = min(1, 1600 / max(source.width, source.height))
            size = (max(1, round(source.width * scale)), max(1, round(source.height * scale)))
            rgb = np.asarray(Image.fromarray(source.rgb).resize(size, Image.Resampling.LANCZOS)) if scale < 1 else source.rgb
            alpha = None if source.alpha is None else (np.asarray(Image.fromarray(source.alpha).resize(size, Image.Resampling.LANCZOS)) if scale < 1 else source.alpha)
            if len(develop_cache) >= 4:
                develop_cache.pop(next(iter(develop_cache)))
            cached = develop_cache[asset_id] = (rgb, alpha)
        return cached

    @app.post('/assets/{asset_id}/develop-preview')
    async def develop_preview(asset_id: str, payload: dict, _: None = Depends(token_dependency)) -> Response:
        from .develop import Develop, DevelopError, develop
        from PIL import Image
        try:
            settings = Develop.parse(payload)
            rgb, alpha = await run_in_threadpool(_develop_source, asset_id)
            out, out_alpha = await run_in_threadpool(develop, rgb, alpha, settings)
        except AssetNotFoundError as error:
            raise HTTPException(404, 'asset not found') from error
        except DevelopError as error:
            raise HTTPException(422, str(error)) from error
        image = Image.fromarray(out)
        encoded = BytesIO()
        if out_alpha is not None:
            image.putalpha(Image.fromarray(out_alpha))
            image.save(encoded, format='PNG', compress_level=1)
            return Response(encoded.getvalue(), media_type='image/png')
        image.save(encoded, format='JPEG', quality=90)
        return Response(encoded.getvalue(), media_type='image/jpeg')

    @app.post('/assets/{asset_id}/develop', status_code=status.HTTP_201_CREATED)
    async def develop_asset(asset_id: str, payload: dict, _: None = Depends(token_dependency)) -> dict[str, object]:
        from .develop import Develop, DevelopError, develop
        try:
            settings = Develop.parse(payload)
            source = assets.get_image(asset_id)
            rgb, alpha = await run_in_threadpool(develop, source.rgb, source.alpha, settings)
            imported = await run_in_threadpool(assets.adopt_image, ImageAsset(rgb=rgb, alpha=alpha, metadata=source.metadata, warnings=source.warnings))
        except AssetNotFoundError as error:
            raise HTTPException(404, 'asset not found') from error
        except DevelopError as error:
            raise HTTPException(422, str(error)) from error
        except AssetCapacityError:
            raise HTTPException(507, 'asset capacity')
        return {'asset_id': imported.asset_id, 'width': imported.width, 'height': imported.height, 'warnings': list(imported.warnings)}

    @app.get('/assets/{asset_id}/auto-develop')
    async def auto_develop(asset_id: str, _: None = Depends(token_dependency)) -> dict[str, object]:
        from .develop import auto_settings
        try:
            rgb, _alpha = await run_in_threadpool(_develop_source, asset_id)
        except AssetNotFoundError as error:
            raise HTTPException(404, 'asset not found') from error
        return await run_in_threadpool(auto_settings, rgb)

    @app.get('/assets/{asset_id}/region')
    async def asset_region(asset_id: str, x: int, y: int, w: int, h: int, width: int,
                           _: None = Depends(token_dependency)) -> Response:
        """True-resolution pixels of a visible region, resized only to the requested screen width."""
        from PIL import Image
        try:
            source = assets.get_image(asset_id)
        except AssetNotFoundError as error:
            raise HTTPException(404, 'asset not found') from error
        if (w < 1 or h < 1 or x < 0 or y < 0 or x + w > source.width or y + h > source.height
                or not 1 <= width <= 8192 or w * h > 64_000_000):
            raise HTTPException(422, 'invalid region')

        def render():
            region = Image.fromarray(source.rgb[y:y + h, x:x + w])
            if source.alpha is not None:
                region.putalpha(Image.fromarray(source.alpha[y:y + h, x:x + w]))
            if width < w:
                region = region.resize((width, max(1, round(h * width / w))), Image.Resampling.LANCZOS)
            encoded = BytesIO()
            if source.alpha is not None:
                region.save(encoded, format='PNG', compress_level=1)
            else:
                region.save(encoded, format='JPEG', quality=92, subsampling=0)
            return encoded.getvalue(), 'image/png' if source.alpha is not None else 'image/jpeg'
        data, media = await run_in_threadpool(render)
        return Response(data, media_type=media)

    @app.delete("/assets/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_asset(
        asset_id: str,
        _: None = Depends(token_dependency),
    ) -> Response:
        """Dispose one idle session asset without accepting filesystem paths."""
        try:
            assets.delete(asset_id)
        except AssetInUseError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="asset is in use") from error
        except AssetNotFoundError as error:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="asset not found") from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    return app


def _probe_model(manifest, path):
    """Run a real session before advertising a downloaded model as usable."""
    import time
    import numpy as np
    import onnxruntime as ort
    from .models.lama_onnx import LamaInpaint
    from .models.migan_onnx import MIGANInpaint
    from .models.realesrgan_onnx import RealESRGANUpscale

    from .execution_profile import provider_candidates, runtime_providers, select_fastest, provider_is_active
    candidates = provider_candidates(tuple(ort.get_available_providers()), get_coreml_cache_dir() / manifest.revision)
    timings = []
    execution = {}
    for candidate in candidates:
        provider = candidate[0] if isinstance(candidate, tuple) else candidate
        try:
            if manifest.model_id in {'realesrgan-x4plus', 'realesrgan-general-x4v3'}:
                adapter = RealESRGANUpscale(path, providers=runtime_providers(provider, get_coreml_cache_dir() / manifest.revision),
                                            static_tiles=manifest.model_id == 'realesrgan-general-x4v3')
                if not provider_is_active(adapter.session.get_providers(), provider):
                    raise ValueError('requested provider was not activated')
                probe_pixels = np.zeros((144, 144, 3), dtype=np.uint8)
                value = adapter.run(probe_pixels)
                if value.shape != (576, 576, 3):
                    raise ValueError('unexpected upscale output')
            elif manifest.model_id == 'lama':
                adapter = LamaInpaint(model_path=path, providers=runtime_providers(provider, get_coreml_cache_dir() / manifest.revision), verified=True)
                if not provider_is_active(adapter.session.get_providers(), provider):
                    raise ValueError('requested provider was not activated')
                value = adapter.run(np.zeros((16, 16, 3), dtype=np.uint8), np.pad(np.full((2, 2), 255, np.uint8), 7))
                if value.shape != (16, 16, 3):
                    raise ValueError('unexpected inpaint output')
            elif manifest.model_id == 'migan-512-places2':
                adapter = MIGANInpaint(model_path=path, providers=runtime_providers(provider, get_coreml_cache_dir() / manifest.revision))
                if not provider_is_active(adapter.session.get_providers(), provider):
                    raise ValueError('requested provider was not activated')
                probe_pixels = np.zeros((64, 64, 3), dtype=np.uint8)
                probe_mask = np.zeros((64, 64), dtype=np.uint8)
                probe_mask[24:40, 24:40] = 255
                value = adapter.run(probe_pixels, probe_mask)
                if value.shape != (64, 64, 3) or not np.array_equal(value[probe_mask == 0], probe_pixels[probe_mask == 0]):
                    raise ValueError('unexpected MI-GAN output')
            else:
                continue
            evidence = adapter.evidence.value
            if provider not in evidence.get('providers', {}):
                raise ValueError('requested provider did not execute profiled nodes')
            execution[provider] = evidence
            # Ignore compilation and graph capture cost when selecting a provider.
            # The durable Core ML cache makes the first run a poor steady-state signal.
            started = time.monotonic()
            if manifest.model_id in {'realesrgan-x4plus', 'realesrgan-general-x4v3'}:
                adapter.run(probe_pixels)
            elif manifest.model_id == 'migan-512-places2':
                adapter.run(probe_pixels, probe_mask)
            else:
                adapter.run(np.zeros((16, 16, 3), dtype=np.uint8), np.pad(np.full((2, 2), 255, np.uint8), 7))
            timings.append((time.monotonic() - started, provider))
        except Exception:
            continue
    if not timings:
        raise ValueError('no usable provider')
    return {'selected_provider': select_fastest(timings), 'providers': [p for _, p in timings], 'execution': execution}
