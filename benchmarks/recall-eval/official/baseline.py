# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "huggingface_hub",
#     "pyarrow",
#     "sentence-transformers",
# ]
# ///
"""Run the baseline on the sets of this dataset, write its hits, score them and print the scores.

usage: baseline.py [--sets SET ...] [--rerankers [MODEL ...]] [--pool N] [--out DIR]

For each set, the baseline indexes the sessions its list names, and asks each question as written. BM25's hits
are its first 8 messages. A reranker, a cross-encoder on the Hub, then scores BM25's first N messages (30 by
default) against the question, and its hits are the 8 it scores highest, best first. A cross-encoder reads at
most 512 tokens of the question and a message together, so the end of a long message goes unread. Each message
is a hit of its own, and the reply's size is the length of their text.

BM25 runs in SQLite's full-text index (FTS5), which ranks by Okapi BM25 (k1 = 1.2, b = 0.75). A message's text is
its reasoning, its text and its tool calls. It is split into words, and a run of Chinese or Japanese characters,
which has no spaces between words, into overlapping pairs of characters.

The reranker is BAAI/bge-reranker-v2-m3 unless --rerankers names others; --rerankers alone runs BM25 only. The
hits go to DIR/SET/bm25.jsonl and DIR/SET/MODEL.jsonl, with -- for the / in MODEL, in the form score.py reads.
The scores are printed as Markdown tables, beside each reranker's the count of questions with a gold message
among BM25's first N messages: the most a reranker can find.
"""
import argparse
import collections
import glob
import json
import os
import re
import sqlite3
import statistics
import sys
import tempfile
import time

import pyarrow.parquet as pq
from huggingface_hub import hf_hub_download

import score

ROOT = os.path.dirname(os.path.abspath(__file__))
K = score.K
SELF = "huggingface/recall-eval"
RERANKERS = ["BAAI/bge-reranker-v2-m3"]
MAX_LENGTH = 512
LANGUAGES = {"en": "English", "zh": "Chinese", "pt": "Portuguese"}
CJK = "぀-ヿ㐀-䶿一-鿿豈-﫿"
TOKEN = re.compile(f"[{CJK}]+|[^\\W_{CJK}]+")
CJK_RUN = re.compile(f"[{CJK}]+")


def log(text):
    print(text, file=sys.stderr, flush=True)


def tokens(text):
    out = []
    for t in TOKEN.findall(text.lower()):
        if CJK_RUN.fullmatch(t):
            out += [t[i:i + 2] for i in range(len(t) - 1)] or [t]
        else:
            out.append(t)
    return out


def text_of(message):
    """What a message says: its reasoning, its text and its tool calls."""
    parts = [message.get("reasoning_content"), message.get("content")]
    for call in message.get("tool_calls") or []:
        function = call.get("function") or {}
        parts += [function.get("name"), function.get("arguments")]
    return "\n".join(p if isinstance(p, str) else json.dumps(p, ensure_ascii=False) for p in parts if p)


class Retriever:
    """BM25 over messages, in an SQLite full-text index at PATH."""

    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS messages "
                        "USING fts5(tokens, session_id UNINDEXED, message UNINDEXED, text UNINDEXED)")

    def add(self, session_id, messages):
        """Index a session's messages, each in the form of the Hub's agent-trace schema."""
        rows = []
        for i, message in enumerate(messages):
            text = text_of(message)
            if text:
                rows.append((" ".join(tokens(text)), session_id, i, text))
        self.db.executemany("INSERT INTO messages VALUES (?, ?, ?, ?)", rows)
        self.db.commit()
        return len(rows)

    def search(self, text, k):
        """The k messages that rank first for the text, each as its session id, its position and its text."""
        terms = sorted(set(tokens(text)))
        if not terms:
            return []
        query = " OR ".join(f'"{t}"' for t in terms)
        return self.db.execute("SELECT session_id, message, text FROM messages WHERE messages MATCH ? "
                               "ORDER BY bm25(messages) LIMIT ?", (query, k)).fetchall()


def question_files():
    """Each set's name, such as `swe-chat-zh`, with its question file and its label in the tables."""
    sets = {}
    for path in sorted(glob.glob(os.path.join(ROOT, "*", "questions*.jsonl"))):
        head, name = os.path.split(path)
        lang = name.removeprefix("questions").removesuffix(".jsonl").removeprefix("-")
        base = os.path.basename(head)
        sets[f"{base}-{lang}" if lang else base] = path, f"{base}, {LANGUAGES.get(lang, lang)}" if lang else base
    return sets


def sessions(listed):
    """Each listed session's id and messages, read from the file the list names."""
    files = collections.defaultdict(set)
    for e in listed:
        files[e["repo"], e["revision"], e["path"]].add(e["session_id"])
    for (repo, revision, path), ids in files.items():
        if repo == SELF and revision is None:
            local = os.path.join(ROOT, path)
        else:
            local = hf_hub_download(repo, path, revision=revision, repo_type="dataset")
        t = pq.read_table(local, columns=["session_id", "messages"], filters=[("session_id", "in", sorted(ids))])
        found = t.column("session_id").to_pylist()
        if sorted(found) != sorted(ids):
            raise SystemExit(f"{repo}/{path}: holds {len(found)} of the {len(ids)} sessions listed, once each")
        for sid, messages in zip(found, t.column("messages").to_pylist()):
            yield sid, [json.loads(m) for m in messages]


