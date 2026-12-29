#!/usr/bin/env python3
"""Tag newly exported resume PDFs; Python 3.9+, with lazy, vendored pypdf."""
import argparse
import contextlib
import fcntl
import io
import itertools
import json
import logging
import os
from pathlib import Path
import re
import shlex
import shutil
import stat
import struct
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
    stem = re.sub(r"(?i)(?<![a-z])copy[\W_]+(\d+)(?![a-z0-9])", r" copy\1 ", stem)
    # Full calendar dates, compact dates, years, and numeric month/day dates.
    stem = re.sub(r"(?<!\d)(?:19|20)\d{2}[-_. /]?[01]\d[-_. /]?[0-3]\d(?!\d)", " ", stem)
    stem = re.sub(r"(?<!\d)[01]?\d[-_. /][0-3]?\d[-_. /](?:\d{4}|\d{2})(?!\d)", " ", stem)
    stem = re.sub(r"(?<!\d)(?:19|20)\d{2}[-_. /][01]\d(?!\d)", " ", stem)
    months = r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
    stem = re.sub(r"(?i)(?<![a-z])" + months + r"[\W_]+\d{1,2}(?:st|nd|rd|th)?(?!\d)", " ", stem)
    stem = re.sub(r"(?i)(?<!\d)\d{1,2}(?:st|nd|rd|th)?[\W_]+" + months + r"(?![a-z])", " ", stem)
    stem = re.sub(r"(?<!\d)(?:19|20)\d{2}(?!\d)", " ", stem)
    stem = re.sub(r"(?i)(?<![a-z0-9])(?:v|version[\W_]+)(\d+)(?:[._]\d+)*(?![a-z0-9])", r" v\1 ", stem)
    words = re.split(r"[^a-z0-9]+", stem.lower())
    working = set("resume cv tailored final draft updated update new edited edit copy export base before after chronology latest revised revision".split())
    words = [w for w in words if w]
    working_pattern = r"(?:" + "|".join(sorted(working | {"rev"})) + r")\d*|v\d+"
    def is_working(word):
        return re.fullmatch(working_pattern, word) is not None
    if all(is_working(word) for word in words):
        return ""
    while words and is_working(words[-1]):
        words.pop()
    while words and words[0] != "new" and is_working(words[0]):
        words.pop(0)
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


CODE = re.compile(r"(alexya\.ng|alex\.garden)/(portfolio|Portfolio)/[A-Za-z0-9]{1,2}\Z")
ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"


def server_command(args, *command, name=None):
    prefix = args.registration_command
    if prefix is None:
        ops = os.environ.get("RESUME_REF_OPS") or shutil.which("ops", path=os.environ.get("PATH", "") + ":/opt/homebrew/bin:/usr/local/bin")
        if not ops:
            raise ValueError("ops unavailable; referral registration will retry")
        prefix = [str(Path(ops).resolve()), "run", "--as", "ubuntu@oracle", "--", "/etc/portfolio/visits/referral.sh"]
    else:
        prefix = shlex.split(prefix)
    return subprocess.run(prefix + list(command), input=None if name is None else name + "\n", capture_output=True, text=True,
                          timeout=args.registration_timeout, check=False)


def server_referrals(args):
    result = server_command(args, "list")
    if result.returncode:
        raise ValueError("referral list unavailable; PDF left unchanged; will retry next run")
    try:
        names = json.loads(result.stdout)
        if not isinstance(names, dict) or any(not CODE.fullmatch(code) or not isinstance(name, str)
                or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name) or len(name) > 50 for code, name in names.items()):
            raise ValueError()
    except (ValueError, TypeError):
        raise ValueError("invalid referral list; PDF left unchanged; will retry next run")
    return {code: {"name": name, "registered": True} for code, name in names.items()}


