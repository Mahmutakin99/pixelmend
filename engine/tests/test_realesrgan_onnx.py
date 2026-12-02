

def test_static_tiles_pad_every_tile_and_crop_back(tmp_path):
    import numpy as np
    from pixelmend_engine.models.realesrgan_onnx import RealESRGANUpscale

    class Session:
        shapes = []
        def run(self, _, feeds):
            data = feeds['input']; self.shapes.append(data.shape[2:])
            return [np.repeat(np.repeat(data, 4, axis=2), 4, axis=3)]

    adapter = RealESRGANUpscale.__new__(RealESRGANUpscale)
    adapter.tile_size, adapter.overlap, adapter.static, adapter.input_name = 32, 8, 48, 'input'
    adapter.session = Session()
    adapter.evidence = type('E', (), {'finish': lambda self, s: None})()
    image = np.random.default_rng(3).integers(0, 255, (37, 53, 3), dtype=np.uint8)
    result = adapter.run(image)
    assert result.shape == (148, 212, 3)
    assert set(Session.shapes) == {(48, 48)}
    # Nearest x4 of the input must survive padding, tiling and cropping exactly.
    assert np.array_equal(result[::4, ::4], image)
