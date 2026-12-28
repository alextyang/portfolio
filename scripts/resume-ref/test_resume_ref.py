import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import shutil
import struct
import sys
import tempfile
import time
import unittest
from unittest import mock

import resume_ref as ref
pypdf = ref.pdf_library()
from pypdf.generic import (ArrayObject, ByteStringObject, DecodedStreamObject,
                           DictionaryObject, FloatObject, NameObject,
                           TextStringObject)


def fixture(path, uris=None, shared=False, signed=False, encrypted=False):
    writer = pypdf.PdfWriter()
    actions = []
    for page_number in range(2):
        page = writer.add_blank_page(width=612, height=792)
        stream = DecodedStreamObject()
        stream.set_data(b"q 0 0 0 rg 20 20 100 100 re f Q\n")
        page[NameObject("/Contents")] = writer._add_object(stream)
        annotations = ArrayObject()
        for uri in uris or ["https://alexya.ng/", "https://github.com/alextyang"]:
            if page_number and shared:
                action_ref = actions[len(annotations)]
            else:
                value = ByteStringObject(uri) if isinstance(uri, bytes) else TextStringObject(uri)
                action = DictionaryObject({NameObject("/S"): NameObject("/URI"), NameObject("/URI"): value})
                action_ref = writer._add_object(action)
                actions.append(action_ref)
            annot = DictionaryObject({NameObject("/Type"): NameObject("/Annot"), NameObject("/Subtype"): NameObject("/Link"),
                                      NameObject("/Rect"): ArrayObject([FloatObject(x) for x in (10, 10, 200, 30)]),
                                      NameObject("/A"): action_ref})
            annotations.append(writer._add_object(annot))
        page[NameObject("/Annots")] = writer._add_object(annotations)
    if signed:
        writer._root_object[NameObject("/Perms")] = DictionaryObject({NameObject("/DocMDP"): DictionaryObject({NameObject("/Type"): NameObject("/Sig")})})
    if encrypted:
        writer.encrypt("test-password")
    with path.open("wb") as output:
        writer.write(output)


def compressed_fixture(path, hybrid=False):
    """One link annotation lives only inside /ObjStm, not as a direct object."""
    objects = {
        1: b"<< /Type /Catalog /Pages 2 0 R >>",
        2: b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        3: b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 5 0 R /Annots [4 0 R] >>",
        5: b"<< /Length 0 >>\nstream\n\nendstream",
        7: b"<< /Producer (Compressed fixture) >>",
    }
    compressed = b"4 0 << /Type /Annot /Subtype /Link /Rect [10 10 200 30] /A << /S /URI /URI (https://alexya.ng/) >> >>"
    objects[6] = (b"<< /Type /ObjStm /N 1 /First 4 /Length " + str(len(compressed)).encode() + b" >>\nstream\n" + compressed + b"\nendstream")
    output = io.BytesIO(b"%PDF-1.5\n")
    output.seek(0, 2)
    offsets = {}
    for number, body in sorted(objects.items()):
        offsets[number] = output.tell()
        output.write(("%d 0 obj\n" % number).encode() + body + b"\nendobj\n")
    offsets[8] = output.tell()
    entries = []
    for number in range(9):
        if number == 4:
            entries.append(struct.pack(">BQH", 2, 6, 0))
        elif number in offsets:
            entries.append(struct.pack(">BQH", 1, offsets[number], 0))
        else:
            entries.append(struct.pack(">BQH", 0, 0, 65535))
    xref_data = b"".join(entries)
    output.write(b"8 0 obj\n<< /Type /XRef /Size 9 /Root 1 0 R /Info 7 0 R /ID [(fixture-id) (fixture-id)] /W [1 8 2] /Index [0 9] /Length " + str(len(xref_data)).encode() + b" >>\nstream\n" + xref_data + b"\nendstream\nendobj\n")
    newest = offsets[8]
    if hybrid:
        newest = output.tell()
        output.write(b"xref\n0 1\n0000000000 65535 f \n")
        for number, offset in sorted(offsets.items()):
            output.write(("%d 1\n%010d 00000 n \n" % (number, offset)).encode())
        output.write(("trailer\n<< /Size 9 /Root 1 0 R /Info 7 0 R /XRefStm %d >>\n" % offsets[8]).encode())
    output.write(("startxref\n%d\n%%%%EOF\n" % newest).encode())
    path.write_bytes(output.getvalue())


