#!/usr/bin/env python3
"""Tests for scripts/import_spec.py. Writes only under a temporary directory.
Every id below is invented for the test."""
from __future__ import annotations

import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import import_spec as spec_tool  # noqa: E402

try:
    import yaml  # noqa: F401

    HAVE_YAML = True
except ImportError:
    HAVE_YAML = False

SPEC = {
    "openapi": "3.1.0",
    "info": {"title": "t", "version": "1"},
    "tags": [{"name": "Models"}, {"name": "Sandboxes"}],
    "paths": {
        "/v1/chat/completions": {
            "post": {"tags": ["Models"], "responses": {"200": {"$ref": "#/components/responses/ModelOnly"}}}
        },
        "/v1/models": {
            "get": {"tags": ["Models"], "operationId": "listModels", "responses": {"200": {"$ref": "#/components/responses/Catalog"}}}
        },
        "/v1/sandboxes": {
            "parameters": [{"$ref": "#/components/parameters/Shared"}],
            "get": {"tags": ["Sandboxes"], "responses": {"200": {"$ref": "#/components/responses/Sandboxes"}}},
        },
    },
    "webhooks": {"sandboxEvent": {"post": {"requestBody": {"$ref": "#/components/requestBodies/Event"}}}},
    "components": {
        "securitySchemes": {"bearer": {"type": "http", "scheme": "bearer"}},
        "parameters": {"Shared": {"name": "x", "in": "query"}},
        "responses": {
            "ModelOnly": {"description": "m", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ModelThing"}}}},
            "Catalog": {"description": "c", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/CatalogThing"}}}},
            "Sandboxes": {"description": "s", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Sandbox"}}}},
        },
        "requestBodies": {"Event": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/Event"}}}}},
        "schemas": {
            "ModelThing": {"type": "object"},
            "CatalogThing": {"type": "object"},
            "Sandbox": {"type": "object", "properties": {"status": {"$ref": "#/components/schemas/Status"}}},
            "Status": {"type": "string"},
            "Event": {"type": "object"},
        },
    },
}


class FilterSpecTest(unittest.TestCase):
    def test_drops_the_model_routes_and_what_only_they_use(self) -> None:
        out = spec_tool.filter_spec(SPEC)
        self.assertEqual(list(out["paths"]), ["/v1/models", "/v1/sandboxes"])
        self.assertEqual(sorted(out["components"]["schemas"]), ["CatalogThing", "Event", "Sandbox", "Status"])
        self.assertEqual(sorted(out["components"]["responses"]), ["Catalog", "Sandboxes"])
        self.assertIn("Shared", out["components"]["parameters"])
        self.assertIn("bearer", out["components"]["securitySchemes"])
        self.assertEqual([t["name"] for t in out["tags"]], ["Models", "Sandboxes"])
        self.assertIn("sandboxEvent", out["webhooks"])

    def test_a_dangling_reference_fails(self) -> None:
        broken = {**SPEC, "paths": {"/v1/x": {"get": {"responses": {"200": {"$ref": "#/components/responses/Nope"}}}}}}
        with self.assertRaises(SystemExit):
            spec_tool.filter_spec(broken)


class ScrubTest(unittest.TestCase):
    def test_ids_become_made_up_ones_of_the_same_length(self) -> None:
        real = "prj_" + "9f8e7d6c5b4a39281706f5e4"
        text = f"id: {real}\nparent: {real}\nvendor: sb-" + "07Q42ZXK3M\n"
        out = spec_tool.scrub_ids(text)
        ids = out.split()
        self.assertNotIn("9f8e7d6c", out)
        self.assertNotIn("07Q42ZXK3M", out)
        self.assertEqual(ids[1], ids[3])
        self.assertEqual(len(ids[1]), len(real))
        self.assertTrue(ids[1].startswith("prj_000000"))
        self.assertEqual(spec_tool.scrub_ids("mdw_... and prj_123 stay"), "mdw_... and prj_123 stay")
        self.assertEqual(spec_tool.scrub_ids("aud_0000a1b2 stays"), "aud_0000a1b2 stays")
        self.assertTrue(spec_tool.scrub_ids("aud_" + "7e3d9b15").startswith("aud_0000"))

    def test_other_values_are_replaced(self) -> None:
        text = (
            "examples: ['img_" + "9d2f']\nprovider_sandbox_id: " + "4a7c19de-8b2f\n"
            "example: " + "3e9a7c51-6d2b-4f80-a1c9-5b7e3d2f8a64\n"
            "sha256: " + "a3" * 32 + "\n"
            "next_cursor: QkVGT1JFX1RIRQ\nnext_cursor: '" + "2718281828459045_1414'\n"
            "at: '2026-03-14T15:09:26.535897Z'\nhost: q271.vendor.example\nport: 41421\n"
        )
        out = spec_tool.scrub_ids(text)
        for real in ("9d2f", "4a7c19de", "3e9a7c51", "a3a3a3a3", "QkVG", "2718281828", "535897", "q271", "41421"):
            self.assertNotIn(real, out)
        self.assertEqual(spec_tool.scrub_ids(out), out)
        self.assertEqual(spec_tool.real_ids(out), [])

    def test_vendor_style_ids_are_made_up(self) -> None:
        out = spec_tool.scrub_ids(
            "req_" + "011XyZqRsTuVwX9a8b7c6d5e prj_" + "01KQ7T sbx_" + "01KQ7W3R chatcmpl-" + "QwErTy987654 gen-" + "1600000000xyz"
        )
        for real in ("011XyZqR", "01KQ7T", "01KQ7W3R", "QwErTy987654", "1600000000xyz"):
            self.assertNotIn(real, out)
        self.assertIn("prj_0000", out)
        self.assertNotIn("prj_000000000000", out)
        for made_up in re.findall(r"\b(?:req|prj|sbx)_([0-9a-z]+)", out):
            self.assertTrue(made_up.startswith("0000"), made_up)


class SyntheticTest(unittest.TestCase):
    def test_examples_are_rebuilt_from_synthetic_patterns(self) -> None:
        spec = {
            "paths": {
                "/v1/keys": {
                    "examples": {
                        "k": {
                            "value": {
                                "last4": "q7R2",
                                "tokens_used": 3120,
                                "requests_remaining": 986,
                                "requests_used": 14,
                                "cost": 0.00205,
                                "status": 429,
                                "exit_code": 143,
                            }
                        }
                    }
                }
            },
            "components": {"schemas": {"S": {"properties": {"n": {"example": 1996880}}}}},
        }
        self.assertEqual(len(spec_tool.synthetic_violations(spec)), 5)
        out = spec_tool.synthesize(spec)
        value = out["paths"]["/v1/keys"]["examples"]["k"]["value"]
        self.assertEqual(
            value,
            {
                "last4": "0000",
                "tokens_used": 3000,
                "requests_remaining": 1000,
                "requests_used": 14,
                "cost": 0.002,
                "status": 429,
                "exit_code": 143,
            },
        )
        self.assertEqual(out["components"]["schemas"]["S"]["properties"]["n"]["example"], 2000000)
        self.assertEqual(spec_tool.synthetic_violations(out), [])

    def test_a_token_shaped_example_is_refused(self) -> None:
        spec = {"examples": {"a": {"value": {"ref": "x9" + "Lm4Qa7Rk", "at": "2026-11-24T18:02:11Z", "id": "prj_0000223e"}}}}
        self.assertEqual(len(spec_tool.synthetic_violations(spec)), 2)

    def test_unprefixed_ids_notes_and_internal_paths_are_removed(self) -> None:
        spec = {
            "description": "The same rule fails the price check (`docs/runbooks/x.md`).",
            "examples": {"owner": {"summary": "Two entries, shortened", "value": {"account_id": "8c1f" + "0a9e2d7b4c6f5a3e1d90"}}},
        }
        spec_tool.clean_examples(spec)
        out = spec_tool.synthesize(spec_tool.neutralize(spec))
        self.assertEqual(out["description"], "The same rule fails the price check.")
        self.assertEqual(out["examples"]["owner"]["summary"], "Two entries")
        account = out["examples"]["owner"]["value"]["account_id"]
        self.assertEqual(len(account), 24)
        self.assertTrue(account.startswith("0000"))
        self.assertEqual(spec_tool.synthetic_violations(out), [])

    def test_timestamps_become_synthetic_in_order(self) -> None:
        text = "a: '2026-11-24T18:02:11.412Z'\nb: 2026-11-23T22:14:20Z\nc: '2026-11-24T18:02:11.412Z'\nd: 2026-12-01"
        self.assertEqual(
            spec_tool.synthesize_datetimes(text),
            "a: '2026-01-01T00:01:00Z'\nb: 2026-01-01T00:00:00Z\nc: '2026-01-01T00:01:00Z'\nd: 2026-12-01",
        )

    def test_notes_placeholders_and_fractions_are_neutralized(self) -> None:
        spec = {
            "description": "A captured stream of a command. The examples below were\n"
            "captured before `request_id` was added and do not show it.",
            "examples": {
                "a": {"summary": "On Daytona (host and token replaced)", "value": {"secret": "mdw_REPLACED"}},
                "b": {"summary": "The secret is replaced here.", "value": {"at": "2026-11-24T18:02:11.412Z"}},
                "c": {"summary": "Built from a captured sandbox.", "value": {"username": "REPLACED_ONE_TIME_TOKEN"}},
                "d": {"summary": "GET /v1/keys?limit=2 (cursor shortened, first last4 replaced).", "value": {}},
            },
        }
        spec_tool.clean_examples(spec)
        out = spec_tool.neutralize(spec)
        self.assertEqual(out["description"], "A stream of a command.")
        self.assertEqual(out["examples"]["a"]["summary"], "On Daytona")
        self.assertEqual(out["examples"]["a"]["value"]["secret"], "mdw_EXAMPLE")
        self.assertEqual(out["examples"]["b"]["summary"], "Example")
        self.assertEqual(out["examples"]["b"]["value"]["at"], "2026-11-24T18:02:11Z")
        self.assertEqual(out["examples"]["c"]["summary"], "Example")
        self.assertEqual(out["examples"]["c"]["value"]["username"], "EXAMPLE_ONE_TIME_TOKEN")
        self.assertEqual(out["examples"]["d"]["summary"], "GET /v1/keys?limit=2.")
        self.assertIsNone(spec_tool.PROVENANCE.search(str(out)))

    def test_summary_notes_are_dropped(self) -> None:
        cases = {
            "No usable key for the allowed vendors (not captured live)": "No usable key for the allowed vendors",
            "Two builds just started. The status field was added by hand and not captured live.": "Two builds just started.",
            "Not captured live": "Example",
            "One model. The list fields (object, created) were added by hand and not captured live.": "One model.",
            "A command that exited with code 3": "A command that exited with code 3",
        }
        for given, want in cases.items():
            self.assertEqual(spec_tool.clean_summary(given), want)

    def test_dropped_sections(self) -> None:
        out = spec_tool.drop_sections("# T\n\n## About the examples\n\ncaptured on 2026-11-23\n\n## Versioning\n\nbeta\n")
        self.assertNotIn("captured", out)
        self.assertIn("## Versioning", out)


@unittest.skipUnless(HAVE_YAML, "needs PyYAML")
class CommandTest(unittest.TestCase):
    FULL = (
        "openapi: 3.1.0\n"
        "info: {title: t, version: '1'}\n"
        "paths:\n"
        "  /v1/sandboxes/{id}:\n"
        "    get:\n"
        "      tags: [Sandboxes]\n"
        "      responses:\n"
        "        '200':\n"
        "          description: ok\n"
        "          content:\n"
        "            application/json:\n"
        "              examples:\n"
        "                one:\n"
        "                  summary: A sandbox (captured live)\n"
        "                  value: {id: sbx_5c3e9a1f7b2d, created_at: '2026-03-14T15:09:26.535897Z', cpu_ms: 31415}\n"
    )

    def run_tool(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run([sys.executable, str(HERE / "import_spec.py"), *args], capture_output=True, text=True, check=False)

    def test_writes_a_clean_copy_with_the_source_commit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            src, out = Path(tmp) / "full.yaml", Path(tmp) / "openapi.yaml"
            src.write_text(self.FULL, encoding="utf-8")
            res = self.run_tool(str(src), "--source-commit", "abc1234", "--out", str(out))
            self.assertEqual(res.returncode, 0, res.stderr)
            text = out.read_text(encoding="utf-8")
            self.assertIn("# Source: the Meadow API spec at commit abc1234.", text)
            self.assertNotIn("5c3e9a1f", text)
            self.assertNotIn("31415", text)
            self.assertNotIn("captured", text.split("openapi:", 1)[1])
            self.assertEqual(spec_tool.problems(text.split("\n", 6)[6]), [])

    def test_usage_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "full.yaml"
            src.write_text(self.FULL, encoding="utf-8")
            self.assertEqual(self.run_tool(str(src), "--source-commit", "main").returncode, 2)
            self.assertEqual(self.run_tool(str(Path(tmp) / "missing.yaml"), "--source-commit", "abc1234").returncode, 2)


if __name__ == "__main__":
    unittest.main()
