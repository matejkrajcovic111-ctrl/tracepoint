"""The one torch_scatter function PTv3 uses, in plain PyTorch."""
import torch


def segment_csr(src, indptr, reduce="sum"):
    return torch.segment_reduce(src, {"mean": "mean", "max": "max", "min": "min", "sum": "sum"}[reduce], offsets=indptr, axis=0)