PDFKIT_SCRIPT = r'''ObjC.import('Foundation'); ObjC.import('PDFKit');
function run(argv) {
    var doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
    if (doc.isNil()) throw Error('PDFKit could not open PDF');
    var urls = [];
    for (var p = 0; p < doc.pageCount; p++) {
        var annotations = doc.pageAtIndex(p).annotations;
        for (var i = 0; i < annotations.count; i++) {
            var url = annotations.objectAtIndex(i).URL;
            if (!url.isNil()) urls.push(ObjC.unwrap(url.absoluteString));
        }
    }
    return JSON.stringify(urls);
}'''


def links(path):
    return [ref.uri_text(a["/URI"]) for a in ref.link_actions(pypdf.PdfReader(path))]


class Names(unittest.TestCase):
    def test_names(self):
        cases = {
            "AlexanderYang_Resume_IDME_tailored.docx": "idme",
            "AlexanderYang_Resume_Acme_Corp (2).docx": "acme-corp",
            "AlexanderYang-Resume-CXLead.docx": "cxlead",
            "Resume - AlexanderYang - DigitalMarketingRosenberg.docx": "digitalmarketingrosenberg",
            "AlexanderYang_Resume.docx": "",
            "Alex Yang Resume CV Final.docx": "",
            "Alexander_Yang_Resume_ACME_2026-12-27_v2_updated.docx": "acme",
            "Alex-Yang_Resume_Acme (1) copy 2 20261227 final.docx": "acme",
            "Alexander Yang Resume New.Co & Sons Draft.docx": "new-co-sons",
            "AlexanderYang_Resume_" + "A" * 70 + ".docx": "a" * 50,
            "AlexanderYang_Resume___ACME---Corp__revision.docx": "acme-corp",
            "AlexanderYang_Resume_Acme_copy_2_12-27-2026_v2.docx": "acme",
            "Alex.Yang_Resume_Acme_2026_12_27_export.docx": "acme",
            "AlexanderYang_Resume_Acme_December_27_2026_v2.1.docx": "acme",
            "AlexanderYang_Resume_Acme_27th-Dec-2026_version_2.docx": "acme",
            "AlexanderYang_Resume_Acme_2026-12.docx": "acme",
            "AlexanderYang_Resume_New Relic.docx": "new-relic",
            "AlexanderYang_Resume_Scale AI final2.docx": "scale-ai",
            "AlexanderYang_Resume_before_chronology.docx": "",
            "AlexanderYang_Resume_BASE.docx": "",
            "AlexanderYang_Resume_new.docx": "",
            "AlexanderYang_Resume_IDme.docx": "idme",
            "AlexanderYang_Resume_draft3_Acme_copy2_rev3_v2.docx": "acme",
            "AlexanderYang_Resume_New_final2.docx": "",
            "AlexanderYang_Resume_Acme_new_ideas_final.docx": "acme-new-ideas",
        }
        for name, expected in cases.items():
            with self.subTest(name=name):
                self.assertEqual(ref.company_from_name(name), expected)

    def test_urls(self):
        for host in ["alexya.ng", "www.alexya.ng", "alex.garden", "www.alex.garden", "ALEXYA.NG", "WWW.ALEX.GARDEN"]:
            for scheme in ["http", "https", "HTTPS"]:
                base = scheme + "://" + host
                cases = {
                    base: base + "/?ref=idme",
                    base + "/portfolio": base + "/portfolio?ref=idme",
                    base + "/foo/?a=1%202&b=%2f#frag": base + "/foo/?a=1%202&b=%2f&ref=idme#frag",
                    base + "?ref=old&a=one+two#x": base + "/?ref=idme&a=one+two#x",
                    base + "/?ref=old&ref=again&x=#": base + "/?ref=idme&x=#",
                    base + "/?%72ef=old&x=2": base + "/?ref=idme&x=2",
                    base + "#hey": base + "/?ref=idme#hey",
                }
                for old, expected in cases.items():
                    with self.subTest(url=old):
                        self.assertEqual(ref.rewrite_uri(old, "idme"), expected)
                        self.assertEqual(ref.rewrite_uri(expected, "idme"), expected)
        for uri in ["https://genre.alex.garden/explorer/", "https://assets.alexya.ng/", "mailto:alex@alexya.ng", "https://alexya.ng.evil.com/", "https://github.com/alextyang", "ftp://alexya.ng/", "bad URL"]:
            self.assertEqual(ref.rewrite_uri(uri, "idme"), uri)


