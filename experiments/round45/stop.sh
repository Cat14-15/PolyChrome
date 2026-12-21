P=$(netstat -ano | grep "127.0.0.1:18995 .*LISTENING" | awk '{print $NF}' | head -1); [ -n "$P" ] && taskkill //PID $P //F > /dev/null; sleep 3