def choose_code(referrals, host, company):
    host = host.lower().removeprefix("www.")
    for code, entry in referrals.items():
        if code.startswith(host + "/") and entry["name"] == company:
            return code
    for length in (1, 2):
        for segment in ("portfolio", "Portfolio"):
            for chars in itertools.product(ALPHABET, repeat=length):
                code = host + "/" + segment + "/" + "".join(chars)
                if code not in referrals:
                    referrals[code] = {"name": company, "registered": False}
                    return code
    raise ValueError("all referral codes used for " + host)


def short_uri(uri, company, referrals):
    try:
        parsed = urlsplit(uri)
        host = (parsed.hostname or "").lower()
        if parsed.scheme.lower() not in ("http", "https") or host not in HOSTS:
            return uri
        if not re.fullmatch(r"/(?:portfolio|Portfolio)(?:/[A-Za-z0-9]{1,2})?/?|/?", parsed.path):
            return rewrite_uri(uri, company)
    except ValueError:
        return uri
    code = choose_code(referrals, host, company)
    # Keep the exported host (including www), query spelling/order and fragment.
    match = re.fullmatch(r"https?://([^/?#]+)[^?#]*(?:\?([^#]*))?(#.*)?", uri, re.I | re.S)
    authority, query, fragment = match.groups()
    params = [part for part in (query.split("&") if query else [])
              if unquote_plus(part.split("=", 1)[0]) != "ref"]
    return "https://" + authority + "/" + code.split("/", 1)[1] + ("?" + "&".join(params) if params else "") + (fragment or "")


def pdf_codes(data):
    codes = set()
    if data is not None:
        for action in link_actions(pdf_library().PdfReader(io.BytesIO(data))):
            url = urlsplit(uri_text(action["/URI"]))
            code = (url.hostname or "").lower().removeprefix("www.") + url.path
            if CODE.fullmatch(code):
                codes.add(code)
    return sorted(codes)


def register_pending(args, state, state_path):
    conflicts = set()
    for code in list(state["referrals"]):
        entry = state["referrals"][code]
        if entry["registered"]:
            continue
        try:
            result = server_command(args, "set", code, name=entry["name"])
            if result.returncode == 3:
                # Keep offline reservations that do not collide with the server.
                remote = server_referrals(args)
                conflicts.update(k for k, v in state["referrals"].items()
                                 if k in remote and remote[k]["name"] != v["name"])
                for record in state.get("tagged", {}).values():
                    if conflicts.intersection(record["codes"]):
                        record["repair"] = True
                state["referrals"].update(remote)
                save_state(state_path, state)
                continue
            if result.returncode == 0:
                entry["registered"] = True
                save_state(state_path, state)
        except (OSError, subprocess.SubprocessError, ValueError):
            pass  # The durable reservation retries even with no new PDF.
    return conflicts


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
    logging.getLogger("pypdf").setLevel(logging.CRITICAL + 1)
    return pypdf


def notify(message, enabled):
    if not enabled:
        return
    script = """ObjC.import('Foundation');
var app = Application.currentApplication(); app.includeStandardAdditions = true;
var data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
var message = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
app.displayNotification(message, {withTitle: "Resume portfolio links"});"""
    try:
        subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", script], input=message, text=True,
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


class ExportNotReady(ValueError):
    def __init__(self, message, settled_signature=None):
        super().__init__(message)
        self.settled_signature = settled_signature


def stable_pdf(path, timeout=30.0, stable_seconds=1.0):
    deadline = time.monotonic() + timeout
    previous = None
    since = time.monotonic()
    error = "export has not settled"
    failed_signature = None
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
                failed_signature = current
                reader = pdf_library().PdfReader(io.BytesIO(data), strict=True)
                if not reader.is_encrypted:
                    # Force the page tree and page dictionaries to parse as well.
                    for page in reader.pages:
                        page.get("/Annots")
                return data, reader, current + [info.st_dev, info.st_ino]
        except Exception as exc:
            error = str(exc)
        time.sleep(min(0.2, max(0.01, stable_seconds), max(0, deadline - time.monotonic())))
    settled = None
    try:
        current = signature(path)
        if current == failed_signature == previous and time.monotonic() - since >= stable_seconds:
            settled = current
    except (OSError, ValueError):
        pass
    raise ExportNotReady("export not ready after %.1fs: %s" % (timeout, error), settled)


