Add-Type -AssemblyName System.Drawing
foreach ($size in 180,192,512) {
  $bitmap = [System.Drawing.Bitmap]::new($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bitmap)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.ColorTranslator]::FromHtml('#006a60'))
  $scale = $size / 32.0
  $brush = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#9ef2e3'))
  $points = [System.Drawing.PointF[]]@(@(9,9),@(23,9),@(23,20),@(15,20),@(10,24),@(10,20),@(9,20) | ForEach-Object { [System.Drawing.PointF]::new($_[0]*$scale,$_[1]*$scale) })
  $g.FillPolygon($brush, $points)
  $pen = [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml('#006a60'), 1.6*$scale)
  $g.DrawLine($pen, 12*$scale, 13*$scale, 20*$scale, 13*$scale)
  $g.DrawLine($pen, 12*$scale, 16*$scale, 18*$scale, 16*$scale)
  $bitmap.Save((Join-Path (Get-Location) "public/icon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $pen.Dispose(); $brush.Dispose(); $g.Dispose(); $bitmap.Dispose()
}
