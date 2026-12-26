# Leaderboards in this field, and what this repository takes from each

**Every number below is somebody else's**, quoted with its source, and **the only row this repository measured is the
one that says so**. The rule `README.md` states is the rule this page follows: a figure this project did not measure is
**not** a comparison, and a leaderboard is a list of questions someone else chose to answer.

**Why the page exists.** `docs/INDUSTRY_COMPARISON.md` is a rubric scored by weights this project picked, and it ranks
this tool first; **that is a description of the rubric.** The honest sentence was already in `docs/EVAL-CONTRACT.md`
§86.5 - **we are 24.4 F1 points under the leader on the only key both a competitor and this engine have been scored
on** - and a page that lists the keys, the leaders and what is worth copying is more useful than a composite score.

---

## 1. The benchmarks, who leads them, and whether this repository runs them

| benchmark                                      | what it holds                                                                                                                                                                                                                                                                         | leader (its own number)                                                                                                                                                                                                   | we run it?                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Martian Code Review Bench**, offline         | 50 PRs, 173 golden comments, 19 tools, MIT harness                                                                                                                                                                                                                                    | **Qodo Extended 65.8 F1** (67.1 P / 64.6 R)                                                                                                                                                                               | **yes** - `benchmarks/martian-bench.json` and the artifact of run `45514219220`, our **27.6** (19.4 P / 48.0 R) and **26.0** (18.6 P / 43.4 R) over 173 goldens, **26.6** and **25.0** on the board's `core` 158 (§147.4, §157.2); **29.3 over 173 and 28.5 on `core` at the budget this board's own curve prefers** (`k=8`), which the shipped constant does not use (§158.3). The six-lane arm accepted in §159.2 reads **31.5 over 173 and 32.2 on `core` at its own best budget** (`k=5`), chosen by a split-half that never saw the held-out half (`0.3265` held out); the shipped twelve reads `27.8`/`27.1` on it. The competitor arm under the same model reads **29.9** on its best of three runs against our 26.0-26.7 on the shipped arm, p 0.4767 (§157.1), and **that figure is divided by 173 rather than by the board's 158**: on the same denominator its shipped point is **28.2** (17.7 P / 69.0 R over 616 comments), so our 32.2 is `+4.0` above it and not `+2.3` (§160.2). **Its cut has now been priced** (§160.1): the record's `keep` is _our_ actionability gate's verdict on its findings, not a cut it chose, so its curve is one point — and through that same gate its output reads **34.2** (30.0 P / 39.9 R over 210 comments) against our 32.2, which is a statement about the gate rather than about a competitor's score: our ranker keeps 70 % of the goldens in its pool where theirs keeps 58 %, and on the stage both pipelines share theirs holds 109 of them in 616 comments where ours holds 88 in 711 (§161.1) |
| **Martian Code Review Bench**, online          | ~16 000 scored PRs, weighted by whether a developer acted on the comment                                                                                                                                                                                                              | **cubic 65.7** (72.9 P / 59.8 R), Copilot 63.9, Claude 62.5, Greptile 61.9, CodeRabbit 60.8                                                                                                                               | **no** - it scores comments a bot posts on live PRs, and this project has no bot                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **AACR-Bench** (Alibaba)                       | 200 PRs, 1 505 expert-confirmed issues, 10 languages                                                                                                                                                                                                                                  | built by the vendor whose tool wins on it                                                                                                                                                                                 | **yes** - every figure before §86 was measured on it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **CR-Bench / CR-Bench-Verified** (Nutanix)     | 584 instances, 174 verified, defect-centred, KDDR + usefulness rate                                                                                                                                                                                                                   | best agent **KDDR ≈ 33 %**; Gemini Code Assist 8.1 %                                                                                                                                                                      | **no** - planned (§3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **SWE-PRBench**                                | 350 PRs, 6 languages, **three frozen context configurations**                                                                                                                                                                                                                         | no model detects more than **31 %** of human-flagged issues                                                                                                                                                               | **no** - its finding replicates ours, see §2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Qodo Code Review Bench 1.0**                 | 100 PRs, **580 injected issues**, 8 repos, 7 languages                                                                                                                                                                                                                                | vendor-run; Qodo leads                                                                                                                                                                                                    | **no** - corpus is usable, but a vendor-run key is a key about a vendor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Greptile / Augment 50-PR bug-fix set**       | 50 PRs, one known bug each, then expanded goldens                                                                                                                                                                                                                                     | Greptile 82 % catch rate on its own set                                                                                                                                                                                   | **no** - same ancestry as Martian's 50 PRs, so it adds rows and not information                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **CodeReviewBench**                            | 30 PRs, 95 confirmed bugs                                                                                                                                                                                                                                                             | model-only comparison inside one runner                                                                                                                                                                                   | **no** - it ranks models, and this repository is a product                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **CodeScaleBench** (Sourcegraph)               | 370 tasks, paired: local source vs index-backed MCP                                                                                                                                                                                                                                   | index arm **P@5 0.140 → 0.478**, file recall 0.127 → 0.277, cost **−30 %**                                                                                                                                                | **no** - it prices an index, and is the closest published evidence for §89                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **OWASP Benchmark** / **CoSQA**                | taint cases / query-code pairs                                                                                                                                                                                                                                                        | -                                                                                                                                                                                                                         | **yes** - `benchmarks/owasp-benchmark.json`, `cosqa-retrieval.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **SWE-bench Verified / Pro**                   | issue → patch generation                                                                                                                                                                                                                                                              | ~70 % / ~23 %                                                                                                                                                                                                             | **not applicable** - it measures writing code, not judging it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **ReviewBench** (GitHub, 2026-10-05)           | 219 PRs from **187 repos, 19 languages**, sampled to match the distribution of 103.9M GitHub PRs; golden set from human reviewers, frontier LLMs and static analysis; judge Claude Sonnet 5, senior-engineer agreement **96.6 %**; MIT, container + own model key                     | **Copilot Code Review (Balanced) 87.8 P / 26.0 R**; Devin 84.0 / 23.8; Qodo 85.3 / 22.1; Codex 86.0 / 18.5; Cubic 85.5 / 16.3; Greptile 86.1 / 16.2; Cursor 87.7 / 9.6. **By severity F1: Codex 81 critical, Copilot 63** | **partially (R-296)** - a 3-PR test-set slice runs through our adapter and the official judge on a GitHub Runner; the pre-registered repeated-run protocol at `temperature=0` (§325–§331) gave R-296 (run `50021091749`) macro augmented F1 0.326/0.332/0.321 — mean 0.326, range 0.011 — with matched TP 2/2/2 and grounded recall 0.062678 unchanged (the bounded third-party clause recovered `GenericRenderer.ts:238` only in repeat 3 and lost `:237` there), precision down to 0.582 from 0.618, and spend $0.079/PR at a peak-hour price (off-peak-normalised $0.039/PR, +42.6 % usage); the clause is reverted to the R-292 prohibition, the actionability rank at the 12-finding budget is kept (bound in 1 of 9 reviews, no metric claim), and the R-293 arm stays the reported arm (mean F1 0.336, range 0.046, $0.028/PR off-peak, grounded precision 1/1/1, grounded recall 0.062678); under §325 no metric claim is accepted; the accepted filter citation is recorded (`removedCitations`); full 219-PR submission still needs the container image and Claude Sonnet 5 judge                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **MacroscopeBench** (Macroscope, 2026)         | 12 000+ validated bugs from 1 500+ public repos, 14 languages, each anchored to the introducing commit; two independent LLM judges; **three runs, reported as the mean**; scores recall, precision, signal-to-noise, **cost and latency**                                             | vendor-run; 2025 tool level: Macroscope 48.31 %, CodeRabbit 45.76 %, Cursor Bugbot 42.37 %, Greptile 23.61 %, Graphite Diamond 18.26 %                                                                                    | **no** - it is the only board that publishes **USD per review**, which is the axis §117 measures, but the key is the vendor's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **ArkEval** (SJTU, ASE 2026, arXiv 2602.08866) | **502 real ArkTS / OpenHarmony issue-fix instances** from **9 public source repositories** and **149 OpenHarmony applications**, each with a traceable version pair, the developer's reference patch and **a behaviour-level reproduction test**; separates `Compile@1` from `Pass@1` | 8 models in the main experiment; the benchmark's point is that a patch which compiles is not a patch that fixes                                                                                                           | **no, and it is the only board for the one language this table cannot fill** - it measures repair rather than review, so it does not rank us, but its **9 source repositories are an ArkTS corpus this index can be measured on**, which §115.3 said did not exist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **GitGalaxy Language Crucible**                | 45 languages, one fixed corpus, **tree-sitter and Universal Ctags as the two baselines**, 201 recorded disagreement shapes with 200 investigated                                                                                                                                      | GitGalaxy: **100 % function precision on the 31 languages comparable with tree-sitter**, and never the wrong side of a validated disagreement                                                                             | **the method, not the corpus** - `benchmarks/polyglot/` is this repository's 25-file, 11-language version of it, with the same third-party judge (§92)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

**Two rows added on 2026-11-21, and the reason they are rows rather than a paragraph.** Both are new since this table was
written, and both change what the next device should be.

**ReviewBench is the first board whose shape is the opposite of ours.** Its precision band across seven tools is
**84.0–87.8 %** and its recall band is **9.6–26.0 %**: the field has converged on _staying quiet_. The leader finds one
known problem in four and is right 88 % of the time it speaks. **This project sits at the other end** - 0.209 precision
against 0.181 recall on the forty-seven shared pull requests (§116.2), 8.08 comments per pull request against the
competitor's 2.34. On ReviewBench's own axis we would be a high-recall, low-precision entry, and **that is the entry the
board does not have**. Two consequences worth stating: the accuracy gap to a tool like Copilot is **not** a recall gap -
it is a precision gap of thirty points on their corpus, which is the same sentence §116 wrote about a different
competitor and is now true of the whole field; and **the board's own methodology warns against its augmented columns**
because a tool that talks more inflates its own denominator, which is the failure mode this project already measured for
itself in §116.3.

**R-288 opened that board without a bot account.** The pinned 25-task test set, a fail-closed protocol module, a
product adapter over `review pr --agent` and the benchmark's own judge now run in one GitHub dispatch (`reviewbench.yml`,
§322). The first 3-PR slice (`49839259054`, product `deepseek-chat`, judge `deepseek-v4-flash`) scores **grounded
precision 100 % / recall 3.7 %** and **augmented precision 50 % / recall 3.7 %** (2 candidates, 1 matched TP, 28 golden
TPs in the slice, $0.03041 / $0.010137 per PR); an earlier 1-PR slice produced 2 matched TPs at P 100 % / R 22.2 % for
$0.013323. Against the posted band (84.0–87.8 % precision, 9.6–26.0 % recall) this project does not have a precision
problem on this corpus so much as **a recall and volume problem**: two comments across three pull requests cannot find
28 goldens, and the 408-file PR was reviewed on 40 files with 368 reported truncated. It is **not a leaderboard
placement**: the board's judge is Claude Sonnet 5, the slice is three TypeScript PRs, and the benchmark's container
contract is not built yet.

**MacroscopeBench is the only board that prices a review**, and its number is USD per review per model: GLM 5.3 at
3.86 USD against GPT-6 Astra at 7.87 for a 0.6-point score difference, and DeepSeek V4.1 Flash at **0.75 USD** with the
highest recall (83.1 %) and the worst precision of the leaders (63.5 %). **Those are the two axes §117's figure uses**,
on a corpus we do not have; the board is vendor-run, so its ranking is a rating and its _axes_ are the transferable part.

**ArkEval is a row for a language rather than for a ranking.** It is the only peer-reviewed benchmark that holds ArkTS — 502
issue-fix instances over nine public source repositories and 149 OpenHarmony applications, each with a reproduction test,
accepted at ASE 2026. **It does not rank a reviewer**, so it is not a board this project can be scored on; what it has is
**the corpus**, and §115.3's ArkTS row said _no public checkout this project can fetch_ for eleven sections. That sentence
is now a statement about what was searched for rather than about what exists.

**And the column that had no number until §154.** Every published competitor figure on the offline Martian row was
produced with **its own vendor's model**, so a comparison against one is a comparison across two models as well as two
reviewers. Run `45411086146` removed the second difference: `open-code-review` over the same fifty pull requests on the
same `deepseek-chat` the judge uses, scored by the same judge on the same 173 goldens.

| arm, both on `deepseek-chat`           | P      | R      | F1         |
| -------------------------------------- | ------ | ------ | ---------- |
| ours (the policy that posts)           | 0.1854 | 0.4393 | **0.2607** |
| competitor                             | 0.1599 | 0.6821 | **0.2591** |
| **their findings, our ranking device** | —      | —      | **0.3488** |

**0.0016 is not a lead at a 0.0126 resolution** (McNemar p = 0.8126, 34 findings only we made and 37 only they made), so
the honest cell is **tied, and both arms answer the question the same way**: they find more (0.6821 against 0.4393) and
we are more precise (0.1854 against 0.1599). **The third row is the one that names the bottleneck** - their candidate set,
ranked by our device, is 0.088 F1 above our own review - so the constraint is discovery, not selection (§154.2).

