"""Command line entry point for the standalone kit."""

import argparse
import json

from . import (
    PROFILES,
    MflError,
    TimelineReader,
    __version__,
    build,
    ensure,
    export_notes,
    export_tracks,
)


def main():
    parser = argparse.ArgumentParser(prog="python3 -m mftkit")
    parser.add_argument("--version", action="version", version="MFT Kit " + __version__)
    commands = parser.add_subparsers(dest="action", required=True)
    make = commands.add_parser("build", help="create a new MFT directory")
    make.add_argument("source", help="WAV, or MP3, M4A or AIFF on macOS")
    make.add_argument("package")
    cache = commands.add_parser(
        "ensure", help="verify and reuse a sibling MFT, or build it if absent"
    )
    cache.add_argument("source", help="WAV, or MP3, M4A or AIFF on macOS")
    for command in (make, cache):
        command.add_argument("--profile", choices=PROFILES, default="auto")
    check = commands.add_parser(
        "inspect", help="validate a package and list its track IDs and maps"
    )
    check.add_argument("package")
    check.add_argument(
        "--source", "--wav", dest="source", help="also verify the original audio file"
    )
    export = commands.add_parser(
        "export", help="write a new MIDI or CSV from a performance package"
    )
    export.add_argument("package")
    export.add_argument("output", help="new .mid or .csv file outside the package")
    export.add_argument(
        "--min-strength",
        type=float,
        default=0.0,
        help="minimum attack strength, 0 to 1",
    )
    export.add_argument(
        "--min-duration-ms",
        type=float,
        default=0.0,
        help="minimum duration in milliseconds",
    )
    export.add_argument(
        "--no-bends",
        action="store_true",
        help="write equal-tempered MIDI keys without pitch bends",
    )
    tracks = commands.add_parser(
        "tracks", help="sample all regular tracks together into a new CSV"
    )
    tracks.add_argument("package")
    tracks.add_argument("output", help="new .csv file outside the package")
    tracks.add_argument(
        "--hz",
        type=int,
        default=20,
        help="integer sample rate from 1 to 100 Hz (default 20)",
    )
    tracks.add_argument("--alignment", choices=("causal", "visual"), default="causal")
    args = parser.parse_args()
    try:
        if args.action == "build":
            print(build(args.source, args.package, profile=args.profile))
        elif args.action == "ensure":
            print(ensure(args.source, profile=args.profile))
        else:
            with TimelineReader(args.package) as reader:
                if args.action == "tracks":
                    print(
                        export_tracks(
                            reader, args.output, hz=args.hz, alignment=args.alignment
                        )
                    )
                    return
                if args.action == "export":
                    print(
                        export_notes(
                            reader,
                            args.output,
                            min_strength=args.min_strength,
                            min_duration_ms=args.min_duration_ms,
                            bends=not args.no_bends,
                        )
                    )
                    return
                if args.source:
                    reader.verify_source(args.source)
                manifest = reader.manifest
                result = {
                    "schema": manifest["schema_version"],
                    "source": manifest["source"],
                    "manifest_sha256": reader.manifest_sha256,
                    "tracks": [t["id"] for t in manifest["features"]],
                    "maps": sorted(manifest.get("maps", {})),
                }
                result["track_count"] = len(manifest["features"])
                result["profile"] = "enriched" if "maps" in manifest else "combined"
                if "performance" in result["maps"]:
                    result["profile"] = "performance"
                    result["performance_notes"] = manifest["maps"]["performance"][
                        "rows"
                    ]
                if reader.import_receipt is not None:
                    result["import"] = reader.import_receipt
                print(json.dumps(result, indent=2))
    except (OSError, MflError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
