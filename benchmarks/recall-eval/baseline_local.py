#!/usr/bin/env python3
"""Run the official recall-eval BM25 baseline over a prepared set, with no network and no model.

`prepare.py` already resolved the pinned Hub sessions into <set>/traces.jsonl, one line per session with the
message text `baseline.py` indexes (reasoning + content + tool name/arguments). This runner reuses the official
`score.py` and `baseline.py` vendored under official/ verbatim: it builds the same SQLite FTS5 index with the
official tokenizer, asks each question verbatim, keeps BM25's first K messages and writes hits in the exact shape
the official scorer reads. It is the same algorithm as `uv run baseline.py --rerankers` (BM25 arm) but consumes
the prepared trace instead of downloading Parquet again, so it runs identically on a laptop and on a Runner.

usage: baseline_local.py --dir <prepared set> --hits <hits.jsonl>
"""
import argparse
import json
import os
import sqlite3
import sys
import tempfile
import types

# The vendored official scorer and baseline live beside this runner. `baseline.py` imports pyarrow and
# huggingface_hub at module scope for its Parquet-from-Hub path, which this runner does not use (it reads the
# prepared trace instead). Stub those two modules when absent so the FTS5 path needs only the standard library —
# setdefault never masks the real packages when the pinned venv installed them.
sys.modules.setdefault("pyarrow", types.ModuleType("pyarrow"))
_parquet = types.ModuleType("pyarrow.parquet")
_parquet.read_table = lambda *args, **kwargs: None
sys.modules.setdefault("pyarrow.parquet", _parquet)
_hub = types.ModuleType("huggingface_hub")
_hub.hf_hub_download = lambda *args, **kwargs: None
sys.modules.setdefault("huggingface_hub", _hub)

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "official"))

import score  # noqa: E402
import baseline  # noqa: E402

K = score.K  # 8, from the vendored official scorer


def read_jsonl(path):
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def index_traces(traces_path, index_path):
    """Index the prepared session texts into the official FTS5 schema; return the number of messages indexed."""
    db = sqlite3.connect(index_path)
    db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS messages "
               "USING fts5(tokens, session_id UNINDEXED, message UNINDEXED, text UNINDEXED)")
    count = 0
    for session in read_jsonl(traces_path):
        rows = []
        for position, text in enumerate(session["messages"]):
            if text:
                rows.append((" ".join(baseline.tokens(text)), session["session_id"], position, text))
        db.executemany("INSERT INTO messages VALUES (?, ?, ?, ?)", rows)
        db.commit()
        count += len(rows)
    return db, count


def bm25_hits(db, questions):
    """The first K messages for each question, keyed by question id — the official search() shape."""
    kept = {}
    for question in questions:
        terms = sorted(set(baseline.tokens(question["question"])))
        if not terms:
            kept[question["id"]] = []
            continue
        query = " OR ".join(f'"{term}"' for term in terms)
        rows = db.execute("SELECT session_id, message, text FROM messages WHERE messages MATCH ? "
                          "ORDER BY bm25(messages) LIMIT ?", (query, K)).fetchall()
        kept[question["id"]] = rows
    return kept


def write_hits(path, questions, kept):
    """Write hits in the exact form the official score.py reads (shared with baseline.write_hits)."""
    with open(path, "w", encoding="utf-8") as out:
        for question in questions:
            messages = kept[question["id"]]
            out.write(json.dumps({
                "id": question["id"],
                "hits": [[{"session_id": sid, "message": pos}] for sid, pos, _ in messages],
                "chars": sum(len(text) for _, _, text in messages),
            }, ensure_ascii=False) + "\n")


def run(directory, hits_path):
    """Build the index, run BM25 and write hits; return the measured counts."""
    questions = read_jsonl(os.path.join(directory, "questions.jsonl"))
    with tempfile.TemporaryDirectory() as tmp:
        db, indexed = index_traces(os.path.join(directory, "traces.jsonl"), os.path.join(tmp, "index.sqlite"))
        kept = bm25_hits(db, questions)
        write_hits(hits_path, questions, kept)
        db.close()
    answerable = sum(1 for value in kept.values() if value)
    return {"questions": len(questions), "indexed_messages": indexed, "questions_with_hits": answerable}


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--dir", required=True, help="prepared set directory holding questions.jsonl and traces.jsonl")
    parser.add_argument("--hits", required=True, help="where to write the official-format hits jsonl")
    args = parser.parse_args()
    counts = run(args.dir, args.hits)
    print("RECALL_EVAL_BASELINE " + " ".join(f"{key}={value}" for key, value in counts.items()), flush=True)


if __name__ == "__main__":
    main()
