#!/usr/bin/env python3
"""Tag newly exported resume PDFs; Python 3.9+, with lazy, vendored pypdf."""
import argparse
import contextlib
import fcntl
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time
from urllib.parse import unquote_plus, urlsplit

HOSTS = {"alexya.ng", "www.alexya.ng", "alex.garden", "www.alex.garden"}
DEFAULT_STATE = Path.home() / "Library/Application Support/portfolio-resume-ref/state.json"


def company_from_name(name):
    stem = Path(name).stem
    stem = re.sub(r"alex(?:ander)?[\W_]*yang", " ", stem, flags=re.I)
    # Resume is often joined directly to a name or company in older filenames.
    stem = re.sub(r"resume", " ", stem, flags=re.I)
    stem = re.sub(r"(?i)(?<![a-z])cv(?![a-z])", " ", stem)
    stem = re.sub(r"\(\s*\d+\s*\)", " ", stem)
    stem = re.sub(r"(?i)(?<![a-z])copy[\W_]*\d+(?![a-z0-9])", " ", stem)
    # Full calendar dates, compact dates, years, and numeric month/day dates.
    stem = re.sub(r"(?<!\d)(?:19|20)\d{2}[-_. /]?[01]\d[-_. /]?[0-3]\d(?!\d)", " ", stem)
    stem = re.sub(r"(?<!\d)[01]?\d[-_. /][0-3]?\d[-_. /](?:\d{4}|\d{2})(?!\d)", " ", stem)
    stem = re.sub(r"(?<!\d)(?:19|20)\d{2}[-_. /][01]\d(?!\d)", " ", stem)
    months = r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
    stem = re.sub(r"(?i)(?<![a-z])" + months + r"[\W_]+\d{1,2}(?:st|nd|rd|th)?(?!\d)", " ", stem)
    stem = re.sub(r"(?i)(?<!\d)\d{1,2}(?:st|nd|rd|th)?[\W_]+" + months + r"(?![a-z])", " ", stem)
    stem = re.sub(r"(?<!\d)(?:19|20)\d{2}(?!\d)", " ", stem)
    stem = re.sub(r"(?i)(?<![a-z0-9])(?:v|version[\W_]+)\d+(?:[._]\d+)*(?![a-z0-9])", " ", stem)
    words = re.split(r"[^a-z0-9]+", stem.lower())
    working = set("resume cv tailored final draft updated update new edited edit copy export base before after chronology latest revised revision".split())
    words = [w for w in words if w and w not in working and not re.fullmatch(r"v\d+", w)]
    return "-".join(words)[:50].strip("-")


def rewrite_uri(uri, company):
    """Preserve the original spelling/encoding of every component except ref."""
    try:
        parsed = urlsplit(uri)
        if parsed.scheme.lower() not in ("http", "https") or parsed.hostname.lower() not in HOSTS:
            return uri
    except (ValueError, AttributeError):
        return uri
    match = re.fullmatch(r"(https?://[^/?#]+)([^?#]*)(?:\?([^#]*))?(#.*)?", uri, re.I | re.S)
    if not match:
        return uri
    origin, path, query, fragment = match.groups()
    params = [] if not query else query.split("&")
    result = []
    replaced = False
    for param in params:
        if unquote_plus(param.split("=", 1)[0]) == "ref":
            if not replaced:
                result.append("ref=" + company)
                replaced = True
        else:
            result.append(param)
    if not replaced:
        result.append("ref=" + company)
    return origin + (path or "/") + "?" + "&".join(result) + (fragment or "")


