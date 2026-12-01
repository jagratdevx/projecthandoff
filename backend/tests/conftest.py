"""Fixtures for backend-local tests.

The main suite lives in ``tests/`` at the repository root and already defines
the app/client fixtures. Load that conftest once and re-export its fixtures and
helpers so tests here behave identically whether pytest is run from the repo
root or from ``backend/``.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

_ROOT_CONFTEST = Path(__file__).resolve().parents[2] / "tests" / "conftest.py"

_spec = importlib.util.spec_from_file_location("_ph_root_conftest", _ROOT_CONFTEST)
_root_conftest = importlib.util.module_from_spec(_spec)
sys.modules["_ph_root_conftest"] = _root_conftest
_spec.loader.exec_module(_root_conftest)

from _ph_root_conftest import *  # noqa: E402,F401,F403
