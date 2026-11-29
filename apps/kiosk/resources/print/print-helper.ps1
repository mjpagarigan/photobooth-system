# Grace Booth print helper.
# Long-lived child process (started with -STA). Reads one JSON request per line on stdin and
# writes one JSON response per line on stdout: { id, ok, data } or { id, ok: false, code, message }.
# Uses only what ships with Windows: .NET System.Drawing.Printing, WPF XpsDocumentWriter +
# System.Printing PrintTickets (for borderless 4R photo prints), and the spooler's CIM classes.

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing

$script:WpfLoaded = $false
function Ensure-WpfPrinting {
  if ($script:WpfLoaded) { return $true }
  try {
    Add-Type -AssemblyName PresentationCore
    Add-Type -AssemblyName PresentationFramework
    Add-Type -AssemblyName ReachFramework
    Add-Type -AssemblyName System.Printing
    Add-Type -AssemblyName WindowsBase
    $script:WpfLoaded = $true
    return $true
  } catch {
    return $false
  }
}

$JOB_PAUSED = 0x1
$JOB_ERROR = 0x2
$JOB_OFFLINE = 0x20
$JOB_PAPEROUT = 0x40
$JOB_PRINTED = 0x80
$JOB_USER_INTERVENTION = 0x400

function Send($payload) {
  [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 6))
  [Console]::Out.Flush()
}

function Fail([string]$code, [string]$message) {
  throw [System.Exception]::new("$code|$message")
}

function Get-QueuePrinter([string]$name) {
  $printer = Get-CimInstance -ClassName Win32_Printer | Where-Object { $_.Name -eq $name } | Select-Object -First 1
  if (-not $printer) { Fail 'printer_missing' "Printer '$name' is not installed." }
  return $printer
}

function Get-Settings([string]$name) {
  $settings = New-Object System.Drawing.Printing.PrinterSettings
  $settings.PrinterName = $name
  if (-not $settings.IsValid) { Fail 'printer_missing' "Printer '$name' is not installed." }
  return $settings
}

function Find-4rPaper($settings, $rawKind, [string]$paperName) {
  $papers = @($settings.PaperSizes)
  if ($null -ne $rawKind) {
    $match = $papers | Where-Object { $_.RawKind -eq [int]$rawKind } | Select-Object -First 1
    if ($match) { return $match }
  }
  if ($paperName) {
    $match = $papers | Where-Object { $_.PaperName -eq $paperName } | Select-Object -First 1
    if ($match) { return $match }
  }
  $match = $papers | Where-Object {
    $short = [Math]::Min($_.Width, $_.Height); $long = [Math]::Max($_.Width, $_.Height)
    [Math]::Abs($short - 400) -le 2 -and [Math]::Abs($long - 600) -le 2
  } | Sort-Object { if ($_.PaperName -match 'borderless') { 1 } else { 0 } } | Select-Object -First 1
  return $match
}

function Get-OptionDisplayName($opt, $ns) {
  $node = $opt.SelectSingleNode("psf:Property[@name='psk:DisplayName']/psf:Value", $ns)
  if ($node) { return [string]$node.InnerText }
  return ''
}

function Select-BestBorderlessMediaSize($doc, $ns, [string]$preferredPaperName) {
  $options = @($doc.SelectNodes("//psf:Feature[@name='psk:PageMediaSize']/psf:Option", $ns))
  $candidates = @()
  foreach ($opt in $options) {
    $wNode = $opt.SelectSingleNode("psf:ScoredProperty[@name='psk:MediaSizeWidth']/psf:Value", $ns)
    $hNode = $opt.SelectSingleNode("psf:ScoredProperty[@name='psk:MediaSizeHeight']/psf:Value", $ns)
    if (-not $wNode -or -not $hNode) { continue }
    $w = [double]$wNode.InnerText
    $h = [double]$hNode.InnerText
    $short = [Math]::Min($w, $h)
    $long = [Math]::Max($w, $h)
    if ([Math]::Abs($short - 101600) -le 1200 -and [Math]::Abs($long - 152400) -le 1200) {
      $name = [string]$opt.GetAttribute('name')
      $dn = Get-OptionDisplayName $opt $ns
      $score = 50
      if ($preferredPaperName -and $dn -eq $preferredPaperName) { $score += 40 }
      if ($name -match 'HP_4X6_IN_10x15_CM|Fullsize4x6|NorthAmerica4x6') { $score += 30 }
      if ($name -match 'index' -or $dn -match 'index') { $score -= 35 }
      $candidates += [pscustomobject]@{ name = $name; displayName = $dn; score = $score }
    }
  }
  $best = $candidates | Sort-Object -Property score -Descending | Select-Object -First 1
  if ($best) { return $best.name }
  return $null
}