def signature(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("not a regular file")
    return [info.st_mtime_ns, info.st_size]


def resume_files(folder, extension):
    if not folder.is_dir():
        return []
    return sorted(p for p in folder.iterdir()
                  if not p.name.startswith((".", "~$")) and "resume" in p.name.lower()
                  and p.suffix.lower() == extension and p.is_file() and not p.is_symlink())


def newest_docx(folders):
    docs = {p.resolve(): p for folder in folders for p in resume_files(folder, ".docx")}
    return max(docs.values(), key=lambda p: (p.stat().st_mtime_ns, str(p)), default=None)


def pdf_library():
    sys.path.insert(0, str(Path(__file__).resolve().parent / "vendor"))
    import pypdf
    return pypdf


def notify(message, enabled):
    if not enabled:
        return
    script = 'on run argv\n display notification (item 1 of argv) with title "Resume portfolio links"\nend run'
    try:
        subprocess.run(["/usr/bin/osascript", "-e", script, message],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5, check=False)
    except (OSError, subprocess.SubprocessError):
        pass


@contextlib.contextmanager
def locked(state_path, dry_run):
    lock_path = state_path.with_name(state_path.name + ".lock")
    if dry_run and not lock_path.exists():
        yield
        return
    if not dry_run:
        state_path.parent.mkdir(parents=True, exist_ok=True)
    with lock_path.open("rb" if dry_run else "a+b") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
            return
        yield True


def save_state(path, state):
    fd, name = tempfile.mkstemp(prefix=".state-", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w") as output:
            json.dump(state, output, sort_keys=True)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def stable_pdf(path, timeout=30.0, stable_seconds=1.0):
    deadline = time.monotonic() + timeout
    previous = None
    since = time.monotonic()
    error = "export has not settled"
    while time.monotonic() < deadline:
        try:
            current = signature(path)
            if current != previous:
                previous, since = current, time.monotonic()
            elif time.monotonic() - since >= stable_seconds:
                info = path.lstat()
                data = path.read_bytes()
                after = path.lstat()
                if signature(path) != current or (info.st_ino, info.st_dev) != (after.st_ino, after.st_dev):
                    previous = None
                    continue
                reader = pdf_library().PdfReader(io.BytesIO(data), strict=True)
                if not reader.is_encrypted:
                    # Force the page tree and page dictionaries to parse as well.
                    for page in reader.pages:
                        page.get("/Annots")
                return data, reader, current + [info.st_dev, info.st_ino]
        except Exception as exc:
            error = str(exc)
        time.sleep(min(0.2, max(0, deadline - time.monotonic())))
    raise ValueError("export not ready after %.1fs: %s" % (timeout, error))


def is_signed(reader):
    seen = set()

    def visit(obj):
        obj = obj.get_object() if hasattr(obj, "get_object") else obj
        identity = id(obj)
        if identity in seen:
            return False
        seen.add(identity)
        if isinstance(obj, dict):
            if obj.get("/Type") == "/Sig" or obj.get("/FT") == "/Sig" or "/ByteRange" in obj or "/DocMDP" in obj:
                return True
            return any(visit(value) for value in obj.values())
        if isinstance(obj, (list, tuple)):
            return any(visit(value) for value in obj)
        return False

    return visit(reader.trailer["/Root"])


def link_actions(reader):
    """Yield each link's action, including shared/indirect action dictionaries."""
    for page in reader.pages:
        annots = page.get("/Annots", [])
        for ref in annots.get_object() if hasattr(annots, "get_object") else annots:
            annot = ref.get_object()
            if annot.get("/Subtype") != "/Link" or "/A" not in annot:
                continue
            action = annot["/A"].get_object()
            if action.get("/S") == "/URI" and "/URI" in action:
                yield action


def uri_text(value):
    value = value.get_object() if hasattr(value, "get_object") else value
    if isinstance(value, bytes):
        if value.startswith((b"\xfe\xff", b"\xff\xfe")):
            return value.decode("utf-16")
        return value.decode("latin-1")
    return str(value)


def uri_bytes(value):
    value = value.get_object() if hasattr(value, "get_object") else value
    if isinstance(value, bytes):
        return bytes(value)
    try:
        return value.original_bytes
    except Exception:
        return str(value).encode("utf-8")


def incremental_writer(pypdf, original):
    class QuartzWriter(pypdf.PdfWriter):
        def _write_increment(self, stream):
            # pypdf's default xref stream triggers Quartz repair warnings on
            # these exports. A traditional incremental xref table works with
            # both Quartz's PDF 1.3 output and Word, without rewriting any page.
            # This is the only private hook; keep it covered when updating the pin.
            generic = pypdf.generic
            stream.write(b"\n")
            positions = []
            for reference in self.list_objects_in_increment():
                positions.append((reference.idnum, reference.generation, stream.tell()))
                stream.write(("%d %d obj\n" % (reference.idnum, reference.generation)).encode("ascii"))
                reference.get_object().write_to_stream(stream)
                stream.write(b"\nendobj\n")
            xref = stream.tell()
            stream.write(b"xref\n0 1\n0000000000 65535 f \n")
            for number, generation, offset in positions:
                stream.write(("%d 1\n%010d %05d n \n" % (number, offset, generation)).encode("ascii"))
            trailer = generic.DictionaryObject({
                generic.NameObject("/Size"): generic.NumberObject(max(
                    int(self._reader.trailer["/Size"]), max(n for n, _, _ in positions) + 1)),
                generic.NameObject("/Root"): self.root_object.indirect_reference,
                generic.NameObject("/Prev"): generic.NumberObject(self._reader._startxref),
            })
            for key in ("/Info", "/ID"):
                if key in self._reader.trailer:
                    trailer[generic.NameObject(key)] = self._reader.trailer.raw_get(key)
            stream.write(b"trailer\n")
            trailer.write_to_stream(stream)
            stream.write(("\nstartxref\n%d\n%%%%EOF\n" % xref).encode("ascii"))

    return QuartzWriter(io.BytesIO(original), incremental=True)


def updated_pdf(original, reader, company):
    pypdf = pdf_library()
    if reader.is_encrypted:
        raise ValueError("encrypted PDF left unchanged")
    if is_signed(reader):
        raise ValueError("signed PDF left unchanged")
    before = [(uri_text(a["/URI"]), uri_bytes(a["/URI"])) for a in link_actions(reader)]
    expected = [rewrite_uri(text, company) for text, _ in before]
    portfolio = sum(rewrite_uri(text, company) != text or
                    rewrite_uri(text, "resume-ref-probe") != text for text, _ in before)
    if not portfolio:
        return None, 0
    writer = incremental_writer(pypdf, original)
    seen = set()
    for action in link_actions(writer):
        if id(action) in seen:
            continue
        seen.add(id(action))
        old = uri_text(action["/URI"])
        new = rewrite_uri(old, company)
        if new != old:
            action[pypdf.generic.NameObject("/URI")] = pypdf.generic.TextStringObject(new)
    if not writer.list_objects_in_increment():
        return original, portfolio
    output = io.BytesIO()
    writer.write(output)
    data = output.getvalue()
    check = pypdf.PdfReader(io.BytesIO(data), strict=True)
    if len(check.pages) != len(reader.pages):
        raise ValueError("verification failed: page count changed")
    if [p.extract_text() for p in reader.pages] != [p.extract_text() for p in check.pages]:
        raise ValueError("verification failed: extracted text changed")
    after = list(link_actions(check))
    if len(before) != len(after):
        raise ValueError("verification failed: link count changed")
    for (old, raw), wanted, action in zip(before, expected, after):
        if uri_text(action["/URI"]) != wanted:
            raise ValueError("verification failed: incorrect URI")
        if wanted == old and uri_bytes(action["/URI"]) != raw:
            raise ValueError("verification failed: unchanged URI bytes changed")
    # Incremental output must retain the complete original file as its prefix.
    if not data.startswith(original):
        raise ValueError("verification failed: original PDF bytes changed")
    return data, portfolio


def write_in_place(path, original, replacement, expected):
    fd = os.open(str(path), os.O_RDWR | os.O_NOFOLLOW)
    with os.fdopen(fd, "r+b") as output:
        info = os.fstat(output.fileno())
        current = path.lstat()
        if (info.st_ino, info.st_dev) != (current.st_ino, current.st_dev):
            raise ValueError("PDF replaced before write; will retry")
        if len(expected) > 2 and [info.st_dev, info.st_ino] != expected[2:]:
            raise ValueError("PDF replaced since read; will retry")
        if [info.st_mtime_ns, info.st_size] != expected[:2] or output.read() != original:
            raise ValueError("PDF changed before write; will retry")
        # Check again immediately before the first write, after reading the bytes.
        info = os.fstat(output.fileno())
        current = path.lstat()
        if ([info.st_mtime_ns, info.st_size] != expected[:2]
                or [current.st_mtime_ns, current.st_size] != expected[:2]
                or (current.st_dev, current.st_ino) != (info.st_dev, info.st_ino)):
            raise ValueError("PDF changed before write; will retry")
        try:
            output.seek(0)
            output.write(replacement)
            output.truncate()
            output.flush()
            os.fsync(output.fileno())
            written = os.fstat(output.fileno())
            return [written.st_mtime_ns, written.st_size]
        except BaseException:
            output.seek(0)
            output.write(original)
            output.truncate()
            output.flush()
            os.fsync(output.fileno())
            raise


def run(args):
    downloads = args.downloads.expanduser().resolve()
    state_path = args.state.expanduser().resolve()
    folders = [downloads] + [p.expanduser().resolve() for p in args.docx_dir]
    with locked(state_path, args.dry_run) as acquired:
        if acquired is False:
            return 0
        state = json.loads(state_path.read_text()) if state_path.exists() else None
        files = [args.file.expanduser().absolute()] if args.file else resume_files(downloads, ".pdf")
        if state is None:
            state = {"handled": {}, "pending": {}}
            if not args.file:
                state["handled"] = {str(p): signature(p) for p in files}
                if not args.dry_run:
                    save_state(state_path, state)
                print("Initial scan: recorded %d existing resume PDF(s); no files changed" % len(files))
                return 0
        candidates = [p for p in files if args.file or state["handled"].get(str(p)) != signature(p)]
        if not candidates:
            return 0
        docx = newest_docx(folders)
        doc_key = [str(docx), signature(docx)] if docx else None
        changed = False
        for path in candidates:
            key = str(path)
            attempt = {"pdf": signature(path), "docx": doc_key}
            if not args.file and state["pending"].get(key) == attempt:
                continue
            try:
                company = company_from_name(docx.name) if docx else ""
                if not company:
                    raise ValueError("no company in newest resume docx (%s)" % (docx.name if docx else "none found"))
                original, reader, sig = stable_pdf(path, args.timeout, args.stable_seconds)
                replacement, count = updated_pdf(original, reader, company)
                handled_signature = sig[:2]
                if replacement is not None and replacement != original and not args.dry_run:
                    handled_signature = write_in_place(path, original, replacement, sig)
                if count:
                    message = "%d portfolio link%s tagged ref=%s (from %s)" % (count, "s" if count != 1 else "", company, docx.name)
                else:
                    message = "no portfolio links; left unchanged"
                print(path.name + ": " + ("[dry-run] " if args.dry_run else "") + message)
                notify(path.name + ": " + message, not args.no_notify and not args.dry_run)
                state["handled"][key] = handled_signature
                state["pending"].pop(key, None)
            except Exception as exc:
                message = str(exc)
                print(path.name + ": " + message)
                notify(path.name + ": " + message, not args.no_notify and not args.dry_run)
                # Only deterministic failures are suppressed until PDF/docx changes.
                # An unfinished export or transient IO failure always retries.
                if message.startswith(("no company", "signed PDF", "encrypted PDF")):
                    state["pending"][key] = attempt
            changed = True
        if changed and not args.dry_run:
            save_state(state_path, state)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--downloads", type=Path, default=Path.home() / "Downloads")
    parser.add_argument("--docx-dir", type=Path, action="append", help="Additional top-level docx folder; repeatable (default: ~/Write/Resumes)")
    parser.add_argument("--state", type=Path, default=DEFAULT_STATE)
    parser.add_argument("--file", type=Path, help="Handle this PDF now, bypassing first-run seeding")
    parser.add_argument("--dry-run", action="store_true", help="Report only; write no PDF, state or lock and send no notification")
    parser.add_argument("--no-notify", action="store_true")
    parser.add_argument("--timeout", type=float, default=30.0, help="Maximum export wait in seconds")
    parser.add_argument("--stable-seconds", type=float, default=1.0, help="Required unchanged interval")
    args = parser.parse_args()
    if args.docx_dir is None:
        args.docx_dir = [Path.home() / "Write/Resumes"]
    try:
        return run(args)
    except Exception as exc:
        print("resume-ref: " + str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
