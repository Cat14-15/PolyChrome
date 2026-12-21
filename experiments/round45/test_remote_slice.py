#!/usr/bin/env python3
"""Tests for remote_slice.py: synthetic split MoE GGUF (made with gguf-py), served by a local range-capable
HTTP server; output compared byte-for-byte with an independent numpy slice written by a plain GGUFWriter.
Run:  python test_remote_slice.py -v
"""
import contextlib
import functools
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import numpy as np  # noqa: E402
import remote_slice as rs  # noqa: E402
from gguf import GGMLQuantizationType as Q, GGUFReader, GGUFWriter  # noqa: E402

ARCH = 'testmoe'
E, USED, M = 8, 2, 4
N_LAYER = 6          # blk.0 dense, blk.1-4 MoE, blk.5 = MTP-like extra MoE layer
EXP_LAYERS = [1, 2, 3, 4, 5]
D, FF = 256, 128      # n_embd, expert ffn dim (multiples of the 32 quant block)
ALIGN = 64            # non-default alignment on purpose


def rand_bytes(rng, *shape):
    return rng.integers(0, 256, size=shape, dtype=np.uint8)


def make_tensors(seed=1234):
    """ordered list of (name, numpy array, raw_dtype or None, expert_axis_bool) as gguf-py wants them."""
    rng = np.random.default_rng(seed)
    q8_row = D // 32 * 34          # Q8_0 row bytes for ne0 = D
    ts = [('token_embd.weight', rand_bytes(rng, 100, q8_row), Q.Q8_0, False),
          ('output_norm.weight', rng.standard_normal(D).astype(np.float32), None, False)]
    for l in range(N_LAYER):
        ts.append((f'blk.{l}.attn_q.weight', rng.standard_normal((D, D)).astype(np.float16), None, False))
        ts.append((f'blk.{l}.attn_norm.weight', rng.standard_normal(D).astype(np.float32), None, False))
        if l == 0:
            ts.append((f'blk.{l}.ffn_up.weight', rand_bytes(rng, FF, q8_row), Q.Q8_0, False))
            continue
        ts.append((f'blk.{l}.ffn_gate_inp.weight', rng.standard_normal((E, D)).astype(np.float32), None, True))
        ts.append((f'blk.{l}.exp_probs_b.bias', rng.standard_normal(E).astype(np.float32), None, True))
        ts.append((f'blk.{l}.ffn_gate_exps.weight', rand_bytes(rng, E, FF, q8_row), Q.Q8_0, True))   # ne = [D, FF, E]
        ts.append((f'blk.{l}.ffn_up_exps.weight', rand_bytes(rng, E, FF, q8_row), Q.Q8_0, True))
        ts.append((f'blk.{l}.ffn_down_exps.weight', rng.standard_normal((E, D, FF)).astype(np.float16), None, True))  # ne = [FF, D, E]
        ts.append((f'blk.{l}.ffn_gate_shexp.weight', rng.standard_normal((FF, D)).astype(np.float16), None, False))
        ts.append((f'blk.{l}.ffn_gate_inp_shexp.weight', rng.standard_normal(D).astype(np.float32), None, False))
    return ts


def add_kv(w, expert_count, tokens):
    w.add_custom_alignment(ALIGN)
    w.add_name('synthetic')
    w.add_uint32(f'{ARCH}.block_count', N_LAYER)
    w.add_uint32(f'{ARCH}.expert_count', expert_count)
    w.add_uint32(f'{ARCH}.expert_used_count', USED)
    w.add_uint32(f'{ARCH}.embedding_length', D)
    w.add_float32(f'{ARCH}.rope.freq_base', 10000.0)
    w.add_bool(f'{ARCH}.flag', True)
    w.add_array('tokenizer.ggml.tokens', tokens)      # big array -> header larger than one read-ahead
    w.add_string('tokenizer.chat_template', 'x{{y}}' * 50)


def add_tensors(w, tensors):
    for name, arr, raw, _e in tensors:
        if raw is None:
            w.add_tensor(name, arr)
        else:
            w.add_tensor(name, arr, raw_dtype=raw)


def write_gguf(w):
    w.write_header_to_file()
    w.write_kv_data_to_file()
    w.write_tensors_to_file()
    w.close()


def make_keep(order):
    keep = {}
    for i, l in enumerate(EXP_LAYERS):
        ids = [1, 3, 4, 6] if order == 'sorted' else [[6, 1, 4, 3], [7, 0, 2, 5], [3, 4, 5, 6], [0, 1, 2, 3], [5, 2, 7, 4]][i]
        keep[str(l)] = ids
    return keep