def search(path, questions, n):
    """BM25's first n messages for each question, as session id, position and text, by question id."""
    head, name = os.path.split(path)
    listed = score.read_jsonl(os.path.join(head, name.replace("questions", "sessions", 1)))
    with tempfile.TemporaryDirectory() as tmp:
        retriever = Retriever(os.path.join(tmp, "index.sqlite"))
        count = sum(retriever.add(sid, messages) for sid, messages in sessions(listed))
        log(f"  indexed {count} messages of {len(listed)} sessions")
        return {q["id"]: retriever.search(q["question"], n) for q in questions}


def rerank(model, questions, pools):
    """The K messages of each pool that the model scores highest against the question, best first."""
    kept = {}
    for q in questions:
        pool = pools[q["id"]]
        scores = model.predict([(q["question"], text) for _, _, text in pool]) if pool else []
        # sorted() is stable, so messages the model scores alike keep BM25's order.
        kept[q["id"]] = [pool[i] for i in sorted(range(len(pool)), key=lambda i: -scores[i])[:K]]
    return kept


def write_hits(path, questions, kept):
    with open(path, "w", encoding="utf-8") as out:
        for q in questions:
            messages = kept[q["id"]]
            out.write(json.dumps({"id": q["id"], "hits": [[{"session_id": s, "message": m}] for s, m, _ in messages],
                                  "chars": sum(len(text) for _, _, text in messages)}, ensure_ascii=False) + "\n")


def scores(questions_path, hits_path):
    """hit@1, hit@5, found@K, MRR and the median reply size, as score.py counts them."""
    questions = score.load_questions(questions_path)
    lines = score.load_hits(hits_path, questions)
    score.check_sessions(questions_path, lines)
    ranks = [score.rank(lines[q["id"]]["hits"], q["gold"]) for q in questions]
    found = [r for r in ranks if r is not None]
    chars = statistics.median(line["chars"] for line in lines.values())
    return [sum(r < 1 for r in found), sum(r < 5 for r in found), len(found),
            f"{sum(1 / (r + 1) for r in found) / len(ranks):.3f}", f"{chars / 1000:.1f}k"]


def reachable(questions, pools):
    """How many questions have a gold message in their pool."""
    return sum(any((s, m) in {(g["session_id"], g["message"]) for g in q["gold"]} for s, m, _ in pools[q["id"]])
               for q in questions)


def table(title, header, rows):
    print(f"\n{title}\n")
    print("| " + " | ".join(header) + " |")
    print("|---|" + "---:|" * (len(header) - 1))
    for row in rows:
        print("| " + " | ".join(map(str, row)) + " |")


def main():
    sets = question_files()
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--sets", nargs="+", choices=list(sets), default=list(sets), metavar="SET",
                    help=f"the sets to run, among {', '.join(sets)} (all of them by default)")
    ap.add_argument("--rerankers", nargs="*", default=RERANKERS, metavar="MODEL",
                    help=f"the cross-encoders on the Hub that rerank BM25's messages ({' '.join(RERANKERS)} by "
                         "default); none for BM25 only")
    ap.add_argument("--pool", type=int, default=30, metavar="N",
                    help="how many of BM25's first messages to rerank (30 by default)")
    ap.add_argument("--out", default=os.path.join(ROOT, ".work", "runs"), metavar="DIR",
                    help="where to write the hits (.work/runs/ by default)")
    a = ap.parse_args()
    if a.pool < K:
        ap.error(f"--pool must be at least {K}")

    questions, pools = {}, {}
    for name in a.sets:
        log(f"{name}: BM25")
        start = time.time()
        os.makedirs(os.path.join(a.out, name), exist_ok=True)
        questions[name] = score.load_questions(sets[name][0])
        pools[name] = search(sets[name][0], questions[name], a.pool)
        write_hits(os.path.join(a.out, name, "bm25.jsonl"), questions[name],
                   {qid: pool[:K] for qid, pool in pools[name].items()})
        log(f"  {time.time() - start:.0f}s")
    if a.rerankers:
        from sentence_transformers import CrossEncoder  # only the rerankers need torch

        for model_id in a.rerankers:
            model = CrossEncoder(model_id, max_length=MAX_LENGTH)
            for name in a.sets:
                log(f"{name}: {model_id}")
                start = time.time()
                path = os.path.join(a.out, name, model_id.replace("/", "--") + ".jsonl")
                write_hits(path, questions[name], rerank(model, questions[name], pools[name]))
                log(f"  {time.time() - start:.0f}s")

    header = ["set", "questions", "hit@1", "hit@5", f"found@{K}", "MRR", "reply chars p50"]
    table("BM25", header, [[sets[name][1], len(questions[name]),
                            *scores(sets[name][0], os.path.join(a.out, name, "bm25.jsonl"))] for name in a.sets])
    for model_id in a.rerankers:
        table(f"BM25's first {a.pool} messages, reranked by {model_id}",
              header[:2] + [f"gold in BM25's first {a.pool}"] + header[2:],
              [[sets[name][1], len(questions[name]), reachable(questions[name], pools[name]),
                *scores(sets[name][0], os.path.join(a.out, name, model_id.replace("/", "--") + ".jsonl"))]
               for name in a.sets])
    print(f"\nThe hits are in {a.out}.")


if __name__ == "__main__":
    main()
