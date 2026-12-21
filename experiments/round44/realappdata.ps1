$d = 'C:\Users\user\AppData\Roaming\Polychrome'
Get-ChildItem $d -Force | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
'--- backups'
Get-ChildItem "$d\backups" -Force | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