def expected_bytes(path, tensors, keep, tokens):
    """independent construction: numpy fancy-indexing on the expert axis + a plain (unsplit) GGUFWriter."""
    w = GGUFWriter(path, ARCH)
    add_kv(w, M, tokens)
    out = []
    for name, arr, raw, is_exp in tensors:
        if is_exp:
            l = int(name.split('.')[1])
            arr = arr[np.array(keep[str(l)])]          # numpy axis 0 == GGUF last axis == expert
        out.append((name, np.ascontiguousarray(arr), raw, is_exp))
    add_tensors(w, out)
    write_gguf(w)


# ------------------------------------------------------------------------------------------ http server
class State:
    def __init__(self):
        self.reset()

    def reset(self, **kw):
        self.mode = 'normal'
        self.cut_remaining = 0        # cut the body of the next N big range responses
        self.die_after = None         # after this many range requests answer 503
        self.ignore_after = None      # after this many requests answer 200 + full body
        self.log = []                 # (file, start, end)
        self.sent = 0
        self.lock = threading.Lock()
        self.__dict__.update(kw)


def make_handler(root, st):
    class H(BaseHTTPRequestHandler):
        def handle(self):
            try:
                super().handle()
            except (ConnectionError, OSError):
                pass

        protocol_version = 'HTTP/1.1'

        def log_message(self, *a):
            pass

        def do_GET(self):
            fn = os.path.join(root, self.path.lstrip('/').split('?')[0])
            if not os.path.isfile(fn):
                self.send_error(404)
                return
            size = os.path.getsize(fn)
            rng = self.headers.get('Range')
            with st.lock:
                n_req = len(st.log)
                st.log.append((os.path.basename(fn), rng))
                ignore = st.ignore_after is not None and n_req >= st.ignore_after
                die = st.die_after is not None and n_req >= st.die_after
                cut = False
                if rng and st.cut_remaining > 0 and not die:
                    a0, b0 = rng.split('=')[1].split('-')
                    if int(b0) - int(a0) > 2000:
                        st.cut_remaining -= 1
                        cut = True
            if die:
                self.send_response(503)
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            if not rng or ignore:
                with open(fn, 'rb') as f:
                    data = f.read()
                self.send_response(200)
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                with st.lock:
                    st.sent += len(data)
                return
            a, b = rng.split('=')[1].split('-')
            a, b = int(a), int(b) if b else size - 1
            b = min(b, size - 1)
            with open(fn, 'rb') as f:
                f.seek(a)
                data = f.read(b - a + 1)
            self.send_response(206)
            self.send_header('Content-Range', f'bytes {a}-{b}/{size}')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            if cut:
                part = data[:len(data) // 2]
                self.wfile.write(part)
                self.wfile.flush()
                self.close_connection = True      # drop connection mid body
                with st.lock:
                    st.sent += len(part)
                return
            self.wfile.write(data)
            with st.lock:
                st.sent += len(data)

    return H


def rd(p):
    with open(p, 'rb') as f:
        return f.read()


def wj(p, o):
    with open(p, 'w') as f:
        json.dump(o, f)


def run_tool(argv):
    err = io.StringIO()
    out = io.StringIO()
    with contextlib.redirect_stderr(err), contextlib.redirect_stdout(out):
        rc = rs.main(argv)
    return rc, out.getvalue(), err.getvalue()


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='rslice_test_')
        cls.srcdir = os.path.join(cls.tmp, 'src')
        os.makedirs(cls.srcdir)
        cls.tokens = [f'tok{i}' for i in range(120000)]        # ~1.3 MB string array
        cls.tensors = make_tensors()
        w = GGUFWriter(os.path.join(cls.srcdir, 'syn'), ARCH, split_max_tensors=9, small_first_shard=True)
        add_kv(w, E, cls.tokens)
        add_tensors(w, cls.tensors)
        write_gguf(w)
        cls.shards = sorted(os.listdir(cls.srcdir))
        cls.first = os.path.join(cls.srcdir, cls.shards[0])
        assert len(cls.shards) >= 3 and os.path.getsize(cls.first) < 4 << 20, cls.shards
        cls.total_src = sum(os.path.getsize(os.path.join(cls.srcdir, s)) for s in cls.shards)
        cls.keep = make_keep('mixed')
        cls.keep_path = os.path.join(cls.tmp, 'keep.json')
        wj(cls.keep_path, cls.keep)
        cls.exp_path = os.path.join(cls.tmp, 'expected.gguf')
        expected_bytes(cls.exp_path, cls.tensors, cls.keep, cls.tokens)
        cls.expected = rd(cls.exp_path)
        cls.st = State()
        cls.srv = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(cls.srcdir, cls.st))
        cls.srv.daemon_threads = True
        cls.srv.handle_error = lambda *a: None
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.url = f'http://127.0.0.1:{cls.srv.server_address[1]}/{cls.shards[0]}'

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        self.st.reset()
        self.out = os.path.join(self.tmp, self._testMethodName + '.gguf')
        rs.NET.bytes = rs.NET.requests = 0
        rs.HEADER_FIRST = 64 * 1024

    def fast(self):
        return ['--backoff', '0.01', '--workers', '3', '--chunk-mb', '0.04', '--free-margin-gb', '0']

    def assertExact(self, path):
        got = rd(path)
        self.assertEqual(len(got), len(self.expected), 'size differs')
        self.assertTrue(got == self.expected, 'bytes differ at ' + str(next((i for i, (x, y) in enumerate(zip(got, self.expected)) if x != y), None)))


