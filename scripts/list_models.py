#!/usr/bin/env python3
"""List available models for each supported LLM provider.

Reads credentials from environment variables (or .env) without printing keys.
Usage:
    python scripts/list_models.py
    python scripts/list_models.py --provider gemini
"""
from __future__ import annotations

import argparse
import os
import sys

import httpx
from dotenv import load_dotenv

load_dotenv(override=False)

ANTHROPIC_VERSION = "2023-06-01"
PROVIDERS = ("openai", "groq", "ollama", "gemini", "anthropic")


def _key(env_name: str) -> str:
    return os.getenv(env_name, "").strip() or os.getenv("LLM_API_KEY", "").strip()


def list_provider_models(provider: str, timeout: float = 15.0) -> list[str]:
    with httpx.Client(timeout=timeout) as client:
        if provider == "openai":
            key = _key("OPENAI_API_KEY")
            if not key:
                raise RuntimeError("OPENAI_API_KEY (or LLM_API_KEY) not set")
            resp = client.get(
                "https://api.openai.com/v1/models",
                headers={"Authorization": f"Bearer {key}"},
            )
            resp.raise_for_status()
            return sorted(m["id"] for m in resp.json().get("data", []) if "id" in m)

        if provider == "groq":
            key = _key("GROQ_API_KEY")
            if not key:
                raise RuntimeError("GROQ_API_KEY (or LLM_API_KEY) not set")
            resp = client.get(
                "https://api.groq.com/openai/v1/models",
                headers={"Authorization": f"Bearer {key}"},
            )
            resp.raise_for_status()
            return sorted(m["id"] for m in resp.json().get("data", []) if "id" in m)

        if provider == "ollama":
            key = os.getenv("OLLAMA_API_KEY", "").strip()
            default_base = "https://ollama.com" if key else "http://localhost:11434"
            base = (os.getenv("OLLAMA_BASE_URL", default_base)).rstrip("/")
            headers = {"Authorization": f"Bearer {key}"} if key else {}
            resp = client.get(f"{base}/api/tags", headers=headers)
            resp.raise_for_status()
            return sorted(m["name"] for m in resp.json().get("models", []) if "name" in m)

        if provider == "gemini":
            key = _key("GEMINI_API_KEY")
            if not key:
                raise RuntimeError("GEMINI_API_KEY (or LLM_API_KEY) not set")
            resp = client.get(
                "https://generativelanguage.googleapis.com/v1beta/models",
                headers={"x-goog-api-key": key},
            )
            resp.raise_for_status()
            return sorted(
                m["name"].removeprefix("models/")
                for m in resp.json().get("models", [])
                if "name" in m
            )

        if provider == "anthropic":
            key = _key("ANTHROPIC_API_KEY")
            if not key:
                raise RuntimeError("ANTHROPIC_API_KEY (or LLM_API_KEY) not set")
            resp = client.get(
                "https://api.anthropic.com/v1/models",
                headers={
                    "x-api-key": key,
                    "anthropic-version": ANTHROPIC_VERSION,
                },
            )
            resp.raise_for_status()
            return sorted(m["id"] for m in resp.json().get("data", []) if "id" in m)

    raise ValueError(f"Unknown provider: {provider}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="List available LLM models by provider.")
    parser.add_argument(
        "--provider",
        choices=("all", *PROVIDERS),
        default="all",
        help="Provider to query (default: all)",
    )
    args = parser.parse_args(argv)
    targets = PROVIDERS if args.provider == "all" else (args.provider,)

    exit_code = 0
    for prov in targets:
        print(f"=== {prov} ===")
        try:
            models = list_provider_models(prov)
        except httpx.HTTPStatusError as exc:
            print(f"  [error] HTTP {exc.response.status_code}")
            exit_code = 1
        except (httpx.HTTPError, RuntimeError, ValueError, KeyError) as exc:
            print(f"  [skipped] {type(exc).__name__}: {exc}")
            if args.provider != "all":
                exit_code = 1
        else:
            if not models:
                print("  (no models returned)")
            for model in models:
                print(f"  - {model}")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
