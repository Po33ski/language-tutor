"""Models that import from `transformers` load one at a time.

Moderation and Kokoro both import from `transformers`, which loads its modules lazily, and
both warm up in their own thread at startup. Once in production, Kokoro's import then
failed with `cannot import name 'AlbertModel' from 'transformers'`; the likely cause is the
two imports running at the same moment. Each model loads once per process, so taking
turns costs a few seconds at startup at most.
"""

import threading

MODEL_LOAD_LOCK = threading.Lock()
