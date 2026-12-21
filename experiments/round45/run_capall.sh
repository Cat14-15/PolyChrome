R=/c/Users/user/Desktop/Data/Project/PolyChrome; export CAP_RT="$(cygpath -w $R/runtime)" PATH="$R/runtime:$PATH" CAP_HALF=1 CAP_EXP=exp_offsets.txt CAP_GPU=Vulkan1; cd $R/experiments/round45; mkdir -p caps
LY=$(seq -s, 3 44); G=$R/models/glm53/GLM-5.3-Flash-UD-IQ1_S-00001-of-00003.gguf
./capture/capall.exe $G calib_big.txt caps $LY 4096 18 2 > caps/big2.out 2> caps/big.err; tail -1 caps/big2.out | grep -q DONE && ./capture/capall.exe $G calib_mix.txt caps $LY 4096 8 > caps/mix.out 2> caps/mix.err; tail -2 caps/*.out
