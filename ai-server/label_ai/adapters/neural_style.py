"""Neural style transfer: a picture redrawn in the look of a reference image.

``neural_style`` is the classic optimisation of Gatys, Ecker & Bethge ("A Neural Algorithm of
Artistic Style"): the picture is changed, step by step, until a VGG-19 network sees the
*content* of the original in it and the *textures* (Gram matrices of its feature maps) of the
reference. It needs no training and takes any reference, which is what a "restyle after this
image" tool wants; the price is that it optimises for every request - seconds on a graphics
card, around a minute on a laptop CPU at the lite size.

Only the convolutions of VGG-19 are used (80 MB of the 575 MB file), read straight from the
safetensors weights of ``timm/vgg19.tv_in1k`` (BSD-3-Clause), so neither timm nor torchvision
is needed.

Options (models.toml): ``max_side`` (work size: the longer side the picture is optimised at),
``iterations`` (at full strength, on the finest level), ``levels`` (coarse-to-fine levels),
``style_weight``, ``tv_weight``, ``path`` (a local weights file instead of the Hub download).

The result is made at the work size and brought back to the request's size with the
original's own fine detail (what the work size could not hold) laid back over it, so text
and edges stay as sharp as they were.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from PIL import Image

from ..registry import register_adapter
from .base import Adapter, RunContext

# torchvision's VGG-19 "features" indices of the convolutions, block by block (a pool between blocks).
_BLOCKS: tuple[tuple[int, ...], ...] = ((0, 2), (5, 7), (10, 12, 14, 16), (19, 21, 23, 25), (28,))
# (block, convolution in the block) after whose ReLU the features are read.
_STYLE_TAPS = ((0, 0), (1, 0), (2, 0), (3, 0), (4, 0))  # relu1_1 ... relu5_1
_CONTENT_TAP = (3, 1)  # relu4_2
_MEAN = (0.485, 0.456, 0.406)
_STD = (0.229, 0.224, 0.225)


def style_plan(strength: float, iterations: int, style_weight: float) -> tuple[int, float]:
    """``(iterations on the finest level, style weight)`` for a strength in 0..1.

    The weight runs over three decades, which is the whole range between "the picture, barely
    touched" and "the reference's marks and colours all over it": at a thousandth of the full
    weight the optimisation, which starts from the picture, has nothing to gain by moving.
    """
    s = min(1.0, max(0.0, float(strength)))
    return max(1, round(iterations * (0.5 + 0.5 * s))), style_weight * 10.0 ** (3.0 * (s - 1.0))


def level_sizes(width: int, height: int, max_side: int, levels: int, multiple: int = 16) -> list[tuple[int, int]]:
    """Work sizes from coarse to fine; the finest has its longer side at most ``max_side``."""
    scale = min(1.0, max_side / float(max(width, height)))
    out: list[tuple[int, int]] = []
    for i in range(max(1, levels) - 1, -1, -1):
        k = scale / (2**i)
        w = max(multiple * 2, int(round(width * k / multiple)) * multiple)
        h = max(multiple * 2, int(round(height * k / multiple)) * multiple)
        if not out or (w, h) != out[-1]:
            out.append((w, h))
    return out


def reinject_detail(result: Image.Image, original: Image.Image, work_size: tuple[int, int], gain: float) -> Image.Image:
    """``result`` (work size) at the original's size, with the original's fine detail back on it.

    The detail is what the original loses on the way down to the work size and back up: only
    what the work size could not hold, so none of the look that was just made is undone.
    """
    size = original.size
    up = np.asarray(result.resize(size, Image.BICUBIC), dtype=np.float32)
    if gain <= 0 or (work_size[0] >= size[0] and work_size[1] >= size[1]):
        return Image.fromarray(np.clip(up + 0.5, 0, 255).astype(np.uint8))
    orig = np.asarray(original, dtype=np.float32)
    low = np.asarray(original.resize(work_size, Image.LANCZOS).resize(size, Image.BICUBIC), dtype=np.float32)
    return Image.fromarray(np.clip(up + gain * (orig - low) + 0.5, 0, 255).astype(np.uint8))


@register_adapter("neural_style")
class NeuralStyleAdapter(Adapter):
    capabilities = ("stylize",)
    requires = ("torch", "safetensors", "huggingface_hub")

    def __init__(self, model_id: str, options: dict[str, Any]):
        super().__init__(model_id, options)
        self.weights: list[list[tuple[Any, Any]]] | None = None
        self._norm: tuple[Any, Any] | None = None

    @classmethod
    def download_targets(cls, options: dict[str, Any]) -> list[dict[str, Any]]:
        if options.get("path") or not options.get("repo"):
            return []
        return [{"repo": options["repo"], "revision": options.get("revision"),
                 "files": [options.get("filename", "model.safetensors")]}]

    def _weights_path(self) -> str:
        if self.opt("path"):
            return str(self.opt("path"))
        from huggingface_hub import hf_hub_download

        return hf_hub_download(self.repo, self.opt("filename", "model.safetensors"), revision=self.opt("revision"))

    def load(self, device: str, dtype: Any) -> None:
        import torch
        from safetensors import safe_open

        # Read only the convolutions that are used: the classifier (most of the file) is never touched.
        blocks: list[list[tuple[Any, Any]]] = []
        with safe_open(self._weights_path(), framework="pt", device="cpu") as f:
            for block in _BLOCKS:
                blocks.append([(f.get_tensor(f"features.{i}.weight").to(device, torch.float32),
                                f.get_tensor(f"features.{i}.bias").to(device, torch.float32)) for i in block])
        self.weights = blocks
        self._norm = (torch.tensor(_MEAN, device=device).view(1, 3, 1, 1), torch.tensor(_STD, device=device).view(1, 3, 1, 1))

    def unload(self) -> None:
        self.weights = None
        self._norm = None

    # ---- the network -----------------------------------------------------------------

    def _features(self, x, taps: set[tuple[int, int]]) -> dict[tuple[int, int], Any]:
        """Activations after the ReLUs named by ``taps``, for an image batch in 0..1."""
        import torch.nn.functional as F

        assert self.weights is not None and self._norm is not None
        last = max(taps)
        out: dict[tuple[int, int], Any] = {}
        h = (x - self._norm[0]) / self._norm[1]
        for b, block in enumerate(self.weights):
            if b > 0:
                # Average pooling, as in the paper: smoother gradients than VGG's own max pooling.
                h = F.avg_pool2d(h, 2)
            for c, (weight, bias) in enumerate(block):
                # Mirrored at the border rather than padded with black, which the network sees as a dark frame
                # (and paints one round the picture).
                h = F.relu(F.conv2d(F.pad(h, (1, 1, 1, 1), mode="reflect"), weight, bias))
                if (b, c) in taps:
                    out[(b, c)] = h
                if (b, c) == last:
                    return out
        return out

    @staticmethod
    def _gram(feat):
        _, c, h, w = feat.shape
        f = feat.reshape(c, h * w)
        return (f @ f.t()) / (c * h * w)

    def _to_tensor(self, img: Image.Image, size: tuple[int, int]):
        import torch

        arr = np.asarray(img.convert("RGB").resize(size, Image.LANCZOS), dtype=np.float32) / 255.0
        # Contiguous: L-BFGS flattens the picture and its gradient with view().
        return torch.from_numpy(arr).permute(2, 0, 1)[None].contiguous().to(self.device)

    # ---- capability --------------------------------------------------------------------

    def stylize(self, params: dict, ctx: RunContext) -> dict:
        import torch
        import torch.nn.functional as F

        image: Image.Image = params["image"]
        style: Image.Image = params["style"]
        strength = float(params.get("strength") if params.get("strength") is not None else 0.6)
        if strength <= 0:
            return {"images": [image], "seeds": params.get("seeds", [0])}
        scale = float(params.get("scale") or 1.0)
        base_iters = int(params.get("steps") or self.opt("iterations", 40))
        iters, style_weight = style_plan(strength, base_iters, float(self.opt("style_weight", 1e6)))
        tv_weight = float(self.opt("tv_weight", 1.0))
        sizes = level_sizes(*image.size, int(self.opt("max_side", 512)), int(self.opt("levels", 2)))
        # Coarse levels get more steps (they are cheap, and set the large shapes of the look).
        steps = [max(1, round(iters * (1.5 if i < len(sizes) - 1 else 1.0))) for i in range(len(sizes))]
        total = float(sum(s * w * h for s, (w, h) in zip(steps, sizes)))
        style_taps, content_tap = set(_STYLE_TAPS), _CONTENT_TAP
        done = 0.0
        x = None
        ctx.message(f"Restyling with {self.model_id}…")
        for level, (w, h) in enumerate(sizes):
            ctx.check_cancelled()
            content = self._to_tensor(image, (w, h))
            # The reference at a size relative to the picture's, so its brush marks keep their scale on every level.
            longest = max(64, min(1024, round(max(w, h) * scale)))
            k = longest / float(max(style.size))
            style_t = self._to_tensor(style, (max(32, round(style.width * k)), max(32, round(style.height * k))))
            with torch.no_grad():
                target_content = self._features(content, {content_tap})[content_tap]
                target_grams = {t: self._gram(f) for t, f in self._features(style_t, style_taps).items()}
            x = content.clone() if x is None else F.interpolate(x, size=(h, w), mode="bicubic", align_corners=False).clamp(0, 1)
            x = x.contiguous()
            x.requires_grad_(True)
            opt = torch.optim.LBFGS([x], lr=1.0, max_iter=1, history_size=20)

            def closure():
                opt.zero_grad()
                feats = self._features(x, style_taps | {content_tap})
                loss = F.mse_loss(feats[content_tap], target_content)
                for t in style_taps:
                    loss = loss + style_weight / len(style_taps) * F.mse_loss(self._gram(feats[t]), target_grams[t])
                if tv_weight > 0:
                    loss = loss + tv_weight * ((x[..., 1:, :] - x[..., :-1, :]).abs().mean() + (x[..., :, 1:] - x[..., :, :-1]).abs().mean())
                loss.backward()
                return loss

            for _ in range(steps[level]):
                ctx.check_cancelled()
                opt.step(closure)
                with torch.no_grad():
                    x.clamp_(0, 1)
                done += w * h
                ctx.progress(min(0.98, done / total))
            x = x.detach()
        assert x is not None
        arr = (x[0].permute(1, 2, 0).clamp(0, 1).cpu().numpy() * 255.0 + 0.5).astype(np.uint8)
        # The stronger the look, the less of the original's fine grain belongs on it.
        gain = float(self.opt("detail", 1.0)) * (1.0 - 0.5 * min(1.0, strength))
        out = reinject_detail(Image.fromarray(arr), image.convert("RGB"), sizes[-1], gain)
        ctx.progress(1.0)
        return {"images": [out], "seeds": params.get("seeds", [0])}
