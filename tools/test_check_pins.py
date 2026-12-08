"""Tests for check-pins.py (the weekly dependency check): reading install.sh's pins and comparing them with the newest
releases. Run: python3 -m unittest tools/test_check_pins.py"""
import importlib.util
import os
import unittest

_spec = importlib.util.spec_from_file_location("check_pins", os.path.join(os.path.dirname(__file__), "check-pins.py"))
pins = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pins)

INSTALL = """
NODE_VERSION=v24.22.3
NODE_SHA256=abc
UV_VERSION=0.13.8
PY_VERSION=3.12.16
LAZ_PY_VERSION=2.7.0+0.8.2 # laspy+lazrs, for the LAZ export
SCIPY_VERSION=1.18.1 # nearest neighbours
"""


class PinsTest(unittest.TestCase):
    def test_reads_the_pins_of_install_sh(self):
        self.assertEqual(pins.read_pins(INSTALL), {
            "Node.js": "24.22.3", "uv": "0.13.8", "Python": "3.12.16",
            "laspy": "2.7.0", "lazrs": "0.8.2", "scipy": "1.18.1",
        })

    def test_a_missing_pin_is_an_error_not_a_silent_skip(self):
        with self.assertRaises(ValueError):
            pins.read_pins(INSTALL.replace("UV_VERSION=0.13.8", ""))

    def test_versions_compare_as_numbers(self):
        self.assertTrue(pins.newer("1.10.0", "1.9.9"))
        self.assertFalse(pins.newer("1.9.9", "1.10.0"))
        self.assertFalse(pins.newer("2.7.0", "2.7.0"))
        self.assertTrue(pins.newer("0.14.0", "0.13.8"))

    def test_node_newest_in_the_same_major_and_whether_a_newer_one_is_a_security_release(self):
        index = [
            {"version": "v25.1.0", "security": False},
            {"version": "v24.23.1", "security": False},
            {"version": "v24.23.0", "security": True},
            {"version": "v24.22.3", "security": False},
            {"version": "v24.22.2", "security": True},
        ]
        self.assertEqual(pins.node_newest(index, "24.22.3"), ("24.23.1", True))
        self.assertEqual(pins.node_newest(index, "24.23.1"), ("24.23.1", False))

    def test_python_newest_of_the_same_minor_that_uv_downloads_for_linux_x86_64(self):
        meta = {
            "cpython-3.12.17-linux-x86_64-gnu": {}, "cpython-3.12.18-darwin-aarch64-none": {},
            "cpython-3.12.16-linux-x86_64-gnu": {}, "cpython-3.13.5-linux-x86_64-gnu": {},
            "cpython-3.12.19rc1-linux-x86_64-gnu": {}, "pypy-3.12.1-linux-x86_64-gnu": {},
        }
        self.assertEqual(pins.python_newest(meta, "3.12.16"), "3.12.17")

    def test_the_report_lists_only_what_is_behind(self):
        rows = [("Node.js", "24.22.3", "24.23.1", "security release"), ("uv", "0.13.8", "0.13.8", "")]
        text = pins.report(rows)
        self.assertIn("| Node.js | 24.22.3 | 24.23.1 | security release |", text)
        self.assertNotIn("| uv |", text)
        self.assertEqual(pins.report([("uv", "0.13.8", "0.13.8", "")]), "")


if __name__ == "__main__":
    unittest.main()
