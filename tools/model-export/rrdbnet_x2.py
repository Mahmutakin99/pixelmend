"""x2 variant of the BasicSR RRDBNet adaptation in rrdbnet.py (Apache-2.0).

Source: XPixelGroup/BasicSR commit 651835a1b9d38dbbdaf45750f56906be2364f01a,
basicsr/archs/rrdbnet_arch.py. The x2 path folds 2x2 pixels into channels
(pixel_unshuffle) and then upsamples x4, so the network runs at half resolution.
"""

from torch import nn
from torch.nn import functional as F

from rrdbnet import RRDBNet


class RRDBNetX2(RRDBNet):
    def __init__(self):
        super().__init__()
        self.conv_first = nn.Conv2d(12, 64, 3, 1, 1)

    def forward(self, x):
        return super().forward(F.pixel_unshuffle(x, 2))