class TestSlice(Base):
    def test_exact_over_http(self):
        rc, so, se = run_tool(['--src', self.url, '--keep', self.keep_path, '--out', self.out] + self.fast())
        self.assertEqual(rc, 0, se)
        self.assertExact(self.out)
        self.assertFalse(os.path.exists(self.out + '.part'))
        # fetched strictly less than the whole source; at least the output's tensor data
        self.assertLess(self.st.sent, self.total_src * 0.8)
        self.assertGreaterEqual(self.st.sent, len(self.expected) - 400000)
        # independent re-read through gguf-py: structure + one expert tensor vs numpy
        r = GGUFReader(self.out)
        self.assertEqual(int(r.fields[f'{ARCH}.expert_count'].parts[-1][0]), M)
        self.assertFalse([k for k in r.fields if k.startswith('split.')])
        t = {x.name: x for x in r.tensors}
        self.assertEqual(list(t['blk.2.ffn_down_exps.weight'].shape), [FF, D, M])
        self.assertEqual(list(t['blk.5.ffn_gate_inp.weight'].shape), [D, M])
        self.assertEqual(list(t['blk.4.exp_probs_b.bias'].shape), [M])
        orig = {n: a for n, a, _r, _e in self.tensors}
        np.testing.assert_array_equal(np.asarray(t['blk.2.ffn_down_exps.weight'].data), orig['blk.2.ffn_down_exps.weight'][self.keep['2']])
        np.testing.assert_array_equal(np.asarray(t['blk.5.exp_probs_b.bias'].data), orig['blk.5.exp_probs_b.bias'][self.keep['5']])
        np.testing.assert_array_equal(np.asarray(t['blk.1.ffn_up_exps.weight'].data), orig['blk.1.ffn_up_exps.weight'][self.keep['1']])
        np.testing.assert_array_equal(np.asarray(t['blk.0.attn_q.weight'].data), orig['blk.0.attn_q.weight'])
        self.assertEqual(r.alignment, ALIGN)

    def test_exact_local_path_sorted_keep(self):
        keep = make_keep('sorted')
        kp = os.path.join(self.tmp, 'keep_sorted.json')
        wj(kp, keep)
        exp = os.path.join(self.tmp, 'exp_sorted.gguf')
        expected_bytes(exp, self.tensors, keep, self.tokens)
        rc, so, se = run_tool(['--src', self.first, '--keep', kp, '--out', self.out] + self.fast())
        self.assertEqual(rc, 0, se)
        self.assertEqual(rd(self.out), rd(exp))

    def test_m_equals_e_is_a_permutation(self):
        keep = {str(l): list(reversed(range(E))) for l in EXP_LAYERS}
        kp = os.path.join(self.tmp, 'keep_full.json')
        wj(kp, keep)
        rc, so, se = run_tool(['--src', self.first, '--keep', kp, '--out', self.out] + self.fast())
        self.assertEqual(rc, 0, se)
        r = GGUFReader(self.out)
        t = {x.name: x for x in r.tensors}
        orig = {n: a for n, a, _r, _e in self.tensors}
        np.testing.assert_array_equal(np.asarray(t['blk.3.ffn_gate_inp.weight'].data), orig['blk.3.ffn_gate_inp.weight'][::-1])

    def test_plan_reads_headers_only(self):
        pj = os.path.join(self.tmp, 'plan.json')
        rc, so, se = run_tool(['--src', self.url, '--plan', '--M', '4,8,2', '--plan-json', pj, '--show-tensors'])
        self.assertEqual(rc, 0, se)
        plan = json.load(open(pj, 'r'))
        self.assertEqual(plan['M']['4']['file_bytes'], len(self.expected))   # plan size == real output size
        self.assertEqual(plan['expert_axis_bytes'] + plan['non_expert_bytes'], sum(t.nbytes for t in rs.load_model([rs.LocalSource(os.path.join(self.srcdir, s)) for s in self.shards]).tensors))
        self.assertAlmostEqual(plan['bytes_per_expert_all_layers'] * E, plan['expert_axis_bytes'])
        self.assertLess(plan['M']['2']['file_bytes'], plan['M']['4']['file_bytes'])
        self.assertLess(self.st.sent, self.total_src * 0.5, 'plan must not fetch tensor data')
        self.assertIn('ffn_down_exps', so)
        self.assertFalse(os.path.exists(self.out))

    def test_disk_space_check(self):
        rc, so, se = run_tool(['--src', self.first, '--keep', self.keep_path, '--out', self.out, '--free-margin-gb', '1e9'])
        self.assertEqual(rc, 2)
        self.assertIn('not enough disk space', se)
        self.assertFalse(os.path.exists(self.out + '.part'))


