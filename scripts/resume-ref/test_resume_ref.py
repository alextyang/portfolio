import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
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
            "Alexander Yang Resume New.Co & Sons Draft.docx": "co-sons",
            "AlexanderYang_Resume_" + "A" * 70 + ".docx": "a" * 50,
            "AlexanderYang_Resume___ACME---Corp__revision.docx": "acme-corp",
            "AlexanderYang_Resume_Acme_copy_2_12-27-2026_v2.docx": "acme",
            "Alex.Yang_Resume_Acme_2026_12_27_export.docx": "acme",
            "AlexanderYang_Resume_Acme_December_27_2026_v2.1.docx": "acme",
            "AlexanderYang_Resume_Acme_27th-Dec-2026_version_2.docx": "acme",
            "AlexanderYang_Resume_Acme_2026-12.docx": "acme",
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
        self.args = ["--downloads", str(self.downloads), "--docx-dir", str(self.docs), "--state", str(self.state), "--no-notify", "--stable-seconds", "0.01", "--timeout", "0.4"]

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
        self.run_tagger("--file", str(self.pdf))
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
        self.assertIn("not ready", self.run_tagger())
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

    def test_notification_argument_is_not_script(self):
        message = 'ACME "quoted" \\ company'
        with mock.patch.object(subprocess, "run") as run:
            ref.notify(message, True)
        argv = run.call_args.args[0]
        self.assertEqual(argv[-1], message)
        self.assertNotIn(message, argv[2])


if __name__ == "__main__":
    unittest.main()
