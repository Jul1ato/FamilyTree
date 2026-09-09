# Records evaluation package

The production assessment schema deliberately excludes `supported`. Unit fixtures and successful code tests are not evidence of genealogical accuracy. The original rules matcher is frozen in `apps/web/lib/records/research/baseline-match.ts` for comparisons.

Run the regression suite with `npx vitest run lib/records` from `apps/web`. Run transactional/RLS/concurrency checks with `python3 apps/web/scripts/test-records-db.py` from the repository root. The database harness starts a disposable native PostgreSQL cluster and reads no production credentials.

For independent evaluation, collect JSONL outcomes with the following fields:

```json
{"id":"unique-case","kind":"decision","family":"independent-family","origin":"original-archive-record","split":"test","reviewers":["reviewer-one","reviewer-two"],"adjudicated":true,"synthetic":false,"prediction":"possible","correct":false,"severe_grounding_error":false,"wrong_person_defect":false}
```

`kind` is `decision`, `question`, or `document`. A decision's `correct` field is independently adjudicated against the known identity/relationship; acceptance clicks are not labels. `prediction` records the tested system's output. Keep original-record and family groups together across development/test splits, including mirrored copies. Maintain the labelled records separately with the reviewers' supporting citations, disagreements, role assignments, transcription spans, and final resolutions. Only permitted public fixtures belong in the repository.

Run `python3 apps/web/scripts/evaluate-records.py /path/to/results.jsonl --tier pilot` or `--tier flagship`. The report computes the exact one-sided precision bound, abstention fraction, and split/adjudication checks. It does not promote a model or assert an entire release passed. Repeated decisions within a family require a prespecified clustered analysis. Component precision passing does not establish retrieval recall, source coverage, user benefit, or competitor superiority.

Required independent work before promotion:

1. Two Dutch genealogy reviewers adjudicate the pilot's 500 candidate decisions and 100 complete questions. Expand the dataset when too few independent supported decisions remain.
2. Evaluate original retrieval/rules, corrected retrieval/rules, and identical retrieval/hybrid assessment. Include missing correct candidates, misleading starting facts, missing birth years, namesakes, and relatives that distinguish candidates.
3. Review the first 100 supported pilot decisions manually. Test original document reading blind to expected tree identities; grade critical fields, relationships, and semantic citation support independently of citation-ID validity.
4. Conduct the counterbalanced pilot and then the separately powered flagship competitor study in the product plan. Preserve failures caused by missing collections and subscriptions in the real-product comparison.
5. Complete the hidden flagship set, family/branch correctness analysis, declared subgroup reports, cost/latency tests and R01–R16 acceptance checklist before enabling a supported label or publishing superiority claims.

The comparative study must record participant/task IDs, expertise, task order, active time, correct completion, adjudicated errors, comparator/version/subscription, collection access, and budgets. Preregister the product plan's time and noninferiority targets before collecting final results. Use the pilot variance for power analysis; 30 participants is a minimum, not evidence of sufficient power.