class TestNetwork(Base):
    def test_cut_connection_is_continued(self):
        self.st.cut_remaining = 4
        rc, so, se = run_tool(['--src', self.url, '--keep', self.keep_path, '--out', self.out] + self.fast())
        self.assertEqual(rc, 0, se)
        self.assertEqual(self.st.cut_remaining, 0, 'cuts were not exercised')
        self.assertIn('retry', se)
        self.assertExact(self.out)
        # a continuation request starts inside an earlier range: more requests than a clean run needs
        starts = [l[1] for l in self.st.log]
        self.assertGreater(len(starts), 8)

    def test_resume_after_interruption(self):
        # run 1: server dies (503) after a few requests, tool gives up with retries=1
        probe = run_tool(['--src', self.url, '--plan', '--M', '4'])
        n_plan = len(self.st.log)
        self.st.reset()
        self.st.die_after = n_plan + 6
        rc, so, se = run_tool(['--src', self.url, '--keep', self.keep_path, '--out', self.out, '--retries', '1', '--workers', '1', '--chunk-mb', '0.04', '--backoff', '0.01', '--free-margin-gb', '0'])
        self.assertEqual(rc, 2, se)
        self.assertIn('re-run the same command to resume', se)
        self.assertFalse(os.path.exists(self.out))
        self.assertTrue(os.path.exists(self.out + '.part'))
        jl = open(self.out + '.part.journal').read().split('\n')
        self.assertGreaterEqual(len([x for x in jl[1:] if x]), 1, 'no finished jobs journaled')
        # a corrupted byte inside finished data must be detected by the crc check and re-fetched
        with open(self.out + '.part', 'r+b') as f:
            hdr_len = len(rs.build_header(rs.load_model([rs.LocalSource(os.path.join(self.srcdir, s)) for s in self.shards]), M,
                                          rs.new_shapes(rs.load_model([rs.LocalSource(os.path.join(self.srcdir, s)) for s in self.shards]), M))[0])
            f.seek(hdr_len)
            blob = f.read()
            i = next(k for k, x in enumerate(blob) if x != 0)
            f.seek(hdr_len + i)
            f.write(bytes([blob[i] ^ 0xFF]))
        # run 2: healthy server, same command -> resumes
        first_run_sent = self.st.sent
        self.st.reset()
        rc, so, se = run_tool(['--src', self.url, '--keep', self.keep_path, '--out', self.out] + self.fast())
        self.assertEqual(rc, 0, se)
        self.assertIn('failed crc check', se)
        self.assertExact(self.out)
        self.assertFalse(os.path.exists(self.out + '.part'))
        # resume did not refetch everything: the second run moved less than a from-scratch run does
        resumed_sent, resumed_reqs = self.st.sent, len(self.st.log)
        self.st.reset()
        fresh = os.path.join(self.tmp, 'fresh.gguf')
        rc, so, se = run_tool(['--src', self.url, '--keep', self.keep_path, '--out', fresh] + self.fast())
        self.assertEqual(rc, 0, se)
        self.assertLess(resumed_sent, self.st.sent - 100000)
        self.assertLess(resumed_reqs, len(self.st.log))
        self.assertGreater(first_run_sent, 0)

    def test_resume_with_other_keep_is_refused(self):
        run_tool(['--src', self.url, '--plan', '--M', '4'])
        n_plan = len(self.st.log)
        self.st.reset()
        self.st.die_after = n_plan + 6
        rc, _o, se = run_tool(['--src', self.url, '--keep', self.keep_path, '--out', self.out, '--retries', '0', '--workers', '1', '--chunk-mb', '0.04', '--backoff', '0.01', '--free-margin-gb', '0'])
        self.assertEqual(rc, 2, se)
        kp = os.path.join(self.tmp, 'keep_other.json')
        wj(kp, make_keep('sorted'))
        self.assertTrue(os.path.exists(self.out + '.part'))
        self.st.reset()
        rc, _o, se = run_tool(['--src', self.url, '--keep', kp, '--out', self.out] + self.fast())
        self.assertEqual(rc, 2)
        self.assertIn('different plan', se)

    def test_server_ignoring_range_is_rejected_at_probe(self):
        self.st.ignore_after = 0
        rc, so, se = run_tool(['--src', self.url, '--keep', self.keep_path, '--out', self.out] + self.fast())
        self.assertEqual(rc, 2)
        self.assertIn('Range not supported', se)
        self.assertFalse(os.path.exists(self.out))

    def test_server_ignoring_range_during_data_phase(self):
        run_tool(['--src', self.url, '--plan', '--M', '4'])
        n_plan = len(self.st.log)
        self.st.reset()
        self.st.ignore_after = n_plan + 2          # headers/probes fine, then 200 + full body for data requests
        rc, so, se = run_tool(['--src', self.url, '--keep', self.keep_path, '--out', self.out] + self.fast())
        self.assertEqual(rc, 2, se)
        self.assertIn('Range not supported', se)
        self.assertFalse(os.path.exists(self.out), 'a final file must never appear')


