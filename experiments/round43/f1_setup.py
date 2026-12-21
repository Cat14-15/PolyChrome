"""F1 시험용: 브리지 없는 demo 복사본을 만든다(demo/scenario_work/f1_<tag>). 사용: python f1_setup.py <시나리오> <tag>
골든 시나리오 작업본(make_scenario --lib)을 복사한 뒤 manifest 의 브리지 항목과 Library/PolychromeBridge 를 제거한다(원본 demo 는 건드리지 않음)."""
import json, os, shutil, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__)); demo = os.path.normpath(os.path.join(here, '..', '..', 'demo'))
sc, tag = sys.argv[1], sys.argv[2]
subprocess.run([sys.executable, os.path.join(demo, 'make_scenario.py'), sc, '--lib'], check=True, capture_output=True)
src = os.path.join(demo, 'scenario_work', sc); dst = os.path.join(demo, 'scenario_work', 'f1_' + tag)
shutil.rmtree(dst, ignore_errors=True)
shutil.copytree(src, dst)
mp = os.path.join(dst, 'Packages', 'manifest.json'); m = json.load(open(mp, encoding='utf8'))
m['dependencies'].pop('com.polychrome.bridge', None)
json.dump(m, open(mp, 'w', encoding='utf8'), indent=2)
shutil.rmtree(os.path.join(dst, 'Packages', 'com.polychrome.bridge'), ignore_errors=True)
shutil.rmtree(os.path.join(dst, 'Library', 'PolychromeBridge'), ignore_errors=True)
shutil.rmtree(os.path.join(dst, 'Library', 'ScriptAssemblies'), ignore_errors=True)
shutil.rmtree(os.path.join(dst, '.polychrome_backup'), ignore_errors=True)
print(dst)
