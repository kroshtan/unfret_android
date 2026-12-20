#!/usr/bin/env python3
"""Send the Google Play store listing text (en-US) to Play, through the Android Publisher API.

    scripts/play-listing.py            # update the listing
    scripts/play-listing.py --dry-run  # show what would change; commit nothing

The texts come from store/play/listing.en-US.md: the code blocks under "App name", "Short description" and "Full
description". One edit: edits.insert, edits.listings.get (en-US), edits.listings.patch with only the fields that
differ (title, shortDescription, fullDescription; the video and other languages are left alone), edits.commit. Play
then reviews the change, as one made in Play Console. Nothing to change: the edit is deleted and nothing is sent.

--dry-run signs in, opens an edit, reads the listing, prints what would change and deletes the edit.

The service account's key comes from PLAY_SERVICE_ACCOUNT_JSON or PLAY_SERVICE_ACCOUNT_FILE, as for
scripts/play-upload.py (whose sign-in this reuses). It is never printed.
"""

from __future__ import annotations

import argparse
import importlib.util
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LISTING = ROOT / "store/play/listing.en-US.md"
LANGUAGE = "en-US"
LIMITS = {"title": 30, "shortDescription": 80, "fullDescription": 4000}
HEADINGS = {"title": "App name", "shortDescription": "Short description", "fullDescription": "Full description"}


def load_upload():
    spec = importlib.util.spec_from_file_location("play_upload", Path(__file__).with_name("play-upload.py"))
    module = importlib.util.module_from_spec(spec)
    assert spec.loader
    spec.loader.exec_module(module)
    return module


def listing_texts(markdown: str) -> dict[str, str]:
    """The code block under each `## <heading>` of the listing file, checked against Play's limits."""
    texts = {}
    for field, heading in HEADINGS.items():
        match = re.search(rf"^## {re.escape(heading)}\b[^\n]*\n(.*?)(?=^## |\Z)", markdown, re.MULTILINE | re.DOTALL)
        block = match and re.search(r"```[a-z]*\n(.*?)\n```", match.group(1), re.DOTALL)
        if not block:
            raise ValueError(f"{LISTING.name} has no code block under '## {heading}'")
        text = block.group(1).strip()
        if not text or len(text) > LIMITS[field]:
            raise ValueError(f"{heading}: {len(text)} characters; Play takes 1 to {LIMITS[field]}")
        texts[field] = text
    return texts


def changes(current: dict, wanted: dict[str, str]) -> dict[str, str]:
    """The fields of `wanted` that differ from Play's listing (line endings and surrounding space don't count)."""

    def norm(value) -> str:
        return str(value or "").replace("\r\n", "\n").strip()

    return {key: value for key, value in wanted.items() if norm(current.get(key)) != norm(value)}


def short(text: str) -> str:
    one = text.replace("\n", " ⏎ ")
    return one if len(one) <= 160 else f"{one[:160]}… ({len(text)} characters)"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--dry-run", action="store_true", help="show what would change; commit nothing")
    args = parser.parse_args()

    up = load_upload()
    try:
        wanted = listing_texts(LISTING.read_text())
    except ValueError as e:
        up.fail(str(e))
    print("; ".join(f"{key} {len(value)} characters" for key, value in wanted.items()))

    key = up.load_key()
    work = Path(tempfile.mkdtemp(prefix="play-"))
    try:
        play = up.Play(up.access_token(key, work))
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print(f"signed in to Google Play as {key['client_email']}")

    edit = None
    try:
        edit = play.call("POST", f"{up.API}/edits", body={})["id"]
        base = f"{up.API}/edits/{edit}/listings/{LANGUAGE}"
        current = play.call("GET", base)
        patch = changes(current, wanted)
        if not patch:
            print(f"::notice::Play's {LANGUAGE} listing already has this text: nothing sent")
            return
        for field, value in patch.items():
            print(f"{field}: {short(str(current.get(field) or ''))}\n  -> {short(value)}")
        if args.dry_run:
            print(f"::notice::(dry run) would update {', '.join(patch)} of the {LANGUAGE} listing; nothing committed")
            return
        play.call("PATCH", base, body={"language": LANGUAGE, **patch})
        play.call("POST", f"{up.API}/edits/{edit}:commit")
        edit = None
        print(
            f"::notice::Play's {LANGUAGE} listing: {', '.join(patch)} updated and sent for review "
            "(Play Console, Publishing overview)"
        )
    except up.PlayError as e:
        message = str(e)
        if ":commit: HTTP 403" in message:
            message += (
                " (the service account may change releases but not the store listing: Play Console → Users and "
                "permissions → the service account → App permissions → Unfret → tick \"Manage store presence\"; "
                "docs/RELEASING.md, \"The Play listing text\")"
            )
        up.fail(message)
    finally:
        if edit:
            try:
                play.call("DELETE", f"{up.API}/edits/{edit}")
                print("edit deleted: nothing committed")
            except up.PlayError as e:
                print(f"::warning::could not delete edit {edit}: {e} (it expires on its own)")


if __name__ == "__main__":
    sys.exit(main())