def is_signed(reader):
    seen = set()
    stack = [reader.trailer["/Root"]]
    while stack:
        obj = stack.pop()
        obj = obj.get_object() if hasattr(obj, "get_object") else obj
        identity = id(obj)
        if identity in seen:
            continue
        seen.add(identity)
        if isinstance(obj, dict):
            if obj.get("/Type") == "/Sig" or obj.get("/FT") == "/Sig" or "/ByteRange" in obj or "/DocMDP" in obj:
                return True
            stack.extend(obj.values())
        elif isinstance(obj, (list, tuple)):
            stack.extend(obj)
    return False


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


def newest_xref_is_stream(reader, pypdf):
    # pypdf 6.21 strips /Type from its merged trailer. Inspect the actual newest
    # section, not /Type or /XRefStm inherited from an earlier revision.
    stream = reader.stream
    previous_position = stream.tell()
    try:
        stream.seek(reader._startxref)
        if stream.read(4) == b"xref":
            return False  # Includes hybrid tables with /XRefStm.
        stream.seek(reader._startxref)
        reader.read_object_header(stream)
        section = pypdf.generic.read_object(stream, reader)
        return section.get("/Type") == "/XRef" and "/XRefStm" not in section
    finally:
        stream.seek(previous_position)


def incremental_writer(pypdf, original):
    class CompatibleWriter(pypdf.PdfWriter):
        def _write_increment(self, stream):
            # Keep the source's newest xref format: Quartz needs classic tables
            # for classic/hybrid sources, and streams for compressed-object PDFs.
            generic = pypdf.generic
            use_stream = newest_xref_is_stream(self._reader, pypdf)
            stream.write(b"\n")
            positions = []
            for reference in self.list_objects_in_increment():
                positions.append((reference.idnum, reference.generation, stream.tell()))
                stream.write(("%d %d obj\n" % (reference.idnum, reference.generation)).encode("ascii"))
                reference.get_object().write_to_stream(stream)
                stream.write(b"\nendobj\n")
            xref = stream.tell()
            next_number = max(int(self._reader.trailer["/Size"]), max(n for n, _, _ in positions) + 1)
            trailer = generic.DictionaryObject({
                generic.NameObject("/Size"): generic.NumberObject(next_number + int(use_stream)),
                generic.NameObject("/Root"): self.root_object.indirect_reference,
                generic.NameObject("/Prev"): generic.NumberObject(self._reader._startxref),
            })
            for key in ("/Info", "/ID"):
                if key in self._reader.trailer:
                    trailer[generic.NameObject(key)] = self._reader.trailer.raw_get(key)
            if use_stream:
                positions.append((next_number, 0, xref))
                positions.sort()
                section = generic.DecodedStreamObject()
                section.update(trailer)
                section[generic.NameObject("/Type")] = generic.NameObject("/XRef")
                section[generic.NameObject("/W")] = generic.ArrayObject([generic.NumberObject(n) for n in (1, 8, 2)])
                section[generic.NameObject("/Index")] = generic.ArrayObject([
                    generic.NumberObject(n) for number, _, _ in positions for n in (number, 1)])
                section.set_data(b"".join(struct.pack(">BQH", 1, offset, generation) for _, generation, offset in positions))
                stream.write(("%d 0 obj\n" % next_number).encode("ascii"))
                section.write_to_stream(stream)
                stream.write(b"\nendobj\n")
            else:
                stream.write(b"xref\n0 1\n0000000000 65535 f \n")
                for number, generation, offset in positions:
                    stream.write(("%d 1\n%010d %05d n \n" % (number, offset, generation)).encode("ascii"))
                stream.write(b"trailer\n")
                trailer.write_to_stream(stream)
            stream.write(("\nstartxref\n%d\n%%%%EOF\n" % xref).encode("ascii"))

    return CompatibleWriter(io.BytesIO(original), incremental=True)


