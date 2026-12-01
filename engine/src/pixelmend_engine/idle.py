"""Return idle native memory to the OS once interactive work pauses."""

from __future__ import annotations

import ctypes
import ctypes.util
import gc
import sys


def release_heap():
    """Collect cycles and ask the allocator to hand freed pages back to the system."""
    gc.collect()
    if sys.platform == 'darwin':
        try:
            libc = ctypes.CDLL(ctypes.util.find_library('c'))
            libc.malloc_zone_pressure_relief(None, 0)
        except (OSError, AttributeError):
            pass
    elif sys.platform.startswith('linux'):
        try:
            ctypes.CDLL('libc.so.6').malloc_trim(0)
        except (OSError, AttributeError):
            pass