function Select-BestPhotoMediaType($doc, $ns) {
  $options = @($doc.SelectNodes("//psf:Feature[@name='psk:PageMediaType']/psf:Option", $ns))
  $bestName = $null; $bestScore = 0
  foreach ($opt in $options) {
    $name = [string]$opt.GetAttribute('name')
    $dn = Get-OptionDisplayName $opt $ns
    $text = "$name $dn"
    if ($text -match 'plain|envelope|recycled|label|cardstock|iron') { continue }
    $score = 0
    if ($dn -eq 'HP Photo Papers' -or $name -match 'EpsonPhotoPaperGlossy|PhotographicGlossy') { $score = 100 }
    elseif ($text -match 'photo.*gloss|gloss.*photo') { $score = 90 }
    elseif ($text -match '(hp|epson|canon|brother).*photo') { $score = 85 }
    elseif ($text -match 'photographic|photo\s*paper') { $score = 80 }
    elseif ($text -match 'photo') { $score = 70 }
    elseif ($text -match 'glossy') { $score = 50 }
    if ($score -gt $bestScore) { $bestScore = $score; $bestName = $name }
  }
  return $bestName
}

function Select-BestOutputQuality($doc, $ns) {
  $options = @($doc.SelectNodes("//psf:Feature[@name='psk:PageOutputQuality']/psf:Option", $ns))
  $bestName = $null; $bestScore = 0
  foreach ($opt in $options) {
    $name = [string]$opt.GetAttribute('name')
    $dn = Get-OptionDisplayName $opt $ns
    $text = "$name $dn"
    if ($text -match 'draft|econo') { continue }
    $score = 0
    if ($name -eq 'psk:High') { $score = 100 }
    elseif ($name -match 'HighQuality|Photographic|BestQuality') { $score = 95 }
    elseif ($text -match 'high|best|photo') { $score = 80 }
    if ($score -gt $bestScore) { $bestScore = $score; $bestName = $name }
  }
  return $bestName
}

function Select-BestPhotoResolution($doc, $ns) {
  $options = @($doc.SelectNodes("//psf:Feature[@name='psk:PageResolution']/psf:Option", $ns))
  $bestDpiName = $null; $bestDpi = 0
  $bestQualName = $null; $bestQualScore = 0
  foreach ($opt in $options) {
    $name = [string]$opt.GetAttribute('name')
    $dn = Get-OptionDisplayName $opt $ns
    $rxNode = $opt.SelectSingleNode("psf:ScoredProperty[@name='psk:ResolutionX']/psf:Value", $ns)
    $dpi = 0
    if ($rxNode) {
      [void][int]::TryParse([string]$rxNode.InnerText, [ref]$dpi)
    } elseif ($name -match '(\d{3,4})dpi') {
      $dpi = [int]$Matches[1]
    } elseif ($dn -match '(\d{3,4})\s*x\s*\d{3,4}') {
      $dpi = [int]$Matches[1]
    }
    if ($dpi -gt 0 -and $dpi -le 1200 -and $dpi -gt $bestDpi) {
      $bestDpi = $dpi; $bestDpiName = $name
    }
    if ($name -match 'BestQuality|Photo') {
      if (100 -gt $bestQualScore) { $bestQualScore = 100; $bestQualName = $name }
    } elseif ($name -match 'High') {
      if (80 -gt $bestQualScore) { $bestQualScore = 80; $bestQualName = $name }
    }
  }
  if ($bestDpiName) { return $bestDpiName }
  return $bestQualName
}

