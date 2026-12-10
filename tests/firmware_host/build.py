"""Compile FedXCollision_Arduino.ino for the PC (tests only). Returns the binary path or None."""
import os
import shutil
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SKETCH_DIR = os.path.join(ROOT, "hardware", "arduino", "FedXCollision_Arduino")
_cache = {}


def build_harness():
    if "bin" in _cache:
        return _cache["bin"]
    cxx = shutil.which("g++") or shutil.which("clang++")
    if os.name == "nt" or not cxx:
        _cache["bin"] = None
        return None
    out = os.path.join(tempfile.mkdtemp(prefix="fx_harness_"), "harness")
    subprocess.run([cxx, "-std=c++17", "-Wall", "-Wextra", "-Werror", "-I", HERE, "-I", SKETCH_DIR,
                    "-x", "c++", os.path.join(HERE, "harness.cpp"), "-o", out], check=True,
                   capture_output=True, text=True)
    _cache["bin"] = out
    return out
