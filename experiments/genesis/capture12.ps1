param([string]$Editor = "C:\Program Files\Unity\Hub\Editor\6000.7.0f1\Editor\Unity.exe")
$ErrorActionPreference = "Stop"
$project = Join-Path $env:TEMP ("Genesis12-" + [guid]::NewGuid())
foreach ($dir in "Assets/Editor","Packages","ProjectSettings") {
    New-Item -ItemType Directory -Path (Join-Path $project $dir) | Out-Null
}
Copy-Item "$PSScriptRoot/Genesis12.cs" "$project/Assets/Editor/"
'{"dependencies":{"com.unity.modules.imageconversion":"1.0.0"}}' | Set-Content "$project/Packages/manifest.json" -Encoding ascii
"m_EditorVersion: 6000.7.0f1" | Set-Content "$project/ProjectSettings/ProjectVersion.txt" -Encoding ascii
Write-Output $project
$proc = Start-Process -FilePath $Editor -ArgumentList "-batchmode -quit -projectPath `"$project`" -executeMethod Genesis12.Capture -logFile `"$project/editor.log`"" -WindowStyle Hidden -Wait -PassThru
if ($proc.ExitCode -ne 0 -or @(Get-ChildItem "$project/frames/*.png").Count -ne 60) {
    throw "Capture failed. See $project/editor.log"
}
