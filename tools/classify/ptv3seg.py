"""Point Transformer V3 street model (inference only) for the tracepoint classification service.

Weights: "deploy_threesource_recipeB" from https://huggingface.co/jmgoo1118/mls-cross-sensor-segmentation (MIT),
trained on three mobile-scanner datasets together (Toronto3D, Paris-Lille-3D, WHU-Urban3D) for use on a scanner it
has not seen; point positions only (no colour, no intensity). The model code is Pointcept's (vendor/, MIT).

The data preparation follows the authors' test configuration (configs/semseg-pt-v3-all3-AB-coord.py): CenterShift
with z, a 5 cm grid (every point of a cell is predicted, cell by cell, as Pointcept's test fragments), CenterShift
without z, features = the coordinates. Large inputs are split into overlapping square blocks so a laptop graphics
card (8 GB) is enough; each point keeps the prediction of the block it lies in the middle of.
"""
import os
import sys

import numpy as np
import torch

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "vendor"))

from pointcept.models.point_transformer_v3.point_transformer_v3m1_base import PointTransformerV3  # noqa: E402

from classes import CLASSES  # noqa: E402,F401  (re-exported for selftrain.py)
GRID = 0.05
BACKBONE = dict(
    in_channels=3, order=("z", "z-trans", "hilbert", "hilbert-trans"), stride=(2, 2, 2, 2),
    enc_depths=(2, 2, 2, 6, 2), enc_channels=(32, 64, 128, 256, 512), enc_num_head=(2, 4, 8, 16, 32),
    enc_patch_size=(1024, 1024, 1024, 1024, 1024), dec_depths=(2, 2, 2, 2), dec_channels=(64, 64, 128, 256),
    dec_num_head=(4, 4, 8, 16), dec_patch_size=(1024, 1024, 1024, 1024), mlp_ratio=4, qkv_bias=True, qk_scale=None,
    attn_drop=0.0, proj_drop=0.0, drop_path=0.3, shuffle_orders=True, pre_norm=True, enable_rpe=False,
    # No flash-attn on Windows: the vendored attention uses PyTorch's memory-efficient kernel instead.
    enable_flash=False, upcast_attention=False, upcast_softmax=False, enc_mode=False, pdnorm_bn=False, pdnorm_ln=False,
)
MAX_POINTS = 1_500_000  # per block: about 4 GB of graphics memory
MARGIN = 4.0  # m of surroundings around a block


class Segmenter:
    classes = CLASSES

    def __init__(self, weights, device=None):
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        ck = torch.load(weights, map_location="cpu", weights_only=True)
        sd = ck.get("state_dict", ck)
        self.backbone = PointTransformerV3(**BACKBONE)
        self.backbone.load_state_dict({k[len("backbone."):]: v for k, v in sd.items() if k.startswith("backbone.")}, strict=True)
        self.head = torch.nn.Linear(64, len(CLASSES))
        self.head.load_state_dict({"weight": sd["seg_head.weight"], "bias": sd["seg_head.bias"]})
        self.backbone.to(self.device).eval()
        self.head.to(self.device).eval()

    @torch.no_grad()
    def _logits(self, coord, scale=1.0):
        """Class scores for every point of one block (n x 3, metres), as the authors' test pipeline; scale: their
        test-time augmentation (the block is scaled about its centre before the 5 cm grid)."""
        coord = coord - np.array([(coord[:, 0].min() + coord[:, 0].max()) / 2, (coord[:, 1].min() + coord[:, 1].max()) / 2, coord[:, 2].min()])
        coord = coord * scale
        grid = np.floor(coord / GRID).astype(np.int64)
        grid -= grid.min(0)
        key = (grid[:, 0] * 1_000_003 + grid[:, 1]) * 1_000_003 + grid[:, 2]
        # One point per 5 cm cell goes through the network (Pointcept's first test fragment); the other points of the
        # cell get its scores. Further fragments would rerun the whole block for nearly the same answer.
        _, first, cell = np.unique(key, return_index=True, return_inverse=True)
        c = coord[first]
        c = c - np.array([(c[:, 0].min() + c[:, 0].max()) / 2, (c[:, 1].min() + c[:, 1].max()) / 2, 0.0])
        t = lambda a, dt: torch.from_numpy(np.ascontiguousarray(a)).to(self.device, dt)
        data = dict(coord=t(c, torch.float32), grid_coord=t(grid[first], torch.int32), feat=t(c, torch.float32),
                    offset=torch.tensor([len(first)], device=self.device))
        point = self.backbone(data)
        logits = self.head(point.feat).float().cpu().numpy()
        return logits[cell.reshape(-1)]

    def _probs_block(self, xyz, scales):
        p = None
        for sc in scales:
            lg = self._logits(xyz, sc)
            lg -= lg.max(1, keepdims=True)
            e = np.exp(lg)
            e /= e.sum(1, keepdims=True)
            p = e if p is None else p + e
        return (p / len(scales)).astype(np.float16)

    def _probs(self, xyz, out, scales):
        n = xyz.shape[0]
        if n <= MAX_POINTS:
            out[:] = self._probs_block(xyz, scales)
            return
        # Split along the longer side into two halves, each with its surroundings.
        lo, hi = xyz[:, :2].min(0), xyz[:, :2].max(0)
        k = int(np.argmax(hi - lo))
        mid = float(np.median(xyz[:, k]))
        for side in (0, 1):
            own = xyz[:, k] < mid if side == 0 else xyz[:, k] >= mid
            near = (xyz[:, k] < mid + MARGIN) if side == 0 else (xyz[:, k] >= mid - MARGIN)
            if near.sum() >= n:  # cannot split further (a column of points): take it as it is
                out[:] = self._probs_block(xyz, scales)
                return
            sub = np.zeros((int(near.sum()), len(CLASSES)), np.float16)
            self._probs(xyz[near], sub, scales)
            out[own] = sub[own[near]]

    def probs(self, xyz, scales=(1.0,)):
        """Class probabilities (n x classes, float16), averaged over the given test-time scales."""
        xyz = np.asarray(xyz, np.float64)
        out = np.zeros((xyz.shape[0], len(CLASSES)), np.float16)
        if xyz.shape[0]:
            self._probs(xyz, out, scales)
        if self.device == "cuda":
            torch.cuda.empty_cache()
        return out

    def segment(self, xyz, rgb=None, scales=(1.0,)):
        """A class index (into CLASSES) for every point. xyz: n x 3 metres (any origin); colour is not used."""
        return np.argmax(self.probs(xyz, scales), 1).astype(np.uint8)
