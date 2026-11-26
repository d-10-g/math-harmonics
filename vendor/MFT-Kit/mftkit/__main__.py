"""Command line entry point for the standalone kit."""
import argparse
import json
import sys

from . import PROFILES, MflError, TimelineReader, __version__, build, ensure


def main():
    parser = argparse.ArgumentParser(prog="python3 -m mftkit")
    parser.add_argument("--version", action="version", version="MFT Kit " + __version__)
    commands = parser.add_subparsers(dest="action", required=True)
    make = commands.add_parser("build", help="create a new MFT directory")
    make.add_argument("source", help="WAV, or MP3, M4A or AIFF on macOS")
    make.add_argument("package")
    cache = commands.add_parser("ensure", help="verify and reuse a sibling MFT, or build it if absent")
    cache.add_argument("source", help="WAV, or MP3, M4A or AIFF on macOS")
    for command in (make, cache):
        command.add_argument("--profile", choices=PROFILES, default="auto")
    check = commands.add_parser("inspect", help="validate a package and list its track IDs and maps")
    check.add_argument("package")
    check.add_argument("--source", "--wav", dest="source", help="also verify the original audio file")
    args = parser.parse_args()
    try:
        if args.action == "build":
            print(build(args.source, args.package, profile=args.profile))
        elif args.action == "ensure":
            print(ensure(args.source, profile=args.profile))
        else:
            with TimelineReader(args.package) as reader:
                if args.source:
                    reader.verify_source(args.source)
                manifest = reader.manifest
                result = {"schema": manifest["schema_version"], "source": manifest["source"],
                          "manifest_sha256": reader.manifest_sha256,
                          "tracks": [t["id"] for t in manifest["features"]],
                          "maps": sorted(manifest.get("maps", {}))}
                if reader.import_receipt is not None:
                    result["import"] = reader.import_receipt
                print(json.dumps(result, indent=2))
    except (OSError, MflError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
