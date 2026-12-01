# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_data_files
from PyInstaller.utils.hooks import collect_submodules
from PyInstaller.utils.hooks import collect_dynamic_libs

datas = []
hiddenimports = []
datas += collect_data_files('onnxruntime')
datas += collect_data_files('pixelmend_engine', includes=['diagnostic_fixtures/*', 'generative_catalog.json'])
hiddenimports += collect_submodules('onnxruntime')
# Prompt translation (CTranslate2 + SentencePiece) runs inside the engine.
binaries = collect_dynamic_libs('ctranslate2')
hiddenimports += ['ctranslate2', 'ctranslate2.specs', 'sentencepiece']


a = Analysis(
    ['src/pixelmend_engine/__main__.py'],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='pixelmend-engine',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name='pixelmend-engine',
)
