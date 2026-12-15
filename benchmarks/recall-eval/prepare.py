#!/usr/bin/env python3
"""Prepare one pinned recall-eval set for the code-analyzer SessionMemory harness.

The official dataset (`huggingface/recall-eval`, pinned by commit) stores questions, session lists and
Parquet traces in three shapes. This script resolves only the sessions each list names, decodes each
message into the text `baseline.py` indexes (reasoning, content, tool name and arguments), and writes:

    <out>/<set>/questions.jsonl   the official questions, verbatim
    <out>/<set>/sessions.jsonl    the official session list, so `score.py` can validate hit ids
    <out>/<set>/traces.jsonl      one session per line: {"session_id", "messages": [text, ...]}
    <out>/score.py                the official stdlib scorer, verbatim

Message indices are preserved: a message with no text stays in the list as an empty string, so the
position the memory stores is the position `gold` names.

usage: prepare.py --set SET --out DIR [--revision REV] [--source DIR]
"""
import argparse
import json
import os
import sys
from pathlib import Path

PINNED_REVISION = "c0ca65188034c9dada6c0001aaf9be7d72306515"
SELF = "huggingface/recall-eval"

SETS = {
    "funes-memory": {
        "questions": "funes-memory/questions.jsonl",
        "sessions": "funes-memory/sessions.jsonl",
    },
    "sharegpt-en": {
        "questions": "sharegpt/questions-en.jsonl",
        "sessions": "sharegpt/sessions-en.jsonl",
    },
    "sharegpt-zh": {
        "questions": "sharegpt/questions-zh.jsonl",
        "sessions": "sharegpt/sessions-zh.jsonl",
    },
    "swe-chat-zh": {
        "questions": "swe-chat/questions-zh.jsonl",
        "sessions": "swe-chat/sessions-zh.jsonl",
    },
    "swe-chat-pt": {
        "questions": "swe-chat/questions-pt.jsonl",
        "sessions": "swe-chat/sessions-pt.jsonl",
    },
    "thomasmustier-pi-sessions": {
        "questions": "thomasmustier-pi-sessions/questions.jsonl",
        "sessions": "thomasmustier-pi-sessions/sessions.jsonl",
    },
}


def read_jsonl(path):
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def text_of(message):
    """The text baseline.py indexes for a Hub agent-trace message."""
    parts = [message.get("reasoning_content"), message.get("content")]
    for call in message.get("tool_calls") or []:
        function = call.get("function") or {}
        parts += [function.get("name"), function.get("arguments")]
    return "\n".join(
        part if isinstance(part, str) else json.dumps(part, ensure_ascii=False)
        for part in parts
        if part
    )


def dataset_file(repo, path, revision, dataset_revision, source):
    """Resolve one dataset file, either from an offline fixture tree or from the Hub at a pinned revision."""
    if source is not None:
        if repo == SELF:
            local = Path(source) / path
        else:
            local = Path(source) / repo.replace("/", "__") / path
        if not local.exists():
            raise SystemExit(f"offline source has no {local}")
        return local
    from huggingface_hub import hf_hub_download

    ref = revision if revision is not None else (dataset_revision if repo == SELF else "main")
    return Path(hf_hub_download(repo_id=repo, filename=path, repo_type="dataset", revision=ref))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--set", required=True, choices=sorted(SETS))
    parser.add_argument("--out", required=True)
    parser.add_argument("--revision", default=PINNED_REVISION)
    parser.add_argument("--source", default=None, help="Offline directory laid out like the dataset (tests).")
    args = parser.parse_args()

    out = Path(args.out)
    set_dir = out / args.set
    set_dir.mkdir(parents=True, exist_ok=True)
    choice = SETS[args.set]

    questions_source = dataset_file(SELF, choice["questions"], args.revision, args.revision, args.source)
    sessions_source = dataset_file(SELF, choice["sessions"], args.revision, args.revision, args.source)
    score_source = dataset_file(SELF, "score.py", args.revision, args.revision, args.source)
    (set_dir / "questions.jsonl").write_bytes(questions_source.read_bytes())
    (set_dir / "sessions.jsonl").write_bytes(sessions_source.read_bytes())
    (out / "score.py").write_bytes(score_source.read_bytes())

    listed = read_jsonl(set_dir / "sessions.jsonl")
    groups = {}
    for entry in listed:
        key = (entry["repo"], entry["revision"], entry["path"])
        groups.setdefault(key, set()).add(entry["session_id"])

    import pyarrow.parquet as pq

    written_sessions = 0
    written_messages = 0
    with open(set_dir / "traces.jsonl", "w", encoding="utf-8") as handle:
        for (repo, revision, path), wanted in groups.items():
            local = dataset_file(repo, path, revision, args.revision, args.source)
            table = pq.read_table(
                local,
                columns=["session_id", "messages"],
                filters=[("session_id", "in", sorted(wanted))],
            )
            found = table.column("session_id").to_pylist()
            if sorted(found) != sorted(wanted):
                raise SystemExit(
                    f"{repo}/{path}: holds {len(found)} of the {len(wanted)} listed sessions, once each"
                )
            messages_column = table.column("messages").to_pylist()
            for session_id, messages in zip(found, messages_column):
                texts = []
                for raw in messages:
                    if isinstance(raw, str):
                        message = json.loads(raw) if raw.strip() else {}
                    else:
                        message = raw
                    texts.append(text_of(message))
                handle.write(
                    json.dumps({"session_id": session_id, "messages": texts}, ensure_ascii=False) + "\n"
                )
                written_sessions += 1
                written_messages += len(texts)

    print(
        f"RECALL_EVAL prepared set={args.set} sessions={written_sessions} messages={written_messages} "
        f"revision={args.revision}",
        flush=True,
    )


if __name__ == "__main__":
    main()
