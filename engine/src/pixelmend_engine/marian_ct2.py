"""Convert a verified Hugging Face Marian package to CTranslate2 without PyTorch.

The translation package is already pinned and SHA-256 verified. Deriving the
CTranslate2 model locally from those bytes avoids both a second download and the
460 MB PyTorch runtime the previous translator needed.
"""

from __future__ import annotations

import json
import math
import shutil
import struct
import tempfile
from pathlib import Path

import numpy as np

_DTYPES = {'F16': np.float16, 'F32': np.float32, 'BF16': np.uint16}


def read_safetensors(path: Path) -> dict[str, np.ndarray]:
    """Read every tensor of a safetensors file into numpy (float16/float32; bfloat16 widened)."""
    with open(path, 'rb') as stream:
        header_size = struct.unpack('<Q', stream.read(8))[0]
        if header_size > 100 * 1024 * 1024:
            raise ValueError('invalid safetensors header')
        header = json.loads(stream.read(header_size))
        data = stream.read()
    tensors = {}
    for name, info in header.items():
        if name == '__metadata__':
            continue
        dtype = _DTYPES.get(info['dtype'])
        if dtype is None:
            raise ValueError(f'unsupported tensor dtype {info["dtype"]}')
        start, end = info['data_offsets']
        array = np.frombuffer(data, dtype=dtype, count=(end - start) // np.dtype(dtype).itemsize, offset=start)
        array = array.reshape(info['shape'])
        if info['dtype'] == 'BF16':
            array = (array.astype(np.uint32) << 16).view(np.float32)
        tensors[name] = array
    return tensors


def marian_positions(count: int, dim: int) -> np.ndarray:
    """Marian's sinusoidal table: sines in the first half of each row, cosines in the second."""
    position = np.arange(count, dtype=np.float64)[:, None]
    exponent = 2 * (np.arange(dim) // 2) / dim
    angles = position / np.power(10000, exponent)[None, :]
    table = np.empty((count, dim), dtype=np.float32)
    half = dim // 2 if dim % 2 == 0 else dim // 2 + 1
    table[:, :half] = np.sin(angles[:, 0::2])
    table[:, half:] = np.cos(angles[:, 1::2])
    return table


def convert_marian(source: Path, output: Path) -> Path:
    """Write a CTranslate2 model directory for a Marian seq2seq package and return it."""
    from ctranslate2.specs import common_spec, transformer_spec

    source, output = Path(source), Path(output)
    config = json.loads((source / 'config.json').read_text())
    vocab = json.loads((source / 'vocab.json').read_text())
    tokens = [token for token, _ in sorted(vocab.items(), key=lambda item: item[1])]
    if len(tokens) != config['vocab_size'] or sorted(vocab.values()) != list(range(len(tokens))):
        raise ValueError('vocabulary does not match the model')
    weights = read_safetensors(source / 'model.safetensors')
    weight = lambda name: weights[name]
    spec = transformer_spec.TransformerSpec.from_config(
        (config['encoder_layers'], config['decoder_layers']), config['encoder_attention_heads'],
        pre_norm=False, activation=common_spec.Activation.RELU, layernorm_embedding=False)
    if config.get('activation_function') != 'relu':
        raise ValueError('unsupported Marian activation')
    scale = math.sqrt(config['d_model']) if config.get('scale_embedding') else 1.0
    positions = marian_positions(config['max_position_embeddings'], config['d_model'])
    shared = weight('model.shared.weight')

    def linear(target, prefix):
        target.weight = weight(f'{prefix}.weight')
        target.bias = weight(f'{prefix}.bias')

    def norm(target, prefix):
        target.gamma = weight(f'{prefix}.weight')
        target.beta = weight(f'{prefix}.bias')

    def fused(target, prefixes):
        target.weight = np.concatenate([weight(f'{p}.weight') for p in prefixes])
        target.bias = np.concatenate([weight(f'{p}.bias') for p in prefixes])

    for side, layers in (('encoder', spec.encoder), ('decoder', spec.decoder)):
        layers.scale_embeddings = scale
        layers.position_encodings.encodings = positions
        embeddings = layers.embeddings[0] if isinstance(layers.embeddings, list) else layers.embeddings
        embeddings.weight = shared
        for index, layer in enumerate(layers.layer):
            prefix = f'model.{side}.layers.{index}'
            attention = f'{prefix}.self_attn'
            fused(layer.self_attention.linear[0], [f'{attention}.q_proj', f'{attention}.k_proj', f'{attention}.v_proj'])
            linear(layer.self_attention.linear[1], f'{attention}.out_proj')
            norm(layer.self_attention.layer_norm, f'{prefix}.self_attn_layer_norm')
            if side == 'decoder':
                cross = f'{prefix}.encoder_attn'
                linear(layer.attention.linear[0], f'{cross}.q_proj')
                fused(layer.attention.linear[1], [f'{cross}.k_proj', f'{cross}.v_proj'])
                linear(layer.attention.linear[2], f'{cross}.out_proj')
                norm(layer.attention.layer_norm, f'{prefix}.encoder_attn_layer_norm')
            linear(layer.ffn.linear_0, f'{prefix}.fc1')
            linear(layer.ffn.linear_1, f'{prefix}.fc2')
            norm(layer.ffn.layer_norm, f'{prefix}.final_layer_norm')
    spec.decoder.start_from_zero_embedding = True
    spec.decoder.projection.weight = shared
    bias = weight('final_logits_bias').reshape(-1)
    if np.any(bias):
        spec.decoder.projection.bias = bias
    # Transformers appends <pad> only to start the decoder; Marian never generates it.
    if tokens[-1] == '<pad>':
        tokens = tokens[:-1]
        for target in (spec.encoder.embeddings[0], spec.decoder.embeddings, spec.decoder.projection):
            if target.weight.shape[0] == len(tokens) + 1:
                target.weight = target.weight[:-1]
        if spec.decoder.projection.has_bias() and spec.decoder.projection.bias.shape[0] == len(tokens) + 1:
            spec.decoder.projection.bias = spec.decoder.projection.bias[:-1]
    spec.register_source_vocabulary(tokens)
    spec.register_target_vocabulary(tokens)
    spec.config.bos_token = '<s>'
    spec.config.eos_token = '</s>'
    spec.config.unk_token = '<unk>'
    spec.config.decoder_start_token = '</s>'
    del weights, shared, positions
    spec.validate()
    spec.optimize(quantization='float16')
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(dir=output.parent, prefix=f'.{output.name}.partial-'))
    try:
        spec.save(str(staging))
        for name in ('source.spm', 'target.spm'):
            shutil.copyfile(source / name, staging / name)
        if output.exists():
            shutil.rmtree(output)
        staging.rename(output)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    return output
