# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Build the macOS redesign from a matching Daily bundle and Thunderbolt XPI."""

from collections import defaultdict
import argparse
import ast
import configparser
import difflib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

SOURCE = Path(__file__).resolve().parents[2]
ARCHIVE = Path("Contents/Resources/omni.ja")
BASE = "96f00473cd827b2ebbbe7028f288600fcad9f3ba"
DAILY = "66c997fa60f21ccfdfff4f7c45c800b4720b09df"
ADDON_ID = "thunderbolt-panel@thunderbird.net"
DISTRIBUTION_XPI = Path("Contents/Resources/distribution/extensions") / (ADDON_ID + ".xpi")
MODULE_DIR = "mailnews/db/gloda/modules/"
SEMANTIC_MODULES = (
    "GlodaSemanticCandidates.sys.mjs",
    "GlodaSemanticReranker.sys.mjs",
    "GlodaSemanticReranker.worker.mjs",
)
CALENDAR_MANIFESTS = (
    "calendar/base/jar.mn",
    "calendar/base/themes/common/jar.inc.mn",
)
CALENDAR_BUILD = "mail/components/calendar/moz.build"
MAIL_SKIN_MANIFEST = "mail/themes/shared/jar.inc.mn"


MESSENGER = "chrome/messenger/content/messenger/messenger.xhtml"
BRANDING = "mail/branding/thunderbird/"
INCLUDES = {
    "mail/components/im/content/chat-messenger.inc.xhtml": MESSENGER,
    "calendar/base/calendar.js": "defaults/pref/calendar.js",
    "calendar/base/content/calendar-context-menus-and-tooltips.inc.xhtml": MESSENGER,
    "calendar/base/content/calendar-menu-events-tasks.inc.xhtml": MESSENGER,
    "calendar/base/content/calendar-status-bar.inc.xhtml": MESSENGER,
    "calendar/base/content/calendar-tab-panels.inc.xhtml": MESSENGER,
    "calendar/base/content/calendar-today-pane.inc.xhtml": MESSENGER,
    "calendar/base/content/preferences/alarms.inc.xhtml": "chrome/messenger/content/messenger/preferences/preferences.xhtml",
    "mail/components/calendar/content/calendar.inc.xhtml": MESSENGER,
    "mail/base/content/spacesToolbar.inc.xhtml": MESSENGER,
    "mail/components/customizableui/content/panelUI.inc.xhtml": MESSENGER,
    "mail/components/unifiedtoolbar/content/unifiedToolbarTemplates.inc.xhtml": MESSENGER,
    "mail/base/content/msgHdrPopup.inc.xhtml": "chrome/messenger/content/messenger/aboutMessage.xhtml",
    "mail/base/content/msgHdrView.inc.xhtml": "chrome/messenger/content/messenger/aboutMessage.xhtml",
    "mail/components/preferences/appearance.inc.xhtml": "chrome/messenger/content/messenger/preferences/preferences.xhtml",
    "mail/components/preferences/privacy.inc.xhtml": "chrome/messenger/content/messenger/preferences/preferences.xhtml",
    "mail/base/content/templates/conversationViewTemplate.inc.xhtml": "chrome/messenger/content/messenger/about3Pane.xhtml",
    "mail/base/content/templates/messagePaneTemplate.inc.xhtml": "chrome/messenger/content/messenger/about3Pane.xhtml",
}


def git(*args, source=SOURCE):
    return subprocess.check_output(["git", *args], cwd=source)


def skin_icons(source):
    """Resolve symbolic images by their manifest path, including size variants and aliases."""
    icons = {}
    for manifest, package in ((MAIL_SKIN_MANIFEST, "classic"), (CALENDAR_MANIFESTS[1], "calendar")):
        path = source / manifest
        for target, origin in re.findall(
            r"^\s+(skin/\S+\.svg)\s+\(([^)]+/icons/[^)]+\.svg)\)\s*$", path.read_text(), re.M
        ):
            filename = (path.parent.parent / "osx" / origin).resolve().relative_to(source)
            icons[filename.as_posix()] = f"chrome/{package}/{target}"
    return icons


