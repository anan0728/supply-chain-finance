"""Offline evaluation launcher; delegates to the repository's local TypeScript runtime.

Usage: python scripts/run_eval.py --version prompt_v0.4 --rules rules_v0.3
"""
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parent.parent
tsx = root / "node_modules" / ".bin" / ("tsx.cmd" if sys.platform == "win32" else "tsx")
raise SystemExit(subprocess.run([str(tsx), str(root / "scripts" / "run_eval.ts"), *sys.argv[1:]], cwd=root).returncode)
