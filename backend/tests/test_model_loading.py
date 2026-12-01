"""Models that import from `transformers` take turns loading. Fake modules: no real models."""

import sys
import threading
import types

import pytest

from app.infra.model_loading import MODEL_LOAD_LOCK
from app.infra.moderation.classifier import LocalModerator
from app.infra.speech.tts import KokoroSynthesizer


def _fake_module(name: str, attribute: str, calls: list[str]) -> types.ModuleType:
    module = types.ModuleType(name)

    def build(*args, **kwargs):
        calls.append(attribute)
        return object()

    setattr(module, attribute, build)
    return module


@pytest.mark.parametrize(
    ("module", "attribute", "load"),
    [
        ("transformers", "pipeline", lambda: LocalModerator("some/model")._load()),
        ("kokoro", "KPipeline", lambda: KokoroSynthesizer("af_heart").load()),
    ],
)
def test_a_model_waits_while_another_one_loads(monkeypatch, module, attribute, load) -> None:
    calls: list[str] = []
    monkeypatch.setitem(sys.modules, module, _fake_module(module, attribute, calls))
    worker = threading.Thread(target=load)

    with MODEL_LOAD_LOCK:  # another model is loading
        worker.start()
        worker.join(timeout=0.3)
        assert worker.is_alive()
        assert calls == []

    worker.join(timeout=5)
    assert not worker.is_alive()
    assert calls == [attribute]


def test_the_lock_is_free_after_a_failed_load(monkeypatch) -> None:
    broken = types.ModuleType("kokoro")

    def fail(*args, **kwargs):
        raise ImportError("cannot import name 'AlbertModel' from 'transformers'")

    broken.KPipeline = fail
    monkeypatch.setitem(sys.modules, "kokoro", broken)
    with pytest.raises(ImportError):
        KokoroSynthesizer("af_heart").load()
    assert not MODEL_LOAD_LOCK.locked()
