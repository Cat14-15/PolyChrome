# Fixed UI Automation operations. Requests arrive as JSON on stdin, never as code.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
function Invoke-DesktopRequest($req) {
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
  if ($req.page) {
    $condition = [Windows.Automation.PropertyCondition]::new($AE::ControlTypeProperty,[Windows.Automation.ControlType]::Document)
    for ($attempt=0;$attempt -lt 4;$attempt++) {
      if ($attempt) { Start-Sleep -Milliseconds 250 }
      $allDocs = $w.FindAll($scope::Descendants,$condition)
      $docs = @($allDocs | Where-Object { !$_.Current.IsOffscreen -and $_.Current.IsEnabled })
      if ($docs.Count -or $req.action -or $req.document) { break }
    }
    if ($docs.Count -eq 0) {
      $unavailable = @{controlError=$true;documents=0;total=$allDocs.Count}
      return ($unavailable | ConvertTo-Json -Compress)
    }
    if ($docs.Count -ne 1) { throw "Page unavailable or ambiguous ($($docs.Count))" }
    $docId = $docs[0].GetRuntimeId() -join '.'
    if ($req.document -and $req.document -ne $docId) { throw 'Page changed' }
    $queue.Enqueue($docs[0])
  } else { $queue.Enqueue($w) }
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
    if ($el.GetCurrentPropertyValue($AE::IsScrollPatternAvailableProperty) -and $el.GetCurrentPropertyValue([Windows.Automation.ScrollPattern]::VerticallyScrollableProperty)) { $ops += 'down','up' }
    if (!$ops.Count -and !$v.Name) { continue }
    $rid = $el.GetRuntimeId() -join '.'
    $name = $v.Name.Substring(0,[Math]::Min(100,$v.Name.Length))
    $state = @{}
    if ($ops -contains 'toggle') { $state.toggle = [string]$el.GetCurrentPropertyValue([Windows.Automation.TogglePattern]::ToggleStateProperty) }
    if ($ops -contains 'select') { $state.selected = $el.GetCurrentPropertyValue([Windows.Automation.SelectionItemPattern]::IsSelectedProperty) }
    if ($ops -contains 'down') { $state.scroll = $el.GetCurrentPropertyValue([Windows.Automation.ScrollPattern]::VerticalScrollPercentProperty) }
    if (!$req.action) {
      if ($req.verifyId -eq $rid -and $ops -contains 'type') {
        $state.matches = [string]::Equals([string]$el.GetCurrentPropertyValue([Windows.Automation.ValuePattern]::ValueProperty),[string]$req.expectedText,[StringComparison]::Ordinal)
      }
      $result += @{id=$rid;name=$name;role=$v.ControlType.ProgrammaticName.Split('.')[-1];ops=$ops;state=$state;document=$docId}
      continue
    }
    if ($rid -ne $req.id -or $name -cne $req.name -or $req.role -ne $v.ControlType.ProgrammaticName.Split('.')[-1] -or $ops -notcontains $req.action) { continue }
    if ($req.action -eq 'toggle' -and $state.toggle -ne $req.before.toggle) { throw 'Toggle changed' }
    if ($req.action -eq 'select' -and $state.selected -ne $req.before.selected) { throw 'Selection changed' }
    if ($req.action -in 'down','up' -and $state.scroll -ne $req.before.scroll) { throw 'Scroll changed' }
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
    return
  }
  if ($req.action) { throw 'Target changed' }
  break
}
ConvertTo-Json -InputObject $result -Depth 4 -Compress
}
while ($null -ne ($line = [Console]::ReadLine())) {
  try {
    $request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
    $response = Invoke-DesktopRequest $request
    [Console]::WriteLine([string]$response)
  } catch {
    $fault=@{controlError=$true;line=$_.InvocationInfo.ScriptLineNumber;kind=$_.Exception.GetType().Name}
    if ($_.Exception.Message -match '^Page unavailable or ambiguous \((\d+)\)$') { $fault.documents=[int]$Matches[1] }
    [Console]::WriteLine(($fault | ConvertTo-Json -Compress))
  }
}
