#!/usr/bin/env python3
"""Run remote_slice --plan for several quants/M values (headers only) and merge into plan_sizes.json."""
import json, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import remote_slice as rs

REPO = 'unsloth/GLM-5.3-Flash-GGUF'
QUANTS = ['UD-IQ1_S', 'UD-IQ2_XXS', 'UD-Q2_K_XL', 'UD-Q3_K_XL']
MS = '288,144,106,86'
res = {'repo': REPO, 'M_values': [int(x) for x in MS.split(',')], 'quants': {}}
rs.NET.cap = 250_000_000
for q in QUANTS:
    tmp = os.path.join(tempfile.gettempdir(), f'plan_{q}.json')
    before = rs.NET.bytes
    rc = rs.main(['--repo', REPO, '--quant', q, '--plan', '--M', MS, '--plan-json', tmp, '--show-tensors'])
    if rc:
        sys.exit(rc)
    p = json.load(open(tmp))
    p['network_bytes_this_quant'] = rs.NET.bytes - before
    res['quants'][q] = p
    res['revision'] = p['source']['revision']
res['network_bytes_total'] = rs.NET.bytes
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'plan_sizes.json')
json.dump(res, open(out, 'w'), indent=1)
print('wrote', out, 'network total', rs.NET.bytes)
