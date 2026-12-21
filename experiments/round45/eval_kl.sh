# bash eval_kl.sh <model.gguf> <이름> : 원본 정답과 비교
R=/c/Users/user/Desktop/Data/Project/PolyChrome; cd $R/experiments/round45; export CAP_RT="$(cygpath -w $R/runtime_glm)" PATH="$R/runtime_glm:$PATH"
./capture/kl.exe $1 calib_mix.txt 640 6 33500 3500 384 cmp kl_orig.bin 2> kl_$2.err | tee kl_$2.out
