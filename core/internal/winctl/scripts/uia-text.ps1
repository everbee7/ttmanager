# Reads the text of a window through Windows UI Automation.
# Expects $Hwnd. Writes UTF-8 text to stdout.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$deadline = (Get-Date).AddSeconds(10)

function Read-WindowText {
  $root = $AE::FromHandle([IntPtr][long]$Hwnd)
  $parts = New-Object System.Collections.Generic.List[string]
  $seen = New-Object 'System.Collections.Generic.HashSet[string]'
  $add = {
    param([string]$text)
    if ([string]::IsNullOrWhiteSpace($text)) { return }
    $clean = $text.Trim()
    if ($seen.Add($clean)) { $parts.Add($clean) }
  }

  # 1. Documents and editors expose their full text through TextPattern. Small
  #    labels (status bars, tabs) can too, so real documents win when present.
  try {
    $condition = New-Object System.Windows.Automation.PropertyCondition($AE::IsTextPatternAvailableProperty, $true)
    $found = $root.FindAll([System.Windows.Automation.TreeScope]::Subtree, $condition)
    $documents = @($found | Where-Object { $_.Current.ControlType -eq $CT::Document -or $_.Current.ControlType -eq $CT::Edit })
    if ($documents.Count -eq 0) { $documents = @($found) }
    foreach ($element in $documents) {
      if ((Get-Date) -gt $deadline) { break }
      try {
        if ($element.Current.IsOffscreen) { continue }
        $pattern = $element.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
        & $add ($pattern.DocumentRange.GetText(4000000))
      } catch {}
    }
  } catch {}

  # 2. Otherwise collect visible labels and field values in reading order.
  if ((($parts -join '').Length) -lt 40) {
    $skip = @($CT::Button, $CT::MenuBar, $CT::MenuItem, $CT::TitleBar, $CT::ScrollBar, $CT::Thumb, $CT::SplitButton, $CT::Separator, $CT::ToolTip)
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $stack = New-Object System.Collections.Stack
    $stack.Push($root)
    $visited = 0
    while ($stack.Count -gt 0 -and $visited -lt 8000 -and (Get-Date) -lt $deadline) {
      $element = $stack.Pop()
      $visited++
      try {
        $current = $element.Current
        if ($visited -gt 1 -and -not $current.IsOffscreen -and ($skip -notcontains $current.ControlType)) {
          if ($current.ControlType -eq $CT::Edit -or $current.ControlType -eq $CT::Document) {
            try { & $add ($element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value) } catch {}
          }
          & $add $current.Name
        }
        $children = New-Object System.Collections.Generic.List[object]
        $child = $walker.GetFirstChild($element)
        while ($child -ne $null) { $children.Add($child); $child = $walker.GetNextSibling($child) }
        for ($i = $children.Count - 1; $i -ge 0; $i--) { $stack.Push($children[$i]) }
      } catch {}
    }
  }
  return ($parts -join "`r`n")
}

[Console]::Out.Write((Read-WindowText))
