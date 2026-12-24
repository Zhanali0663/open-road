# Builds OpenRoad.exe from the game in dist/ (run `npm run build` first).
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = Join-Path $env:TEMP 'openroad-game.zip'
if (Test-Path $zip) { Remove-Item $zip }
[IO.Compression.ZipFile]::CreateFromDirectory((Resolve-Path dist).Path, $zip)
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /optimize /out:OpenRoad.exe `
    /resource:"$zip,game.zip" /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Windows.Forms.dll launcher\OpenRoad.cs
if ($LASTEXITCODE) { throw 'csc failed' }
Remove-Item $zip
Get-Item OpenRoad.exe | Select-Object Name, Length