class Integration(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.downloads = self.root / "Downloads"
        self.docs = self.root / "Resumes"
        self.downloads.mkdir()
        self.docs.mkdir()
        self.state = self.root / "state.json"
        self.pdf = self.downloads / "AlexanderYang_Resume.pdf"
        self.doc = self.downloads / "AlexanderYang_Resume_IDME_tailored.docx"
        self.doc.touch()
        self.args = ["--downloads", str(self.downloads), "--docx-dir", str(self.docs), "--state", str(self.state), "--no-notify", "--stable-seconds", "0.01", "--timeout", "2.0"]

    def tearDown(self):
        self.temp.cleanup()

    def run_tagger(self, *extra):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            with mock.patch.object(sys, "argv", ["resume_ref.py"] + self.args + list(extra)):
                code = ref.main()
        self.assertEqual(code, 0)
        return output.getvalue()

    def test_first_run_noop_and_new_export_retag(self):
        fixture(self.pdf)
        original = self.pdf.read_bytes()
        self.assertIn("Initial scan", self.run_tagger())
        self.assertEqual(original, self.pdf.read_bytes())
        with mock.patch.object(ref, "pdf_library", side_effect=AssertionError("must not import")):
            self.assertEqual(self.run_tagger(), "")
        fixture(self.pdf)
        self.assertIn("ref=idme", self.run_tagger())
        self.assertEqual(links(self.pdf)[0], "https://alexya.ng/?ref=idme")
        self.assertEqual(self.run_tagger(), "")
        new_doc = self.docs / "AlexanderYang_Resume_Acme_Corp.docx"
        new_doc.touch()
        os.utime(new_doc, ns=(time.time_ns() + 1000000000,) * 2)
        # Overwrite the same filename with an export containing its earlier ref.
        fixture(self.pdf, ["https://alexya.ng/?ref=idme&x=%20#z"])
        self.assertIn("ref=acme-corp", self.run_tagger())
        self.assertEqual(links(self.pdf)[0], "https://alexya.ng/?ref=acme-corp&x=%20#z")
        self.assertEqual(self.run_tagger(), "")

    def test_first_scan_empty_then_new(self):
        self.run_tagger()
        fixture(self.pdf)
        self.assertIn("ref=idme", self.run_tagger())

    def test_explicit_dry_run_writes_nothing(self):
        fixture(self.pdf)
        original = self.pdf.read_bytes()
        self.assertIn("dry-run", self.run_tagger("--file", str(self.pdf), "--dry-run"))
        self.assertEqual(self.pdf.read_bytes(), original)
        self.assertFalse(self.state.exists())
        self.assertFalse(self.state.with_name("state.json.lock").exists())

    def test_no_company_retries_when_docx_changes(self):
        self.run_tagger()
        fixture(self.pdf)
        nameless = self.docs / "AlexanderYang_Resume.docx"
        nameless.touch()
        original = self.pdf.read_bytes()
        self.assertIn("no company", self.run_tagger())
        self.assertEqual(self.pdf.read_bytes(), original)
        self.assertNotIn(str(self.pdf), json.loads(self.state.read_text())["handled"])
        self.assertEqual(self.run_tagger(), "")
        nameless.rename(self.docs / "AlexanderYang_Resume_CXLead.docx")
        self.assertIn("ref=cxlead", self.run_tagger())

    def test_word_lock_and_nonresume_files_ignored(self):
        lock = self.docs / "~$AlexanderYang_Resume_Wrong.docx"
        lock.touch()
        fixture(self.pdf)
        self.assertIn("ref=idme", self.run_tagger("--file", str(self.pdf)))
        fixture(self.downloads / ".Hidden_resume.pdf")
        fixture(self.downloads / "other.pdf")
        (self.downloads / "folder_resume.pdf").mkdir()
        self.assertEqual(self.run_tagger(), "")

    def test_shared_byte_and_other_links_on_every_page(self):
        uris = [b"https://ALEXYA.NG?ref=old&x=1#z", "http://www.alex.garden/works?print=1", "https://genre.alex.garden/explorer/", "https://assets.alexya.ng/about/a", "mailto:alex@example.com"]
        fixture(self.pdf, uris, shared=True)
        before = self.pdf.read_bytes()
        self.run_tagger("--file", str(self.pdf))
        after = links(self.pdf)
        self.assertEqual(after[:5], ["https://ALEXYA.NG/?ref=idme&x=1#z", "http://www.alex.garden/works?print=1&ref=idme"] + uris[2:])
        self.assertEqual(after[:5], after[5:])
        self.assertTrue(self.pdf.read_bytes().startswith(before))
        reader = pypdf.PdfReader(self.pdf)
        self.assertEqual(reader.pages[0]["/Annots"][0].get_object()["/A"].indirect_reference,
                         reader.pages[1]["/Annots"][0].get_object()["/A"].indirect_reference)

    def test_inode_xattrs_and_birthtime_preserved(self):
        fixture(self.pdf)
        attr = "com.portfolio.resume-ref-test" if sys.platform == "darwin" else "user.resume-ref-test"
        if sys.platform == "darwin":
            subprocess.run(["/usr/bin/xattr", "-w", attr, "preserve me", str(self.pdf)], check=True)
        else:
            os.setxattr(self.pdf, attr, b"preserve me")
        before = self.pdf.stat()
        self.assertIn("ref=idme", self.run_tagger("--file", str(self.pdf)))
        self.assertEqual(links(self.pdf)[0], "https://alexya.ng/?ref=idme")
        after = self.pdf.stat()
        self.assertEqual(before.st_ino, after.st_ino)
        if sys.platform == "darwin":
            value = subprocess.check_output(["/usr/bin/xattr", "-p", attr, str(self.pdf)]).rstrip(b"\n")
        else:
            value = os.getxattr(self.pdf, attr)
        self.assertEqual(value, b"preserve me")
        if sys.platform == "darwin":
            self.assertEqual(before.st_birthtime, after.st_birthtime)

    def test_signed_encrypted_and_no_links_unchanged(self):
        for options, reason in [({"signed": True}, "signed PDF"), ({"encrypted": True}, "encrypted PDF"), ({"uris": ["mailto:a@b.com"]}, "no portfolio links")]:
            fixture(self.pdf, **options)
            original = self.pdf.read_bytes()
            self.assertIn(reason, self.run_tagger("--file", str(self.pdf)))
            self.assertEqual(original, self.pdf.read_bytes())

    def test_incomplete_export_not_handled(self):
        self.run_tagger()
        self.pdf.write_bytes(b"%PDF-incomplete")
        self.assertIn("not ready", self.run_tagger("--timeout", "0.15"))
        self.assertNotIn(str(self.pdf), json.loads(self.state.read_text())["handled"])
        fixture(self.pdf)
        self.assertIn("ref=idme", self.run_tagger())

    def test_concurrent_run_returns_without_work(self):
        fixture(self.pdf)
        with ref.locked(self.state, False):
            self.assertEqual(self.run_tagger("--file", str(self.pdf)), "")
        self.assertFalse(self.state.exists())

    def test_changed_before_write_rejected(self):
        fixture(self.pdf)
        original = self.pdf.read_bytes()
        sig = ref.signature(self.pdf)
        self.pdf.write_bytes(original + b"\nchanged")
        with self.assertRaisesRegex(ValueError, "changed before write"):
            ref.write_in_place(self.pdf, original, b"bad", sig)
        self.assertEqual(self.pdf.read_bytes(), original + b"\nchanged")

    def test_already_tagged_does_not_append_or_duplicate(self):
        fixture(self.pdf, ["https://alexya.ng/?ref=idme&x=2"])
        original = self.pdf.read_bytes()
        self.run_tagger("--file", str(self.pdf))
        self.assertEqual(self.pdf.read_bytes(), original)
        self.assertEqual(links(self.pdf)[0], "https://alexya.ng/?ref=idme&x=2")

    def test_no_docx_waits_and_only_docx_change_does_not_retag_handled(self):
        self.doc.unlink()
        self.run_tagger()
        fixture(self.pdf)
        self.assertIn("none found", self.run_tagger())
        self.doc.touch()
        self.assertIn("ref=idme", self.run_tagger())
        original = self.pdf.read_bytes()
        newer = self.docs / "AlexanderYang_Resume_NewCompany.docx"
        newer.touch()
        self.assertEqual(self.run_tagger(), "")
        self.assertEqual(original, self.pdf.read_bytes())

    def test_dryrun_preserves_existing_state(self):
        self.run_tagger()
        fixture(self.pdf)
        original = self.pdf.read_bytes()
        state = self.state.read_bytes()
        self.assertIn("dry-run", self.run_tagger("--dry-run"))
        self.assertEqual(self.state.read_bytes(), state)
        self.assertEqual(self.pdf.read_bytes(), original)

    def test_identity_change_since_read_rejected(self):
        fixture(self.pdf)
        original = self.pdf.read_bytes()
        info = self.pdf.stat()
        expected = ref.signature(self.pdf) + [info.st_dev, info.st_ino]
        replacement = self.root / "replacement.pdf"
        replacement.write_bytes(original)
        os.utime(replacement, ns=(info.st_atime_ns, info.st_mtime_ns))
        os.replace(replacement, self.pdf)
        with self.assertRaisesRegex(ValueError, "replaced since read"):
            ref.write_in_place(self.pdf, original, b"bad", expected)
        self.assertEqual(self.pdf.read_bytes(), original)

    def test_failed_write_restores_original(self):
        fixture(self.pdf)
        original = self.pdf.read_bytes()
        sig = ref.signature(self.pdf)
        real_fsync = os.fsync
        calls = []

        def fail_once(fd):
            calls.append(fd)
            if len(calls) == 1:
                raise OSError("simulated flush failure")
            return real_fsync(fd)

        with mock.patch.object(os, "fsync", side_effect=fail_once):
            with self.assertRaisesRegex(OSError, "simulated"):
                ref.write_in_place(self.pdf, original, original + b"modified", sig)
        self.assertEqual(self.pdf.read_bytes(), original)

    def test_explicit_then_first_folder_scan_seeds_older_files(self):
        older = self.downloads / "Older_Resume.pdf"
        fixture(older)
        old_bytes = older.read_bytes()
        fixture(self.pdf)
        self.assertIn("ref=idme", self.run_tagger("--file", str(self.pdf)))
        self.assertFalse(json.loads(self.state.read_text())["seeded"])
        self.assertEqual(self.run_tagger(), "")
        state = json.loads(self.state.read_text())
        self.assertTrue(state["seeded"])
        self.assertEqual(old_bytes, older.read_bytes())
        self.assertIn(str(self.pdf.resolve()), state["handled"])
        self.assertIn(str(older.resolve()), state["handled"])
        self.assertEqual(self.run_tagger(), "")

    def test_explicit_file_canonical_parent_and_symlink_refused(self):
        fixture(self.pdf)
        alias = self.root / "alias"
        alias.symlink_to(self.downloads, target_is_directory=True)
        self.run_tagger("--file", str(alias / self.pdf.name))
        self.assertIn(str(self.pdf.resolve()), json.loads(self.state.read_text())["handled"])
        link = self.downloads / "Link_Resume.pdf"
        link.symlink_to(self.pdf)
        with contextlib.redirect_stderr(io.StringIO()):
            with mock.patch.object(sys, "argv", ["resume_ref.py"] + self.args + ["--file", str(link)]):
                self.assertEqual(ref.main(), 1)

    def test_compressed_object_and_hybrid_incremental_formats(self):
        for hybrid in (False, True):
            with self.subTest(hybrid=hybrid):
                compressed_fixture(self.pdf, hybrid)
                reader = pypdf.PdfReader(self.pdf)
                self.assertIn(4, reader.xref_objStm)
                self.assertEqual(ref.newest_xref_is_stream(reader, pypdf), not hybrid)
                original = self.pdf.read_bytes()
                self.assertIn("ref=idme", self.run_tagger("--file", str(self.pdf)))
                self.assertTrue(self.pdf.read_bytes().startswith(original))
                reader = pypdf.PdfReader(self.pdf, strict=True)
                self.assertEqual(ref.newest_xref_is_stream(reader, pypdf), not hybrid)
                self.assertEqual(links(self.pdf), ["https://alexya.ng/?ref=idme"])
                self.assertEqual(reader.metadata.producer, "Compressed fixture")
                if not hybrid:
                    stream = reader.stream
                    stream.seek(reader._startxref)
                    number, _ = reader.read_object_header(stream)
                    section = pypdf.generic.read_object(stream, reader)
                    self.assertEqual(section["/W"], [1, 8, 2])
                    self.assertIn(number, section["/Index"][::2])
                    self.assertNotIn("/Filter", section)
                    self.assertNotIn("/XRefStm", section)

    @unittest.skipUnless(sys.platform == "darwin" and Path("/usr/bin/osascript").exists(), "macOS JXA unavailable")
    def test_pdfkit_reads_classic_stream_and_hybrid_links(self):
        probe = subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", "ObjC.import('PDFKit'); 'ready'"], capture_output=True, text=True)
        if probe.returncode:
            self.skipTest("PDFKit/JXA unavailable: " + probe.stderr)
        for kind in ("classic", "stream", "hybrid"):
            with self.subTest(kind=kind):
                if kind == "classic":
                    fixture(self.pdf)
                    expected = ["https://alexya.ng/?ref=idme", "https://github.com/alextyang"] * 2
                else:
                    compressed_fixture(self.pdf, hybrid=kind == "hybrid")
                    expected = ["https://alexya.ng/?ref=idme"]
                self.assertIn("ref=idme", self.run_tagger("--file", str(self.pdf)))
                result = subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", PDFKIT_SCRIPT, str(self.pdf)], capture_output=True, text=True, timeout=30)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads(result.stdout), expected)

    def test_deep_outline_signature_scan_is_iterative(self):
        fixture(self.pdf)
        reader = pypdf.PdfReader(self.pdf)
        outlines = DictionaryObject()
        reader.trailer["/Root"][NameObject("/Outlines")] = outlines
        for _ in range(1500):
            item = DictionaryObject({NameObject("/Title"): TextStringObject("outline")})
            outlines[NameObject("/Next")] = item
            outlines = item
        self.assertFalse(ref.is_signed(reader))
        outlines[NameObject("/FT")] = NameObject("/Sig")
        self.assertTrue(ref.is_signed(reader))

    def test_settled_unreadable_export_stays_quiet_until_changed(self):
        self.run_tagger()
        self.pdf.write_bytes(b"%PDF-truncated")
        self.assertIn("not ready", self.run_tagger("--timeout", "0.15"))
        state = json.loads(self.state.read_text())
        self.assertEqual(state["pending"][str(self.pdf.resolve())]["pdf"], ref.signature(self.pdf))
        with mock.patch.object(ref, "stable_pdf", side_effect=AssertionError("must not retry")):
            self.assertEqual(self.run_tagger(), "")
        fixture(self.pdf)
        self.assertIn("ref=idme", self.run_tagger())

    def test_still_growing_export_retries_next_invocation(self):
        self.run_tagger()
        self.pdf.write_bytes(b"%PDF-growing")
        real_signature = ref.signature
        calls = []
        def growing(path):
            value = real_signature(path)
            if path == self.pdf.resolve():
                calls.append(None)
                return [value[0] + len(calls), value[1]]
            return value
        with mock.patch.object(ref, "signature", side_effect=growing):
            self.assertIn("not ready", self.run_tagger("--timeout", "0.08"))
        self.assertNotIn(str(self.pdf.resolve()), json.loads(self.state.read_text())["pending"])
        fixture(self.pdf)
        self.assertIn("ref=idme", self.run_tagger())

    def test_settled_signature_used_for_deterministic_skip(self):
        self.run_tagger()
        fixture(self.pdf)
        real_stable = ref.stable_pdf
        def settled(path, *args):
            fixture(path, signed=True)
            return real_stable(path, *args)
        with mock.patch.object(ref, "stable_pdf", side_effect=settled):
            self.assertIn("signed PDF", self.run_tagger())
        state = json.loads(self.state.read_text())
        self.assertEqual(state["pending"][str(self.pdf.resolve())]["pdf"], ref.signature(self.pdf))
        self.assertEqual(self.run_tagger(), "")

    def test_second_export_arriving_during_pass_is_handled(self):
        self.run_tagger()
        fixture(self.pdf)
        second = self.downloads / "Second_Resume.pdf"
        real_update = ref.updated_pdf
        def arriving(*args):
            if not second.exists():
                fixture(second)
            return real_update(*args)
        with mock.patch.object(ref, "updated_pdf", side_effect=arriving):
            output = self.run_tagger()
        self.assertIn("Second_Resume.pdf: 2 portfolio links tagged ref=idme", output)
        self.assertEqual(links(second)[0], "https://alexya.ng/?ref=idme")
        self.assertEqual(self.run_tagger(), "")

    def test_build_replaces_stale_vendor_and_preserves_it_on_failure(self):
        folder = self.root / "build"
        folder.mkdir()
        source = Path(__file__).resolve().parent
        shutil.copy(source / "build.sh", folder / "build.sh")
        (folder / "requirements.txt").touch()
        vendor = folder / "vendor"
        vendor.mkdir()
        (vendor / "stale").touch()
        fake = folder / "fake-python"
        fake.write_text('#!/usr/bin/python3\nimport os,sys\nfrom pathlib import Path\nif os.environ.get("FAIL_BUILD"): sys.exit(1)\np=Path(sys.argv[sys.argv.index("--target")+1]); p.mkdir(); (p/"fresh").touch()\n')
        fake.chmod(0o755)
        env = dict(os.environ, RESUME_REF_BUILD_PYTHON=str(fake), FAIL_BUILD="1")
        result = subprocess.run(["/bin/sh", str(folder / "build.sh")], env=env)
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue((vendor / "stale").exists())
        env.pop("FAIL_BUILD")
        subprocess.run(["/bin/sh", str(folder / "build.sh")], env=env, check=True)
        self.assertFalse((vendor / "stale").exists())
        self.assertTrue((vendor / "fresh").exists())
        self.assertEqual(list(folder.glob(".vendor-build.*")), [])

    def test_notification_argument_is_not_script(self):
        message = 'ACME "quoted" \\ company'
        with mock.patch.object(subprocess, "run") as run:
            ref.notify(message, True)
        argv = run.call_args.args[0]
        self.assertEqual(argv[-1], message)
        self.assertNotIn(message, argv[2])


if __name__ == "__main__":
    unittest.main()
