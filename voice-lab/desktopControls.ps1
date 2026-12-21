# Fixed UI Automation operations. Requests arrive as JSON on stdin, never as code.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$req = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())) | ConvertFrom-Json
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$AE = [Windows.Automation.AutomationElement]
$root = $AE::RootElement
$scope = [Windows.Automation.TreeScope]
$all = [Windows.Automation.Condition]::TrueCondition
$windows = $root.FindAll($scope::Children,$all)
$result = @()
foreach ($w in $windows) {
  $c = $w.Current
  if (!$c.NativeWindowHandle -or !$c.Name -or $c.IsOffscreen -or $c.ProcessId -eq $req.own) { continue }
  $proc = Get-Process -Id $c.ProcessId -ErrorAction SilentlyContinue
  if (!$proc -or $proc.ProcessName -match '^(powershell|pwsh|cmd|WindowsTerminal|conhost|consent|credentialuiBroker|electron|polychrome)$') { continue }
  $id = "$($c.ProcessId):$($c.NativeWindowHandle)"
  if (!$req.window) {
    $result += @{id=$id;app=$proc.ProcessName;title=$c.Name.Substring(0,[Math]::Min(100,$c.Name.Length))}
    continue
  }
  if ($id -ne $req.window) { continue }
  if ($req.title -cne $c.Name.Substring(0,[Math]::Min(100,$c.Name.Length))) { throw 'Window changed' }
  $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
  $queue = [Collections.Queue]::new()
  $queue.Enqueue($w)
  $count = 0
  while ($queue.Count -and $count++ -lt 350 -and $result.Count -lt 90) {
    $el = $queue.Dequeue()
    $v = $el.Current
    if ($v.IsOffscreen -or !$v.IsEnabled -or $v.IsPassword) { continue }
    $child = $walker.GetFirstChild($el)
    while ($child -and $queue.Count -lt 350) { $queue.Enqueue($child); $child = $walker.GetNextSibling($child) }
    $ops = @()
    if ($el.GetCurrentPropertyValue($AE::IsInvokePatternAvailableProperty)) { $ops += 'click' }
    if ($el.GetCurrentPropertyValue($AE::IsSelectionItemPatternAvailableProperty)) { $ops += 'select' }
    if ($el.GetCurrentPropertyValue($AE::IsTogglePatternAvailableProperty)) { $ops += 'toggle' }
    if ($v.ControlType.ProgrammaticName -eq 'ControlType.Edit' -and $el.GetCurrentPropertyValue($AE::IsValuePatternAvailableProperty)) { $ops += 'type' }
    if ($el.GetCurrentPropertyValue($AE::IsScrollPatternAvailableProperty)) { $ops += 'down','up' }
    if (!$ops.Count -and !$v.Name) { continue }
    $rid = $el.GetRuntimeId() -join '.'
    $name = $v.Name.Substring(0,[Math]::Min(100,$v.Name.Length))
    if (!$req.action) {
      $result += @{id=$rid;name=$name;role=$v.ControlType.ProgrammaticName.Split('.')[-1];ops=$ops}
      continue
    }
    if ($rid -ne $req.id -or $name -cne $req.name -or $req.role -ne $v.ControlType.ProgrammaticName.Split('.')[-1] -or $ops -notcontains $req.action) { continue }
    switch ($req.action) {
      click { $el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }
      select { $el.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select() }
      toggle { $el.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle() }
      type { $el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue([string]$req.text) }
      down { $el.GetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern).Scroll('NoAmount','LargeIncrement') }
      up { $el.GetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern).Scroll('NoAmount','LargeDecrement') }
      default { throw 'Invalid action' }
    }
    Write-Output '{"ok":true}'
    exit 0
  }
  if ($req.action) { throw 'Target changed' }
  break
}
ConvertTo-Json -InputObject $result -Depth 4 -Compress
