# 입력 모으기 끝 -> 원본 정답 저장 -> 용량별 곡선
R=/c/Users/user/Desktop/Data/Project/PolyChrome; cd $R/experiments/round45; export PYTHONIOENCODING=utf-8
while ! grep -q DONE caps/mix.out 2>/dev/null; do sleep 5; tasklist | grep -qi capall.exe || { sleep 15; grep -q DONE caps/mix.out 2>/dev/null || { echo CAPTURE_DIED; tail -2 caps/*.err; exit 1; }; }; done
( export CAP_RT="$(cygpath -w $R/runtime)" PATH="$R/runtime:$PATH" CAP_GPU=Vulkan1; ./capture/kl.exe $R/models/glm53/GLM-5.3-Flash-UD-IQ1_S-00001-of-00003.gguf calib_mix.txt 640 6 33500 3500 384 save kl_orig.bin 2> kl_orig.err | tee kl_orig.out )
$R/runtime_3dgen/.venv/Scripts/python.exe -u make_slim.py curves 4,14,24,34,44 > slim_curves.out 2>&1; tail -12 slim_curves.out
