# 입력 모으기 끝 -> 원본 정답(새 글, 겹치지 않는 뒷부분) -> 다시 만들기 -> 비교
R=/c/Users/user/Desktop/Data/Project/PolyChrome; cd $R/experiments/round45; export PYTHONIOENCODING=utf-8
while ! grep -q DONE caps_b/o.out; do sleep 4; tasklist | grep -qi capall.exe || { sleep 10; grep -q DONE caps_b/o.out || { echo CAPTURE_DIED; exit 1; }; }; done
( export CAP_RT="$(cygpath -w $R/runtime)" PATH="$R/runtime:$PATH" CAP_GPU=Vulkan1; ./capture/kl.exe $R/models/glm53/GLM-5.3-Flash-UD-IQ1_S-00001-of-00003.gguf calib_broad.txt 640 6 66000 2500 384 save klb_orig.bin 2> klb_orig.err | tee klb_orig.out )
CAPS=caps_b CONSUME=1 $R/runtime_3dgen/.venv/Scripts/python.exe -u make_slim.py build 2.9e-10 $R/models/glm53_slim/glm53-28gb.gguf > build28b.out 2>&1; tail -2 build28b.out
