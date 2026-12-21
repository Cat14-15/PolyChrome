# 사용자의 진짜 AppData\Roaming\Polychrome 에 제 전용 복사본의 대화 기록을 옮긴다. 앱이 켜져 있으면 멈춘다.
$real = 'C:\Users\user\AppData\Roaming\Polychrome'
$src  = 'C:\Users\user\Desktop\Data\Project\PolyChrome\experiments\round44\appdata_export'
if (Get-Process -Name electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match 'Polychrome' }) { 'Polychrome 가 켜져 있습니다. 앱을 닫고 다시 실행하세요.'; return }
$bak = Join-Path $real ('real-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force $bak | Out-Null
foreach ($f in 'chats.db','chats.db-wal','chats.db-shm','mcp.json','network.json','zoom.json') { if (Test-Path "$real\$f") { Copy-Item "$real\$f" $bak } }
if (Test-Path "$real\jade") { Copy-Item "$real\jade" "$bak\jade" -Recurse }
Remove-Item "$real\chats.db-wal","$real\chats.db-shm" -ErrorAction SilentlyContinue
Copy-Item "$src\chats.db" "$real\chats.db" -Force
foreach ($f in 'mcp.json','network.json','zoom.json') { if (Test-Path "$src\$f") { Copy-Item "$src\$f" "$real\$f" -Force } }
if (Test-Path "$src\jade") { Copy-Item "$src\jade\*" "$real\jade" -Recurse -Force -ErrorAction SilentlyContinue }
"완료. 백업: $bak"