def new_calendar_resources():
    """Read added calendar chrome entries from the manifests used by the native build."""
    resources = {}
    for manifest in CALENDAR_MANIFESTS:
        path = SOURCE / manifest
        before = set(git("show", DAILY + ":" + manifest).decode().splitlines())
        after = set(path.read_text().splitlines())
        if before - after:
            raise ValueError(f"The overlay cannot remove or replace manifest entries in {manifest}")
        for line in after - before:
            match = re.fullmatch(r"\s+((?:content|skin)/\S+)\s+\(([^)]+)\)\s*", line)
            if not match:
                raise ValueError(f"Unsupported calendar manifest entry: {line}")
            target, origin = match.groups()
            # The shared skin manifest is included by the per-platform jar.mn.
            folder = path.parent if path.name == "jar.mn" else path.parent.parent / "osx"
            source_path = (folder / origin).resolve().relative_to(SOURCE)
            resources[source_path.as_posix()] = "chrome/calendar/" + target

    def source_modules(contents):
        for node in ast.parse(contents).body:
            if (isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Name)
                    and node.target.id == "MOZ_SRC_FILES"):
                return set(ast.literal_eval(node.value))
        raise ValueError(f"No MOZ_SRC_FILES list in {CALENDAR_BUILD}")

    modules = source_modules((SOURCE / CALENDAR_BUILD).read_text())
    for module in modules - source_modules(git("show", DAILY + ":" + CALENDAR_BUILD)):
        path = (Path(CALENDAR_BUILD).parent / module).as_posix()
        resources[path] = "moz-src/comm/" + path
    return resources


