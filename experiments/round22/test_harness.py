"""Targeted guard checks: malformed output must not become executable evidence."""
import importlib.util
import pathlib
import unittest

spec=importlib.util.spec_from_file_location('r22',pathlib.Path(__file__).with_name('run.py'))
r22=importlib.util.module_from_spec(spec);spec.loader.exec_module(r22)


class Boundaries(unittest.TestCase):
    def test_echo_cannot_be_mistaken_for_answer(self):
        with self.assertRaises(ValueError):r22.extract('{"A.cs":"old"}', '')
        answer=r22.extract('echo {"A.cs":"old"} R22_OUTPUT_JSON:\n{"A.cs":"new"}\n[ Prompt: rates ]','')
        self.assertEqual(r22.parse_answer(answer,['A.cs']),{'A.cs':'new'})

    def test_duplicate_or_missing_files_rejected(self):
        for answer in ['{"A.cs":"x","A.cs":"y"}', '{"A.cs":"x"}', '{"A.cs":4,"B.cs":"x"}',
                       '{"A.cs":"x","B.cs":"x","extra.cs":"x"}']:
            with self.assertRaises(ValueError):r22.parse_answer(answer,['A.cs','B.cs'])

    def test_malformed_tail_not_silently_repaired(self):
        with self.assertRaises(ValueError):r22.parse_answer('{"A.cs":"x"}}',['A.cs'])

    def test_external_run_folders_rejected(self):
        with self.assertRaises(ValueError):r22.local(r22.ROOT/'experiments/round21')


if __name__=='__main__':unittest.main()