def updated_pdf(original, reader, company, referrals=None):
    rewrite = rewrite_uri if referrals is None else lambda uri, name: short_uri(uri, name, referrals)
    pypdf = pdf_library()
    if reader.is_encrypted:
        raise ValueError("encrypted PDF left unchanged")
    if is_signed(reader):
        raise ValueError("signed PDF left unchanged")
    before = [(uri_text(a["/URI"]), uri_bytes(a["/URI"])) for a in link_actions(reader)]
    expected = [rewrite(text, company) for text, _ in before]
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
        new = rewrite(old, company)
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
        existing_state = state_path.exists()
        state = json.loads(state_path.read_text()) if existing_state else {"handled": {}, "pending": {}, "seeded": False}
        if "referrals" not in state:
            try:
                state["referrals"] = server_referrals(args)
            except (OSError, subprocess.SubprocessError, ValueError) as exc:
                message = "referral list unavailable; PDF left unchanged; will retry next run: " + str(exc)
                print("referral list unavailable; PDF left unchanged; will retry next run")
                notify(message, not args.no_notify and not args.dry_run)
                return 0
            if not args.dry_run:
                save_state(state_path, state)
        if not args.dry_run:
            register_pending(args, state, state_path)
            # A previous offline PDF may already carry the conflicting code.
            for key, record in state.get("tagged", {}).items():
                if record.get("repair"):
                    state["handled"].pop(key, None)
                    state["pending"].pop(key, None)
        if not args.file and not state.get("seeded", False):
            files = resume_files(downloads, ".pdf")
            for path in files:
                state["handled"].setdefault(str(path), signature(path))
            state["seeded"] = True
            if not args.dry_run:
                save_state(state_path, state)
            if not existing_state:
                print("Initial scan: recorded %d existing resume PDF(s); no files changed" % len(files))
            return 0
        state.setdefault("seeded", False)
        explicit = args.file.expanduser() if args.file else None
        if explicit:
            explicit = explicit.parent.resolve() / explicit.name
        failed_this_run = set()
        changed = False
        while True:
            files = [explicit] if explicit else resume_files(downloads, ".pdf")
            candidates = [p for p in files if str(p) not in failed_this_run and
                          (explicit or state["handled"].get(str(p)) != signature(p))]
            if not candidates:
                break
            docx = newest_docx(folders)
            doc_key = [str(docx), signature(docx)] if docx else None
            attempted = False
            for path in candidates:
                key = str(path)
                attempt = {"pdf": signature(path), "docx": doc_key}
                if not explicit and state["pending"].get(key) == attempt:
                    continue
                attempted = changed = True
                try:
                    record = state.get("tagged", {}).get(key, {})
                    original, reader, sig = stable_pdf(path, args.timeout, args.stable_seconds)
                    attempt["pdf"] = sig[:2]
                    finished = record.get("pdf") == sig[:2]
                    if finished and not record.get("repair"):
                        # The durable write record may precede handled state after interruption.
                        state["handled"][key] = sig[:2]
                        state["pending"].pop(key, None)
                        continue
                    repair = finished and record.get("repair")
                    if record and not finished:
                        state["tagged"].pop(key, None)
                    docx = newest_docx(folders)
                    attempt["docx"] = [str(docx), signature(docx)] if docx else None
                    company = record["name"] if repair else company_from_name(docx.name) if docx else ""
                    if not company:
                        raise ValueError("no company in newest resume docx (%s)" % (docx.name if docx else "none found"))
                    # Allocate and persist before any PDF write, even if verification fails.
                    for action in link_actions(reader) if not reader.is_encrypted and not is_signed(reader) else []:
                        short_uri(uri_text(action["/URI"]), company, state["referrals"])
                    if not args.dry_run:
                        save_state(state_path, state)
                    replacement, count = updated_pdf(original, reader, company, state["referrals"])
                    handled_signature = sig[:2]
                    if replacement is not None and replacement != original and not args.dry_run:
                        handled_signature = write_in_place(path, original, replacement, sig)
                    codes = pdf_codes(replacement)
                    if codes:
                        state.setdefault("tagged", {})[key] = {"name": company, "codes": codes, "pdf": handled_signature}
                    if not args.dry_run:
                        save_state(state_path, state)
                        conflicts = register_pending(args, state, state_path)
                        if conflicts.intersection(codes):
                            # Re-read our own successful write and retry once with the authoritative list.
                            original, reader, sig = stable_pdf(path, args.timeout, args.stable_seconds)
                            if sig[:2] != handled_signature:
                                state["tagged"].pop(key, None)
                                docx = newest_docx(folders)
                                company = company_from_name(docx.name) if docx else ""
                                if not company:
                                    raise ValueError("no company in newest resume docx (%s)" % (docx.name if docx else "none found"))
                            for action in link_actions(reader):
                                short_uri(uri_text(action["/URI"]), company, state["referrals"])
                            save_state(state_path, state)
                            replacement, count = updated_pdf(original, reader, company, state["referrals"])
                            handled_signature = write_in_place(path, original, replacement, sig)
                            codes = pdf_codes(replacement)
                            state["tagged"][key] = {"name": company, "codes": codes, "pdf": handled_signature, "repair": True}
                            save_state(state_path, state)
                            if register_pending(args, state, state_path).intersection(codes):
                                raise ValueError("referral allocation conflict; PDF will retry next run")
                    if codes and not args.dry_run:
                        state["tagged"][key]["repair"] = False
                    if count:
                        message = "%d portfolio link%s tagged ref=%s (from %s)" % (count, "s" if count != 1 else "", company, docx.name if docx else "saved referral")
                        if codes:
                            message = company + ": " + ", ".join(codes)
                    else:
                        message = "no portfolio links; left unchanged"
                    log_message = ("tagged %d portfolio link%s" % (count, "s" if count != 1 else "")
                                   + (": " + ", ".join(codes) if codes else "")) if count else message
                    print("resume-ref: " + ("[dry-run] " if args.dry_run else "") + log_message)
                    notify(path.name + ": " + message, not args.no_notify and not args.dry_run)
                    state["handled"][key] = handled_signature
                    state["pending"].pop(key, None)
                except Exception as exc:
                    message = str(exc)
                    if isinstance(exc, ExportNotReady):
                        log_message = "export not ready; will retry next run"
                    elif message.startswith("no company"):
                        log_message = "no company in newest resume docx" + (" (none found)" if docx is None else "")
                    elif message.startswith(("signed PDF", "encrypted PDF")):
                        log_message = "signed PDF left unchanged" if message.startswith("signed PDF") else "encrypted PDF left unchanged"
                    else:
                        log_message = "PDF update failed; will retry next run"
                    print("resume-ref: " + log_message)
                    notify(path.name + ": " + message, not args.no_notify and not args.dry_run)
                    if isinstance(exc, ExportNotReady) and exc.settled_signature is not None:
                        attempt["pdf"] = exc.settled_signature
                        state["pending"][key] = attempt
                    elif message.startswith(("no company", "signed PDF", "encrypted PDF")):
                        state["pending"][key] = attempt
                    failed_this_run.add(key)
            if explicit or not attempted:
                break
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
    parser.add_argument("--registration-command", help="Override referral.sh command prefix (for tests)")
    parser.add_argument("--registration-timeout", type=float, default=20.0)
    parser.add_argument("--timeout", type=float, default=30.0, help="Maximum export wait in seconds")
    parser.add_argument("--stable-seconds", type=float, default=1.0, help="Required unchanged interval")
    args = parser.parse_args()
    if args.docx_dir is None:
        args.docx_dir = [Path.home() / "Write/Resumes"]
    try:
        return run(args)
    except Exception as exc:
        print("resume-ref: " + type(exc).__name__ + "; unable to complete scan", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
