"""Learn an unknown button as a short sequence of existing buttons.

Tables use opaque state IDs. The learner only sees primitive transitions in
the permitted laboratories and can request one mystery transition at a time.
"""
from itertools import product
from collections import Counter
from random import Random


def execute(table, state, program):
    for button in program:
        state = table[state][button]
    return state


def compile_library(labs, depth):
    # Breadth first: among equivalent programs keep the shortest spelling.
    # Equivalence here is only over the supplied labs, never over the test world.
    probes = [(lab, s) for lab, table in enumerate(labs) for s in table]
    programs = {}
    for size in range(depth + 1):
        for word in product(range(len(labs[0][probes[0][1]])), repeat=size):
            signature = tuple(execute(labs[i], s, word) for i, s in probes)
            programs.setdefault(signature, word)
    return probes, list(programs.items())


def identify(library, ask, mode, budget, seed):
    probes, candidates = library
    remaining = list(range(len(probes)))
    if mode == 'random':
        Random(seed).shuffle(remaining)
    trace = []
    while len(candidates) > 1 and remaining and len(trace) < budget:
        if mode == 'active':
            # Minimize expected surviving candidates under a uniform prior
            # over distinct behaviors. No scores from the hidden world.
            def cost(j):
                groups = Counter(row[j] for row, _ in candidates)
                return sum(n*n for n in groups.values())
            j = min(remaining, key=cost)
        else:
            j = remaining[0]
        remaining.remove(j)
        lab, state = probes[j]
        answer = ask(lab, state)
        candidates = [(row, p) for row, p in candidates if row[j] == answer]
        trace.append((lab, state, answer, len(candidates)))
    return (candidates[0][1] if len(candidates) == 1 else None), trace


def audit(table, ask, word, trace):
    """Certify a deterministic single-lab rule or return its first counterexample."""
    if word is None:
        return 'unresolved', 0
    seen = {s:y for _,s,y,_ in trace}
    extra = 0
    for s in table:
        if s not in seen:
            seen[s] = ask(0, s)
            extra += 1
        if execute(table, s, word) != seen[s]:
            return 'counterexample', extra
    return 'verified', extra
