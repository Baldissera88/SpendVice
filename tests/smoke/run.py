"""Runs every scenario file in this folder. Run with: python3 tests/smoke/run.py"""
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main():
    scenarios = sorted(p for p in HERE.glob("*.py") if p.name not in ("lib.py", "run.py"))
    failed = [p.name for p in scenarios if subprocess.run([sys.executable, str(p)], timeout=600).returncode]
    if failed:
        print("FAILED: " + ", ".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
