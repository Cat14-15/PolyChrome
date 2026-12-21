grep -oE "[a-z_0-9]+ attempt 0 (PASS|FAIL) secs [0-9]+" $1/run.log | awk '{s+=$6; if($4=="PASS")p++} END{print FILENAME, "pass",p,"/",NR,"avg secs",s/NR}'
