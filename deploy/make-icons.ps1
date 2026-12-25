# Draws Shohra PWA/favicon PNG icons (crown mark) with System.Drawing.
# Usage: powershell.exe -NoProfile -ExecutionPolicy Bypass -File deploy/make-icons.ps1
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot "..\apps\web\public\icons"
$sizes = @(32, 180, 192, 512)

function New-ShohraIcon([int]$size, [string]$path) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::FromArgb(11, 11, 18))

  $pad = [int]($size * 0.05)
  $rect = New-Object System.Drawing.Rectangle $pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad)
  $radius = [int]($size * 0.22)
  $bgPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $radius * 2
  $bgPath.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
  $bgPath.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
  $bgPath.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
  $bgPath.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
  $bgPath.CloseFigure()
  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(76, 29, 149)), ([System.Drawing.Color]::FromArgb(11, 11, 18)), 45.0
  $g.FillPath($bgBrush, $bgPath)

  # Crown polygon (coordinates on a 512 grid)
  $pts = @(
    @(128, 320), @(112, 176), @(192, 240), @(256, 128),
    @(320, 240), @(400, 176), @(384, 320)
  )
  $scaled = New-Object 'System.Drawing.PointF[]' $pts.Count
  for ($i = 0; $i -lt $pts.Count; $i++) {
    $scaled[$i] = New-Object System.Drawing.PointF ([float]($pts[$i][0] * $size / 512.0)), ([float]($pts[$i][1] * $size / 512.0))
  }
  $goldRect = New-Object System.Drawing.RectangleF 0, 0, $size, $size
  $goldBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $goldRect, ([System.Drawing.Color]::FromArgb(253, 230, 138)), ([System.Drawing.Color]::FromArgb(180, 83, 9)), 90.0
  $g.FillPolygon($goldBrush, $scaled)

  # Band under the crown
  $bandBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(253, 230, 138))
  $bandRect = New-Object System.Drawing.RectangleF ([float](128 * $size / 512.0)), ([float](336 * $size / 512.0)), ([float](256 * $size / 512.0)), ([float](40 * $size / 512.0))
  $g.FillRectangle($bandBrush, $bandRect)

  # Jewels
  $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 247, 214))
  $g.FillEllipse($white, [float]((256 - 18) * $size / 512.0), [float]((120 - 18) * $size / 512.0), [float](36 * $size / 512.0), [float](36 * $size / 512.0))
  $g.FillEllipse($white, [float]((112 - 12) * $size / 512.0), [float]((168 - 12) * $size / 512.0), [float](24 * $size / 512.0), [float](24 * $size / 512.0))
  $g.FillEllipse($white, [float]((400 - 12) * $size / 512.0), [float]((168 - 12) * $size / 512.0), [float](24 * $size / 512.0), [float](24 * $size / 512.0))


  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Host "wrote $path"
}

foreach ($s in $sizes) {
  $name = if ($s -eq 180) { "apple-touch-icon.png" } elseif ($s -eq 32) { "favicon-32.png" } else { "icon-$s.png" }
  New-ShohraIcon $s (Join-Path $outDir $name)
}
