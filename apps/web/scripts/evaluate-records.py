#!/usr/bin/env python3
"""Offline release gate for independently adjudicated Records results.
Usage: python3 scripts/evaluate-records.py /path/to/results.jsonl --tier pilot
Input rows are evaluation outcomes, never training data or acceptance telemetry.
"""
import argparse
import json
import math
from pathlib import Path


def precision_lower(successes, total, alpha=0.05):
    """Exact one-sided Clopper-Pearson lower bound; independent Bernoulli trials."""
    if total == 0 or successes == 0:
        return 0.0
    if successes == total:
        return alpha ** (1 / total)
    def tail(p):
        terms = [math.lgamma(total + 1) - math.lgamma(k + 1) - math.lgamma(total - k + 1)
                 + k * math.log(p) + (total - k) * math.log1p(-p)
                 for k in range(successes, total + 1)]
        pivot = max(terms)
        return math.exp(pivot) * sum(math.exp(x - pivot) for x in terms)
    lo, hi = 0.0, 1.0
    for _ in range(75):
        mid = (lo + hi) / 2
        if tail(mid) < alpha:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def evaluate(rows, tier):
    failures = []
    ids = set()
    origin_splits, family_splits = {}, {}
    for row in rows:
        if row.get("id") in ids:
            failures.append("Duplicate evaluation case ID")
        ids.add(row.get("id"))
        if not row.get("family") or not row.get("origin") or row.get("split") not in {"development", "test"}:
            failures.append("Missing family/original-source split metadata")
        family_splits.setdefault(row.get("family"), set()).add(row.get("split"))
        origin_splits.setdefault(row.get("origin"), set()).add(row.get("split"))
    if any(len(s) > 1 for s in [*origin_splits.values(), *family_splits.values()]):
        failures.append("Family or original-source leakage across splits")
    test = [r for r in rows if r.get("split") == "test"]
    decisions = [r for r in test if r.get("kind") == "decision"]
    questions = [r for r in test if r.get("kind") == "question"]
    documents = [r for r in test if r.get("kind") == "document"]
    for row in test:
        reviewers = row.get("reviewers", [])
        if len(set(reviewers)) < 2 or row.get("adjudicated") is not True:
            failures.append("Each test case needs two independent reviewers and adjudication")
        if not isinstance(row.get("severe_grounding_error"), bool) or not isinstance(row.get("wrong_person_defect"), bool):
            failures.append("Missing explicit severe-error adjudication")
        if row.get("synthetic") is not False:
            failures.append("Synthetic or unverified cases cannot qualify a release")
    inputs_valid = not failures
    supported = [r for r in decisions if r.get("prediction") == "supported"]
    correct = sum(r.get("correct") is True for r in supported)
    independent = len({r.get("family") for r in supported}) == len(supported)
    lower = precision_lower(correct, len(supported))
    if not independent:
        failures.append("Family clustering requires a prespecified clustered analysis; independent-trial bound is not a release gate")
    flagship = tier == "flagship"
    target = .995 if flagship else .98
    if len(decisions) < (2000 if flagship else 500):
        failures.append("Insufficient held-out identity/relationship decisions")
    if len(questions) < (300 if flagship else 100):
        failures.append("Insufficient complete research questions")
    if flagship and len(documents) < 200:
        failures.append("Insufficient annotated document pages")
    if lower < target:
        failures.append("Supported precision lower bound below target")
    if not supported:
        failures.append("Blanket abstention cannot qualify a release")
    if any(r.get("severe_grounding_error") or r.get("wrong_person_defect") for r in test):
        failures.append("Unresolved severe grounding/wrong-person defect")
    # Deliberately cannot infer comparative superiority from match accuracy alone.
    failures.append("Separate signed-off retrieval, coverage, usability/comparator, cost, access, and reliability reports are required")
    return {"tier": tier, "eligible_for_release": False, "component_precision_pass": inputs_valid and bool(supported) and independent and lower >= target and not any(r.get("severe_grounding_error") or r.get("wrong_person_defect") for r in test),
            "decisions": len(decisions), "questions": len(questions), "documents": len(documents),
            "supported": len(supported), "supported_correct": correct,
            "supported_fraction": len(supported) / len(decisions) if decisions else 0,
            "independent_trial_precision_lower_95": lower, "independent_families": independent,
            "required_precision_lower": target, "failures": sorted(set(failures))}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--tier", choices=["pilot", "flagship"], default="pilot")
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.dataset.read_text().splitlines() if line.strip()]
    print(json.dumps(evaluate(rows, args.tier), indent=2))
