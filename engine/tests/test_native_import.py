"""HEIC via the Mac helper, AVIF via Pillow, and safe refusal when no decoder exists."""

import subprocess
from io import BytesIO
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from pixelmend_engine import imageio
from pixelmend_engine.native_helper import NativeHelper

HELPER = Path(__file__).resolve().parents[2] / 'native/PixelMendNative/.build/release/pixelmend-native'


def heic_bytes(tmp_path):
    script = tmp_path / 'make.swift'
    script.write_text('''import CoreGraphics; import ImageIO; import UniformTypeIdentifiers; import Foundation
let space = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(data: nil, width: 64, height: 32, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
ctx.setFillColor(CGColor(red: 0, green: 0.5, blue: 1, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: 64, height: 32))
let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL, UTType.heic.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(d, ctx.makeImage()!, nil); CGImageDestinationFinalize(d)
''')
    out = tmp_path / 'photo.heic'
    subprocess.run(['swift', str(script), str(out)], check=True, capture_output=True, timeout=300)
    return out.read_bytes()


@pytest.mark.skipif(not HELPER.is_file(), reason='build native/PixelMendNative first')
def test_heic_imports_through_the_native_helper(tmp_path, monkeypatch):
    helper = NativeHelper(HELPER, tmp_path / 'native')
    monkeypatch.setattr(imageio, 'HEIF_DECODER', helper.decode)
    try:
        asset = imageio.load_image(BytesIO(heic_bytes(tmp_path)))
        assert (asset.width, asset.height) == (64, 32)
        assert abs(int(asset.rgb[16, 32, 2]) - 255) <= 3 and int(asset.rgb[16, 32, 0]) <= 3
        assert list((tmp_path / 'native').iterdir()) == []
    finally:
        helper.close()


def test_heic_is_refused_without_a_platform_decoder(monkeypatch):
    monkeypatch.setattr(imageio, 'HEIF_DECODER', None)
    payload = b'\x00\x00\x00\x18ftypheic' + b'\x00' * 64
    with pytest.raises(imageio.UnsupportedImageFormatError):
        imageio.load_image(BytesIO(payload))


def test_avif_imports_with_pillow():
    data = BytesIO()
    Image.fromarray(np.full((16, 24, 3), (200, 40, 20), np.uint8)).save(data, format='AVIF', quality=100)
    asset = imageio.load_image(BytesIO(data.getvalue()))
    assert (asset.width, asset.height) == (24, 16)


@pytest.mark.parametrize('fmt,quality', [('JPEG', 70), ('WEBP', 80), ('WEBP', None), ('AVIF', 60), ('TIFF', None)])
def test_exports_every_cross_platform_format_without_metadata(fmt, quality):
    source = BytesIO()
    Image.fromarray(np.full((20, 30, 3), (10, 120, 200), np.uint8)).save(source, format='PNG')
    asset = imageio.load_image(BytesIO(source.getvalue()))
    encoded = imageio.encode_export(asset, fmt, quality)
    reopened = Image.open(BytesIO(encoded))
    assert reopened.format == fmt and reopened.size == (30, 20)
    exif = reopened.getexif()
    # No GPS, camera, timestamp or XMP data; TIFF keeps only structural tags.
    assert 0x8825 not in exif and 0x8769 not in exif and 0x0132 not in exif and 0x02BC not in exif


@pytest.mark.skipif(not HELPER.is_file(), reason='build native/PixelMendNative first')
def test_heic_export_through_the_helper(tmp_path, monkeypatch):
    helper = NativeHelper(HELPER, tmp_path / 'native')
    monkeypatch.setattr(imageio, 'HEIF_ENCODER', helper.encode_heic)
    try:
        source = BytesIO()
        Image.fromarray(np.full((20, 30, 3), 200, np.uint8)).save(source, format='PNG')
        encoded = imageio.encode_export(imageio.load_image(BytesIO(source.getvalue())), 'HEIC', 80)
        assert encoded[4:12] in (b'ftypheic', b'ftypmif1', b'ftypheix')
    finally:
        helper.close()


def test_heic_export_without_a_platform_encoder_is_refused(monkeypatch):
    monkeypatch.setattr(imageio, 'HEIF_ENCODER', None)
    source = BytesIO()
    Image.fromarray(np.zeros((4, 4, 3), np.uint8)).save(source, format='PNG')
    with pytest.raises(imageio.UnsupportedImageFormatError):
        imageio.encode_export(imageio.load_image(BytesIO(source.getvalue())), 'HEIC', 80)


@pytest.mark.skipif(not HELPER.is_file(), reason='build native/PixelMendNative first')
def test_background_removal_keeps_the_subject_and_clears_the_background(tmp_path, monkeypatch):
    import json
    from fastapi.testclient import TestClient
    from pixelmend_engine.main import create_app
    monkeypatch.setenv('PIXELMEND_NATIVE_HELPER', str(HELPER))
    monkeypatch.setenv('PIXELMEND_MODELS_DIR', str(tmp_path / 'models'))
    photo = Path(__file__).resolve().parents[1] / 'bench/fixtures/astronaut.png'
    if not photo.is_file():
        pytest.skip('benchmark fixture not restored')
    with TestClient(create_app(session_token='a' * 64), base_url='http://127.0.0.1', headers={'X-PixelMend-Token': 'a' * 64}) as client:
        asset = client.post('/assets', files={'image': ('astronaut.png', photo.read_bytes())}).json()
        assert client.get('/capabilities').json()['native']['subjects'] is True
        response = client.post(f"/assets/{asset['asset_id']}/background")
        assert response.status_code == 201, response.text
        exported = Image.open(BytesIO(client.get(f"/assets/{response.json()['asset_id']}/export").content))
        alpha = np.asarray(exported.getchannel('A'))
        assert alpha[100, 100] > 200      # face/suit
        assert alpha[5, 150] < 30         # backdrop top right
