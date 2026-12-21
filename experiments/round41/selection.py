"""Conservative candidate selection; verification is external and explicit."""
from dataclasses import dataclass
from typing import Literal

@dataclass(frozen=True)
class Candidate:
    name:str
    verification:Literal['pass','fail','unknown']
    payload:str

def select(base:Candidate,expert:Candidate|None)->Candidate:
    if base.name!='base':raise ValueError('first candidate must be base')
    if base.verification not in ('pass','fail','unknown'):raise ValueError('invalid verification')
    if expert is not None and (expert.name!='expert' or expert.verification not in ('pass','fail','unknown')):raise ValueError('invalid expert')
    # A known passing original takes precedence. Never promote an unchecked expert.
    if base.verification=='pass' or expert is None:return base
    if expert.verification=='pass':return expert
    return base

def solve_with_fallback(generate_base,verify,generate_expert):
    """Invoke experts only if the base did not pass the external verifier."""
    base_payload=generate_base()
    base=Candidate('base',verify(base_payload),base_payload)
    if base.verification not in ('pass','fail','unknown'):raise ValueError('invalid verification')
    if base.verification=='pass':return select(base,None)
    expert_payload=generate_expert()
    expert=Candidate('expert',verify(expert_payload),expert_payload)
    return select(base,expert)
