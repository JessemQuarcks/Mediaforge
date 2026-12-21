"""The ``stylize`` capability: request validation, the API contract, the model ladder and the
neural-style adapter's mechanics (with random weights where torch is installed)."""

from __future__ import annotations

import importlib.util
import threading

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from label_ai import CAPABILITIES
from label_ai.adapters.base import Adapter, RunContext
from label_ai.adapters.diffusion_style import DiffusionStyleAdapter, style_strengths
from label_ai.adapters.neural_style import NeuralStyleAdapter, level_sizes, reinject_detail, style_plan
from label_ai.errors import ApiError, Cancelled
from label_ai.params import validate
from label_ai.recommend import recommend
from label_ai.registry import Registry, load_config, register_adapter
from label_ai.server import create_app

from .conftest import data_url, decode_url, test_config

HAS_TORCH = importlib.util.find_spec("torch") is not None and importlib.util.find_spec("safetensors") is not None
GiB = 1024**3


@register_adapter("fake_style")
class FakeStyleAdapter(Adapter):
    """Tints the picture with the reference's average colour, by ``strength`` - at half the size."""

    capabilities = ("stylize",)
    requires = ()
    heavy = False

    def stylize(self, params: dict, ctx: RunContext) -> dict:
        image, style = params["image"], params["style"]
        tint = np.asarray(style, dtype=np.float32).reshape(-1, 3).mean(0)
        arr = np.asarray(image, dtype=np.float32)
        out = arr + params["strength"] * (tint - arr)
        small = Image.fromarray(out.astype(np.uint8)).resize((image.width // 2, image.height // 2))  # wrong size on purpose
        return {"images": [small], "seeds": params["seeds"]}


@pytest.fixture
def style_client():
    config = test_config()
    config["models"]["fake-style"] = {"adapter": "fake_style", "license": "MIT"}
    with TestClient(create_app(Registry(config, device="cpu")), base_url="http://127.0.0.1") as c:
        yield c


def test_is_a_capability():
    assert "stylize" in CAPABILITIES


def test_validation(synthetic_image):
    img = data_url(synthetic_image)
    style = data_url(Image.new("RGB", (40, 30), (10, 200, 30)))
    for params in [{"image": img}, {"style": style}, {"image": img, "style": style, "strength": 1.5},
                   {"image": img, "style": style, "scale": 9}, {"image": img, "style": "nope"},
                   {"image": img, "style": style, "count": 2}]:
        with pytest.raises(ApiError) as e:
            validate("stylize", params)
        assert e.value.status == 400
    ok = validate("stylize", {"image": img, "style": style, "seed": 5})
    assert ok["strength"] == 0.6 and ok["scale"] == 1.0 and ok["seeds"] == [5] and ok["prompt"] == ""
    assert ok["style"].size == (40, 30) and ok["style"].mode == "RGB"
    # Strength 0 is allowed: it means "leave the picture alone".
    assert validate("stylize", {"image": img, "style": style, "strength": 0})["strength"] == 0


def test_run_returns_the_picture_at_its_own_size(style_client, synthetic_image):
    style = data_url(Image.new("RGB", (16, 16), (0, 0, 255)))
    r = style_client.post("/api/run/stylize", json={"params": {"image": data_url(synthetic_image), "style": style, "strength": 1.0}})
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"images", "seeds"} and len(body["images"]) == 1
    out = decode_url(body["images"][0])
    assert out.size == synthetic_image.size
    assert np.asarray(out.convert("RGB"), dtype=np.float32).reshape(-1, 3).mean(0)[2] > 240
    caps = style_client.get("/api/models").json()["capabilities"]
    assert caps["stylize"]["default"] == "fake-style"


def test_no_model_is_a_clear_error(client, synthetic_image):
    img = data_url(synthetic_image)
    r = client.post("/api/run/stylize", json={"params": {"image": img, "style": img}})
    assert r.status_code == 409 and r.json()["error"]["code"] == "model_unavailable"


# --------------------------------------------------------------------------- the ladder


def _metas():
    return [e.meta() for e in Registry(load_config(), device="cpu").entries.values()]


def _hw(ram_gb, vram_gb=None):
    gpus = [{"name": "GPU", "vendor": "nvidia", "vramBytes": vram_gb * GiB, "driver": "1"}] if vram_gb else []
    return {"os": "Linux", "cpu": {"name": "CPU", "cores": 8}, "ramBytes": ram_gb * GiB, "gpus": gpus,
            "appleSilicon": False, "torch": {"installed": True, "build": "cuda" if vram_gb else "cpu"}, "diskFreeBytes": 500 * GiB}


@pytest.mark.parametrize("ram, vram, device, expected", [
    (8, None, "cpu", "neural-style"),          # a laptop: the small one, slowly
    (16, 8, "cuda", "neural-style-hd"),        # a mid-range card
    (64, 24, "cuda", "sdxl-style"),            # a big card
    (32, 8, "cuda", "sdxl-style"),             # SDXL with offloading still rates "ok", and is the higher tier
    (4, None, "cpu", "neural-style"),          # tight memory: still the small one (rated slow)
])
def test_recommended_model_follows_the_hardware(ram, vram, device, expected):
    rec = recommend(_hw(ram, vram), _metas(), CAPABILITIES, device=device)
    assert rec["capabilities"]["stylize"] == expected


def test_too_little_memory_recommends_none():
    rec = recommend(_hw(2), _metas(), CAPABILITIES, device="cpu")
    assert rec["capabilities"]["stylize"] is None  # the editor's built-in engine takes over


def test_profiles_name_real_models():
    config = load_config()
    for profile, model in (("lite", "neural-style"), ("standard", "neural-style-hd"), ("quality", "sdxl-style")):
        assert config["profiles"][profile]["defaults"]["stylize"] == model
        assert "stylize" in Registry(config, device="cpu").entries[model].capabilities


def test_download_targets():
    reg = Registry(load_config(), device="cpu")
    lite = NeuralStyleAdapter.download_targets(reg.entries["neural-style"].options)
    assert lite == [{"repo": "timm/vgg19.tv_in1k", "revision": None, "files": ["model.safetensors"]}]
    # Both sizes are the same file: downloaded once.
    assert NeuralStyleAdapter.download_targets(reg.entries["neural-style-hd"].options) == lite
    assert NeuralStyleAdapter.download_targets({"path": "/x.safetensors", "repo": "a/b"}) == []
    sdxl = DiffusionStyleAdapter.download_targets(reg.entries["sdxl-style"].options)
    assert [t["repo"] for t in sdxl] == ["stabilityai/stable-diffusion-xl-base-1.0", "madebyollin/sdxl-vae-fp16-fix", "h94/IP-Adapter"]
    assert sdxl[-1]["files"] == ["sdxl_models/ip-adapter_sdxl_vit-h.safetensors", "models/image_encoder/config.json",
                                 "models/image_encoder/model.safetensors"]


# --------------------------------------------------------------------------- pure helpers


def test_style_plan_is_monotonic_over_three_decades():
    plans = [style_plan(s, 40, 1e6) for s in (0, 0.25, 0.5, 0.75, 1)]
    assert [p[0] for p in plans] == sorted(p[0] for p in plans) and plans[-1][0] == 40 and plans[0][0] == 20
    weights = [p[1] for p in plans]
    assert weights == sorted(weights) and weights[0] == pytest.approx(1e3) and weights[-1] == pytest.approx(1e6)
    assert style_plan(7, 40, 1e6) == style_plan(1, 40, 1e6) and style_plan(-1, 40, 1e6) == style_plan(0, 40, 1e6)


def test_level_sizes():
    assert level_sizes(900, 600, 512, 2) == [(256, 176), (512, 336)]
    # Never enlarged, and never smaller than the network needs.
    assert level_sizes(200, 100, 512, 1) == [(192, 96)]
    assert level_sizes(40, 40, 512, 3)[-1] == (32, 32)
    sizes = level_sizes(4000, 3000, 1024, 3)
    assert sizes[-1] == (1024, 768) and all(w % 16 == 0 and h % 16 == 0 for w, h in sizes)


def test_style_strengths():
    assert style_strengths(0, {}) == (0.2, 0.3)
    assert style_strengths(1, {}) == (0.75, 1.0)
    lo, hi = style_strengths(0.5, {"denoise_min": 0.1, "denoise_max": 0.5})
    assert lo == pytest.approx(0.3) and hi == pytest.approx(0.65)


def test_reinject_detail_brings_back_what_the_work_size_lost():
    rng = np.random.default_rng(1)
    fine = (rng.integers(0, 2, (64, 64, 1)) * 200 + 20).repeat(3, axis=2).astype(np.uint8)  # pixel-level checker noise
    original = Image.fromarray(fine)
    work = original.resize((16, 16), Image.LANCZOS)  # the "result": the original, as the work size sees it
    plain = np.asarray(reinject_detail(work, original, (16, 16), 0.0), dtype=np.float32)
    full = np.asarray(reinject_detail(work, original, (16, 16), 1.0), dtype=np.float32)
    err = lambda a: float(np.abs(a - fine.astype(np.float32)).mean())  # noqa: E731
    assert err(plain) > 40 and err(full) < 3
    # A result already at full size is passed through.
    same = reinject_detail(original, original, (64, 64), 1.0)
    assert np.array_equal(np.asarray(same), fine)


# --------------------------------------------------------------------------- the adapter (random weights)


@pytest.fixture
def random_vgg(tmp_path):
    import torch
    from safetensors.torch import save_file

    from label_ai.adapters.neural_style import _BLOCKS

    torch.manual_seed(0)
    tensors, cin = {}, 3
    for b, block in enumerate(_BLOCKS):
        cout = (8, 12, 16, 20, 24)[b]
        for i in block:
            tensors[f"features.{i}.weight"] = torch.randn(cout, cin, 3, 3) * 0.2
            tensors[f"features.{i}.bias"] = torch.zeros(cout)
            cin = cout
    tensors["head.fc.weight"] = torch.zeros(2, 2)  # the classifier is in the file, and never read
    path = tmp_path / "vgg.safetensors"
    save_file(tensors, str(path))
    return str(path)


def _adapter(path, **options):
    ad = NeuralStyleAdapter("neural-style", {"path": path, "max_side": 64, "levels": 2, "iterations": 3, **options})
    ad.device = "cpu"
    ad.load("cpu", None)
    return ad


@pytest.mark.skipif(not HAS_TORCH, reason="needs torch and safetensors")
def test_neural_style_runs_reports_progress_and_keeps_the_size(random_vgg, synthetic_image):
    ad = _adapter(random_vgg)
    style = Image.new("RGB", (48, 48), (20, 40, 200))
    seen: list[float] = []
    out = ad.stylize({"image": synthetic_image, "style": style, "strength": 0.8, "scale": 1.0, "seeds": [3]},
                     RunContext(lambda f, m: seen.append(f)))
    img = out["images"][0]
    assert img.size == synthetic_image.size and img.mode == "RGB" and out["seeds"] == [3]
    progress = [f for f in seen if f >= 0]
    assert progress == sorted(progress) and progress[-1] == 1.0 and len(progress) >= 4
    # It changed the picture, and not into nonsense.
    diff = np.abs(np.asarray(img, dtype=np.float32) - np.asarray(synthetic_image, dtype=np.float32)).mean()
    assert 0.5 < diff < 120
    # Strength 0 is the picture itself, without running anything.
    assert ad.stylize({"image": synthetic_image, "style": style, "strength": 0, "seeds": [0]}, RunContext())["images"][0] is synthetic_image
    ad.unload()
    assert ad.weights is None


@pytest.mark.skipif(not HAS_TORCH, reason="needs torch and safetensors")
def test_neural_style_is_stronger_at_a_higher_strength(random_vgg, synthetic_image):
    ad = _adapter(random_vgg, iterations=6)
    style = Image.fromarray((np.random.default_rng(2).integers(0, 255, (48, 48, 3))).astype(np.uint8))
    base = np.asarray(synthetic_image, dtype=np.float32)
    change = lambda s: float(np.abs(np.asarray(ad.stylize(  # noqa: E731
        {"image": synthetic_image, "style": style, "strength": s, "scale": 1.0, "seeds": [0]}, RunContext())["images"][0], dtype=np.float32) - base).mean())
    assert change(0.1) < change(0.6) < change(1.0)


@pytest.mark.skipif(not HAS_TORCH, reason="needs torch and safetensors")
def test_neural_style_can_be_cancelled(random_vgg, synthetic_image):
    ad = _adapter(random_vgg, iterations=50)
    stop = threading.Event()
    calls = []

    def progress(f, m):
        calls.append(f)
        if len(calls) >= 3:
            stop.set()

    with pytest.raises(Cancelled):
        ad.stylize({"image": synthetic_image, "style": synthetic_image, "strength": 1.0, "scale": 1.0, "seeds": [0]},
                   RunContext(progress, stop))
    assert len(calls) < 20
