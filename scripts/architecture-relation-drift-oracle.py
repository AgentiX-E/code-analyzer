#!/usr/bin/env python3
"""Independent relation-drift gold for the paired-commit architecture corpus.

The architecture explorer imports relations through the cross-repository topology producer. To score relation drift
without consulting that producer, this oracle walks the extracted release checkouts with Python's standard-library
`ast` parser, resolves every `from <provider>... import <symbol>` statement from the consumer repository to a real
provider source file by module-path probing, and emits the resulting symbol-level facts for both revisions. The gold
never reads the explorer model, the topology fixture or the drift compiler.
"""

import argparse
import ast
import json
from pathlib import Path


def walk_python(root: Path):
    for path in sorted(root.rglob("*.py")):
        relative = path.relative_to(root).as_posix()
        if relative.startswith(".git/"):
            continue
        yield relative, path


def resolve_module(provider_root: Path, module: str):
    parts = module.split(".")
    stem = "/".join(parts)
    candidates = []
    for base in ("src", "", "lib"):
        prefix = f"{base}/" if base else ""
        candidates.append(f"{prefix}{stem}.py")
        candidates.append(f"{prefix}{stem}/__init__.py")
    for candidate in candidates:
        if (provider_root / candidate).is_file():
            return candidate
    return None


def role_of(node: ast.AST):
    if isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
        return node.module, [alias.name for alias in node.names if alias.name != "*"]
    return None


def collect(consumer_root: Path, provider_root: Path, consumer_repo: str, provider_repo: str, provider_package: str):
    facts = set()
    unresolved = []
    for relative, path in walk_python(consumer_root):
        try:
            tree = ast.parse(path.read_text(encoding="utf-8", errors="replace"))
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            role = role_of(node)
            if role is None:
                continue
            module, symbols = role
            if not (module == provider_package or module.startswith(f"{provider_package}.")):
                continue
            provider_path = resolve_module(provider_root, module)
            if provider_path is None:
                unresolved.append((relative, module))
                continue
            for symbol in symbols:
                facts.add((consumer_repo, relative, provider_repo, provider_path, symbol, "import"))
    return facts, unresolved


def ordered(facts):
    return [
        {
            "consumerRepo": fact[0],
            "consumerPath": fact[1],
            "providerRepo": fact[2],
            "providerPath": fact[3],
            "symbol": fact[4],
            "kind": fact[5],
        }
        for fact in sorted(facts)
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pair-id", required=True)
    parser.add_argument("--consumer-repo", required=True)
    parser.add_argument("--provider-repo", required=True)
    parser.add_argument("--provider-package", required=True)
    parser.add_argument("--before-consumer", required=True)
    parser.add_argument("--before-provider", required=True)
    parser.add_argument("--after-consumer", required=True)
    parser.add_argument("--after-provider", required=True)
    parser.add_argument("--corpus", required=True, help="paired-commit corpus supplying repository provenance")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    corpus = json.loads(Path(args.corpus).read_text(encoding="utf-8"))
    before, before_unresolved = collect(
        Path(args.before_consumer), Path(args.before_provider), args.consumer_repo, args.provider_repo, args.provider_package
    )
    after, after_unresolved = collect(
        Path(args.after_consumer), Path(args.after_provider), args.consumer_repo, args.provider_repo, args.provider_package
    )
    if before_unresolved or after_unresolved:
        raise SystemExit(f"unresolved provider imports: {before_unresolved + after_unresolved}")

    document = {
        "version": "1.0",
        "pairId": args.pair_id,
        "provenance": {
            "description": (
                "Independent symbol-level relation drift gold for the paired release corpus. Every fact is a Python "
                "`from <provider> import <symbol>` statement in the consumer repository resolved to a provider source "
                "file by module-path probing; the gold never reads the explorer model, topology fixture or drift compiler."
            ),
            "license": corpus["provenance"]["license"],
            "retrievedAt": corpus["provenance"]["retrievedAt"],
            "method": (
                "Python standard-library ast.parse over the extracted release tarballs, resolving module paths "
                "under src/, the repository root and lib/ to <module>.py or <module>/__init__.py."
            ),
            "repos": corpus["provenance"]["repos"],
        },
        "before": ordered(before),
        "after": ordered(after),
    }
    Path(args.out).write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    changed_added = after - before
    changed_removed = before - after
    print(
        f"before={len(before)} after={len(after)} added={len(changed_added)} removed={len(changed_removed)}"
    )


if __name__ == "__main__":
    main()
