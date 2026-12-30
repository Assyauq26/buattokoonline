#!/usr/bin/env python3
"""Proposed tombstone for one completed StreetStore27 v1.8.1 upgrade helper.

Not installed automatically. Keep the original script, receipt and backups as
history; this entry point deliberately cannot prepare, build, activate or roll
back an installation whose supported baseline is now #87.
"""
import sys


def main():
    print("The StreetStore27 v1.8.1 -> v1.9.3 helper is retired. "
          "Preserve its receipt and backups. Use the reviewed, digest-pinned "
          "baseline #87 recovery procedure; never restore old store data.",
          file=sys.stderr)
    return 86


if __name__ == "__main__":
    raise SystemExit(main())
