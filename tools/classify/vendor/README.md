Point Transformer V3 from Pointcept (https://github.com/Pointcept/Pointcept, commit d7272257, MIT licence: see
pointcept/LICENSE), only the files the model needs, for inference. Our changes: the training framework it imports
(registry, hooks, checkpointing) is replaced by small stubs; `torch_scatter.py` is a pure-PyTorch stand-in for the one
function used; without flash-attn, attention uses PyTorch's memory-efficient scaled_dot_product_attention instead of
the full attention matrix (same result, far less memory).