**Two rows are the whole strategy.** The offline Martian key is the only place a competitor's number and ours are the
same **corpus and profile** - and, since §134.1, **not the same instrument**: the board's 65.8 and this project's 27.6
come from different judge models, and the board's own documentation puts an individual tool's judge term at up to nine
F1 points. **The online board is out of reach for a structural reason rather than a technical one**: it scores comments
posted by a bot account on public PRs, and this project has no bot to install.

---

## 2. What each leader's design says, and what of it this repository has taken

**Only the items this repository intends to copy are listed.** A competitor feature that does not bear on the four goals
is left out rather than enumerated.

| competitor / project    | stack and token posture                                                                                                                                                                                                        | borrowed here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | status                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **CodeRabbit**          | clone + **code graph per PR** + 40-50 linters/SAST + distillation of every context source + **model routing** + **prompt caching** + verification agents; published case: **200 000 → 18 000 tokens** for the same bug (−91 %) | prompt caching and order (`prompt_order`, prefix reuse 61 % → 91.7 %); per-file index as the "distilled context"; **verification before the comment** (R-41)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | caching **done**, verification **measured and reverted** (§91: 88.5 % of comments could name the line and F1 fell 0.029)              |
| **Greptile**            | **graph index of the whole repo** + swarm of agents + v4 **multi-hop investigation**, confidence per comment; 80.3 precision at 50.4 recall                                                                                    | `ReviewAgent` (plan → tool loop → finding survives only if its quote is in the file)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | **done** (`agent: on`, F1 0.4043 vs 0.2033 on 36 paired PRs)                                                                          |
| **Qodo Extended**       | specialised agents per concern, findings **merged through a verification step**; 65.8 offline                                                                                                                                  | per-lane review then merge (`merge-reviewers.ts`, R-29/R-31)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | **done**                                                                                                                              |
| **cubic / Copilot**     | product-level context + filters; 65.7 / 63.9 online                                                                                                                                                                            | **cap and filter discipline** - measured, and it does not reach them (§86.6)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | **measured, rejected**                                                                                                                |
| **Sourcegraph SCIP**    | language-agnostic index of definitions + references, **human-readable symbol IDs**, 8× smaller and 3× faster than LSIF; "precise intelligence as an antihallucinogen"                                                          | symbol identity and extents (`review/index/symbols*.ts`, 16 languages); **the reference half is built for JS/TS/ArkTS** (`review/index/repo-index.ts`: 1 266 edges over 485 files, **1 265/1 265 agreement with `ts.resolveModuleName`**), since §97/§98 for Java, Kotlin, Groovy, Python and CommonJS `require`, since §102 for Go (the `go.mod` module prefix), C/C++ (`#include`, the includer's directory then a unique suffix) and the JVM's `package` declaration (`kotlinx.coroutines`: **2 → 1 888** resolved of 4 421), and since §103 for Swift's module imports (a SwiftPM target is a directory: `Alamofire` **0 → 43 resolved, 265 edges**) and for the document languages (XSD `schemaLocation`, JSON/YAML `$ref`), and since §104 a nested Swift declaration is named by its parent (`Alamofire` **265 → 251** edges: 21 renamed, 19 false ones gone, all 16 of the `Error` kind) and XML reads `xi:include@href` and a `DOCTYPE` system literal (`libxml2` **303 → 336** of 1 728 resolved), all judged by tree-sitter at **46/46**; C#, PHP and Ruby's imports are not read | **partly** - the reference half landed (§95.1, §97, §98, §102, §103); C#, PHP and Ruby are the gap                                    |
| **Difftastic**          | tree-sitter parse → atom/list model → **Dijkstra minimal edit script**; reports _moves_; 30+ languages; MIT                                                                                                                    | declaration extents for context; **moved-code reporting is not done**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | **partly** - and the C family now reads a header through `extern \"C\"` (§94.1: 50 zero-symbol files → 2)                             |
| **CodeQL / Semgrep**    | a finding is a **path witness**, not a sentence; rules are checkable artefacts                                                                                                                                                 | heuristics + taint engine; **a per-finding witness was built and replayed**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | **measured and retired** (§93: six index-checkable witness facts, best lift **+0.058 at 1.2 σ**, every filter costs F1)               |
| **CR-Bench**            | metric pair: **KDDR** (did it name the known defect) and **usefulness rate** (is the comment actionable)                                                                                                                       | **the metric, not the corpus**: our precision is a usefulness proxy with no usefulness label                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | **planned**                                                                                                                           |
| **aoci-spec/aoci-code** | Go, local-first MCP server + CLI; **FRAS** per-file index (`F` responsibility, `R` reads, `A` contract, `S` invariant), band policy per importance, Git-versioned and model-written; **~300K tokens for a 700K-line system**   | the **schema and the band discipline** (`review/index/cognition.ts` ports `policy.go`'s C1-C9 character bands), and **the refusal to derive meaning from a regex**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | **schema done, writer not planned**: this index derives structure and refuses meaning, so a written `S` field has nothing to check it |

**The one thing no competitor publishes is the pipeline.** CodeRabbit, Greptile, Qodo and cubic are closed products:
their prompts, routers and verifiers are described in blog posts and not shipped. **What is open is the benchmark, the
index formats and the parsers** - and those are what this page lists as borrowable, because **a competitor's paragraph
is not a source file.**

---

## 2b. The one head-to-head on identical pull requests, and the two halves it separates

**The rows above quote each vendor's own number on its own corpus.** `benchmarks/aacr/competitor-baseline.json` is the
one place a competitor's _findings_ were recorded on pull requests this repository also reviewed, judged by the same
judge, with the goldens each finding matched. **Restricting both reviewers to the 47 pull requests they share - 436
goldens - is the only comparison on this page that is one measurement rather than two** (§96.3):

| on 47 shared pull requests, 436 goldens    | this repository | open-code-review (recorded rows) |
| ------------------------------------------ | --------------- | -------------------------------- |
| findings kept                              | 378             | 110                              |
| **protocol true positives** (a matching)   | 79              | 58                               |
| **protocol precision**                     | 0.2090          | **0.5273**                       |
| **protocol recall**                        | **0.1812**      | 0.1330                           |
| **protocol F1**                            | 0.1941          | **0.2125**                       |
| goldens matched, golden basis              | 98              | 77                               |
| precision, golden basis                    | 0.2593          | 0.7000                           |
| recall, golden basis                       | **0.2248**      | 0.1766                           |
| F1, golden basis                           | 0.2408          | 0.2821                           |
| goldens named by all their findings        | 117             | **195**                          |
| pairs a matching can claim across the pool | 97              | **164**                          |
| ceiling at perfect precision               | **0.3640**      | **0.5467**                       |

**The four rows in bold are the only ones on this page computed the way the protocol defines** - one finding to at most
one golden, `F1 = 2·TP/(C+G)` - and they put the gap at **+0.0184** for the competitor. The golden-basis rows below them
put it at **+0.0413**. **Both are true and they are not the same measurement**; §116.1-116.2 is why the artifact printed
the second for a year and why both are printed now.

**Their generator finds 1.67× the goldens ours finds; their selection keeps a third of what ours keeps.** That is the
sentence this table exists for: **at our precision the ceiling is 0.3640, the registered target of 0.4500 is outside it,
and the target is inside theirs** (§96.1 as amended, §116.4). **The cost column is missing on both sides** - their
artifact records findings, not their token bill - and a comparison of quality at unknown cost is a comparison of quality.

## 2c. The same comparison as a figure, and the axis the field does not publish

`docs/figures/` holds five generated charts (`scripts/competitive-position.mjs` over
`benchmarks/competitive-position.json` and `benchmarks/emission-frontier.json`, twelve tests in
`tests/unit/scripts/a-figure-names-every-row.test.ts`):

| figure                                                           | what it plots                                                                                                                                                                            |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`martian-offline.svg`](figures/martian-offline.svg)             | the offline board's twenty-two rows: **F1 against prompt tokens per pull request**                                                                                                       |
| [`aacr-same-corpus.svg`](figures/aacr-same-corpus.svg)           | three rows on **two row sets**, each label carrying its scope: the recorded competitor, our index arm, our no-index arm; it places the three points and draws no gap between them (§121) |
| [`our-budget-frontier.svg`](figures/our-budget-frontier.svg)     | what a larger per-file cap buys in F1, for finding text - the curve this engine can move along itself                                                                                    |
| [`boards-one-per-column.svg`](figures/boards-one-per-column.svg) | seven boards whose seven metrics must not be read as one scale                                                                                                                           |
| [`emission-frontier.svg`](figures/emission-frontier.svg)         | **six cuts of one run under the ceiling none of them reach**: F1 against comments, ceiling 0.45                                                                                          |

**The panel on the right of the first two is the finding.** Of the twenty-two rows on the offline board, **one publishes a
token count for a review: this one.** The rest are drawn as ranked bars at their accuracy with no price, because the
alternative - dropping them, or estimating - is either the crop that flatters whoever has a number or the fabrication this
page exists to avoid.

**And the row this project does have two axes for is 38.2 F1 points below the leader at 155 233 prompt tokens per pull
request**, scored by a different judge than the rest, which the figure says on its own face.

---

## 2c. The cost side of the same comparison, which no vendor publishes but this repository can measure

**The row above compares quality at unknown cost, on both sides.** This repository can fill in one half of that: the
budget it writes per pull request, priced in the finding text it produces (`scripts/budget-frontier.mjs`, §99).

| budget per pull request | F1 (452 goldens) | goldens per 1k tokens | what the next step buys                      |
| ----------------------- | ---------------- | --------------------- | -------------------------------------------- |
| 4                       | 0.2102           | 5.10                  | +30 goldens for +5 189 tokens                |
| 8                       | 0.2548           | 4.71                  | +9 goldens for +3 346 tokens                 |
| **12 (shipped)**        | **0.2648**       | 4.40                  | **+0 goldens for +1 280 tokens**             |
| 16                      | 0.2583           | 4.06                  | 26 findings bought 1 golden for 2 080 tokens |

**Twelve is the last budget that pays, and it is the one the engine ships** - chosen by a replay in §95.4 and confirmed
here on the golden basis, which is the only reason to believe either reading. **The competitor's cost remains unknown**:
their artifact records 110 findings and their goldens, not their tokens, so **a head-to-head on goldens per token cannot
be run against them** and this page does not pretend otherwise.

### 2d. The one measured cost for the leader, and the corpus it is measured on

**`benchmarks/ocr-on-our-corpus.json` runs the competitor's own harness here**: `open-code-review` 1.12.13,
`scan --path <corpus> --format json`, pointed at DeepSeek's Anthropic-compatible endpoint so that **the model is the one
this repository's own figures use**, over the tree this engine indexes.

| row                        |      value |
| -------------------------- | ---------: |
| files reviewed             |         37 |
| comments filed             |        252 |
| comments per file          |       6.81 |
| prompt + completion tokens |  3 544 985 |
| **tokens per file**        | **95 810** |
| tokens per comment         |     14 067 |
| elapsed                    |     2m 40s |

**This engine's own figure on the AACR run is 11 626 tokens per file** (`137 186` per pull request over 11.8 files) and
**22 563 tokens per comment** on the 304 it posts. **The two are not a head-to-head and this page does not pool them**:
different corpora, different file sets, and the competitor's number is a single scan rather than a scored run. What it
establishes is the one thing no leaderboard says: **the leader's cost per file is in the same order as ours is not** —
8.2× the prompt and completion per file for 1.4× the comments per file.

**Why it is quoted at all.** §2c records that the competitor's cost _on the benchmark_ is unknown, because their
artifact carries findings and goldens rather than tokens. That remains true, and this table is not a substitute for it —
it is the only measurement of its kind that exists, labelled with the corpus it was taken on.

---

## 2e. The one published experiment on whether a repository map is a cost device or an accuracy device

**arXiv 2611.07286, 2026-11-05**, _How Should Agents See Code? Rethinking Code Representations for Agentic Software
Engineering_. Five repository views - AST, call graph, module dependency, documentation-enriched search, and a hybrid -
exposed to one agent (Claude Code with Haiku 4.5) as MCP tools, against a raw-tool baseline, on four repository-level
tasks. **The same harness, the same model, one variable**: what the agent can see.

| task          | metric           | baseline | five views                 | tokens             |
| ------------- | ---------------- | -------: | -------------------------- | ------------------ |
| LinuxFLBench  | recall@10        |    0.717 | **0.757 – 0.829**          | **−25 % to −39 %** |
| SWE-bench Pro | resolution       |   49.0 % | 44.3 – 50.6 %              | −17 % to −26 %     |
| SecBench      | patch resolution |   28.9 % | **call graph 34.3 %**      | fewer              |
| SWT-bench     | reproducing test |   44.7 % | hybrid 47.8 %, docs 47.2 % | **more**           |

**Their conclusion, in their words: the benefit is largest when localisation is the bottleneck, and a map is noise when
the decisive step is authoring.** The paper also names the failure a hybrid view produces - _verbatim-source explosion_ -
which is the same failure this project measured from the other side in §108: a second field of view that spends 1 920
comments to express one.

**What this changes here, and it is a correction to our own plan rather than to theirs.** §116.7 concluded that the
missing column in the shipped ranker is `reach` - a map fact - and priced it as an **accuracy** device because the oracle
left 0.0818 of headroom. **This paper predicts the opposite ordering of benefits for our task**: in code review the
localisation is handed to us by the diff, so the authoring step dominates, which is their SWT-bench column - the one where
every map **cost more tokens and bought nothing**. So the next registration for the index in review should be **a token
device with an F1 guard**, not an accuracy device with a cost note, and R-54 as written would have been read on the wrong
axis.

**And the −25 % to −39 % is the number to replicate, not the recall.** This repository's own §100 reach device adds a line
per changed file describing what the file reaches; **no figure has ever been published for what those lines cost or
saved.** That is a measurable thing on an artifact we already have, and it is the design the paper's AST and call-graph
rows support.

---

## 2f. Two 2026 readings that put a number on the regime this repository is in

**The survey first, because it is the only one with the field's aggregate.** _AI Code Review in 2026_ ([Atlas](https://laoujin.github.io/Atlas/research/2026-06-09-ai-assisted-code-review-in-2026-landscape-tools-evidence-and-limits/risks-limitations-and-adoption-barriers))
reports **200 000 real pull requests, a best tool at 51.7 % F1, and the field near 25 % precision**, with **12 of 13
agents below 60 % signal on 19 450 pull requests**. **Two of its secondary findings matter more than its ranking**:

- **recall against defects per file collapses - 94.4 % at one defect, 46.4 % at nine** (Llama-3.3-70B), and one model's
  file-level accuracy **64.2 % → 4.4 %**. This repository measured the same shape from the rejection side
  (EVAL-CONTRACT §124.3: **37.3 % → 74.1 %** as a file carries one to five goldens).
- **security recall stays below 0.5 even for SOTA models**, with per-CWE F1 collapsing on rarer classes: incorrect
  comparison 0.40, improper exception checking 0.48, protection-mechanism failure 0.52.

**Then the single-family ceiling, which is the one with an actionable effect size.** _A Single LLM Is an Incomplete Code
Reviewer_ ([Zenodo 20519584](https://zenodo.org/records/20519584)) runs 33 artifacts and 294 confirmed issues across
**fifteen model versions from eight providers**: **no model above ≈61 % recall**, **56.8 % of confirmed defects found by
exactly one model**, median cross-family Jaccard **0.29**, and **a second reviewer from another family takes per-artifact
coverage from 47 % to 72 %**.

| reading                                                                                            | best                                                 | the field                                            | this repository (46 rows)             |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------- | ------------------------------------- |
| 200 000 PRs, F1                                                                                    | **51.7 %**                                           | ≈25 % precision                                      | 0.2268 F1 / 0.2399 precision          |
| closed-source precision band ([Kodus 2026](https://kodus.io/en/open-source-llms-for-code-review/)) | **52.6 – 62.7 %**                                    | —                                                    | 0.2399                                |
| open-source best (**Kimi K3.1 Pro**)                                                               | **68.6 % recall / 49.1 % precision / $1.244 per PR** | GLM-5.3 41.3 % recall at 43.5 % precision            | 0.2152 / 0.2399                       |
| a blind mutation test ([guibai.dev](https://guibai.dev/a/7702064982633152546))                     | 13 of 20 mutants (65 %)                              | **5 of the 7 misses are one deleted defensive step** | 68.5 % of the corpus has no candidate |

**What this repository takes from §2f, and what it refuses to take.** The **+25 points for a second family** is the
largest published effect the campaign has found and is now registered as **R-65** (EVAL-CONTRACT §125.6) - with a bar of
**110 pool true positives** rather than a transplanted 47 %→72 %, because that figure is per-artifact coverage over 33
artifacts with a human key and this corpus is 46 pull requests with a vendor's key. **The 51.7 % F1 is not a target**: it
is the best of 200 000 pull requests by a tool the survey measured, and the same survey puts the field near 25 %
precision, which is where this arm already is.

## 3. What is planned, and the benchmark each plan is checked against

| plan                                                           | borrowed from                                                       | checked against                                               | why it is the next one                                                                                                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ~~R-41b: a witness the lane must establish~~ **done, retired** | SCIP extents; Semgrep and CodeQL path witnesses                     | Martian offline, replayed at **0 CNY**                        | **§93**: six engine-computed witness facts, none above 1.2 σ; `inDeclaration` is the exact null (73.03 % vs 73.13 %). **The index selects nothing and covers everything** - which is §94.3's 93.9 % token cut  |
| **The index as coverage, not as a judge** (rewritten by §93)   | CodeScaleBench's paired arms (index-backed P@5 0.478 against 0.140) | Martian offline, `codeContext: on` against off                | §93 closed the judge reading at zero lift; **363 characters replace 6 000 with 100 % of non-blank claims covered** (§94.3), so the arm to run is the one that measures _that_                                  |
| **usefulness rate** as a second label beside precision         | CR-Bench                                                            | a re-judge of one paid artefact                               | precision counts a missed golden as noise; usefulness counts a comment nobody can act on                                                                                                                       |
| **structure-aware diff** (moves and reformat-only hunks)       | Difftastic                                                          | SWE-PRBench's three context configurations                    | SWE-PRBench: **2 000 structured tokens beat 2 500 full-context tokens on all 8 models**; **still not built** - the cross-file diff facts (§95.2) are the part of it that paid nothing and selected nothing     |
| ~~cross-file symbol identity~~ **built for JS/TS/ArkTS**       | SCIP                                                                | **`ts.resolveModuleName` itself** (1 258/1 258, §95.1, §98.4) | done at zero cost, and **the judge found a defect on its first run**: the one unresolved import in this repository was a fixture inside a template literal, so `missing` 1 → 0 and 36 false edges went with it |

| **A rewriter, not a filter** (rewrite the surviving comment against the declaration's contract) | CodeRabbit's verification agent; Qodo's multi-lane merge | Martian offline, same corpus, same judge; **registered target ≥0.55 precision with ≥173 matched goldens** (§96.4), **and priced in goldens per thousand tokens rather than in F1** (§99.3) | **§95.3 is the argument**: 254 of 452 goldens (56.2 %) were lost with a finding already standing on the right path, so **selection is exhausted and the sentences are the constraint**. Four selection devices are null (§88.1, §91, §93, §95.2); none of them could have been anything else |

**And the one plan this page argues against.** Running the **online** Martian board would put us beside cubic and
Copilot on the number the field argues about, and it needs a bot account posting on public pull requests. **The cost is
not the tokens, it is the account**, and a benchmark whose rows are comments a bot posted is a benchmark about a
deployment this project does not have. The offline key answers the same question on the same 173 comments.

---

## Sources

- Martian Code Review Bench: `github.com/withmartian/code-review-benchmark` (MIT), and the vendor announcements quoting
  its online board (cubic, Qodo, Greptile, CodeRabbit), retrieved 2026-11-19.
- CR-Bench: arXiv **2603.11078** (v1) and **2611.02566** (v2), "CR-Bench: Evaluating the Real-World Utility of AI Code
  Review Agents", Nutanix.
- SWE-PRBench: arXiv **2603.26130**, "Benchmarking AI Code Review Quality Against Pull Request Feedback".
- Qodo Code Review Bench 1.0, Augment's and Greptile's 50-PR sets, CodeReviewBench: as described by the publishers;
  reported here as vendor-run.
- CodeScaleBench and SCIP: Sourcegraph engineering posts, "Context Engineering for AI Agents" and
  "Cross-repository code navigation", retrieved 2026-11-19.
- CodeRabbit token case (200 000 → 18 000) and pipeline: CodeRabbit engineering post "Out with Tokenmaxxing. In with
  Mergemaxxing", and its architecture page.
- Greptile v4 and the graph index: Greptile's product and engineering pages, retrieved 2026-11-19.
- Difftastic: `github.com/Wilfred/difftastic` (MIT) and its internals documentation on parsing and the shortest-path
  search.

---

## 4. Re-checked on 2026-12-15: the 2026-12-15 optimisation annex's external figures

The design-optimization annex publishes five external leaderboard figures. They were re-queried against the publishers'
own pages on 2026-12-15. **A figure this section could not verify is marked unverified and is not used as a target.**

| claim in the annex                                                                         | source page read on 2026-12-15    | what the page actually supports                                                                                                                                                                                                                                                               | status                                           |
| ------------------------------------------------------------------------------------------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| CoIR ten-task average nDCG@10 leader `SFR-Embedding-Code-2B_R` at `67.41`, BM25 at `29.79` | `archersama.github.io/coir/`      | the page lists `Salesforce/SFR-Embedding-Code-2B_R` first with a `67.41` average across 13 listed models; **the metric name is not printed on the page, no retrieval date is shown, and BM25 is not in the list**                                                                             | leader figure public, BM25 figure **unverified** |
| SWE-bench-Live Python Verified `71.0%`                                                     | `swe-bench-live.github.io/`       | the leaderboard table failed to load ("Error loading data"); the page confirms Lite/Full/Verified are Python-only, the Aug 2025 lite/verified sets were frozen, submissions need agent rollout trajectories since Aug 2026, and the agent sees only the problem statement plus a Docker image | **unverified**                                   |
| Aider Polyglot `88.0%`                                                                     | `aider.org.cn/docs/leaderboards/` | Polyglot is `225` exercises in six languages; the top row is `gpt-5 (high)` at `88.0%` (`$29.08`); **DeepSeek rows on the same board: V3.2-Exp (Reasoner) `74.2%`, V3.2-Exp (Chat) `70.2%`, R1 `71.4%`, V3 (0324) `55.1%`**                                                                   | confirmed                                        |
| BigCodeBench `35.8`                                                                        | `bigcode-bench.github.io/`        | the page confirms v0.1.0, `1 140` tasks, the calibrated Pass@1 greedy metric and the Instruct (Vibe Check)/Complete splits; **no leaderboard table is published on that page**                                                                                                                | figure **unverified**                            |
| CodeRAG-Bench SWE-bench-Loc `67.4`                                                         | not re-queried this round         | recorded in the annex without a publisher URL                                                                                                                                                                                                                                                 | **unverified**                                   |

**Two repository facts that were confirmed rather than assumed.** `HKUDS/FastCode` now resolves through GitHub to
`HKUDS/TokenWise` (description "TokenWise: Self-Evolving Context with Up to 50% Token Savings", MIT, pushed
2026-12-15); its `docs/architecture.md` contains the eight invariants and the `conformance/economy` corpus implemented
in `packages/intelligence/src/context-economy/` (§299). `Qiuner/birdview` is MIT, TypeScript, updated 2026-11-30,
described as architecture-as-code / code visualisation; **its numeric claims were not re-measured and are not targets**.

**The reading rule that follows.** These boards measure retrieval, patch generation or standalone function synthesis,
not pull-request review. A figure from any of them is evidence about the field's frontier, not a number this engine is
scored on, and a `71.0%` that cannot be loaded is not a bar to raise. The two boards this repository is actually scored
on remain the Martian Code Review Bench (offline, `173` goldens) and the AACR-Bench shared rows (§262, §265, §297);
the next paid arm is therefore chosen from those, not from this table.

---

## 5. Cross-session and code-memory boards registered on 2026-12-15 (external figures unverified)

The R-270 memory work needs boards that score the capability it adds rather than pull-request review. The candidates
below were located on 2026-12-15; **their published figures were read from secondary pages or repository descriptions
and are not targets or comparisons until an official harness runs on a GitHub Runner and lands its artifact.**

| board / harness                                                                                                                | scope as described on its page                                                                                                                                                 | why it is relevant to this product                                                                                               | status here                                                |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| HuggingFace `recall-eval` (`huggingface/recall-eval`)                                                                          | 676 questions in six English/Chinese/Portuguese groups over coding-agent session transcripts; scored by found@8 and median reply length; BM25 and bge-reranker-v2-m3 baselines | closest public task to "answer from past chats/PRs across sessions"; question construction avoids answer leakage                 | registered; no arm run                                     |
| `CMB` (Tencent Hunyuan `Hy-Memory` paper/repo)                                                                                 | coding-memory benchmark for long-horizon and interleaved coding agents; the paper contrasts itself with CodeIF-Bench and SWE-ContextBench                                      | measures memory _inside_ coding tasks, the multi-source story R-270 serves                                                       | registered; no arm run                                     |
| `SWE-ContextBench`                                                                                                             | 1,100 base + 376 related tasks across 51 repositories and nine languages; context-reuse evaluation                                                                             | multi-repository, multi-language context reuse with real checkouts                                                               | registered; no runnable harness located yet                |
| `CAPA`                                                                                                                         | cross-session personalisation ambiguity with prior sessions; reports executable success rate with history                                                                      | tests whether prior sessions change the answer at all, not only retrieval recall                                                 | registered; not adopted                                    |
| `LongMemEval`, `LoCoMo`, `BEAM`, `MERIT`, `STALE`, `DolphinBench`, `STATE-Bench`, `MemoryAgentBench`, `PersonaMem`, `MemBench` | long-term conversational memory boards with different scoring rules                                                                                                            | the field's leaders live here, but their tasks are personal/assistant memory rather than code Q&A; judged not the primary target | catalogued; deliberately not mixed into code-memory claims |

**Reading rule.** None of the numbers seen during the scan (for example recall-eval baseline percentages, SWE-ContextBench
participant scores, LongMemEval leader figures) is reproduced as a fact here because each was either secondary or lacked
a pinned harness/reader/judge tuple. The next step is a pre-registered arm for `recall-eval` (found@8, deterministic
reader, no judge model) using our corpus and an existing workflow secret only where an LLM is in the loop, then the same
six-tuple comparability table this document uses in §2b and §4.

### Measured in this repository: recall-eval on code-analyzer SessionMemory (R-271, 2026-12-15)

The first official-harness run of the deterministic memory behind `session_memory`/`ask_codebase`, executed on a
GitHub Runner by `.github/workflows/recall-eval.yml` at dataset revision `c0ca65188034c9dada6c0001aaf9be7d72306515`
and scored by the dataset's own stdlib `score.py`. All six sets were downloaded and scored verbatim; 676 questions,
no LLM call, cost ¥0. The adapter is `benchmarks/recall-eval/run.ts` over
`packages/infra/src/memory/session-memory.ts`; the run is 49535967449 on code commit `f2d2d382` and the values are
committed in `benchmarks/recall-eval/results-2026-12-15.json`.

| set                       | questions |   hit@1 |   hit@5 | found@8 |       MRR | reply chars p50 |
| ------------------------- | --------: | ------: | ------: | ------: | --------: | --------------: |
| funes-memory              |       240 |      38 |      89 |     108 |     0.249 |          17,884 |
| sharegpt-en               |       100 |      30 |      90 |      94 |     0.554 |           9,118 |
| sharegpt-zh               |       100 |      14 |      82 |      87 |     0.417 |           3,527 |
| swe-chat-pt               |        36 |      10 |      23 |      27 |     0.439 |          20,120 |
| swe-chat-zh               |       100 |      13 |      57 |      69 |     0.323 |           4,894 |
| thomasmustier-pi-sessions |       100 |      30 |      52 |      56 |     0.387 |          22,168 |
| **total**                 |   **676** | **135** | **393** | **441** | **0.360** |               — |

**What this reading does and does not say.** It is a measured, repeatable baseline of the shipped product memory on
the official corpus, not a leaderboard placement: no competitor arm and no reranker arm was run in this round, and
the dataset card notes its companion `funes` tool was tuned on these questions. The next arms are an official
`baseline.py` rerun on the same runner for a same-run reference (delivered in R-275 below), then query-side
improvements (exchange framing, conservative pool and semantic rerank where an embedding provider is available)
judged against a pre-registered acceptance table before any ranking claim is published.

### Same-run reference: product memory vs official BM25 baseline (R-275, 2026-12-16)

The gap above — a product number with no same-run authority — was closed by running the official BM25 baseline and
the product SessionMemory through **one vendored official `score.py`**, on the **same prepared set**, at the **same
pinned revision**, in **one recall-eval workflow run** (`49599761246`, code `17874957`). The only variable is the
retriever: `baseline_local.py` reuses the verbatim official `baseline.py` BM25 (`--rerankers` empty, no cross-encoder,
no model, ¥0); the product arm is the shipped `run.ts`. The comparator is the shipped `compareArms` (K=8).

| set                       | questions | ours found@8 | official BM25 found@8 |  delta | winner     | ours MRR | official MRR |
| ------------------------- | --------: | -----------: | --------------------: | -----: | ---------- | -------: | -----------: |
| funes-memory              |       240 |          108 |                   112 |     -4 | official   |    0.249 |        0.261 |
| sharegpt-en               |       100 |           94 |                    94 |     +0 | ours (MRR) |    0.554 |        0.512 |
| sharegpt-zh               |       100 |           87 |                    85 |     +2 | ours       |    0.417 |        0.403 |
| swe-chat-zh               |       100 |           69 |                    67 |     +2 | ours       |    0.323 |        0.299 |
| swe-chat-pt               |        36 |           27 |                    28 |     -1 | official   |    0.439 |        0.444 |
| thomasmustier-pi-sessions |       100 |           56 |                    58 |     -2 | official   |    0.387 |        0.369 |
| **total**                 |   **676** |      **441** |               **444** | **-3** | —          |        — |            — |

**Reading and root cause.** The two arms are the same retriever family (SQLite FTS5 Okapi BM25, k1=1.2/b=0.75,
CJK character bigrams) — the product's `tokenize` was written to match the official rule. The product differs in two
deliberate ways: camelCase identifier splitting (`parseToken` → `parse token`) and a recency tie-break; the official
arm uses verbatim official `tokens()` and BM25 order. The product is **3 questions (0.44 %) behind in aggregate**:
ahead on the two ShareGPT chat controls and swe-chat-zh (including a higher MRR on sharegpt-en), behind on the two
large tool-heavy coding-agent sets (funes-memory -4, thomasmustier -2). The plausible cause is the extra identifier
splitting and recency tie-break, which help short chat queries but add vocabulary noise over long transcript pools —
a hypothesis to test, not a claim. Recorded in `benchmarks/recall-eval/baseline-comparison-2026-12-16.json`;
acceptance in `docs/EVAL-CONTRACT.md` §309. This is a same-run reference, not a leaderboard placement; no reranker
arm (which needs a cross-encoder) was run, and `funes` was tuned on these questions.

### Step C query-side sweep — same-run, all three arms refused (R-276)

§309's same-run reference named query-side framing as the next arm. R-276 ran the two levers it located — camelCase
splitting and recency tie-break — plus their union, on the same six pinned sets, same runner and same official
`score.py` as the floor and the official BM25 arm. found@8, product floor / literal / stable / hybrid / official:

| set                       |       q |   floor | literal |  stable |  hybrid | official |
| ------------------------- | ------: | ------: | ------: | ------: | ------: | -------: |
| funes-memory              |     240 |     108 |     112 |     108 |      68 |      112 |
| sharegpt-en               |     100 |      94 |      94 |      94 |      90 |       94 |
| sharegpt-zh               |     100 |      87 |      85 |      87 |      74 |       85 |
| swe-chat-pt               |      36 |      27 |      27 |      27 |      25 |       28 |
| swe-chat-zh               |     100 |      69 |      67 |      69 |      39 |       67 |
| thomasmustier-pi-sessions |     100 |      56 |      56 |      56 |      54 |       58 |
| **total**                 | **676** | **441** | **441** | **441** | **338** |  **444** |

The pre-registered `decidePolicyAdoption` rule (aggregate gain **and** no set regression, MRR tie-break) refused every
arm: **literal** matches official on the tool-heavy sets but returns the two chat wins (wash, two regressions);
**stable** is byte-identical (no tie crosses the top-8 boundary, so recency is inert); **hybrid** collapses to 338
because doubling each identifier's tokens lengthens messages and BM25's length normalisation punishes the match. The
**floor stays at 441/676**; no tokenizer flip closes the three-question gap. The deficit is structural to the retriever
family — the next arm is a cross-encoder reranker or a different retrieval family, not another lexical toggle. This is
a same-run diagnostic, not a leaderboard placement; the record is the run's `recall-eval-stepc-verdict` artifact and
acceptance is `docs/EVAL-CONTRACT.md` §310. ¥0, no LLM, reproducible from the pinned revision.

### Architecture explorer fidelity — a workspace map measured against its own topology (R-277, 2026-12-16)

This is **not a leaderboard placement**. No competitor arm was run in this round, and no public board scores
"repository → package → file → symbol drill-down with per-edge file evidence". The reading is a frozen internal
measurement (`benchmarks/architecture-explorer-fidelity.json`) recomputed by `pnpm arch:explorer` in CI on the real
49-edge `pallets/flask`/`pallets/werkzeug` topology fixture, so a model or renderer change fails instead of quietly
moving the picture.

| metric                                |   reading | what it measures                                                                                        |
| ------------------------------------- | --------: | ------------------------------------------------------------------------------------------------------- |
| edge precision / recall / F1          | 1 / 1 / 1 | distinct (consumer repo, provider repo, kind) pairs vs the input topology                               |
| evidence recall / precision           |     1 / 1 | listed consumer/provider files present in relation evidence / evidence paths in the input file universe |
| semantic role accuracy                |         1 | per-repository upstream/downstream role signatures vs the topology                                      |
| scope coverage / breadcrumb integrity |     1 / 1 | every model node has a view whose breadcrumb reaches the system root                                    |
| layout overlaps                       |         0 | distinct positions across every view's layout                                                           |
| deterministic render / external URLs  |   yes / 0 | two renders byte-identical; no `http(s)://` in the page                                                 |

Model: 169 nodes, 77 relations, 169 scopes, 5 levels, 0 validation issues; HTML 388931 bytes, SHA-256
`cd09033b22ba0534b600a7b2c57b2dfa173d50d9b6f21af495ff090e4fcceec0` (refreshed by R-278 when evidence entries gained
their repository name). These are fidelity numbers on one two-repository
fixture, not human-gold recovery: the `ARC-F1` components MojoFM, Boundary-F1 and DriftF1 require a gold partition, a
boundary gold and a paired-commit corpus and are not claimed. The EMSE 2025 SAR comparison (best single tool F1 0.86,
four-tool combination 0.91 on microservice applications), SemRef (MoJoFM 0.3935 → 0.6684), PolyEats and AACR-Bench are
recorded as related work in `docs/ARCHITECTURE-EXPLORER.md`; AACR-Bench remains the review-finding board and is not
mixed into architecture quality. Acceptance is in `docs/EVAL-CONTRACT.md` §311.

### Architecture evidence reopenability and drift — pinned facts a second reader can check (R-278, 2026-12-16)

Also **not a leaderboard placement**, and for the same reason: no public board scores "re-open every edge's
evidence from its checkout and refuse a changed byte". The frozen record
(`benchmarks/architecture-explorer-fidelity.json`, recomputed by `pnpm arch:explorer` in CI) now carries two more
sections measured on a controlled three-service workspace with real TypeScript/JSON files
(`tests/fixtures/architecture-workspace/`, commit `0123456789abcdef0123456789abcdef01234567`):

| metric                                  |      reading | what it measures                                                                                                        |
| --------------------------------------- | -----------: | ----------------------------------------------------------------------------------------------------------------------- |
| evidence entries / located / reopenable | 22 / 22 / 22 | every node and relation evidence path pinned to repo, 40-hex commit, line and content SHA-256, then re-read and matched |
| tamper detected                         |          yes | a one-byte change to one cited file is reported as `content-sha256-mismatch` and `architecture verify` exits 2          |
| drift relations added / removed         |      +1 / -1 | controlled next revision removes one `event` edge and adds one `http` edge; drift compiler explains both                |
| drift round-trip empty                  |          yes | diff of a revision against itself emits no added, removed or moved fact                                                 |

The drift number is a **controlled mutation** of the workspace topology, not a human-labelled paired-commit corpus;
`DriftF1` on human commits and the `ARC-F1` components MojoFM/Boundary-F1 remain unclaimed. Acceptance is in
`docs/EVAL-CONTRACT.md` §312.

### Architecture corroboration by an independent checkout scanner (R-279, 2026-12-16)

Also **not a leaderboard placement**: no public board scores "reconcile a traced repository topology against an
independent scan of the checkouts and classify every discrepancy". The artifact is the same frozen record
(`benchmarks/architecture-explorer-fidelity.json`, recomputed by `pnpm arch:explorer` in CI), extended with a
`differential` section on the controlled three-service workspace:

| metric                                   |    reading | what it measures                                                                                                                    |
| ---------------------------------------- | ---------: | ----------------------------------------------------------------------------------------------------------------------------------- |
| scanned files / topology facts / derived | 11 / 4 / 4 | checkout scan is independent of the topology; facts are `(consumerRepo, providerRepo, kind)` triples                                |
| corroborated facts / rate                | 3 (75.0 %) | topology facts with at least one real source marker (`package.json`, module import, HTTP endpoint literal, JSON Schema `$ref`)      |
| conflict queue                           |          2 | one `kind-mismatch` (broker-mediated `event` without a textual marker) and one `source-only` (`@acme/ledger` dependency not traced) |
| deterministic scan / queue               |        yes | two scans of the same bytes are equal and the queue is sorted; `architecture reconcile` exits 2 while non-empty, 0 once resolved    |

The EMSE 2025 SAR comparison, LikeC4 `code-to-likec4` and Archify remain the related work recorded in
`docs/ARCHITECTURE-EXPLORER.md`; acceptance is in `docs/EVAL-CONTRACT.md` §313.

### Workspace-to-map compilation and the agent surface (R-280, 2026-12-16)

**Still not a leaderboard placement** — no public board scores "compile a local workspace declaration into a pinned,
drillable architecture map answerable identically from a CLI and a read-only MCP tool". The artifact is the same
frozen record (`benchmarks/architecture-explorer-fidelity.json`, recomputed by `pnpm arch:explorer` in CI) and the
controlled three-service workspace:

| metric                                        |                 reading | what it measures                                                                                                                 |
| --------------------------------------------- | ----------------------: | -------------------------------------------------------------------------------------------------------------------------------- |
| `--workspace` repositories / import relations |                   3 / 2 | topology derived from real checkouts through the repository indexer; no hand-written topology file                               |
| pinned evidence located / reopenable          |            10 / 10 / 10 | `--commit` pins every derived evidence entry and reopens it; tamper exits 2, missing digest fails closed                         |
| repeated renders byte-identical               |                     yes | deterministic compiler and renderer; no network strings in the page                                                              |
| MCP `explore_architecture` vs CLI model       | identical at all levels | summary counts/roles/root view, levels 0..4 scopes and HTML equal the CLI output; read-only under `analysis`, refused to `scout` |
| tool surface                                  |                60 tools | one shared topology parser; the tool accepts the topology object only, never a filesystem path                                   |

Related work (LikeC4, Archify, EMSE 2025 SAR comparison) stays recorded in `docs/ARCHITECTURE-EXPLORER.md`;
acceptance is in `docs/EVAL-CONTRACT.md` §314.

### Architecture recovery against physical-boundary gold (R-281, 2026-12-16)

**A controlled proxy, not a leaderboard placement**: no public board scores "recover file communities from a
dependency coupling graph and compare with directory/package layout with a bootstrap interval". The artifact is the
frozen record `benchmarks/architecture-explorer-fidelity.json`, recomputed by `pnpm arch:explorer` in CI, extended
with a `recovery` section on the real two-repository Pallets fixture (flask 3.0.3 + werkzeug 3.0.3):

| metric                             |                      reading | what it measures                                                                         |
| ---------------------------------- | ---------------------------: | ---------------------------------------------------------------------------------------- |
| files / file couplings             |                      39 / 49 | every file node from relation evidence; couplings are deduplicated canonical file pairs  |
| gold clusters / recovered clusters |                       11 / 8 | gold = package (directory) parents; recovered = deterministic weighted label propagation |
| MoJoFM (95 % bootstrap CI)         | 0.342105 (0.342105–0.526316) | `1 - (N - max weight matching)/(N - 1)`; 200 resamples, fixed seed 280281                |
| Boundary-F1 (95 % CI)              | 0.831169 (0.773006–0.880632) | unordered file-pair boundary classification precision/recall/F1                          |
| deterministic                      |                          yes | recomputed bytes match the committed record; checker exits non-zero on drift             |

The gold is physical layout rather than a human semantic gold; human-labelled partition recovery (a2c/c2c/ARI/NMI),
a larger multi-language corpus and paired-commit DriftF1 remain open. Acceptance is in `docs/EVAL-CONTRACT.md` §315.

### Dual projection of one model into LikeC4 and Archify (R-282, 2026-12-16)

**Not a leaderboard placement**: no public board scores projections of one explorer model into two ecosystem formats.
The artifact is the frozen `projection` section of `benchmarks/architecture-explorer-fidelity.json`, recomputed by
`pnpm arch:explorer` in CI on the real two-repository Pallets fixture:

| metric                                                     |          reading | what it measures                                                               |
| ---------------------------------------------------------- | ---------------: | ------------------------------------------------------------------------------ |
| LikeC4 elements / relationships / structural issues        |     169 / 77 / 0 | full five-level model; every relation kind declared in `spec.c4`               |
| Archify components / boundaries / connections / issues     |  11 / 2 / 15 / 0 | package-level components, one region per repository, aggregated connections    |
| upstream `likec4` 1.38.1 validate                          | exit 0, 0 issues | the emitted directory is accepted by the upstream CLI, with layout validation  |
| upstream Archify schema v1 (`694919b8b402`, draft 2020-12) |         0 errors | the emitted JSON IR is accepted by the upstream schema                         |
| deterministic                                              |              yes | two projections are byte-identical; CI recomputes the hashes and refuses drift |

Acceptance is in `docs/EVAL-CONTRACT.md` §316.

### Real-browser four-viewport gate for the architecture explorer (R-283, 2026-12-16)

**Not a leaderboard placement**: no public board scores responsive geometry of an architecture SPA. The artifact is
the committed `benchmarks/architecture-browser-gate.json`, recomputed by `pnpm arch:browser-gate` in CI on the real
Pallets fixture in Chromium at four viewports:

| metric                                          |               reading | what it measures                                                              |
| ----------------------------------------------- | --------------------: | ----------------------------------------------------------------------------- |
| viewports measured / issues                     |                 4 / 0 | desktop 1440x900, laptop 1024x768, tablet 768x1024, mobile 390x844            |
| page overflow / panel overflow across viewports |                 0 / 0 | page scrollWidth never exceeds innerWidth; no panel crosses the viewport edge |
| overlapping node pairs / zero-sized nodes       |                 0 / 0 | rendered SVG geometry at every viewport                                       |
| real pointer drill-down depth (all viewports)   |                     4 | mouse clicks on expandable nodes deepen the breadcrumb to symbols             |
| console errors / requests beyond the document   |                 0 / 0 | self-contained page, no runtime exception on any view or drill                |
| browser                                         | Chrome 144.0.7559.132 | real Chromium via DevTools protocol; no Playwright/npm dependency             |
| no-browser condition                            |               skipped | explicit SKIPPED with reason, never PASS                                      |

The gate found a real renderer bug: `render()` raised an uncaught `TypeError` on every call because a hidden
`#scope-title` span inside `#inspector` was destroyed by `renderInspector`'s `innerHTML` before the assignment. The
dead span and assignment were removed, refreshing the frozen HTML to 388823 bytes /
`91c259922695701c3a4ef3e6334e969f1fe76cdbdb0d89c0f6782d32460779ab`. Acceptance is in `docs/EVAL-CONTRACT.md` §317.

### Architecture recovery metric suite, curated semantic gold and polyglot corpus (R-284, 2026-12-16)

**Not a leaderboard placement**: no public board scores recovery against a curated semantic gold of the Pallets
sources or over a controlled polyglot workspace. The artifact is the committed `recovery`, `semanticGold` and
`multilingual` sections of `benchmarks/architecture-explorer-fidelity.json`, recomputed by `pnpm arch:explorer` in CI:

| corpus / gold                     | files | clusters (gold / recovered) | MoJoFM | Boundary-F1 |    a2a | c2c@0.66 | c2c@0.50 |      ARI |    NMI | failures (match / split / merge / split-merge) |
| --------------------------------- | ----: | --------------------------: | -----: | ----------: | -----: | -------: | -------: | -------: | -----: | ---------------------------------------------- |
| Pallets physical boundary         |    39 |                      11 / 8 | 0.3421 |      0.8312 | 0.7113 |        0 |    0.375 | -0.00083 | 0.3606 | 0 / 0 / 5 / 34                                 |
| Pallets curated semantic gold     |    39 |                      10 / 8 | 0.3158 |      0.8634 | 0.7083 |        0 |    0.375 |  0.03332 | 0.4223 | 0 / 0 / 1 / 38                                 |
| Polyglot corpus physical boundary |    18 |                      15 / 4 | 0.2353 |      0.8397 | 0.5636 |        0 |     0.25 |  0.00925 | 0.5691 | 0 / 0 / 14 / 4                                 |

The polyglot corpus has 6 repositories and 18 files spanning Java, JavaScript, TypeScript, Python, Groovy, XML, YAML,
JSON, Kotlin, Swift and ArkTS, with 15 relations and 77/77 reopenable evidence entries. The metrics are reported
honestly: the deterministic label-propagation baseline scores near zero ARI on both Pallets golds and the multilingual
corpus, which is the baseline's limitation exposed by the richer metric family rather than a claim of recovery quality.
The semantic gold is a single-curator reference with explicit provenance and no measured inter-annotator agreement.
Acceptance is in `docs/EVAL-CONTRACT.md` §318.

### Paired-commit DriftF1 and a second recovery algorithm (R-285, 2026-12-16)

**Not a leaderboard placement**: no public board scores paired-commit architecture drift against a repository tree
diff. The artifact is the committed `pairedCommitDrift` and `recoveryAlgorithms` sections of
`benchmarks/architecture-explorer-fidelity.json`, recomputed by `pnpm arch:explorer` in CI.

| pair                                                        | modelled files | gold add/remove/move | predicted add/remove/move | TP / FP / FN | precision | recall |  F1 |
| ----------------------------------------------------------- | -------------: | -------------------- | ------------------------- | ------------ | --------: | -----: | --: |
| flask 2.2.5 + werkzeug 2.3.8 → flask 3.0.3 + werkzeug 3.0.3 |             42 | 1 / 0 / 1            | 3 / 2 / 1                 | 2 / 4 / 0    |  0.333333 |      1 | 0.5 |

The strict DriftF1 of 0.5 is below the G6 target of 0.95 and the four false positives are named: two files that
existed in both trees joined the cross-repository relation graph and two files that existed in both trees left it.
File-node drift compares explorer models, so lifecycle and relation-graph participation are conflated — the honest
root cause and next fix. The recovery algorithm comparison on the same golds is:

| corpus / gold     | label propagation (MoJoFM / Boundary-F1 / ARI / modularity) | modularity (MoJoFM / Boundary-F1 / ARI / modularity) |
| ----------------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| Pallets physical  | 0.342105 / 0.831169 / -0.000831 / 0.451088                  | 0.289474 / 0.857592 / 0.005413 / 0.460111            |
| Pallets semantic  | 0.315789 / 0.863422 / 0.033319 / 0.451088                   | 0.368421 / 0.894136 / 0.071688 / 0.460111            |
| Polyglot physical | 0.235294 / 0.839695 / 0.009251 / 0.593333                   | 0.235294 / 0.895307 / -0.036440 / 0.637778           |

Label propagation remains the default because the modularity algorithm trades a lower physical-gold MoJoFM for higher
semantic-gold agreement. Acceptance is in `docs/EVAL-CONTRACT.md` §319.

### Lifecycle-aware drift against the repository file inventory (R-286, 2026-12-16)

**Not a leaderboard placement**: no public board scores paired-commit architecture drift against a repository tree
diff. The artifact is the `pairedCommitDrift.lifecycle` section of `benchmarks/architecture-explorer-fidelity.json`,
recomputed by `pnpm arch:explorer` in CI.

| pair                                                        | modelled files | gold add/remove/move | predicted add/remove/move | TP / FP / FN | precision | recall |  F1 |
| ----------------------------------------------------------- | -------------: | -------------------- | ------------------------- | ------------ | --------: | -----: | --: |
| flask 2.2.5 + werkzeug 2.3.8 → flask 3.0.3 + werkzeug 3.0.3 |             42 | 1 / 0 / 1            | 1 / 0 / 1                 | 2 / 0 / 0    |         1 |      1 |   1 |

The model-space reading remains in `pairedCommitDrift` (F1 0.5, TP 2 / FP 4 / FN 0) as the ablation reference: the
four false positives are now reported as participation facts — `debughelpers.py` and werkzeug `sansio/response.py` are
graph entries, `tests/test_cli.py` and `tests/test_testing.py` are graph exits — rather than as lifecycle changes. The
repository inventories (564 before / 560 after files across the two checkouts) are part of the fixture provenance and are
supplied through `architecture explore --inventory` and `architecture diff --before-inventory --after-inventory`.
Acceptance is in `docs/EVAL-CONTRACT.md` §320.

### Service dependency recovery on PolyEats against the corpus's own grader (R-287, 2026-12-16)

**External corpus, official grader, official baseline.** PolyEats (`Graph3x/PolyEats`, Apache-2.0, release v0.5.4,
commit `42cf244568e6b147fa54456238dd0380dc120eae`, snapshot SHA-256 `2311471c…`, dataset SHA-256 `59f3ca41…`) is a
25-service polyglot microservice benchmark (Go/Java/Python) that publishes a ground-truth service dependency graph and
its own `grading/grader/grader.py`. Both readings below are scored by the benchmark's default protocol (no `--dbs`, no
`--async`): hidden destination/broker nodes and query/async edges are excluded, derived-only pairs are ignored and
`db:` submission edges are stripped. The official naive baseline is the benchmark's own `baseline.py` (grep of URL and
`host:port` literals); our submission is the deterministic manifest-binding plus source-literal recovery in
`service-graph-recovery.ts`. The TypeScript mirror of the grader agrees with the real `grader.py` on both submissions.

| reading                                 | correct / missing / additional | precision |   recall |       F1 |
| --------------------------------------- | ------------------------------ | --------: | -------: | -------: |
| ours (manifest bindings + literals)     | 67 / 2 / 0                     |         1 | 0.971014 | 0.985294 |
| official naive baseline (`baseline.py`) | 23 / 46 / 0                    |         1 | 0.333333 |      0.5 |

Delta F1 **+0.485294**, correct **+44**, recall **+0.637681**; recovery is deterministic (two runs byte-identical),
25 services / 67 edges / 18 bindings / 54 manifest-env + 24 literal-url + 1 literal-host-port markers. The two missing
pairs are external stubs (`notification-feed -> notify-external-stub`, `payment -> payment-external-stub`) that are not
services in the repository. The record is committed in `benchmarks/architecture-polyeats.json` and recomputed by
`pnpm arch:polyeats` in CI. Honest limit: no runtime tracing, only manifest environment bindings and literal URLs/hosts
in source. Acceptance is in `docs/EVAL-CONTRACT.md` §321.

### Independent relation-drift gold on the real release pair (R-287, 2026-12-16)

**Not a leaderboard placement**: no public board scores import-level relation drift between two releases. The gold is
independently derived from the real flask 2.2.5 + werkzeug 2.3.8 → flask 3.0.3 + werkzeug 3.0.3 checkouts with the
Python standard library `ast` module (`scripts/architecture-relation-drift-oracle.py`), not from the explorer model or
the drift compiler; the committed reading is `pairedCommitDrift.relationDrift` in
`benchmarks/architecture-explorer-fidelity.json`.

| kind    | gold | predicted |  TP |  FP |  FN | precision | recall |       F1 |
| ------- | ---: | --------: | --: | --: | --: | --------: | -----: | -------: |
| added   |   17 |        17 |  17 |   0 |   0 |         1 |      1 |        1 |
| removed |    8 |         9 |   8 |   1 |   0 |  0.888889 |      1 | 0.941176 |
| overall |   25 |        26 |  25 |   1 |   0 |  0.961538 |      1 | 0.980392 |

The single unexpected fact is `removed:…tests/test_testing.py…src/werkzeug/__init__.py|__init__.py|import`: the model
reports a module-level symbol as removed while the AST gold counts explicit imported symbols only. The scoring fix
required by this case resolved consumer/provider by the longest repository prefix of the relation FQN, because
evidence order had swapped them. Acceptance is in `docs/EVAL-CONTRACT.md` §321.

### ReviewBench offline slice through the product adapter and the official judge (R-288, 2026-12-16)

**External corpus, official judge.** ReviewBench (`review-bench/ReviewBench`, MIT, pinned commit
`e8321ec0d744cc948464129c46fb746b82225106`, 2026-12-15) publishes 219 pull requests over 187 repositories in 19
languages with 4,549 golden findings (2,591 `tp` / 1,958 `fp`), a 25-task test set holding 555 findings (342 / 213), and
an offline judge. This repository now runs a pinned test-set slice with its own review product (`review pr --agent`),
bounded in spend, changed-file count and wall time, and scores the produced findings directory with the benchmark's own
`npm run judge` on GitHub Actions. Every input is validated fail-closed before any model call and the corpus anatomy is
recomputed in CI (`pnpm reviewbench:anatomy`).

| slice / arm (model `deepseek-chat`, judge `deepseek-v4-flash`) | PRs | candidates | matched TP / golden TP | grounded P / R | augmented P / R |      cost |
| -------------------------------------------------------------- | --: | ---------: | ---------------------- | -------------- | --------------- | --------: |
| run `49834995942` (1 PR, `TechDebtMCP#135`)                    |   1 |          2 | 2 / 9                  | 1 / 0.222222   | 1 / 0.222222    | $0.013323 |
| run `49839259054` (3 PRs, test set 0–2, `max_files=40`)        |   3 |          2 | 1 / 28                 | 1 / 0.037037   | 0.5 / 0.037037  | $0.030410 |

Per PR in the 3-PR slice: `TechDebtMCP#135` (2 files, 1 candidate, matched TP 1 of 9 → R 11.1 %), `simnaut/emdash#2`
(408 files, **40 reviewed / 368 truncated**, 0 candidates, 6 golden TPs → R 0), `konturio/disaster-ninja-fe#1230` (2
files, 1 candidate unmatched by the grounded matcher, augmented FP, 13 golden TPs → R 0). Macro grounded precision 1,
macro recall 0.037037; micro grounded P 1 / R 0.035714, micro augmented P 0.5 / R 0.035714; 0 judge errors, golden hash
`3488dc3d8ef6`. The first PR re-run produced 1 candidate where its earlier run produced 2 — the reviewer runs at
temperature 0.1 and is not deterministic, so single runs are recorded with that caveat.

**How it stands against the published board.** The posted board's leaders sit at high precision and low recall —
Copilot Code Review (Balanced) **87.8 P / 26.0 R**, Devin 84.0 / 23.8, Qodo 85.3 / 22.1, Codex 86.0 / 18.5 — scored
with Claude Sonnet 5 as judge. This slice's grounded precision is 100 % on one matched candidate and its recall is
3.7 %; augmented drops to 50 % because the second candidate was judged a novel FP. The competitor gap on this board is
therefore copyable in one sentence: **a reviewer that stays quiet cannot be compared on precision alone, and this
product's 2 comments across 3 PRs is far too few to find 28 goldens.** The specific gaps and what closes them: (1) recall
volume — the reviewer emitted 0.67 comments per PR where the golden set holds 9.3 TPs per PR; (2) the 408-file PR is
truncated at the default file cap because an uncapped review was still running after five minutes and was cancelled
(`49836068952`) — a per-file or per-group budget that scales with PR size is the missing device; (3) judge parity — the
posted board uses Claude Sonnet 5 while pi's registry in the pinned snapshot exposes only DeepSeek ids, so the judge
model must be matched before any number is called comparable; (4) coverage — 3 of 25 test PRs, all TypeScript, one run
each, no repeats; (5) the benchmark's container contract is not built (the adapter runs in the Actions runner).

Acceptance is in `docs/EVAL-CONTRACT.md` §322; the corpus anatomy record is `benchmarks/reviewbench-corpus.json`
(recomputed by `pnpm reviewbench:anatomy` in CI). Costs: $0.043733 over the two completed dispatches, mean $0.010137 per
PR in the 3-PR slice; CI anatomy ¥0, no LLM.

### R-289 follow-up: capped-review selection raises ReviewBench augmented recall from 3.7 % to 20.4 % (2026-12-17)

**What changed.** `--max-files` used to keep whichever paths git emitted first (`kept.slice(0, maxFiles)`). On the
408-file `simnaut/emdash#2` those forty paths produced zero findings. `rankChangedFiles` in
`packages/cli/src/commands/change-set.ts` now orders candidates before the slice by review yield — source first, other
text second, generated / vendored / locked / binary last; larger changes first inside a tier; path as the
deterministic tie-break — and the adapter now prints the reviewer's own counters (drafts filed, grounding rejections,
filter rejections, emission-policy drops) on every run. Acceptance is `docs/EVAL-CONTRACT.md` §323, a 42-case
`change-set` suite and the E2E `a-capped-review-keeps-the-files-most-likely-to-have-defects`.

**Frozen reading (run `49924134748`, commit `ff498792`, same three PRs, same cap and models).**

| slice (model `deepseek-chat`, judge `deepseek-v4-flash`) | PRs | candidates | matched TP / golden TP | novel TP | grounded P / R | augmented P / R |      cost |
| -------------------------------------------------------- | --: | ---------: | ---------------------- | -------: | -------------- | --------------- | --------: |
| R-288 `49839259054`                                      |   3 |          2 | 1 / 28                 |        0 | 1 / 0.037037   | 0.5 / 0.037037  | $0.030410 |
| R-289 `49924134748`                                      |   3 |         14 | 1 / 28                 |        6 | 1 / 0.037037   | 0.5 / 0.203704  | $0.119132 |

Per PR: `TechDebtMCP#135` 1 candidate, matched 1 of 9 (R 11.1 %), four drafts became one after one ungrounded quote, one
filter rejection and one `test` category drop; `simnaut/emdash#2` 12 candidates after 121 model calls / 250 tool calls /
1,199,932 characters read, **6 judged novel true positives**, 8 drafts cut by the twelve-comment budget and one `test`
category drop; `konturio/disaster-ninja-fe#1230` 1 candidate (judged unmatched FP), two drafts became one by category.
Cost per PR $0.039711 (3.92×), wall time 159.1 s total, large PR $0.099356 in 131 s — inside the $0.50 ceiling and the
600 s timeout; cumulative cost across the three completed dispatches $0.162865.

**How it reads against the posted board.** The slice now produces **half as many false positives as true positives by
the judge's augmented classification** (7 TP against 7 FP, augmented precision 0.5) where the board's leaders sit at
84–87.8 % precision and 9.6–26.0 % recall under a Claude Sonnet 5 judge. Grounded recall stays 1/28 because the new
findings are real defects missing from the golden annotations rather than matches to them — the answer-key gap this
project has measured on AACR and Martian too. What closes the rest: (1) precision — seven unmatched findings were
classified false positives, so the next iteration prices the reviewer's noisiest shapes (unresolved-import claims,
speculative provider/config semantics) against its six accepted novel TPs; (2) the read ceiling (1,199,932 / 1,200,000
characters) and the twelve-comment budget each bound how much of a 40-file review can surface; (3) judge parity and the
full 25-PR test set, repeated runs, and the benchmark's container contract. Not a leaderboard placement; the model,
judge and slice caveats of R-288 hold.

### R-290 follow-up: search coverage and a checkout fallback for the review agent — four absence-shaped false positives removed, no metric gain confirmed (2026-12-17)

**What the seven R-289 false positives were.** The 13 unmatched candidates of run `49924134748` were 6 novel TPs and 7
FPs. Four of the seven (57 %) were absence or cross-file-contract claims refuted by files that exist at the PR head:
`InlinePortableTextEditor.tsx:28` ("no `media/thumbnail.ts`") and `byline.ts:4` ("no `utils/chunks.js`") — both modules
were added by the same pull request; `router.tsx:413` ("`locale` is dropped") — `createContent` forwards
`locale: input.locale` at `packages/admin/src/lib/api/content.ts:176`; `toolbar.ts:1208` ("nothing reads the `thumbnail`
field") — `packages/core/src/astro/routes/api/media.ts:157` reads `formData.get("thumbnail")`. The root cause was two
layers deep: `DirectoryRepository.search` defaulted to 400 of 2 537 files and returned a bare array that `search_code`
rendered as "No occurrence", and the shipped `runPrReview --agent` path built `MappedRepository` from the forty
selected changed files with **no fallback**, so tools could not read or search the rest of the checkout at all. The
other three FPs were speculation about design intent (`context.ts:496` wildcard allowlist), PO input format
(`i18n/build.ts:32`) and external library event timing (`GenericRenderer.ts:234`); those remain unpriced.

**What changed** (commits `7f268cac`, `58301a23`; acceptance `docs/EVAL-CONTRACT.md` §324). `search` now returns
`SearchOutcome { hits, scannedFiles, totalFiles, truncated }`, the default ceiling is 5 000 files (configurable), and
`search_code` distinguishes an exhaustive miss from a partial scan that explicitly says absence is not established.
`ChangeSet` carries its resolved `directory` and the agent's repository falls back to a `DirectoryRepository` over the
checkout, so files outside the selected change are readable and searchable while selected changed files keep their
head-revision text. Acceptance: four new cases in the 47-case agent-runtime suite and the E2E
`a-absence-claim-requires-an-exhaustive-search` driving `runPrReview --agent` over a real 407-file git checkout whose
imported module is unchanged by the PR.

**Frozen readings (same 3-PR slice, reviewer `deepseek-chat`, judge `deepseek-v4-flash`, `max_usd=0.50`,
`max_files=40`).**

| run (commit)                      | candidates | matched TP / golden TP | novel TP | macro grounded P / R | macro augmented P / R |      cost |
| --------------------------------- | ---------: | ---------------------- | -------: | -------------------- | --------------------- | --------: |
| R-289 `49924134748` (`ff498792`)  |         14 | 1 / 28                 |        6 | 1 / 0.037037         | 0.5 / 0.203704        | $0.119132 |
| R-290a `49951276608` (`7f268cac`) |         14 | 0 / 28                 |        4 | n/a / 0              | 0.111111 / 0.133333   | $0.276283 |
| R-290b `49953228738` (`58301a23`) |         14 | 1 / 28                 |        2 | 0.25 / 0.037037      | 0.333333 / 0.120370   | $0.211713 |

**What moved and what did not.** R-290a (before the checkout fallback) still produced three missing-module findings —
the diagnostic that exposed `totalFiles=40` on a 2 537-file repository. R-290b after the fallback produced **zero**
absent-module claims; its 14 candidates were 1 matched golden TP, 2 novel TPs, 3 candidates matched to golden FP
annotations and 8 novel FPs. The large PR still hit the read ceiling (1,199,838 / 1,200,000 characters) and lost one
draft to the twelve-comment budget and six to its per-file cap. **On the published columns R-290b is below R-289**
(augmented P 0.333 vs 0.5, R 0.120 vs 0.204), and the three runs show wide variance on identical inputs: the judge
classified the same `i18n/build.ts:88` unescaped-interpolation finding TP in R-289 and FP in both R-290 runs, and the
wildcard finding moved FP → TP → absent. The two new TPs in R-290b were `i18n/build.ts:54` (`completedKeys` arithmetic)
and `callback.ts:164` (`finalizeSetup` before the disabled-account check). **No improvement is claimed**; the fix is
kept because the old path could not read the checkout at all (the new E2E fails on it), and the next step is a
repeated-run protocol (three repeats per configuration, mean and range) before any further budget or emission move.

**How it stands against the posted board.** The posted leaders — Copilot Code Review Balanced 87.8 P / 26.0 R, Devin
84.0 / 23.8, Qodo 85.3 / 22.1, Codex 86.0 / 18.5 — remain far ahead on both axes under a Claude Sonnet 5 judge. This
slice's best recorded sample (R-289: augmented P 0.5 / R 0.204) is still a 14-candidate outcome across three
TypeScript PRs, and the run-to-run spread is now a first-class finding of its own. Open: repeated-run protocol and
deterministic sampling, precision pricing for speculative shapes, the read and comment ceilings, the full 25-PR test
set, judge parity and the container contract. Cumulative reviewer cost over five completed dispatches: **$0.650861**;
CI and tests ¥0, no LLM.

### R-291 follow-up: a repeated-run protocol at temperature 0 — three repeats, a mean and a range, and a judge that flips one finding in eleven (2026-12-17)

**What was pre-registered** (`docs/EVAL-CONTRACT.md` §325, commit `4274d77d`, before the dispatch): three independent
reviewer repeats of the same 3-PR slice at `REVIEWBENCH_TEMPERATURE=0` (`deepseek-chat`, `max_files=40`,
`max_usd=0.50`), each scored separately by the upstream judge (`deepseek-v4-flash`); a second judge of repeat 1's frozen
findings to separate judge variance; a summary that reports every sample and its mean/min/max/range/sample SD and
refuses repeats scored under different judge hashes. Primary endpoint: macro augmented F1.

**Frozen readings (run `49960532002`, commit `4274d77d`, artifact `17075367750`).**

| repeat | candidates | matched TP / 28 | matched golden-FP | novel TP | novel FP | macro grounded P / R | macro augmented P / R / F1     |    cost |       time |
| ------ | ---------: | --------------: | ----------------: | -------: | -------: | -------------------- | ------------------------------ | ------: | ---------: |
| 1      |         11 |               0 |                 0 |        4 |        7 | n/a / 0              | 0.2 / 0.133333 / 0.16          | $0.1916 | 195,437 ms |
| 2      |         13 |               1 |                 2 |        3 |        7 | 0.333333 / 0.037037  | 0.316667 / 0.148148 / 0.201859 | $0.1769 | 197,202 ms |
| 3      |         17 |               2 |                 0 |        5 |       10 | 1 / 0.062678         | 0.416667 / 0.214193 / 0.282938 | $0.1807 | 197,453 ms |

Macro augmented F1 **0.160 / 0.201859 / 0.282938** — mean **0.214932**, range **0.122938**, SD **0.062503**.
Precision mean 0.311111 (range 0.216667, SD 0.108440); recall mean 0.165225 (range 0.080860, SD 0.043050); candidates
mean 13.667 (range 6); novel TPs 4 / 3 / 5 (mean 4); matched TPs 0 / 1 / 2. Spend **$0.549275** total (mean $0.183092
per repeat, $0.061031 per PR), wall time 196.7 s mean per repeat.

**Temperature 0 did not make the reviewer deterministic.** The three repeats produced 41 candidate instances over 30
unique `(pr, file, line)` locations: 21 appeared once, 7 twice, 2 in all three (`seo.ts:106` and `middleware.ts:193`,
novel FP every time — systematic shapes rather than noise). `i18n/build.ts:88` was novel FP in repeat 2 and novel TP in
repeat 3. The precision range (0.217) is narrower than the three temperature-0.1 samples' 0.389, but the recall range is
unchanged (0.081 vs 0.083) and only one temperature-0.1 sample (R-290b) shares this code path — **not a controlled
temperature comparison, and no variance-reduction claim**.

**The judge moved on an identical finding list.** Re-judging repeat 1's frozen 11 findings agreed on 10 and flipped one:
`i18n/build.ts:54` novel TP → novel FP. Macro augmented P/R/F1 for repeat 1 becomes 0.15 / 0.111111 / 0.127660 instead
of 0.2 / 0.133333 / 0.16 — a 0.032 F1 move from one finding in eleven (9.1 %), and that finding was R-290b's novel TP.
So a visible part of the R-290 → R-291 difference is the judge, not the reviewer.

**Decision.** Under the registered rule (a candidate must put its minimum repeat above the baseline maximum 0.282938 on
the primary endpoint, or extend to 6 repeats/arm with a pooled exact paired test at p ≤ 0.05), no policy change is
accepted from this iteration; the budget-scaling experiment is re-scoped to mechanism counters plus the 25-PR slice,
because a k=3 experiment on the 3-PR slice can only detect effects above roughly 0.12 F1. **How it stands against the
posted board:** still a 3-PR TypeScript slice under a DeepSeek judge, not comparable to the vendor-published Copilot
Balanced 87.8 P / 26.0 R (Claude Sonnet 5 judge); the mean augmented precision 0.311 / recall 0.165 sits in the same
high-recall/low-precision region as R-290, and the measurable spread is now documented rather than hidden. Cumulative
reviewer cost over six completed dispatches: **$1.200136**; CI and tests ¥0, no LLM.

### R-292 follow-up: the precision filter reads the repository (and the evidence ceiling, not the model, was the limit) (2026-12-17)

**What was pre-registered** (`docs/EVAL-CONTRACT.md` §326, commits `495e6880` and `91f271a5`, before the dispatch): the
precision filter of `ReviewAgent` was shown repository excerpts for the files a comment names by path or whose backticked
symbols it quotes (`FILTER_EVIDENCE_MAX_FILES = 6`, `FILTER_EVIDENCE_MAX_CHARS = 24 000`), a cited contradicting line
must exist in a diff or an excerpt (normalised, at least 4 characters), the report and adapter diagnostics carry
`evidenceFiles` and `evidenceChars`, and the reviewer's method asks that a claim about another file name the file it read
while third-party runtime behaviour the repository does not assert is not reported. The evidence for the change was the
two systematic novel FPs of R-291 (`seo.ts:106`, `middleware.ts:193`), both claims about unchanged files contradicted by
those files (`sitemap.xml.ts` is a sitemap index; `auth.ts` declares literal route patterns).

**Frozen readings (run `49972385970`, commit `91f271a5`, artifact `17079953241`).**

| repeat | candidates | matched TP / 28 | matched golden-FP | novel TP | novel FP | macro grounded P / R | macro augmented P / R / F1  |    cost |       time |
| ------ | ---------: | --------------: | ----------------: | -------: | -------: | -------------------- | --------------------------- | ------: | ---------: |
| 1      |          9 |               1 |                 0 |        2 |        6 | 1 / 0.037037         | 0.625 / 0.120370 / 0.201863 | $0.1450 | 200,868 ms |
| 2      |         13 |               3 |                 0 |        4 |        6 | 1 / 0.088319         | 0.8 / 0.221652 / 0.347128   | $0.1119 | 193,009 ms |
| 3      |         12 |               1 |                 0 |        6 |        5 | 1 / 0.037037         | 0.55 / 0.203704 / 0.297297  | $0.1126 | 198,326 ms |

Macro augmented F1 **0.201863 / 0.347128 / 0.297297** — mean **0.282096**, range **0.145264**, SD **0.073816**.
Precision mean **0.658333** (range 0.25, SD 0.128290); recall mean **0.181909** (range 0.101282, SD 0.054044);
candidates mean 11.333 (range 4); matched TPs 1 / 3 / 1; matched golden-FPs **0 / 0 / 0**; novel FPs mean 5.667
(R-291: 8). Grounded precision is **1 / 1 / 1** for the first time (range 0). Spend **$0.369399** total (mean $0.123133
per repeat, **$0.041044 per PR**, 32.8 % below R-291's $0.061031), wall time 197.4 s mean per repeat.

**The filter read the repository; the shared evidence ceiling prevented it from contradicting the late comments.**
Every review with a finding read evidence (`evidenceFiles` 3 on TechDebt and emdash in all three repeats, 4 on disaster
in repeat 2) and **every one of the six hit the 24,000-character ceiling** (`evidenceChars` 24,000 exactly); the filter
removed **one** comment across nine reviews (repeat 2 TechDebt). Consequently the systematic shapes stayed:
`seo.ts:106` in repeats 1 and 3 (line 106/105, novel FP), `middleware.ts:193` in all three (novel FP, novel FP, and in
repeat 3 **novel TP** — the judge moved on the same claim again), `middleware.ts:181` in repeat 2; `GenericRenderer.ts:234`
did not appear (repeat 2 produced `GenericRenderer.ts:236` and `:237`, both matched TP). 34 candidate instances landed on
24 unique locations (17 once, 4 twice, 3 thrice: `customRulesEngine.ts:255` matched TP all three, `i18n/build.ts:88`
novel FP → novel TP → novel TP, `middleware.ts:193` FP, FP, TP). **Root cause recorded:** the evidence ceiling is shared
by the whole comment list, so the first comments' files (and files of common backticked identifiers) spend it before the
later comments are checked; the next iteration registers a per-comment evidence budget.

**Decision.** The baseline range is 0.160–0.282938; the candidate minimum 0.201863 is not above 0.282938, so under the
§325 rule **no metric claim is accepted** (the 6-repeat paired extension was not bought), although means moved up on
all three headline endpoints (F1 0.282 vs 0.215, P 0.658 vs 0.311, R 0.182 vs 0.165), spend fell 32.8 %, and no repeat
fell below the baseline minimum 0.160. The change is kept for its functional contract (an E2E that fails on the old
filter and a deterministic quote check that refuses fabricated citations), not as a metric win. **How it stands against
the posted board:** still a 3-PR TypeScript slice under a DeepSeek judge; the vendor-published Copilot Balanced 87.8 P /
26.0 R (Claude Sonnet 5 judge) is not comparable, while our 0.658 precision / 0.182 recall is now inside the same
precision band as the board's leaders only because the reviewer files fewer, more grounded comments. Cumulative reviewer
cost over seven completed dispatches: **$1.569535**; CI and tests ¥0, no LLM.

### R-293 follow-up: the evidence budget becomes per comment and fair — the ceiling stops binding, the filter still removes nothing (2026-12-17)

**What was pre-registered** (`docs/EVAL-CONTRACT.md` §327, commit `4d2593c1`, before the dispatch): R-292's reading
recorded that the 24,000-character evidence ceiling was shared by the whole comment list and reached in 6 of 6 reviews
with findings, spent by early comments and by common backticked member expressions such as `r.pattern`. The filter now
ranks evidence candidates per comment (paths named in the comment first, then files of its backticked identifiers), gives
each comment with candidates an equal share of what remains, capped at `FILTER_EVIDENCE_PER_COMMENT_FILES = 2` files and
`FILTER_EVIDENCE_PER_COMMENT_CHARS = 8 000` characters, raises the review ceiling to `FILTER_EVIDENCE_MAX_FILES = 12`
and `FILTER_EVIDENCE_MAX_CHARS = 36 000`, and restricts symbol evidence to plain identifiers of at least four characters
(at most four per comment).

**Frozen readings (run `49979409518`, commit `4d2593c1`, artifact `17082464934`).**

| repeat | candidates | matched TP / 28 | matched golden-FP | novel TP | novel FP | macro grounded P / R / F1 | macro augmented P / R / F1     |    cost |       time |
| ------ | ---------: | --------------: | ----------------: | -------: | -------: | ------------------------- | ------------------------------ | ------: | ---------: |
| 1      |         15 |               2 |                 0 |        7 |        6 | 1 / 0.062678 / 0.117962   | 0.694444 / 0.242165 / 0.359104 | $0.0978 | 190,455 ms |
| 2      |         16 |               2 |                 0 |        5 |        9 | 1 / 0.062678 / 0.117962   | 0.510101 / 0.225641 / 0.312881 | $0.0751 | 198,747 ms |
| 3      |         13 |               2 |                 0 |        5 |        6 | 1 / 0.062678 / 0.117962   | 0.648148 / 0.225641 / 0.334746 | $0.0760 | 187,494 ms |

Macro augmented F1 **0.359104 / 0.312881 / 0.334746** — mean **0.335577**, range **0.046224**, SD **0.023123**.
Precision mean **0.617565** (range 0.184343); recall mean **0.231149** (range 0.016524, SD 0.009540); grounded precision
**1 / 1 / 1** and grounded recall **0.062678 in all three repeats** (range 0); matched TPs **2 / 2 / 2**; matched
golden-FPs **0 / 0 / 0**; spend **$0.248947** total (mean $0.082982 per repeat, **$0.027661 per PR**, 32.6 % below
R-292's $0.041044), wall time 192.2 s mean.

**What the mechanism did.** Evidence was read on all nine reviews; `evidenceFiles` / `evidenceChars` reached 12 / 36,000
on emdash in repeats 1 and 3 and 10–11 / 31,899–36,000 in repeat 2, 3–4 / 21,154–24,000 on TechDebt and 6 /
21,370–24,000 on disaster. The review ceiling bound in **2 of 9** reviews (R-292: 6 of 6); total evidence characters
239,793 across nine reviews (26,644 per review) against 144,000 across six. The filter removed **0** comments across
the nine reviews (`adversarialRejected` 0; `evidenceRejected` 1 on TechDebt in each repeat). The systematic shapes
persisted: `seo.ts:106` (r1, r3) and `seo.ts:105` (r2), all novel FP — the seo shape is present 3/3; `middleware.ts:193`
present in r2 (novel FP) and r3 (novel TP), absent in r1; `GenericRenderer.ts:234` present in all three (novel FP,
absent in R-292) beside `GenericRenderer.ts:237` (matched TP in all three). 44 candidate instances over 30 unique
locations (19 once, 8 twice, 3 thrice: `GenericRenderer.ts:234` FP/FP/FP, `:237` matched TP ×3, `i18n/build.ts:88`
TP/FP/FP).

**Decision.** Comparator range (R-292) 0.201863–0.347128; candidate minimum 0.312881 is not above 0.347128, so under
the §325 rule **no metric claim is accepted**. Every R-293 repeat is nonetheless above every R-292 repeat's minimum and
above R-292's mean (mean F1 0.336 vs 0.282, recall 0.231 vs 0.182, grounded recall constant across repeats, $0.028/PR
vs $0.041/PR); the change is carried forward as the working arm. The missing piece is diagnostic: the filter removed
nothing in nine calls and the ledger does not yet record which excerpts each comment was shown or what the filter
answered, so the next iteration records that per-review evidence list and filter reply in the ledger (no new model
call) and tests whether the contradictions were actually in front of the filter. Cumulative reviewer cost over eight
completed dispatches: **$1.818482**; CI and tests ¥0, no LLM.

### R-294 follow-up: the ledger records what the filter was shown and what it replied — H1 confirmed, one removal accepted (2026-12-17)

**What was pre-registered** (`docs/EVAL-CONTRACT.md` §328, commit `fb81d5d9`, before the dispatch): R-293's reading left
four filter states indistinguishable and the per-comment evidence invisible. The ledger now records
`evidence: [{ path, chars, comments }]` (which pre-filter comments named each excerpt) and
`filterReport: { status, proposed, rejected, rejectedQuotes, removed, replyChars }`, surfaced in
`PrReviewReport.agent` and the adapter diagnostics, with no new model call. `quoteIsSupported` also accepts a line quoted
with the numbered rendering prefix, and the prompt asks for the code text without it.

**Frozen readings (run `49987869907`, commit `fb81d5d9`, artifact `17087403392`, formatting-only follow-up `7687e37f`).**

| repeat | candidates | matched TP / 28 | matched golden-FP | novel TP | novel FP | macro grounded P / R / F1 | macro augmented P / R / F1     |    cost |       time |
| ------ | ---------: | --------------: | ----------------: | -------: | -------: | ------------------------- | ------------------------------ | ------: | ---------: |
| 1      |         15 |               2 |                 0 |        5 |        8 | 1 / 0.062678 / 0.117962   | 0.638889 / 0.214193 / 0.320826 | $0.1377 | 246,894 ms |
| 2      |         12 |               1 |                 0 |        5 |        6 | 1 / 0.025641 / 0.050000   | 0.500000 / 0.177156 / 0.261618 | $0.1321 | 226,371 ms |
| 3      |         12 |               1 |                 0 |        3 |        8 | 1 / 0.025641 / 0.050000   | 0.444444 / 0.136752 / 0.209150 | $0.1239 | 226,260 ms |

Macro augmented F1 **0.320826 / 0.261618 / 0.209150** — mean **0.263865**, range **0.111676**, SD **0.055872**;
precision mean 0.527778; recall mean 0.176034; grounded precision 1/1/1; grounded recall 0.062678 / 0.025641 / 0.025641;
matched TP 2 / 1 / 1; matched golden-FP 0 / 0 / 0; micro augmented F1 0.291667 / 0.266667 / 0.186047. Spend
**$0.393673** (mean $0.131224 per repeat, **$0.043741/PR**, 58.1 % above R-293), wall time 233.2 s mean per repeat.

**What the diagnosis found (H1 confirmed).** In **8 of 9** reviews the filter returned `{"remove": []}` — `status:
answered`, `proposed: 0`, `rejected: 0`, `removed: 0`, `replyChars: 14` — although the excerpts were in front of it
(`seo.ts` named by comment 9 and `middleware.ts` by comments 11–12 on repeat 1 emdash; `middleware.ts` by comment 13 on
repeat 2; 12 / 12 / 9 evidence files over 36,000 / 36,000 / 35,696 characters on emdash). In the ninth (repeat 2
TechDebt) it proposed one removal (`proposed: 1, rejected: 0, removed: 1, replyChars: 113`) which the citation check
accepted — and that PR's matched TP fell from 2 to 1 with 0 candidates (r1: 1, r3: 2). The numbered-prefix refusal path
never fired. 55 evidence files / 222,436 characters across nine reviews; 36,000 ceiling bound in 2 of 9. Systematic
shapes: `GenericRenderer.ts:237` matched TP 3/3, `callback.ts:164` novel TP 3/3, `seo.ts:105/106` novel FP in r1/r2 (absent
r3), `middleware.ts:193` novel TP r1 / novel FP r2 and `:192` novel FP r3, `GenericRenderer.ts:234` novel FP r1/r2.
The filter is conservative by construction and its one accepted removal cost a matched TP; the exact accepted citation
was not recorded (only refused quotes are), which the next iteration adds alongside a decision procedure that asks for
evidence per comment rather than an empty-or-not verdict.

**Decision.** Comparator (R-292) range 0.201863–0.347128; candidate minimum 0.209150 is not above 0.347128, so under
§325 **no metric claim is accepted**, and the observed reading is a regression against the R-293 working arm (mean F1
0.264 vs 0.336; every R-294 repeat below R-293's minimum 0.312881). The R-293 arm stays the reported working arm; R-294's
ledger and deterministic quote-acceptance fix are kept for their functional contract. Cumulative reviewer spend over
nine completed dispatches: **$2.212155**; CI and tests ¥0, no LLM.

### R-295 follow-up: exhaustive yield raised grounded recall, lost precision and tripled spend — reverted, citation kept (2026-12-17)

**What was pre-registered** (`docs/EVAL-CONTRACT.md` §329, commit `33d6e84f`, before the dispatch): R-294's ledger showed
the filter was not the constraint (8 of 9 reviews answered `{"remove": []}`), grounded recall was 0.063, and the 3-PR
slice holds 54 golden findings against 1–17 drafts per PR with a hard cap of 3 findings per file. R-295 changed the
yield arm — exhaustive per-file prompt (new Concurrency/lifecycle and Security categories, hunk-by-hunk method, the
third-party prohibition replaced by a verification rule, several `file_comment` calls per round), per-file cap 3 -> 6
in both arms, and recorded accepted filter citations (`FilterReport.removedCitations`, first five, 120 characters).

**Frozen readings (run `50003598416`, commit `33d6e84f`, artifact `17095690350`).**

| repeat | candidates | matched TP / 28 | matched golden-FP | novel TP | novel FP | macro grounded P / R / F1  | macro augmented P / R / F1     |    cost |       time |
| ------ | ---------: | --------------: | ----------------: | -------: | -------: | -------------------------- | ------------------------------ | ------: | ---------: |
| 1      |         18 |               3 |                 1 |        3 |       11 | 0.75 / 0.088319 / 0.158029 | 0.416667 / 0.199430 / 0.269750 | $0.3179 | 253,991 ms |
| 2      |         17 |               4 |                 0 |        5 |        8 | 1 / 0.125356 / 0.222785    | 0.694444 / 0.276871 / 0.395900 | $0.2697 | 323,242 ms |
| 3      |         17 |               3 |                 1 |        4 |        9 | 0.75 / 0.088319 / 0.158029 | 0.500000 / 0.221652 / 0.307146 | $0.2534 | 465,499 ms |

Macro augmented F1 **0.269750 / 0.395900 / 0.307146** — mean **0.324265**, range **0.126150**, SD **0.064794**;
precision mean 0.537037; recall mean 0.232651; grounded precision 0.833333; grounded recall **0.100665**; matched TP
3 / 4 / 3; matched golden-FP 1 / 0 / 1; novel TP 3 / 5 / 4; novel FP 11 / 8 / 9; micro augmented F1 0.244898 /
0.360000 / 0.285714. Spend **$0.840986** ($0.093443/PR, 237.7 % above R-293), mean wall time 347.6 s per repeat;
38.8-minute job wall clock dominated by the upstream judge.

**Mechanism.** Drafts rose to 121 across nine reviews (emdash 52 / 31 / 45 against 17 / 14 / 12 in R-294) but the
shipped emission policy discarded most of them: test-category/path drops 5 / 2 / 1, 10 / 5 / 7, 1 / 1 / 2, and on
emdash `budget 12` truncated 25 / 9 / 25 drafts, pinning findings at 12 in every repeat. Grounded recall rose (matched
TP 3 / 4 / 3) with new matched TPs at `GenericRenderer.ts:238` (the reatom API-misuse golden suppressed by the R-292
third-party clause, matched 3/3) and the duplicated flag-normalisation finding at `customRulesEngine.ts:148` (repeat
2). Precision fell: the same line was judged matched golden-FP in repeats 1 and 3, novel FPs rose to 11 / 8 / 9, and
the systematic shapes persisted (`customRulesEngine.ts:255` matched TP 3/3, `GenericRenderer.ts:237` matched TP 3/3,
`:238` matched TP 3/3, `:234` novel FP 3/3, `callback.ts:130` novel TP 3/3; 52 instances / 35 unique locations). The
filter ledger recorded its first accepted citation (`status: answered` in all 9, `{"remove": []}` in 8, one removal on
r2 emdash citing `src: asset?.url || ib.url || (asset?._ref ? ... : ""),`).

**Decision.** Comparator maximum 0.359104 (R-293 r1); candidate minimum 0.269750 is not above it, so under §325 **no
metric claim is accepted**, and against the R-293 working arm the result is a mean regression with precision loss and
+237.7 % cost on drafts the emission budget discards. The exhaustive prompt and six-finding cap are reverted
(`437acd2d`; test-only follow-up `bc311b29` reverts the two test files that still asserted the withdrawn prompt and cap,
CI 5/5 success); `removedCitations` and its tests are kept as observation. The R-293 arm remains the reported working arm.
Next: rank candidates before the 12-finding budget (and keep the library-contract verification rule without the
unbounded drafting) so recall gains survive selection at R-293 cost. Cumulative reviewer spend over ten completed
dispatches: **$3.053141**; CI and tests ¥0, no LLM.

### R-296 follow-up: bounded third-party rule and actionability rank — no metric claim, clause reverted (2026-12-17)

**What was pre-registered** (`docs/EVAL-CONTRACT.md` §330, commit `536e64b5`): R-295 had shown that relaxing the
third-party prohibition recovered `GenericRenderer.ts:238` (matched TP) when it rode with an exhaustive prompt, so R-296
kept the R-293 arm's prompt and cap and changed only that clause to a bounded verification rule ("name the API and the
call site or type declaration relied on; a runtime claim without that evidence is not a finding"), and wired the
product's actionability score (`weighFinding`) into the emission budget's `score` field so the 12-finding cap keeps the
strongest-evidence findings instead of arrival order (§54.2 had priced that order +0.006 F1 on AACR).

**Frozen readings (run `50021091749`, commit `536e64b5`, artifact `17103725454`).**

| repeat | candidates | matched TP / 28 | matched golden-FP | novel TP | novel FP | macro grounded P / R / F1 | macro augmented P / R / F1     |    cost |       time |
| ------ | ---------: | --------------: | ----------------: | -------: | -------: | ------------------------- | ------------------------------ | ------: | ---------: |
| 1      |         12 |               2 |                 0 |        5 |        5 | 1 / 0.062678 / 0.117962   | 0.685185 / 0.214193 / 0.326363 | $0.2793 | 203,731 ms |
| 2      |         16 |               2 |                 0 |        7 |        7 | 1 / 0.062678 / 0.117962   | 0.527778 / 0.242165 / 0.331997 | $0.2140 | 203,713 ms |
| 3      |         14 |               2 |                 0 |        6 |        6 | 1 / 0.062678 / 0.117962   | 0.533333 / 0.229345 / 0.320757 | $0.2170 | 201,273 ms |

Macro augmented F1 mean **0.326372** (range 0.011240, SD 0.005620), precision mean **0.582099**, recall mean
**0.228568**, grounded precision 1 / 1 / 1, grounded recall 0.062678 in all three repeats, matched TP 2 / 2 / 2, novel
TP 5 / 7 / 6, novel FP 5 / 7 / 6, candidates 12 / 16 / 14. Spend $0.710232 ($0.078915/PR) at 09:30–10:06 UTC inside the
2× peak window; off-peak-normalised **$0.355116** (+42.6 % usage over R-293), model calls unchanged at 21 / 121 / 5.

**Mechanism.** Drafts 20 / 24 / 22 (barely above R-293's 21 / 22 / 17); test drops 6 / 4 / 7; the budget rank bound in
1 of 9 reviews (repeat 2 emdash cut 2); filter `{"remove": []}` in 9/9. **H1 failed**: `:238` appeared only in repeat 3
and `:237` vanished there, leaving matched TP 2 / 2 / 2 and grounded recall flat. Systematic shapes: 42 instances / 27
unique locations (15 once, 9 twice, 3 thrice). **Under §325 the candidate maximum 0.331997 is below the comparator
maximum 0.359104 and the mean is a regression (0.326 against 0.336), so no metric claim is accepted.** The third-party
clause is reverted; the actionability rank is kept as a tested product improvement with no metric claim attached;
R-293 stays the reported arm. The CI follow-up `89f58fa9` fixed the register prose counts and let the AACR record audit
accept the one unavoidable `needs-field` refusal of the legacy v2 artifact (CI, Coverage Gate and AACR Record Audit
green).
