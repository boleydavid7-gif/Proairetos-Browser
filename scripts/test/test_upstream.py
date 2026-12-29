#!/usr/bin/env python3
"""python3 scripts/test/test_upstream.py"""
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("upstream", Path(__file__).resolve().parents[1] / "vela-upstream.py")
upstream = importlib.util.module_from_spec(spec)
spec.loader.exec_module(upstream)

PINNED = {"zen": "1.24.3b", "firefox": "160.0.1", "sha256": "0" * 64}
MOZILLA = {"LATEST_FIREFOX_VERSION": "160.0.1"}


def release(tag="1.24.3b", digest="sha256:" + "a" * 64, **more):
    return {"tag_name": tag, "draft": False, "prerelease": False, "assets": [{"name": upstream.ARCHIVE, "digest": digest}], **more}


class Upstream(unittest.TestCase):
    def test_current(self):
        found = upstream.compare(PINNED, release(), MOZILLA)
        self.assertEqual((found["zen_newer"], found["firefox_behind"], found["candidate"]), (False, False, None))

    def test_a_newer_release_is_a_candidate_with_its_recorded_hash(self):
        found = upstream.compare(PINNED, release("1.25b"), MOZILLA)
        self.assertEqual(found["candidate"], {"zen": "1.25b", "sha256": "a" * 64})
        self.assertTrue(upstream.compare(PINNED, release("1.24.10b"), MOZILLA)["zen_newer"])

    def test_a_newer_firefox_counts_without_a_newer_zen(self):
        self.assertTrue(upstream.compare(PINNED, release(), {"LATEST_FIREFOX_VERSION": "160.0.2"})["firefox_behind"])

    def test_answers_that_cannot_be_trusted_are_refused(self):
        for bad in (release("latest; rm -rf /"), release("1.25b", digest=None), release("1.25b", assets=[]), release("1.25b", prerelease=True), {}):
            with self.assertRaises(ValueError):
                upstream.compare(PINNED, bad, MOZILLA)
        with self.assertRaises(ValueError):
            upstream.compare(PINNED, release(), {})


if __name__ == "__main__":
    unittest.main()
