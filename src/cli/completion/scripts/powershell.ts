import { completionCallback, spliceTemplate } from './template.ts'

export function powershellScript(template: string): string {
  // Keep Tab's registration and debug hook. The AST gives the callback literal
  // arguments, including quoted paths and the word at the cursor.
  return spliceTemplate(
    template,
    '    filter __atlas_escapeStringWithSpecialChars',
    "Register-ArgumentCompleter -CommandName 'atlas'",
    `[scriptblock]$__atlasCompleterBlock = {
    param($WordToComplete, $CommandAst, $CursorPosition)

    $Arguments = @(foreach ($element in ($CommandAst.CommandElements | Select-Object -Skip 1)) {
        $start = $element.Extent.StartOffset
        if ($start -ge $CursorPosition) { break }
        if ($element.Extent.EndOffset -gt $CursorPosition) {
            $element.Extent.Text.Substring(0, $CursorPosition - $start).TrimStart("'", '"')
        } elseif ($element -is [System.Management.Automation.Language.StringConstantExpressionAst]) {
            $element.Value
        } else {
            $element.Extent.Text
        }
    })

    __atlas_debug "Completing Atlas arguments: $Arguments"
    $Request = @('${completionCallback}')
    if ($WordToComplete -eq '') { $Request += '--new-word' }
    $Request += '--'
    $Out = @( & atlas @Request @Arguments 2>$null )
    if ($Out.Count -lt 2) { ''; return }

    $Flag = ''
    if ($WordToComplete -like '--*=*') {
        $Flag = $WordToComplete.Split('=', 2)[0] + '='
    }

    foreach ($line in $Out[0..($Out.Count - 2)]) {
        $Name, $Description = $line.Split([char]9, 2)
        if (!$Name) { continue }
        if (!$Description) { $Description = ' ' }
        $Text = $Flag + $Name
        if ($Text -match '[^a-zA-Z0-9_./@=+-]') {
            # A single-quoted PowerShell literal preserves backticks verbatim.
            $Text = "'" + [System.Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($Text) + "'"
        }
        [System.Management.Automation.CompletionResult]::new($Text, $Name, 'ParameterValue', $Description)
    }
}

`,
  )
}