def overlay(source_path, before, after, packaged, *, context=6):
    """Apply edit hunks to preprocessed resources, rejecting ambiguous contexts."""
    is_pref_file = source_path.endswith("all-thunderbird.js") or source_path == "calendar/base/calendar.js"
    if is_pref_file:
        # Keep conditional boundaries between edits. The preprocessor emits
        # source markers there, so the shipped pref lines may be nonadjacent.
        prefixes = (b"pref(", b"#")
        before = [line for line in before.splitlines(True) if line.startswith(prefixes)]
        after = [line for line in after.splitlines(True) if line.startswith(prefixes)]
        context = 0
    else:
        before = [line for line in before.splitlines(True) if not line.startswith(b"#")]
        after = [line for line in after.splitlines(True) if not line.startswith(b"#")]
    matcher = difflib.SequenceMatcher(a=before, b=after, autojunk=False)
    for group in matcher.get_grouped_opcodes(context):
        old = b"".join(before[group[0][1]:group[-1][2]])
        new = b"".join(after[group[0][3]:group[-1][4]])
        if not old and is_pref_file and group[0][1]:
            old = before[group[0][1] - 1]
            new = old + new
        if old and packaged.count(old) != 1 and source_path.endswith(".xhtml"):
            # An include within the surrounding context expands into more lines
            # in the shipped document. Trim only unchanged lines around the edit.
            first, last = group[0], group[-1]
            left_context = first[2] - first[1] if first[0] == "equal" else 0
            right_context = last[2] - last[1] if last[0] == "equal" else 0
            trims = sorted(
                (left + right, left, right)
                for left in range(left_context + 1)
                for right in range(right_context + 1)
            )
            for _, left, right in trims:
                section = b"".join(before[first[1] + left:last[2] - right])
                if section and packaged.count(section) == 1:
                    old = section
                    new = b"".join(after[first[3] + left:last[4] - right])
                    break
        if not old or packaged.count(old) != 1:
            # Adjacent edits can straddle an expanded include. Split just this
            # group into smaller hunks and keep requiring a unique match.
            if source_path.endswith(".xhtml") and context and sum(
                op[0] != "equal" for op in group
            ) > 1:
                packaged = overlay(source_path, old, new, packaged, context=context // 2)
                continue
            raise ValueError(f"Cannot apply this source hunk uniquely: {source_path}\n{old.decode()}")
        packaged = packaged.replace(old, new, 1)
    return packaged


def get_entries(pristine, *, source=SOURCE, base=BASE, packaged_base=None,
                includes=INCLUDES, new_resources=None, manifests=()):
    names = defaultdict(list)
    for item in pristine.namelist():
        names[Path(item).name].append(item)
    changed = set(git("diff", "--name-only", "-z", base, "--", ".", ":(exclude)tools/desktop-redesign/**", source=source).decode().split("\0"))
    icons = skin_icons(source)
    changed.update(icons.keys() & set(git(
        "ls-files", "--others", "--exclude-standard", "-z", "--", "mail/themes/shared/mail/icons",
        "calendar/base/themes/common/icons", source=source
    ).decode().split("\0")))
    if packaged_base and includes:
        # These fragments share a packaged document. Include upstream edits
        # since the Daily too so its markup agrees with the shipped strings.
        changed.update(git("diff", "--name-only", "-z", packaged_base, "--", *includes, source=source).decode().split("\0"))
    entries = {name: (source / path).read_bytes()
               for path, name in (new_resources or {}).items()}
    for path in sorted(filter(None, changed)):
        if any(part in Path(path).parts for part in ("test", "tests", "docs")) or path in manifests:
            continue
        if path.startswith(("calendar/base/themes/linux/", "calendar/base/themes/windows/")):
            continue
        if new_resources and path in new_resources:
            continue
        if path in icons:
            entries[icons[path]] = (source / path).read_bytes()
            continue
        if path.startswith(BRANDING):
            filename = path.removeprefix(BRANDING)
            if filename.startswith("content/"):
                resource = "chrome/messenger/content/branding/" + Path(filename).name
            elif filename in {f"default{size}.png" for size in (32, 48, 64, 128, 256)}:
                resource = "chrome/messenger/content/branding/" + filename.replace("default", "icon", 1)
            elif filename in ("thunderbird.icns", "messengerWindow.ico", "default16.png", "default22.png", "default24.png"):
                continue
            else:
                raise ValueError(f"Unknown branding asset: {path}")
            if resource not in pristine.namelist():
                raise ValueError(f"Missing branding asset in release: {resource}")
            entries[resource] = (source / path).read_bytes()
            continue
        before = git("show", (packaged_base or base) + ":" + path, source=source)
        after = (source / path).read_bytes()
        candidates = names[Path(path).name]
        matches = [name for name in candidates if pristine.read(name) == before]
        if matches:
            for name in matches:
                entries[name] = after
            continue
        if path in includes:
            name = includes[path]
        elif path.startswith(("mail/locales/en-US/", "calendar/locales/en-US/")) and path.endswith(".ftl"):
            name = "localization/en-US/" + path.split("/locales/en-US/", 1)[1]
        elif len(candidates) == 1:
            name = candidates[0]
        else:
            mail = [name for name in candidates if name.startswith("chrome/messenger/")]
            if len(mail) != 1:
                raise ValueError(f"Cannot locate shipped resource for {path}: {candidates}")
            name = mail[0]
        current = entries.get(name, pristine.read(name))
        if path.endswith(".xhtml"):
            # The shipped markup contains only the macOS arm of platform conditionals.
            unifdef = ["unifdef", "-t", "-x2", "-DXP_MACOSX", "-UXP_WIN"]
            before = subprocess.check_output(unifdef, input=before)
            after = subprocess.check_output(unifdef, input=after)
        try:
            entries[name] = overlay(path, before, after, current)
        except ValueError:
            if not path.endswith(".xhtml") or not packaged_base:
                raise
            # A long-lived fork can move the same markup more than once. Apply
            # those edits in order when the squashed diff loses its unique anchor.
            revisions = git("log", "--format=%H", "--reverse", "--first-parent",
                            packaged_base + "..HEAD", "--", path, source=source).splitlines()
            for revision in revisions:
                intermediate = subprocess.check_output(
                    unifdef, input=git("show", revision.decode() + ":" + path, source=source)
                )
                current = overlay(path, before, intermediate, current)
                before = intermediate
            entries[name] = overlay(path, before, after, current)
    return entries


def package(daily, xpi, output):
    metadata = configparser.ConfigParser()
    metadata.read(daily / "Contents/Resources/application.ini")
    if metadata["App"]["BuildID"] != "20261123091859" or metadata["App"]["Version"] != "163.0a1":
        raise SystemExit("Provide Thunderbird Daily 163.0a1, build 20261123091859.")
    with zipfile.ZipFile(xpi) as addon:
        manifest = json.loads(addon.read("manifest.json"))
        if manifest["browser_specific_settings"]["gecko"]["id"] != ADDON_ID or addon.testzip():
            raise SystemExit("The input must be the Thunderbolt integration XPI.")
    if output.resolve() == daily.resolve():
        raise SystemExit("Choose a separate output path for the preview.")
    if output.exists():
        raise SystemExit(f"Choose a new output path; {output} already exists.")

    module_manifest = MODULE_DIR + "moz.build"
    declarations = (SOURCE / module_manifest).read_text()
    for name in SEMANTIC_MODULES:
        if f'"{name}"' not in declarations:
            raise ValueError(f"{name} is missing from the Thunderbird build manifest.")
    includes = {
        **INCLUDES,
        "mail/base/content/messenger-menubar.inc.xhtml": MESSENGER,
        "mail/base/content/spacesToolbarPin.inc.xhtml": MESSENGER,
        "mail/components/preferences/compose.inc.xhtml":
            "chrome/messenger/content/messenger/preferences/preferences.xhtml",
        "mail/components/preferences/general.inc.xhtml":
            "chrome/messenger/content/messenger/preferences/preferences.xhtml",
    }
    with tempfile.TemporaryDirectory(prefix=".thunderbolt-package-", dir=output.parent) as scratch:
        stage = Path(scratch) / output.name
        shutil.copytree(daily, stage, symlinks=True)
        with zipfile.ZipFile(daily / ARCHIVE) as pristine:
            resources = get_entries(
                pristine, source=SOURCE, base=BASE, packaged_base=DAILY, includes=includes,
                new_resources={
                    **{MODULE_DIR + n: "modules/gloda/" + n for n in SEMANTIC_MODULES},
                    "mail/modules/SpaceSidebarWidth.sys.mjs": "modules/SpaceSidebarWidth.sys.mjs",
                    **new_calendar_resources(),
                },
                manifests=(module_manifest, "mail/modules/moz.build", CALENDAR_BUILD, *CALENDAR_MANIFESTS, MAIL_SKIN_MANIFEST),
            )
            with zipfile.ZipFile(stage / ARCHIVE, "w", compression=zipfile.ZIP_DEFLATED) as packed:
                for item in pristine.infolist():
                    packed.writestr(item, resources[item.filename] if item.filename in resources else pristine.read(item))
                for name in sorted(resources.keys() - set(pristine.namelist())):
                    packed.writestr(name, resources[name])
            with zipfile.ZipFile(stage / ARCHIVE) as packed:
                if packed.testzip() or any(packed.read(name) != data for name, data in resources.items()):
                    raise ValueError("Packaged Thunderbird resources differ from the integrated source.")

        installed = stage / DISTRIBUTION_XPI
        installed.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(xpi, installed)
        subprocess.run(["codesign", "--force", "--sign", "-",
                        "--preserve-metadata=identifier,entitlements,flags,runtime", stage], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", "--verbose=1", stage], check=True)

        stage.rename(output)
    print(f"{output}\n{len(resources)} verified Thunderbird resources and Thunderbolt {manifest['version']}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("daily", type=Path, help="Pristine .app from the official November 23 Daily disk image")
    parser.add_argument("--xpi", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    options = parser.parse_args()
    package(options.daily, options.xpi, options.output)