function Try-ValidateBorderlessTicket($queue, [string]$xmlnsAttrs, [string]$mediaSize, [string]$mediaType, [string]$quality, [string]$resolution, [bool]$hasColor) {
  $features = New-Object System.Text.StringBuilder
  [void]$features.AppendLine("  <psf:Feature name=`"psk:PageMediaSize`"><psf:Option name=`"$mediaSize`" /></psf:Feature>")
  if ($mediaType) {
    [void]$features.AppendLine("  <psf:Feature name=`"psk:PageMediaType`"><psf:Option name=`"$mediaType`" /></psf:Feature>")
  }
  [void]$features.AppendLine("  <psf:Feature name=`"psk:PageBorderless`"><psf:Option name=`"psk:Borderless`" /></psf:Feature>")
  [void]$features.AppendLine("  <psf:Feature name=`"psk:PageOrientation`"><psf:Option name=`"psk:Landscape`" /></psf:Feature>")
  if ($quality) {
    [void]$features.AppendLine("  <psf:Feature name=`"psk:PageOutputQuality`"><psf:Option name=`"$quality`" /></psf:Feature>")
  }
  if ($resolution) {
    [void]$features.AppendLine("  <psf:Feature name=`"psk:PageResolution`"><psf:Option name=`"$resolution`" /></psf:Feature>")
  }
  if ($hasColor) {
    [void]$features.AppendLine("  <psf:Feature name=`"psk:PageOutputColor`"><psf:Option name=`"psk:Color`" /></psf:Feature>")
  }
  $ptXml = "<?xml version=`"1.0`" encoding=`"UTF-8`"?>`n<psf:PrintTicket $xmlnsAttrs version=`"1`">`n$($features.ToString())</psf:PrintTicket>"
  $ms = New-Object System.IO.MemoryStream (,[System.Text.Encoding]::UTF8.GetBytes($ptXml))
  try {
    $delta = New-Object System.Printing.PrintTicket($ms)
  } finally {
    $ms.Dispose()
  }
  $vr = $queue.MergeAndValidatePrintTicket($queue.DefaultPrintTicket, $delta)
  $ticket = $vr.ValidatedPrintTicket
  $cap = $queue.GetPrintCapabilities($ticket)
  if (-not $cap.PageImageableArea) { return $null }
  $w = [double]$cap.OrientedPageMediaWidth
  $h = [double]$cap.OrientedPageMediaHeight
  $ox = [double]$cap.PageImageableArea.OriginWidth
  $oy = [double]$cap.PageImageableArea.OriginHeight
  $ew = [double]$cap.PageImageableArea.ExtentWidth
  $eh = [double]$cap.PageImageableArea.ExtentHeight
  if ($ox -gt 1.5 -or $oy -gt 1.5) { return $null }
  if ([Math]::Abs($w - 576) -gt 6 -or [Math]::Abs($h - 384) -gt 6) { return $null }
  if ([Math]::Abs($ew - $w) -gt 4 -or [Math]::Abs($eh - $h) -gt 4) { return $null }
  return [ordered]@{
    queue = $queue
    ticket = $ticket
    width = $w
    height = $h
    conflictStatus = [string]$vr.ConflictStatus
  }
}

function Build-Borderless4rTicket([string]$printerName, [string]$preferredPaperName) {
  if (-not (Ensure-WpfPrinting)) { return $null }
  $server = New-Object System.Printing.LocalPrintServer
  $queue = $server.GetPrintQueue($printerName)
  $xmlStream = $queue.GetPrintCapabilitiesAsXml()
  $doc = New-Object System.Xml.XmlDocument
  try {
    $doc.Load($xmlStream)
  } finally {
    $xmlStream.Dispose()
  }
  $ns = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
  $ns.AddNamespace('psf', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework')
  $ns.AddNamespace('psk', 'http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords')

  $borderlessOpt = $doc.SelectSingleNode("//psf:Feature[@name='psk:PageBorderless']/psf:Option[@name='psk:Borderless']", $ns)
  if (-not $borderlessOpt) { return $null }

  $mediaSize = Select-BestBorderlessMediaSize $doc $ns $preferredPaperName
  if (-not $mediaSize) { return $null }

  $mediaType = Select-BestPhotoMediaType $doc $ns
  $quality = Select-BestOutputQuality $doc $ns
  $resolution = Select-BestPhotoResolution $doc $ns
  $hasColor = $null -ne $doc.SelectSingleNode("//psf:Feature[@name='psk:PageOutputColor']/psf:Option[@name='psk:Color']", $ns)

  $nsMap = [ordered]@{
    'xmlns:psf' = 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework'
    'xmlns:psk' = 'http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords'
    'xmlns:xsi' = 'http://www.w3.org/2001/XMLSchema-instance'
    'xmlns:xsd' = 'http://www.w3.org/2001/XMLSchema'
  }
  foreach ($attr in $doc.DocumentElement.Attributes) {
    if ($attr.Name.StartsWith('xmlns:')) { $nsMap[$attr.Name] = $attr.Value }
  }
  $xmlnsAttrs = (($nsMap.GetEnumerator() | ForEach-Object { "$($_.Key)=`"$($_.Value)`"" }) -join ' ')

  $validated = Try-ValidateBorderlessTicket $queue $xmlnsAttrs $mediaSize $mediaType $quality $resolution $hasColor
  if ($validated -and $validated.conflictStatus -eq 'NoConflict') { return $validated }

  # Fallback if high resolution or output quality conflicted with borderless photo mode.
  $fallback = Try-ValidateBorderlessTicket $queue $xmlnsAttrs $mediaSize $mediaType $null $null $hasColor
  if ($fallback) { return $fallback }
  return $validated
}

function Op-List {
  $default = (Get-CimInstance -ClassName Win32_Printer | Where-Object { $_.Default } | Select-Object -First 1).Name
  @(Get-CimInstance -ClassName Win32_Printer | ForEach-Object {
    [ordered]@{
      name = [string]$_.Name
      driverName = [string]$_.DriverName
      portName = [string]$_.PortName
      isNetwork = [bool]($_.Network -or ([string]$_.PortName) -match '^(IP_|WSD|https?:|\\\\)')
      isDefault = [bool]($_.Name -eq $default)
    }
  })
}

function Op-Capabilities($request) {
  $settings = Get-Settings $request.printerName
  $papers = @($settings.PaperSizes | ForEach-Object {
    [ordered]@{ rawKind = [int]$_.RawKind; name = [string]$_.PaperName; widthHundredths = [int]$_.Width; heightHundredths = [int]$_.Height }
  })
  $margins = $null
  $paper = Find-4rPaper $settings $null $null
  if ($paper) {
    $page = New-Object System.Drawing.Printing.PageSettings $settings
    $page.PaperSize = $paper
    $page.Landscape = $false
    $area = $page.PrintableArea
    $margins = [ordered]@{
      left = [double]$area.X
      top = [double]$area.Y
      right = [double]([Math]::Max(0, $paper.Width - $area.X - $area.Width))
      bottom = [double]([Math]::Max(0, $paper.Height - $area.Y - $area.Height))
    }
  }
  $dpi = $null
  foreach ($resolution in $settings.PrinterResolutions) {
    if ($resolution.X -gt 0 -and ($null -eq $dpi -or $resolution.X -gt $dpi)) { $dpi = [int]$resolution.X }
  }
  $supportsBorderless = $false
  try {
    $bt = Build-Borderless4rTicket $request.printerName ($paper.PaperName)
    if ($null -ne $bt) { $supportsBorderless = $true }
  } catch {
    $supportsBorderless = $false
  }
  [ordered]@{
    printerName = [string]$request.printerName
    paperCandidates = $papers
    margins = $margins
    dpi = $dpi
    supportsBorderless = $supportsBorderless
  }
}

function Op-Status($request) {
  $printer = Get-QueuePrinter $request.printerName
  $status = 'ready'; $message = 'Printer is ready.'
  # Win32_Printer.PrinterStatus: 1 Other, 2 Unknown, 3 Idle, 4 Printing, 5 Warmup,
  # 6 Stopped printing, 7 Offline. DetectedErrorState: 0 Unknown, 1 Other, 2 No error,
  # 3 Low paper, 4 No paper, 5 Low toner, 6 No toner, 7 Door open, 8 Jammed, 9 Offline,
  # 10 Service requested, 11 Output bin full.
  $printerStatus = [int]$printer.PrinterStatus
  $errorState = [int]$printer.DetectedErrorState
  if ($printer.WorkOffline -or $printerStatus -eq 7 -or $errorState -eq 9) {
    $status = 'offline'; $message = 'Printer is offline or disconnected.'
  } elseif ($errorState -eq 4) {
    $status = 'paper_out'; $message = 'Printer is out of paper.'
  } elseif (@(6, 7, 8, 10, 11) -contains $errorState) {
    $status = 'error'; $message = 'Printer needs attention (door, jam, ink or service).'
  } elseif ($errorState -eq 1 -or $printerStatus -eq 1 -or $printerStatus -eq 6) {
    # Generic class drivers (e.g. Epson ESC/P-R on an L805) report paper-out and jams only as
    # "Other". Seen on a real L805 on 2026-11-13: PrinterStatus 1, DetectedErrorState 1.
    $status = 'error'; $message = 'Printer reports an error. Check its lights or screen for paper, a jam or ink.'
  } elseif ($printerStatus -eq 4) {
    $status = 'printing'; $message = 'Printer is printing.'
  }
  [ordered]@{ status = $status; message = $message }
}

function Find-SpoolerJob([string]$printerName, [string]$documentKey) {
  Get-CimInstance -ClassName Win32_PrintJob |
    Where-Object { $_.Document -eq $documentKey -and ([string]$_.Name).StartsWith("$printerName,") } |
    Select-Object -First 1
}

function Op-FindJob($request) {
  $job = Find-SpoolerJob $request.printerName $request.documentKey
  if (-not $job) { return [ordered]@{ found = $false } }
  $mask = [int]$job.StatusMask
  $problem = $null
  if ($mask -band $JOB_PAPEROUT) { $problem = 'paper_out' }
  elseif ($mask -band $JOB_OFFLINE) { $problem = 'offline' }
  elseif ($mask -band ($JOB_ERROR -bor $JOB_USER_INTERVENTION)) { $problem = 'error' }
  [ordered]@{
    found = $true
    spoolerJobId = [int]$job.JobId
    printed = [bool]($mask -band $JOB_PRINTED)
    problem = $problem
    statusText = [string]$job.JobStatus
  }
}

function Submit-BorderlessXps($bt, [string]$imagePath, [string]$documentKey, [string]$outputXpsFile) {
  $imgBytes = [System.IO.File]::ReadAllBytes($imagePath)
  $imgStream = New-Object System.IO.MemoryStream (,$imgBytes)
  try {
    $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
    $bmp.BeginInit()
    $bmp.StreamSource = $imgStream
    $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
    $bmp.EndInit()
    $bmp.Freeze()
  } finally {
    $imgStream.Dispose()
  }

  $visual = New-Object System.Windows.Media.DrawingVisual
  [System.Windows.Media.RenderOptions]::SetBitmapScalingMode($visual, [System.Windows.Media.BitmapScalingMode]::HighQuality)
  $dc = $visual.RenderOpen()
  $dc.DrawImage($bmp, (New-Object System.Windows.Rect(0, 0, $bt.width, $bt.height)))
  $dc.Close()

  if ($outputXpsFile) {
    if (Test-Path -LiteralPath $outputXpsFile) { Remove-Item -LiteralPath $outputXpsFile -Force }
    $xps = New-Object System.Windows.Xps.Packaging.XpsDocument($outputXpsFile, [System.IO.FileAccess]::ReadWrite)
    try {
      $writer = [System.Windows.Xps.Packaging.XpsDocument]::CreateXpsDocumentWriter($xps)
      $writer.Write($visual, $bt.ticket)
    } finally {
      $xps.Close()
    }
    return
  }

  $bt.queue.CurrentJobSettings.Description = $documentKey
  $writer = [System.Printing.PrintQueue]::CreateXpsDocumentWriter($bt.queue)
  $writer.Write($visual, $bt.ticket)
}

function Op-Submit($request) {
  # Everything before Print() / Write() is validation: a failure here provably never reached the spooler.
  $settings = Get-Settings $request.printerName
  $paper = Find-4rPaper $settings $request.paperRawKind $request.paperName
  if (-not $paper) { Fail 'paper_missing' 'The printer has no 4 x 6 in paper size.' }
  if (-not (Test-Path -LiteralPath $request.imagePath)) { Fail 'print_image_missing' 'The print image is missing.' }

  if ($request.borderless -eq $true -and -not $request.outputFile) {
    $bt = $null
    try {
      $bt = Build-Borderless4rTicket $request.printerName ([string]$request.paperName)
    } catch {
      $bt = $null
    }
    if ($null -ne $bt) {
      try {
        Submit-BorderlessXps $bt ([string]$request.imagePath) ([string]$request.documentKey) ([string]$request.outputXpsFile)
      } catch {
        Fail 'submit_unknown' ("The spooler reported an error while printing: " + $_.Exception.Message)
      }
      if ($request.outputXpsFile) {
        return [ordered]@{ spoolerJobId = $null }
      }
      $job = Find-SpoolerJob $request.printerName $request.documentKey
      return [ordered]@{ spoolerJobId = if ($job) { [int]$job.JobId } else { $null } }
    }
  }

  $image = [System.Drawing.Image]::FromFile($request.imagePath, $false)
  try {
    $document = New-Object System.Drawing.Printing.PrintDocument
    $document.PrinterSettings = $settings
    $document.PrinterSettings.Copies = 1
    if ($request.outputFile) {
      # Self-test only: lets file-port printers (Microsoft Print to PDF) run without a dialog.
      $document.PrinterSettings.PrintToFile = $true
      $document.PrinterSettings.PrintFileName = [string]$request.outputFile
    }
    $document.DocumentName = [string]$request.documentKey
    $document.DefaultPageSettings.PaperSize = $paper
    $document.DefaultPageSettings.Landscape = $true
    $document.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins 0, 0, 0, 0
    $document.OriginAtMargins = $false
    $document.PrintController = New-Object System.Drawing.Printing.StandardPrintController
    $document.add_PrintPage({
      param($s, $e)
      $graphics = $e.Graphics
      $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $bounds = $e.PageBounds
      # The graphics origin sits at the hard margin; offset so the full-page bitmap lines up
      # with the physical paper edge.
      $target = New-Object System.Drawing.RectangleF (-$e.PageSettings.HardMarginX), (-$e.PageSettings.HardMarginY), $bounds.Width, $bounds.Height
      $graphics.DrawImage($image, $target)
      $e.HasMorePages = $false
    })
    try {
      $document.Print()
    } catch {
      Fail 'submit_unknown' ("The spooler reported an error while printing: " + $_.Exception.Message)
    }
  } finally {
    $image.Dispose()
  }
  $job = Find-SpoolerJob $request.printerName $request.documentKey
  [ordered]@{ spoolerJobId = if ($job) { [int]$job.JobId } else { $null } }
}

function Op-Cancel($request) {
  $job = Find-SpoolerJob $request.printerName $request.documentKey
  if ($job) { Remove-PrintJob -PrinterName $request.printerName -ID ([int]$job.JobId) }
  [ordered]@{}
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Trim().Length -eq 0) { continue }
  $id = $null
  try {
    $request = $line | ConvertFrom-Json
    $id = $request.id
    $data = switch ($request.op) {
      'list' { Op-List }
      'capabilities' { Op-Capabilities $request }
      'status' { Op-Status $request }
      'findJob' { Op-FindJob $request }
      'submit' { Op-Submit $request }
      'cancel' { Op-Cancel $request }
      'ping' { [ordered]@{ pong = $true } }
      default { Fail 'unknown_op' "Unknown operation." }
    }
    Send ([ordered]@{ id = $id; ok = $true; data = $data })
  } catch {
    $text = [string]$_.Exception.Message
    $code = 'helper_error'; $message = $text
    $separator = $text.IndexOf('|')
    if ($separator -gt 0) { $code = $text.Substring(0, $separator); $message = $text.Substring($separator + 1) }
    Send ([ordered]@{ id = $id; ok = $false; code = $code; message = $message })
  }
}
