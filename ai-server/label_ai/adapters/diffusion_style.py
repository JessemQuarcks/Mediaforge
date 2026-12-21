"""Restyling with a diffusion model and an image prompt (IP-Adapter).

``diffusion_style`` runs a family's img2img pipeline (the one ``variations`` uses, so the
weights are the same files) with an IP-Adapter attached: the reference image is given to the
model as a prompt, and the picture is partly re-drawn under it. With ``style_only`` (the
default for SDXL) the reference is fed only to the attention block that carries style, as in
InstantStyle (Wang et al.), so its subject does not leak into the picture - only its look.

Unlike ``neural_style`` this re-imagines the picture rather than re-texturing it: richer, but
fine detail (small type, a logo) is redrawn and can change. Strength sets both how much is
re-drawn and how strongly the reference steers it.

Options (models.toml), on top of the ``diffusion`` adapter's: ``ip_repo``, ``ip_subfolder``,
``ip_weight``, ``ip_image_encoder`` (the encoder's folder in the repo), ``style_only``,
``denoise_min`` / ``denoise_max`` (how much is re-drawn at strength 0 / 1), ``ip_scale_min`` /
``ip_scale_max``, ``style_prompt``.
"""

from __future__ import annotations

from typing import Any

from PIL import Image

from ..imageio import resize
from ..registry import register_adapter
from .base import RunContext
from .diffusion import DiffusionAdapter, img2img_steps, load_pipeline, place_pipeline
from .neural_style import reinject_detail


def style_strengths(strength: float, options: dict[str, Any]) -> tuple[float, float]:
    """``(share of the picture re-drawn, IP-Adapter scale)`` for a strength in 0..1."""
    s = min(1.0, max(0.0, float(strength)))
    lo, hi = float(options.get("denoise_min", 0.2)), float(options.get("denoise_max", 0.75))
    ip_lo, ip_hi = float(options.get("ip_scale_min", 0.3)), float(options.get("ip_scale_max", 1.0))
    return lo + (hi - lo) * s, ip_lo + (ip_hi - ip_lo) * s


@register_adapter("diffusion_style")
class DiffusionStyleAdapter(DiffusionAdapter):
    capabilities = ("stylize",)
    # Per-block IP-Adapter scales (set_ip_adapter_scale with a dict) arrived in diffusers 0.28.
    min_versions = {"diffusers": "0.28"}

    def __init__(self, model_id: str, options: dict[str, Any]):
        super().__init__(model_id, options)
        if not self.pipeline_names.get("variations"):
            raise ValueError(f"model {model_id}: its diffusion family has no img2img pipeline to restyle with")

    @classmethod
    def download_targets(cls, options: dict[str, Any]) -> list[dict[str, Any]]:
        targets = super().download_targets(options)
        ip_repo = options.get("ip_repo")
        if ip_repo and options.get("ip_weight"):
            sub = options.get("ip_subfolder")
            weight = f"{sub}/{options['ip_weight']}" if sub else options["ip_weight"]
            encoder = cls._encoder_folder(options)
            targets.append({"repo": ip_repo, "files": [weight, f"{encoder}/config.json", f"{encoder}/model.safetensors"]})
        return targets

    @staticmethod
    def _encoder_folder(options: dict[str, Any]) -> str:
        """The image encoder's folder, from the repo's root."""
        folder = str(options.get("ip_image_encoder") or "image_encoder")
        sub = options.get("ip_subfolder")
        # As diffusers reads it: a bare name is inside the subfolder, a path is from the root.
        return folder if "/" in folder or not sub else f"{sub}/{folder}"

    def _pipe(self, capability: str, ctx: RunContext):
        if capability != "stylize":
            return super()._pipe(capability, ctx)
        if "stylize" not in self._pipes:
            ctx.message(f"Loading model {self.model_id}… (first run downloads weights)")
            pipe = load_pipeline(self.pipeline_names["variations"], self.repo, self.dtype, self.options)
            if not hasattr(pipe, "load_ip_adapter"):
                raise RuntimeError(f"{type(pipe).__name__} cannot take an IP-Adapter")
            # Before the pipeline is moved or offloaded, so the image encoder goes where the rest goes.
            pipe.load_ip_adapter(
                self.opt("ip_repo", "h94/IP-Adapter"),
                subfolder=self.opt("ip_subfolder"),
                weight_name=self.opt("ip_weight"),
                image_encoder_folder=self.opt("ip_image_encoder", "image_encoder"),
            )
            self._offload = place_pipeline(pipe, self.device, self.options)
            self._pipes["stylize"] = pipe
            self._active = "stylize"
        return self._pipes["stylize"]

    def _ip_scale(self, scale: float):
        if not self.opt("style_only", str(self.opt("family", "")) == "sdxl"):
            return scale
        # SDXL: the second attention layer of the first up block is the one that carries style.
        return {"up": {"block_0": [0.0, scale, 0.0]}}

    def stylize(self, params: dict, ctx: RunContext) -> dict:
        image: Image.Image = params["image"]
        strength = float(params.get("strength") if params.get("strength") is not None else 0.6)
        if strength <= 0:
            return {"images": [image], "seeds": params["seeds"]}
        pipe = self._current = self._pipe("stylize", ctx)
        mw, mh = self._size_for(*image.size)
        work = resize(image, (mw, mh))
        # The reference no larger than the model's own size; the encoder shrinks it further anyway.
        style: Image.Image = params["style"].convert("RGB")
        style.thumbnail((int(self.family.get("native", 1024)),) * 2, Image.LANCZOS)
        denoise, ip_scale = style_strengths(strength, self.options)
        pipe.set_ip_adapter_scale(self._ip_scale(ip_scale))
        prompt = params.get("prompt") or self.opt("style_prompt", "")
        ctx.message(f"Restyling with {self.model_id}…")

        def build():
            kw = self._common(params)
            kw["num_inference_steps"] = img2img_steps(kw["num_inference_steps"], denoise,
                                                      bool(self.opt("scale_img2img_steps", True)))
            return {"prompt": prompt, "image": work, "ip_adapter_image": style, "strength": denoise,
                    "width": mw, "height": mh, **kw}

        out = self._loop(params, ctx, build)
        gain = float(self.opt("detail", 0.6)) * (1.0 - 0.5 * min(1.0, strength))
        out["images"] = [reinject_detail(img.convert("RGB"), image.convert("RGB"), (mw, mh), gain) for img in out["images"]]
        return out