class TestKeep(Base):
    def bad(self, keep, needle):
        kp = os.path.join(self.tmp, 'bad_keep.json')
        if isinstance(keep, str):
            open(kp, 'w').write(keep)
        else:
            wj(kp, keep)
        rc, so, se = run_tool(['--src', self.first, '--keep', kp, '--out', self.out] + self.fast())
        self.assertEqual(rc, 2, se)
        self.assertIn(needle, se)
        self.assertFalse(os.path.exists(self.out))
        self.assertFalse(os.path.exists(self.out + '.part'))

    def test_missing_layer(self):
        k = make_keep('sorted')
        del k['3']
        self.bad(k, 'missing layers')

    def test_missing_mtp_layer(self):
        k = make_keep('sorted')
        del k['5']
        self.bad(k, 'missing layers')

    def test_unequal_counts(self):
        k = make_keep('sorted')
        k['2'] = [0, 1, 2]
        self.bad(k, 'same count')

    def test_duplicate_ids(self):
        k = make_keep('sorted')
        k['4'] = [1, 1, 2, 3]
        self.bad(k, 'duplicate')

    def test_out_of_range(self):
        k = make_keep('sorted')
        k['1'] = [0, 1, 2, 8]
        self.bad(k, 'out of range')
        k['1'] = [0, 1, 2, -1]
        self.bad(k, 'out of range')

    def test_m_below_used(self):
        self.bad({str(l): [3] for l in EXP_LAYERS}, 'expert_used_count')

    def test_m_above_e(self):
        self.bad({str(l): list(range(9)) for l in EXP_LAYERS}, 'expert_count')

    def test_non_integer_and_garbage(self):
        k = make_keep('sorted')
        k['2'] = [0, 1, 'a', 3]
        self.bad(k, 'non-integer')
        k['2'] = [0, 1, 2.0, 3]
        self.bad(k, 'non-integer')
        self.bad('{not json', 'keep.json')
        self.bad([1, 2], 'must be a non-empty object')
        self.bad({'abc': [0, 1, 2, 3]}, 'not an integer')

    def test_existing_output_not_clobbered(self):
        open(self.out, 'wb').write(b'precious')
        rc, so, se = run_tool(['--src', self.first, '--keep', self.keep_path, '--out', self.out] + self.fast())
        self.assertEqual(rc, 2)
        self.assertEqual(rd(self.out), b'precious')


if __name__ == '__main__':
    unittest.main(verbosity=2)
