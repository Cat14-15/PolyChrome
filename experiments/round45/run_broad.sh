R=/c/Users/user/Desktop/Data/Project/PolyChrome; export CAP_RT="$(cygpath -w $R/runtime)" PATH="$R/runtime:$PATH" CAP_HALF=1 CAP_EXP=exp_offsets.txt CAP_GPU=Vulkan1; cd $R/experiments/round45; mkdir -p caps_b
LY=$(seq -s, 3 44); G=$R/models/glm53/GLM-5.3-Flash-UD-IQ1_S-00001-of-00003.gguf
./capture/capall.exe $G calib_broad.txt caps_b $LY 4096 16 > caps_b/o.out 2> caps_b/o.err; tail -2 caps_b/o.out
