# برنامج مكتب أقصى الفرات على اللابتوب (ويندوز). ما يستخدم Claude، فما يصرف توكنز.
#
# يسأل وسيط Cloudflare عن الأوامر وينفّذها. من 2.0 كل الأوامر تجي مهام AQSA LIVE موقّعة (قسم «AQSA LIVE adapter» جوّه)،
# والطابور القديم (/office/poll) يبقى نبضة بس إذا الوسيط طافيه:
#   - أوامر المكتب (من البوت أو المكتب الافتراضي): طباعة، رسالة، قفل، نوم، إعادة تشغيل، طفي
#   - مصنع المناقصات: طلب مناقصة (xlsx) ينبني حزمة كاملة وينحفظ بالأرشيف بالدرايف
#   - «إيد Claude»: مكتبة أوامر ثابتة من جلسة Claude، داخل المجلدات المسموحة بس، وماكو تشغيل كود عشوائي:
#       🟢 فوراً: تصفح، سحب ملف، حط ملف، PDF، طباعة، المصنع، حالة اللابتوب، الطابعات، zip، السجل
#       🟡 بموافقة صاحب البوت بتلغرام (الوسيط يمسكها لحد ما يوافق): تنصيب برنامج من قائمة ثابتة،
#          الطابعة الافتراضية، إلغاء طابور الطباعة، سد Word، صورة الشاشة، وقت التصحية،
#          وتحديث البرنامج نفسه (حزمة موقّعة برمز التحديث، والنسخة القديمة تنحفظ وترجع إذا الجديدة خربت)
# ويراقب مجلدين: «للطباعة» (أي ملف ينطبع) و«مصنع المناقصات\طلبات» (أي طلب ينبني).
# ما يحذف أي ملف: المطبوع ينتقل لـ«انطبع»، والطلب لـ«تم» أو «فشل»، وأي ملف يتبدل تنحفظ نسخته القديمة.
# الإعدادات بـ %APPDATA%\AqsaOffice\config.json (يسويها install.ps1). يشتغل من launcher.ps1.

$ErrorActionPreference = 'Continue'
$dir = Join-Path $env:APPDATA 'AqsaOffice'
$cfg = Get-Content (Join-Path $dir 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
# مجلد مؤقت بمسار كامل. مستخدم مثل «SK.4.2» يخلي TEMP مختصر (C:\Users\SK4~1.2\...) وأوامر الملفات تتوه بيه.
# نحطه بـ TEMP وTMP حتى Python والبرامج اللي يشغّلها البرنامج تستعمله هم.
$tmpDir = Join-Path $dir 'tmp'
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$env:TEMP = $tmpDir
$env:TMP = $tmpDir
$base = $cfg.worker.TrimEnd('/')
$headers = @{ 'X-Office-Pin' = $cfg.pin }
$printDir = $cfg.printFolder
$doneDir = Join-Path $printDir 'انطبع'
$failDir = Join-Path $printDir 'ما انطبع'
# وارد المراجعة منفصل تماماً عن مجلد الطباعة ومجلد المصنع المراقب.
$inboxDir = Join-Path $dir 'وارد_المراجعة'
New-Item -ItemType Directory -Force -Path $inboxDir | Out-Null
New-Item -ItemType Directory -Force -Path $printDir, $doneDir, $failDir | Out-Null
$logFile = Join-Path $dir 'agent.log'
$factory = Join-Path $dir 'factory\factory.py'
# أدوات المكتب: دراسة كلفة، جدول كميات مسعّر، القسم الرابع للمقاولات (طلب xlsx بخلية «النوع»)
$tools = Join-Path $dir 'factory\tools.py'
$dataDir = $cfg.factoryData
$python = $cfg.python
$jobsDir = $null
if ($dataDir) {
  $jobsDir = Join-Path $dataDir 'طلبات'
  New-Item -ItemType Directory -Force -Path $jobsDir, (Join-Path $jobsDir 'تم'), (Join-Path $jobsDir 'فشل') | Out-Null
}
# المجلدات اللي Claude يكدر يشتغل بيها (+ مجلد الطباعة ومجلد المصنع دائماً)
$allow = @()
foreach ($a in @($cfg.allow) + @($printDir, $dataDir)) { if ($a) { $allow += [IO.Path]::GetFullPath($a).TrimEnd('\') + '\' } }
# Google Drive للكمبيوتر: إذا انصّب بعد التنصيب، ينضاف وحده للمجلدات المسموحة (بدون إعادة تنصيب)
# (الدرايف يتأخر بعد تشغيل الويندوز، فـ Allowed-Path يعيد المحاولة إذا ما لكاه أول مرة)
function Add-DriveRoot {
  $root = @('G:\My Drive', 'G:\محرك Drive الخاص بي', "$env:USERPROFILE\Google Drive", "$env:USERPROFILE\My Drive") |
    Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $root) { return $false }
  $d = [IO.Path]::GetFullPath($root).TrimEnd('\') + '\'
  if ($script:allow -notcontains $d) { $script:allow += $d; return $true }
  return $false
}
Add-DriveRoot | Out-Null
# الطباعة والتحويل لهاي الأنواع بس (مستندات، مو برامج)
$docExt = @('.pdf', '.doc', '.docx', '.rtf', '.txt', '.xls', '.xlsx', '.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff')
# البرامج اللي يكدر Claude ينصّبها (بموافقة): الاسم ← معرّف winget
$installable = @{
  'sumatra'     = 'SumatraPDF.SumatraPDF'
  'libreoffice' = 'TheDocumentFoundation.LibreOffice'
  'python'      = 'Python.Python.3.12'
  'gdrive'      = 'Google.GoogleDrive'
  '7zip'        = '7zip.7zip'
  'chrome'      = 'Google.Chrome'
  'acrobat'     = 'Adobe.Acrobat.Reader.64-bit'
  'edge'        = 'Microsoft.Edge'
  'firefox'     = 'Mozilla.Firefox'
  'notepadpp'   = 'Notepad++.Notepad++'
  'vlc'         = 'VideoLAN.VLC'
  'zoom'        = 'Zoom.Zoom'
  'anydesk'     = 'AnyDeskSoftwareGmbH.AnyDesk'
  'winrar'      = 'RARLab.WinRAR'
  'office'      = 'Microsoft.Office'
}
$started = Get-Date
$utf8 = New-Object Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
$version = '0'
$versionFile = Join-Path $dir 'VERSION'
if (Test-Path -LiteralPath $versionFile) { $version = (Get-Content -LiteralPath $versionFile -Raw -Encoding UTF8).Trim() }
$pendFile = Join-Path $dir 'update-pending.json'
$rollFile = Join-Path $dir 'update-rollback.json'
$restartNow = $false

function Log($m) {
  Add-Content -Path $logFile -Value ('{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $m) -Encoding UTF8
}

function Post-Json($path, $obj) {
  $body = $utf8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 8))
  Invoke-RestMethod -Uri "$base$path" -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $body -TimeoutSec 60
}

# $chat = معرّف تلغرام اللي دز الأمر من البوت، حتى ترجعله النتيجة. $print = ملف يطلع جنبه زر «اطبع»
function Report($text, $chat = '', $print = '') {
  try { Post-Json '/office/done' @{ text = $text; chat = "$chat"; print = "$print" } | Out-Null } catch { Log "report failed: $_" }
}

# PRINT-STATES: صورة طابور الطابعة الافتراضية قبل الطباعة (معرّفات المهام). $null إذا ما نكدر نقراه.
function Print-QueueSnapshot {
  try {
    if (-not (Get-Command Get-PrintJob -ErrorAction SilentlyContinue)) { return $null }
    $w = Get-CimInstance Win32_Printer -Filter 'Default=True' -ErrorAction Stop | Select-Object -First 1
    if (-not $w) { return $null }
    return @{ printer = $w.Name; ids = @(Get-PrintJob -PrinterName $w.Name -ErrorAction Stop | ForEach-Object { $_.Id }) }
  } catch { return $null }
}

# بعد الطباعة: يراقب كل ثانيتين لحد 90 ثانية. مهمة جديدة بانت واختفت = spooler_done، بيها خطأ = printer_error،
# غيرها (ما بانت، أو أي فشل بالمراقبة) = sent_to_printer مثل قبل. المراقبة ما ترمي خطأ ولا تمس الطابور.
function Print-Watch($snap) {
  $res = @{ state = 'sent_to_printer'; detail = '' }
  if (-not $snap) { return $res }
  try {
    $seen = @()
    $end = (Get-Date).AddSeconds(90)
    # ما بانت مهمة جديدة خلال 20 ثانية (خلصت قبل أول فحص أو ما انرسلت) = «انرسل للطابعة» بدون انتظار 90 ثانية (تدقيق 12/11، النتيجة 3)
    $firstBy = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $end) {
      if (-not $seen.Count -and (Get-Date) -gt $firstBy) { break }
      $jobs = @(Get-PrintJob -PrinterName $snap.printer -ErrorAction Stop)
      $new = @($jobs | Where-Object { $snap.ids -notcontains $_.Id })
      foreach ($j in $new) { if ($seen -notcontains $j.Id) { $seen += $j.Id } }
      $st = "$(($new | ForEach-Object { $_.JobStatus }) -join ',')"
      if ($st -match 'Error|PaperOut|Offline|PaperJam|UserIntervention') {
        $why = $(if ($st -match 'PaperOut') { 'الورق خلصان' } elseif ($st -match 'PaperJam') { 'الورق عالق' }
          elseif ($st -match 'Offline') { 'الطابعة مطفية أو مفصولة' } elseif ($st -match 'UserIntervention') { 'الطابعة تحتاج تدخل' } else { 'خطأ بالطابعة' })
        return @{ state = 'printer_error'; detail = "$why، الورقة بطابور ويندوز" }
      }
      $left = @($jobs | Where-Object { $seen -contains $_.Id -and "$($_.JobStatus)" -notmatch 'Printed' })
      if ($seen.Count -and -not $left.Count) { return @{ state = 'spooler_done'; detail = '' } }
      Start-Sleep -Seconds 2
    }
  } catch { }
  return $res
}

# نص الحالة بتقارير البوت (انرسل للطابعة يبقى الأصل)
function Print-Say($ps) {
  if ($ps -and $ps.state -eq 'spooler_done') { return "`n✓ ويندوز أكّد خروج المهمة من الطابور" }
  if ($ps -and $ps.state -eq 'printer_error') { return "`n⚠️ ما انطبع: $($ps.detail)" }
  return ''
}

# يرجّع @{ state; detail } (PRINT_STATES بالوسيط). أخطاء الملف نفسه ترمي مثل قبل.
function Print-File($path) {
  $ext = [IO.Path]::GetExtension($path).ToLower()
  if ($docExt -notcontains $ext) { throw "نوع الملف ما ينطبع: $ext" }
  $sumatra = @("$env:LOCALAPPDATA\SumatraPDF\SumatraPDF.exe", "$env:ProgramFiles\SumatraPDF\SumatraPDF.exe") |
    Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($ext -eq '.pdf' -and $sumatra) {
    $snap = Print-QueueSnapshot
    $p = Start-Process $sumatra -ArgumentList '-print-to-default', '-silent', "`"$path`"" -PassThru
  } elseif ($ext -eq '.pdf') {
    # بدون SumatraPDF طباعة الـ PDF ما تشتغل بصمت (المتصفح يفتحه وما يطبع)، فنگول بوضوح بدل «انطبع» كذب
    throw 'SumatraPDF مو منصّب، فالـ PDF ما ينطبع. من جلسة Claude: bridge.py pc install sumatra (توافق عليه بالتلغرام)'
  } elseif ($ext -eq '.txt') {
    $snap = Print-QueueSnapshot
    $p = Start-Process notepad.exe -ArgumentList '/p', "`"$path`"" -PassThru
  } else {
    # Word وPDF والصور تنطبع بالبرنامج المنصّب إلها
    $snap = Print-QueueSnapshot
    $p = Start-Process -FilePath $path -Verb Print -PassThru
  }
  if ($p) { $p | Wait-Process -Timeout 120 -ErrorAction SilentlyContinue }
  return (Print-Watch $snap)
}

# الطابعة مطفية أو مفصولة؟ الورقة تبقى بطابور الويندوز وتطلع وحدها أول ما تشتغل الطابعة.
# (الطابعة النايمة «Sleep» تصحى وحدها ويه الورقة، فهذا يطلع بس إذا مطفية بالكامل أو بيها خلل)
function Printer-Note {
  try {
    $w = Get-CimInstance Win32_Printer -Filter 'Default=True' -ErrorAction Stop | Select-Object -First 1
    if (-not $w) { return '' }
    $st = "$((Get-Printer -Name $w.Name -ErrorAction SilentlyContinue).PrinterStatus)"
    if ($w.WorkOffline -or $st -match 'Offline|Error|NotAvailable|PaperOut|PaperJam|NoToner|DoorOpen') {
      $why = $(if ($st -and $st -ne 'Normal') { " ($st)" } else { '' })
      return "`n⏳ الطابعة مطفية أو مو متصلة${why}: الورقة بالطابور وتنطبع وحدها أول ما تشتغل."
    }
  } catch { }
  return ''
}

function Print-TestPage {
  $f = Join-Path $env:TEMP 'aqsa-test-page.txt'
  $text = "شركة أقصى الفرات للمقاولات العامة`r`nصفحة تجربة من المكتب الافتراضي`r`n" + (Get-Date -Format 'yyyy-MM-dd HH:mm')
  [IO.File]::WriteAllText($f, $text, (New-Object Text.UTF8Encoding $true))
  return (Print-File $f)
}

function Show-Message($text) {
  # نافذة على الشاشة 60 ثانية، بعملية منفصلة حتى ما توكف البرنامج
  $safe = $text.Replace("'", "''")
  $cmd = "(New-Object -ComObject WScript.Shell).Popup('$safe', 60, 'مكتب أقصى الفرات', 64) | Out-Null"
  Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', $cmd
}

function Safe-Name($name, $fallback) {
  $n = ("$name" -replace '[\\/:*?"<>|]', '-').Trim()
  if (-not $n) { $n = $fallback }
  return $n
}

# ملف دزّه البوت (محفوظ بالوسيط): ينزل لمسار مؤقت
function Fetch-File($c) {
  if ($c.local) { return $c.local }   # نزل قبل بطلب AQSA LIVE موقّع
  $name = Safe-Name $c.name 'ملف'
  $tmp = Join-Path $env:TEMP ('aqsa-' + $c.file + [IO.Path]::GetExtension($name))
  Invoke-WebRequest -Uri "$base/office/file?id=$($c.file)" -Headers $headers -OutFile $tmp -TimeoutSec 1800 -UseBasicParsing
  return $tmp
}

# ملف دزّه البوت للطباعة: ينطبع، وبعدين ينحفظ بمجلد «انطبع» أو «ما انطبع»
# تنزيل وحفظ للمراجعة فقط؛ لا طباعة ولا تشغيل آلي لأي ملف.
function Save-ReviewInboxFile($c) {
  $name = Safe-Name $c.name 'مرفق'
  $ext = [IO.Path]::GetExtension($name).ToLowerInvariant()
  if (@('.pdf','.doc','.docx','.xls','.xlsx','.txt','.jpg','.jpeg','.png','.zip') -notcontains $ext) {
    throw 'نوع مرفق المراجعة غير مسموح'
  }
  $tmp = Fetch-File $c
  $unique = [guid]::NewGuid().ToString('N')
  $target = Join-Path $inboxDir ($unique + '-' + $name)
  try {
    if (-not (Test-Path -LiteralPath $tmp -PathType Leaf)) { throw 'الملف النازل ناقص' }
    if ($null -ne $c.size -and (Get-Item -LiteralPath $tmp).Length -ne [long]$c.size) {
      throw 'حجم الملف لا يطابق الطلب'
    }
    # لا overwrite لمسودات الشركة أو مرفقات المراجعات القديمة.
    Move-Item -LiteralPath $tmp -Destination $target -ErrorAction Stop
    $stored = Get-Item -LiteralPath $target -ErrorAction Stop
    $digest = (Get-FileHash -LiteralPath $target -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
    Report ('📥 وصل ملف للمراجعة بدون طباعة: ' + $name) $c.chat
    return @{ saved = $true; bytes = [long]$stored.Length; sha256 = $digest; printed = $false }
  } catch {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue }
    throw
  }
}

function Print-BotFile($c) {
  $name = Safe-Name $c.name 'ملف'
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-'
  $unique = [guid]::NewGuid().ToString('N')
  $tmp = Fetch-File $c
  try {
    $ps = Print-File $tmp
    Move-Item -LiteralPath $tmp -Destination (Join-Path $doneDir ($stamp + $unique + '-' + $name)) -ErrorAction Stop
    Report ("🖨️ أُرسل أمر طباعة للبرنامج: $name (تحقق من طابور Windows وخروج الورق)" + (Print-Say $ps) + (Printer-Note)) $c.chat
    return @{ print_state = $ps.state; print_detail = $ps.detail }
  } catch {
    Log "print failed $name : $_"
    Move-Item -LiteralPath $tmp -Destination (Join-Path $failDir ($stamp + $unique + '-' + $name)) -ErrorAction SilentlyContinue
    Report "⚠️ تعذر تأكيد أمر الطباعة أو أرشفته: $name. تحقق من طابور Windows قبل إعادة الإرسال." $c.chat
  }
}

# ------------------------------------------------------------------ مصنع المناقصات

# أوامر المصنع المسموحة بس (المصنع برنامج ثابت منصّب ويه البرنامج)
function Run-Factory([string[]]$fargs) {
  if (-not $python -or -not (Test-Path $factory)) { throw 'مصنع المناقصات مو منصّب (Python ناقص). أعد التنصيب.' }
  if (@('build', 'check', 'docs', 'draft-request') -notcontains $fargs[0]) { throw "أمر مصنع غير مسموح: $($fargs[0])" }
  $env:PYTHONIOENCODING = 'utf-8'
  $all = @($factory) + $fargs
  if ($dataDir -and ($fargs -notcontains '--data')) { $all += @('--data', $dataDir) }
  $out = & $python @all 2>&1 | ForEach-Object { "$_" }
  $last = ($out | Where-Object { $_ -like '{*' } | Select-Object -Last 1)
  if (-not $last) { throw ('المصنع ما رجّع نتيجة: ' + (($out | Select-Object -Last 5) -join ' | ')) }
  return ($last | ConvertFrom-Json)
}

function Tender-Summary($r) {
  if (-not $r.ok) {
    return '⚠️ ما انبنت المناقصة:' + "`n• " + (@($r.errors) -join "`n• ")
  }
  $t = "📦 جاهزة: $($r.title)`n$($r.number) — $($r.company)`n💰 المجموع: $($r.total) دينار`n($($r.total_words))"
  $t += "`n📄 $($r.pages) صفحة. الأرقام الصادرة: " + (@($r.numbers) -join '، ')
  if ($r.folder) { $t += "`n📁 انحفظت بالأرشيف: " + (Split-Path $r.folder -Leaf) }
  if (@($r.warnings).Count) { $t += "`n`n⚠️ تنبيهات:`n• " + (@($r.warnings) -join "`n• ") }
  if (@($r.remaining).Count) { $t += "`n`n📋 على الشركة:`n• " + (@($r.remaining) -join "`n• ") }
  return $t
}

# أدوات المكتب (tools.py): ترجع not_tool إذا الطلب مو إلها (يعني طلب مناقصة كاملة للمصنع)
function Run-Tool($jobPath) {
  if (-not $python -or -not (Test-Path $tools)) { return [pscustomobject]@{ ok = $false; not_tool = $true } }
  $env:PYTHONIOENCODING = 'utf-8'
  $all = @($tools, 'run', $jobPath)
  if ($dataDir) { $all += @('--data', $dataDir) }
  $out = & $python @all 2>&1 | ForEach-Object { "$_" }
  $last = ($out | Where-Object { $_ -like '{*' } | Select-Object -Last 1)
  if (-not $last) { throw ('الأداة ما رجّعت نتيجة: ' + (($out | Select-Object -Last 5) -join ' | ')) }
  return ($last | ConvertFrom-Json)
}

function Tool-Summary($r) {
  if (-not $r.ok) { return '⚠️ ما انبنى الملف:' + "`n• " + (@($r.errors) -join "`n• ") }
  $t = "✅ $($r.summary)"
  if ($r.folder) { $t += "`n📁 " + (Split-Path $r.folder -Leaf) }
  if (@($r.warnings).Count) { $t += "`n`n⚠️ تنبيهات:`n• " + (@($r.warnings) -join "`n• ") }
  return $t
}

function Build-Tender($jobPath, $chat) {
  $name = Split-Path $jobPath -Leaf
  Report "⚙️ المصنع بدأ يبني: $name" $chat
  $stamp = Get-Date -Format 'yyyyMMdd-HHmm-'
  $isTool = $false
  try {
    $r = Run-Tool $jobPath
    if ($r.not_tool) { $r = Run-Factory @('build', $jobPath) } else { $isTool = $true }
  } catch {
    $r = [pscustomobject]@{ ok = $false; errors = @("$_") }
  }
  if ($jobsDir -and (Split-Path $jobPath -Parent) -eq $jobsDir) {
    $to = 'فشل'
    if ($r.ok) { $to = 'تم' }
    Move-Item -LiteralPath $jobPath -Destination (Join-Path (Join-Path $jobsDir $to) ($stamp + $name)) -Force -ErrorAction SilentlyContinue
  }
  $pdf = ''
  if ($r.ok) { $pdf = $r.pdf }
  if ($isTool) { Report (Tool-Summary $r) $chat $pdf } else { Report (Tender-Summary $r) $chat $pdf }
  return $r
}

function Watch-Jobs {
  if (-not $jobsDir) { return }
  Get-ChildItem -Path $jobsDir -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -in '.xlsx', '.json' -and $_.Name -notlike '~$*' -and $_.LastWriteTime -lt (Get-Date).AddSeconds(-10) } |
    ForEach-Object { Build-Tender $_.FullName '' | Out-Null }
}

# تنبيه المستمسكات والكفالات: مرة باليوم بعد الساعة 8 الصبح
$lastDocsDay = ''
function Daily-Docs {
  if (-not $dataDir -or -not $python) { return }
  $today = Get-Date -Format 'yyyy-MM-dd'
  if ($today -eq $script:lastDocsDay -or (Get-Date).Hour -lt 8) { return }
  $script:lastDocsDay = $today
  try {
    $r = Run-Factory @('docs', '--days', '30')
    $list = @($r.expiring)
    if ($list.Count) {
      $lines = $list | ForEach-Object {
        if ($_.days -lt 0) { "• $($_.name) ($($_.company)): منتهي من $(-$_.days) يوم" } else { "• $($_.name) ($($_.company)): باقي $($_.days) يوم ($($_.expiry))" }
      }
      Report ("⏰ مستمسكات تنتهي أو منتهية:`n" + ($lines -join "`n"))
    }
  } catch { Log "docs: $_" }
}

# ------------------------------------------------------------------- إيد Claude

function Allowed-Path($p) {
  if (-not $p) { throw 'المسار فارغ' }
  $full = [IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($p))
  foreach ($try in 1..2) {
    foreach ($a in $allow) {
      if (($full.TrimEnd('\') + '\').StartsWith($a, [StringComparison]::OrdinalIgnoreCase)) { return $full }
    }
    # يمكن الدرايف اشتغل بعد البرنامج: نضيفه ونعيد مرة وحدة
    if (-not (Add-DriveRoot)) { break }
  }
  throw "المسار خارج المجلدات المسموحة: $full"
}

function Backup-Existing($full) {
  if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { return $null }
  $root = ($allow | Where-Object { ($full + '\').StartsWith($_, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1)
  $bdir = Join-Path $root '_نسخ_قبل_التعديل'
  New-Item -ItemType Directory -Force -Path $bdir | Out-Null
  $dest = Join-Path $bdir ((Get-Date -Format 'yyyyMMdd-HHmmss-') + (Split-Path $full -Leaf))
  Copy-Item -LiteralPath $full -Destination $dest -Force
  return $dest
}

function Word-ToPdf($src, $dst) {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  try {
    $doc = $word.Documents.Open($src, $false, $true)
    $doc.ExportAsFixedFormat($dst, 17)
    $doc.Close($false)
  } finally { $word.Quit() }
}

function Excel-ToPdf($src, $dst) {
  $xl = New-Object -ComObject Excel.Application
  $xl.Visible = $false
  $xl.DisplayAlerts = $false
  try {
    $wb = $xl.Workbooks.Open($src, 0, $true)
    $wb.ExportAsFixedFormat(0, $dst)  # 0 = xlTypePDF
    $wb.Close($false)
  } finally { $xl.Quit() }
}

function PowerPoint-ToPdf($src, $dst) {
  $pp = New-Object -ComObject PowerPoint.Application
  try {
    $prs = $pp.Presentations.Open($src, $true, $false, $false)
    $prs.SaveAs($dst, 32)  # 32 = ppSaveAsPDF
    $prs.Close()
  } finally { $pp.Quit() }
}

# يحوّل أي ملف Office لـ PDF بالبرنامج الحقيقي، حتى الترويسة والختم يطلعون مثل ما هم
function Office-ToPdf($src, $dst) {
  switch ([IO.Path]::GetExtension($src).ToLower()) {
    { @('.doc', '.docx', '.rtf') -contains $_ } { Word-ToPdf $src $dst; return 'Word' }
    { @('.xls', '.xlsx', '.xlsm', '.csv') -contains $_ } { Excel-ToPdf $src $dst; return 'Excel' }
    { @('.ppt', '.pptx') -contains $_ } { PowerPoint-ToPdf $src $dst; return 'PowerPoint' }
    default { throw 'التحويل لملفات Word وExcel وPowerPoint بس' }
  }
}

function Pc-Op($c) {
  $a = $c.args
  if ($c.argsRef) { $a = Invoke-RestMethod -Uri "$base/pc/args?id=$($c.id)" -Headers $headers -TimeoutSec 120 }
  switch ($c.op) {
    'roots' { return @{ roots = $allow; data = $dataDir; print = $printDir; python = [bool]$python } }
    'ls' {
      $p = Allowed-Path $a.path
      $items = Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Select-Object -First 500 | ForEach-Object {
        @{ name = $_.Name; dir = $_.PSIsContainer; size = $(if ($_.PSIsContainer) { 0 } else { $_.Length }); modified = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm') }
      }
      return @{ path = $p; items = @($items) }
    }
    'find' {
      $p = Allowed-Path $a.path
      $pat = $a.pattern
      if (-not $pat) { $pat = '*' }
      $hits = Get-ChildItem -LiteralPath $p -Recurse -Force -Filter $pat -ErrorAction SilentlyContinue | Select-Object -First 200 |
        ForEach-Object { @{ path = $_.FullName; dir = $_.PSIsContainer; size = $(if ($_.PSIsContainer) { 0 } else { $_.Length }) } }
      return @{ hits = @($hits) }
    }
    'get' {
      $p = Allowed-Path $a.path
      $f = Get-Item -LiteralPath $p -ErrorAction Stop
      if ($f.Length -gt 15MB) { throw 'الملف أكبر من 15 ميغا' }
      return @{ path = $p; name = $f.Name; b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($p)) }
    }
    'put' {
      $p = Allowed-Path $a.path
      New-Item -ItemType Directory -Force -Path (Split-Path $p -Parent) | Out-Null
      $old = Backup-Existing $p
      if ($a.local) { Copy-Item -LiteralPath $a.local -Destination $p -Force }
      else { [IO.File]::WriteAllBytes($p, [Convert]::FromBase64String($a.b64)) }
      return @{ path = $p; backup = $old }
    }
    'mkdir' { $p = Allowed-Path $a.path; New-Item -ItemType Directory -Force -Path $p | Out-Null; return @{ path = $p } }
    'copy' {
      $src = Allowed-Path $a.from
      $dst = Allowed-Path $a.to
      $old = Backup-Existing $dst
      Copy-Item -LiteralPath $src -Destination $dst -Force -Recurse
      return @{ path = $dst; backup = $old }
    }
    'pdf' {
      $src = Allowed-Path $a.path
      $dst = $a.out
      if (-not $dst) { $dst = [IO.Path]::ChangeExtension($src, '.pdf') }
      $dst = Allowed-Path $dst
      $old = Backup-Existing $dst
      $app = Office-ToPdf $src $dst
      return @{ path = $dst; backup = $old; app = $app }
    }
    'print' { $p = Allowed-Path $a.path; $ps = Print-File $p; return @{ printed = $p; print_state = $ps.state; print_detail = $ps.detail } }
    'tender' {
      if ($a.b64) {
        $job = Join-Path $env:TEMP ('aqsa-job-' + $c.id + '.xlsx')
        if ("$($a.name)" -like '*.json') { $job = [IO.Path]::ChangeExtension($job, '.json') }
        [IO.File]::WriteAllBytes($job, [Convert]::FromBase64String($a.b64))
      } elseif ($a.local) { $job = $a.local } else { $job = Allowed-Path $a.path }
      $fargs = @('build', $job)
      if ($a.dry) { $fargs += '--dry' }
      $r = Run-Tool $job
      $isTool = -not $r.not_tool
      if (-not $isTool) { $r = Run-Factory $fargs }
      if (-not $a.quiet) {
        $pdf = ''
        if ($r.ok) { $pdf = $r.pdf }
        if ($isTool) { Report (Tool-Summary $r) "$($a.chat)" $pdf } else { Report (Tender-Summary $r) "$($a.chat)" $pdf }
      }
      return $r
    }
    'check' { return Run-Factory @('check', (Allowed-Path $a.path)) }
    'docs'  { return Run-Factory @('docs', '--days', "$($a.days)") }
    # ------------------------------------------------ 🟢 مكتبة: معلومات
    'status'   { return (Laptop-Status) }
    'printers' { return @{ printers = @(Printer-List) } }
    'log' {
      $n = [int]$a.lines
      if ($n -le 0 -or $n -gt 500) { $n = 80 }
      return @{ lines = @(Get-Content -LiteralPath $logFile -Tail $n -Encoding UTF8 -ErrorAction SilentlyContinue) }
    }
    'zip' {
      $src = Allowed-Path $a.path
      $dst = $a.out
      if (-not $dst) { $dst = $src.TrimEnd('\') + '.zip' }
      $dst = Allowed-Path $dst
      if ([IO.Path]::GetExtension($dst).ToLower() -ne '.zip') { throw 'الناتج لازم .zip' }
      $old = Backup-Existing $dst
      Compress-Archive -LiteralPath $src -DestinationPath $dst -CompressionLevel Optimal -Force  # القديم انحفظ فوك
      return @{ path = $dst; size = (Get-Item -LiteralPath $dst).Length; backup = $old }
    }
    # ------------------------------------- 🟡 مكتبة: توصل هنا بس بعد موافقة صاحب البوت
    'install' {
      $name = "$($a.name)".ToLower()
      if (-not $installable.ContainsKey($name)) { throw ('مو بالقائمة المسموحة. المسموح: ' + (($installable.Keys | Sort-Object) -join ', ')) }
      if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'winget مو موجود على اللابتوب' }
      $out = & winget install -e --id $installable[$name] --silent --accept-package-agreements --accept-source-agreements 2>&1 | Out-String
      $tail = ($out.Trim() -split "`n" | Select-Object -Last 3) -join "`n"
      Report ("📦 تنصيب $name`n" + $tail)
      return @{ name = $name; output = $out.Substring([Math]::Max(0, $out.Length - 3000)) }
    }
    'default_printer' {
      $p = Get-CimInstance Win32_Printer | Where-Object { $_.Name -eq "$($a.name)" } | Select-Object -First 1
      if (-not $p) { throw ('ماكو طابعة بهذا الاسم. الموجود: ' + ((Printer-List | ForEach-Object { $_.name }) -join ' | ')) }
      Invoke-CimMethod -InputObject $p -MethodName SetDefaultPrinter | Out-Null
      Report "🖨️ صارت الطابعة الافتراضية: $($p.Name)"
      return @{ default = $p.Name }
    }
    'clear_queue' {
      $n = 0
      Get-Printer -ErrorAction SilentlyContinue | ForEach-Object {
        Get-PrintJob -PrinterObject $_ -ErrorAction SilentlyContinue | ForEach-Object { Remove-PrintJob -InputObject $_ -ErrorAction SilentlyContinue; $n++ }
      }
      Report "🧹 انلغت $n ورقة عالقة بطابور الطباعة"
      return @{ removed = $n }
    }
    'close_word' {
      $procs = @(Get-Process -Name WINWORD -ErrorAction SilentlyContinue)
      $procs | Stop-Process -Force -ErrorAction SilentlyContinue
      Report "📝 انسد Word ($($procs.Count))"
      return @{ closed = $procs.Count }
    }
    'screenshot' {
      Add-Type -AssemblyName System.Windows.Forms, System.Drawing
      $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
      # نصغّرها حتى تكون خفيفة
      $w = [Math]::Min(1280, $b.Width)
      $h = [int]($b.Height * $w / $b.Width)
      $small = New-Object System.Drawing.Bitmap $bmp, $w, $h
      $ms = New-Object IO.MemoryStream
      $small.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $g.Dispose(); $bmp.Dispose(); $small.Dispose()
      Report '📸 انأخذت صورة للشاشة لـ Claude'
      return @{ name = 'screen.png'; b64 = [Convert]::ToBase64String($ms.ToArray()) }
    }
    'wake_time' {
      $t = "$($a.time)"
      if ($t -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { throw 'الوقت لازم HH:mm مثل 07:45' }
      $wa = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c exit'
      $wt = New-ScheduledTaskTrigger -Daily -At $t
      $ws = New-ScheduledTaskSettingsSet -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
      Register-ScheduledTask -TaskName 'AqsaOfficeWake' -Action $wa -Trigger $wt -Settings $ws -Force | Out-Null
      Report "⏰ صار وقت التصحية اليومي $t"
      return @{ wake = $t }
    }
    'office' {
      if (-not $python) { throw 'Python ناقص (المصنع مو منصّب)' }
      $req = @{}
      foreach ($k in $a.PSObject.Properties.Name) { $req[$k] = $a.$k }
      # كل حقل مسار يتأكد إنه داخل المجلدات المسموحة قبل ما يوصل لـ office.py
      foreach ($k in @('path', 'out', 'out_dir')) {
        if ($req[$k]) { $req[$k] = Allowed-Path $req[$k] }
      }
      if ($req['paths']) {
        $req['paths'] = @(foreach ($p in @($req['paths'])) { Allowed-Path $p })
      }
      # أوامر الكتابة تحفظ النسخة القديمة أول (الناتج الجديد أو الملف اللي يتعدّل)
      $writes = @('xlsx_set', 'xlsx_append', 'xlsx_add_sheet', 'docx_replace', 'docx_append',
        'pptx_replace', 'pptx_add')
      if ($writes -contains "$($a.op)") { Backup-Existing $req['path'] | Out-Null }
      if ($req['out']) { Backup-Existing $req['out'] | Out-Null }
      $reqFile = Join-Path $env:TEMP ('aqsa-office-' + $c.id + '.json')
      [IO.File]::WriteAllText($reqFile, ($req | ConvertTo-Json -Depth 8 -Compress), $utf8)
      $env:PYTHONIOENCODING = 'utf-8'
      $out = & $python (Join-Path $dir 'factory\office.py') $reqFile 2>&1 | ForEach-Object { "$_" }
      Remove-Item -LiteralPath $reqFile -Force -ErrorAction SilentlyContinue
      $last = ($out | Where-Object { $_ -like '{*' } | Select-Object -Last 1)
      if (-not $last) { throw ('office ما رجّع نتيجة: ' + (($out | Select-Object -Last 5) -join ' | ')) }
      $r = $last | ConvertFrom-Json
      if (-not $r.ok) { throw "office: $($r.error)" }
      return $r
    }
    # ------------------------------------- 🟡 فتح رابط بالمتصفح (بموافقة صاحب البوت)
    'open_url' {
      $u = "$($a.url)"
      if ($u -notmatch '^https?://') { throw 'الرابط لازم يبدي بـ http:// أو https://' }
      Start-Process $u | Out-Null
      Report "🌐 انفتح الرابط باللابتوب: $u"
      return @{ opened = $u }
    }
    'update' { return (Apply-Update $a) }
    default { throw "أمر غير معروف: $($c.op)" }
  }
}

# ------------------------------------------------------------ التحديث عن بعد

# الملفات اللي يبدّلها التحديث بس: agent.ps1 وVERSION وfactory\*.py وfactory\data\*.json (launcher.ps1 والإعدادات ما تتغير)
function Copy-Program($from, $to) {
  New-Item -ItemType Directory -Force -Path $to | Out-Null
  foreach ($f in @('agent.ps1', 'VERSION')) {
    $src = Join-Path $from $f
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $to $f) -Force }
  }
  $fsrc = Join-Path $from 'factory'
  if (Test-Path -LiteralPath $fsrc) {
    $fdst = Join-Path $to 'factory'
    New-Item -ItemType Directory -Force -Path $fdst | Out-Null
    Get-ChildItem -LiteralPath $fsrc -Filter '*.py' -File | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $fdst $_.Name) -Force }
    # بيانات كود المناقصات (ثوابت الشركة والأسعار المرجعية)
    $dsrc = Join-Path $fsrc 'data'
    if (Test-Path -LiteralPath $dsrc) {
      $ddst = Join-Path $fdst 'data'
      New-Item -ItemType Directory -Force -Path $ddst | Out-Null
      Get-ChildItem -LiteralPath $dsrc -Filter '*.json' -File | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $ddst $_.Name) -Force }
    }
  }
}

function Hex($bytes) { return -join ($bytes | ForEach-Object { $_.ToString('x2') }) }

# a = {version, file, sha256, sig, notes}. يوصل هنا بس بعد موافقة صاحب البوت بتلغرام.
function Apply-Update($a) {
  if (-not $cfg.updateKey) { throw 'رمز التحديث مو مضبوط باللابتوب (أعد التنصيب واكتب رمز التحديث)' }
  $ver = "$($a.version)".Trim()
  if ($ver -notmatch '^\d+(\.\d+){1,3}$') { throw "رقم النسخة غلط: $ver" }
  if ($version -match '^\d+(\.\d+){1,3}$' -and [version]$ver -le [version]$version) { throw "النسخة $ver مو أحدث من الحالية $version" }
  $zip = Allowed-Path $a.file
  if ([IO.Path]::GetExtension($zip).ToLower() -ne '.zip') { throw 'التحديث لازم ملف .zip' }
  $sha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLower()
  if ($sha -ne "$($a.sha256)".ToLower()) { throw 'بصمة الملف ما تطابق (الملف تغيّر بالطريق)' }
  # التوقيع: HMAC-SHA256 برمز التحديث. بدونه ماكو أحد يكدر ينصّب شي حتى لو وصل للدرايف أو للوسيط
  $hm = [Security.Cryptography.HMACSHA256]::new($utf8.GetBytes([string]$cfg.updateKey))
  $expect = Hex ($hm.ComputeHash($utf8.GetBytes("aqsa-office|$ver|$sha")))
  if ($expect -ne "$($a.sig)".ToLower()) { throw 'التوقيع غلط: التحديث انرفض' }

  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $stage = Join-Path $dir "_staging\$ver-$stamp"
  Expand-Archive -LiteralPath $zip -DestinationPath $stage -Force
  $newAgent = Join-Path $stage 'agent.ps1'
  if (-not (Test-Path -LiteralPath $newAgent)) { throw 'الحزمة ناقصها agent.ps1' }
  $sv = Join-Path $stage 'VERSION'
  if (-not (Test-Path -LiteralPath $sv) -or (Get-Content -LiteralPath $sv -Raw -Encoding UTF8).Trim() -ne $ver) { throw 'VERSION بالحزمة ما يطابق رقم النسخة' }
  # نفحص الكود قبل ما نبدّل: أي خطأ كتابة يوكّف التحديث والنسخة الحالية تبقى
  $tokens = $null; $errs = $null
  [Management.Automation.Language.Parser]::ParseFile($newAgent, [ref]$tokens, [ref]$errs) | Out-Null
  if ($errs -and $errs.Count) { throw ('agent.ps1 الجديد بيه خطأ: ' + $errs[0].Message) }
  if ($python) {
    $env:PYTHONIOENCODING = 'utf-8'
    foreach ($f in @(Get-ChildItem -LiteralPath (Join-Path $stage 'factory') -Filter '*.py' -File -ErrorAction SilentlyContinue)) {
      $out = & $python -c "import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8').read())" $f.FullName 2>&1
      if ($LASTEXITCODE -ne 0) { throw ("المصنع $($f.Name) بيه خطأ: " + (($out | Select-Object -Last 1) -join '')) }
    }
  }

  # النسخة الحالية تنحفظ، والـ launcher يرجّعها إذا الجديدة ما اشتغلت
  $backup = Join-Path $dir "versions\$version-$stamp"
  $n = 1
  while (Test-Path -LiteralPath $backup) { $backup = Join-Path $dir "versions\$version-$stamp-$n"; $n++ }
  Copy-Program $dir $backup
  Copy-Program $stage $dir
  @{ from = $version; to = $ver; backup = $backup; tries = 0; at = (Get-Date).ToString('yyyy-MM-dd HH:mm'); notes = "$($a.notes)" } |
    ConvertTo-Json | Set-Content -LiteralPath $pendFile -Encoding UTF8
  Log "update $version -> $ver applied, restarting"
  $script:restartNow = $true
  return @{ from = $version; to = $ver; backup = $backup; restarting = $true }
}

# بعد ما البرنامج يتصل بالوسيط: إذا جاي من تحديث نأكده، وإذا الـ launcher رجّع نسخة قديمة نبلّغ
function Confirm-Update {
  if (Test-Path -LiteralPath $pendFile) {
    $p = Get-Content -LiteralPath $pendFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if ("$($p.to)" -eq $version) {
      Move-Item -LiteralPath $pendFile -Destination (Join-Path $dir 'update-last.json') -Force
      $t = "✅ تحدّث برنامج المكتب من $($p.from) إلى $version"
      if ($p.notes) { $t += "`n$($p.notes)" }
      Report $t
    }
  }
  if (Test-Path -LiteralPath $rollFile) {
    $p = Get-Content -LiteralPath $rollFile -Raw -Encoding UTF8 | ConvertFrom-Json
    Move-Item -LiteralPath $rollFile -Destination (Join-Path $dir 'update-last.json') -Force
    Report "⚠️ التحديث $($p.to) ما اشتغل، فرجعت النسخة $version وحدها"
  }
}

function Printer-List {
  $def = (Get-CimInstance Win32_Printer -Filter 'Default=True' -ErrorAction SilentlyContinue | Select-Object -First 1).Name
  Get-Printer -ErrorAction SilentlyContinue | ForEach-Object {
    $jobs = @(Get-PrintJob -PrinterObject $_ -ErrorAction SilentlyContinue).Count
    @{ name = $_.Name; default = ($_.Name -eq $def); status = "$($_.PrinterStatus)"; jobs = $jobs }
  }
}

function Laptop-Status {
  $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
  $disks = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null } | ForEach-Object {
    @{ drive = $_.Name; freeGB = [Math]::Round($_.Free / 1GB, 1) }
  }
  $bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
  $def = (Get-CimInstance Win32_Printer -Filter 'Default=True' -ErrorAction SilentlyContinue | Select-Object -First 1).Name
  $cs = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue
  $wordOk = [bool](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Winword.exe' -ErrorAction SilentlyContinue)
  $waiting = 0
  if ($jobsDir) { $waiting = @(Get-ChildItem -Path $jobsDir -File -ErrorAction SilentlyContinue).Count }
  return @{
    computer = $env:COMPUTERNAME; model = "$($cs.Manufacturer) $($cs.Model)".Trim()
    printerNote = (Printer-Note).Trim()
    hourlyWake = [bool](Get-ScheduledTask -TaskName 'AqsaOfficeWakeHourly' -ErrorAction SilentlyContinue)
    hibernateOnLowBattery = [bool]$script:hibOnCrit
    user = $env:USERNAME; version = $version
    windows = "$($os.Caption)"; upSince = $(if ($os) { $os.LastBootUpTime.ToString('yyyy-MM-dd HH:mm') } else { '' })
    agentSince = $started.ToString('yyyy-MM-dd HH:mm')
    disks = @($disks)
    battery = $(if ($bat) { "$($bat.EstimatedChargeRemaining)%" } else { 'ماكو (كهرباء)' })
    charger = $(if ("$([System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus)" -eq 'Online') { 'مركّب' } else { 'مفصول' })
    defaultPrinter = $def; word = $wordOk; python = [bool]$python
    googleDrive = [bool](Get-Process -Name GoogleDriveFS -ErrorAction SilentlyContinue)
    printFolderWaiting = @(Get-ChildItem -Path $printDir -File -ErrorAction SilentlyContinue).Count
    tenderJobsWaiting = $waiting
  }
}

function Status-Text {
  $s = Laptop-Status
  $d = ($s.disks | ForEach-Object { "$($_.drive): $($_.freeGB) GB" }) -join '، '
  $t = "💻 حالة اللابتوب ($($s.computer)) — برنامج المكتب $($s.version)`n• شغّال من: $($s.upSince)`n• البطارية: $($s.battery) (الشاحن $($s.charger))`n• المساحة الفارغة: $d"
  $t += "`n• الطابعة الافتراضية: $($s.defaultPrinter)"
  if ($s.printerNote) { $t += "`n  " + $s.printerNote.TrimStart([char]0x23F3).Trim() }
  $t += "`n• الجهاز: $($s.model)"
  $t += "`n• يصحى كل ساعة: " + $(if ($s.hourlyWake) { '✓' } else { '✗' }) + '  • سبات بدل الإطفاء لمن تخلص البطارية: ' + $(if ($s.hibernateOnLowBattery) { '✓' } else { '✗' })
  $t += "`n• Word: " + $(if ($s.word) { '✓' } else { '✗' }) + '  • Python (المصنع): ' + $(if ($s.python) { '✓' } else { '✗' }) + '  • Google Drive: ' + $(if ($s.googleDrive) { '✓ شغّال' } else { '✗ مطفي' })
  if ($s.printFolderWaiting) { $t += "`n• ملفات تنتظر الطباعة: $($s.printFolderWaiting)" }
  return $t
}

function Run-Pc($c) {
  Log "pc $($c.op) $($c.id)"
  try {
    $data = Pc-Op $c
    Post-Json '/pc/result' @{ id = $c.id; ok = $true; data = $data } | Out-Null
  } catch {
    Log "pc failed $($c.op): $_"
    try { Post-Json '/pc/result' @{ id = $c.id; ok = $false; error = "$_" } | Out-Null } catch { Log "pc result failed: $_" }
  }
}

# ------------------------------------------------------------------------ الأوامر

function Run-Command($c) {
  Log "cmd $($c.cmd) $($c.text) $($c.name)"
  $to = $c.chat
  switch ($c.cmd) {
    'pc'        { Run-Pc $c }
    'printfile' { Print-BotFile $c }
    'inboxfile' { Save-ReviewInboxFile $c }
    'printpath' {
      $p = Allowed-Path $c.path
      $ps = Print-File $p
      Report ('🖨️ انرسل للطابعة: ' + (Split-Path $p -Leaf) + ' (تأكد من خروج الورق)' + (Print-Say $ps) + (Printer-Note)) $to
      return @{ print_state = $ps.state; print_detail = $ps.detail }
    }
    'tender' {
      $tmp = Fetch-File $c
      $job = $tmp
      if ($jobsDir) {
        $job = Join-Path $jobsDir ('بوت-' + (Get-Date -Format 'yyyyMMdd-HHmmss-') + (Safe-Name $c.name 'طلب.xlsx'))
        Move-Item -LiteralPath $tmp -Destination $job -Force
      }
      Build-Tender $job $to | Out-Null
    }
    'docs' {
      $r = Run-Factory @('docs', '--days', '45')
      $list = @($r.expiring)
      if (-not $list.Count) { Report '✅ ماكو مستمسك ينتهي خلال 45 يوم (حسب مستمسكات.xlsx)' $to }
      else { Report ("⏰ تنتهي قريباً:`n" + (($list | ForEach-Object { "• $($_.name) ($($_.company)): $($_.expiry) — باقي $($_.days) يوم" }) -join "`n")) $to }
    }
    'status'   { Report (Status-Text) $to }
    'print'    { $ps = Print-TestPage; Report ('🖨️ انرسلت صفحة التجربة للطابعة (تأكد من خروج الورقة)' + (Print-Say $ps) + (Printer-Note)) $to; return @{ print_state = $ps.state; print_detail = $ps.detail } }
    'shutdown' { Report '⏻ اللابتوب ينطفي بعد دقيقة' $to; shutdown.exe /s /t 60 /c 'أمر من مكتب أقصى الفرات' }
    'restart'  { Report '🔄 اللابتوب يعيد التشغيل بعد دقيقة' $to; shutdown.exe /r /t 60 /c 'أمر من مكتب أقصى الفرات' }
    'lock'     { rundll32.exe user32.dll,LockWorkStation; Report '🔒 انقفلت الشاشة' $to }
    'sleep'    {
      Report '🌙 اللابتوب نام. يگعد وحده بالوقت المضبوط أو تضغط زر التشغيل' $to
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false) | Out-Null
    }
    'text'     { Show-Message $c.text; Report ('📩 ظهرت الرسالة على الشاشة: ' + $c.text) $to }
    'voice' {
      $tmp = Fetch-File $c
      try { Play-Sound $tmp; Report '🔊 انشغل الصوت باللابتوب' $to }
      catch { Report "⚠️ ما انشغل الصوت — $_" $to }
      if ($soundDir) {
        Move-Item -LiteralPath $tmp -Destination (Join-Path (Join-Path $soundDir 'انشغل') ((Get-Date -Format 'yyyyMMdd-HHmm-') + (Safe-Name $c.name 'صوت.wav'))) -Force -ErrorAction SilentlyContinue
      } else { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
    'volup'   { Set-Volume 'up';   Report '🔊 علّيت الصوت' $to }
    'voldown' { Set-Volume 'down'; Report '🔉 نزّلت الصوت' $to }
    'volmute' { Set-Volume 'mute'; Report '🔇 كتمت/شغّلت الصوت' $to }
    default    { Log "unknown $($c.cmd)" }
  }
}

# مجلد «للصوت» بمجلد المصنع: أي ملف wav ينحط بيه يشتغل بسماعات اللابتوب مرة وحدة، وبعدها ينتقل لـ «انشغل».
# (Claude يحطه بـ pc put؛ مثل ترحيب المدير)
$soundDir = $null
if ($dataDir) {
  $soundDir = Join-Path $dataDir 'للصوت'
  New-Item -ItemType Directory -Force -Path $soundDir, (Join-Path $soundDir 'انشغل') | Out-Null
}
# يشغّل ملف WAV بسماعات اللابتوب (باتجاه واحد). SoundPlayer يشغّل WAV فقط.
function Play-Sound($path) {
  $player = New-Object System.Media.SoundPlayer $path
  $player.PlaySync()
  $player.Dispose()
}

function Watch-SoundFolder {
  if (-not $soundDir) { return }
  Get-ChildItem -Path $soundDir -File -Filter '*.wav' -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddSeconds(-3) } |
    ForEach-Object {
      $f = $_
      try { Play-Sound $f.FullName; Report "🔊 انشغل الصوت: $($f.BaseName)" }
      catch { Log "sound failed $($f.Name): $_"; Report "⚠️ ما انشغل الصوت: $($f.BaseName) — $_" }
      Move-Item -LiteralPath $f.FullName -Destination (Join-Path (Join-Path $soundDir 'انشغل') ((Get-Date -Format 'yyyyMMdd-HHmm-') + $f.Name)) -Force -ErrorAction SilentlyContinue
    }
}

# صوت اللابتوب: مفاتيح الوسائط (رفع 0xAF، خفض 0xAE، كتم/تشغيل 0xAD). كل ضغطة ≈ درجتين.
Add-Type -Name AqsaVol -Namespace Aqsa -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, System.IntPtr dwExtraInfo);' -ErrorAction SilentlyContinue
function Set-Volume($dir) {
  $vk = switch ($dir) { 'up' { 0xAF } 'down' { 0xAE } default { 0xAD } }
  $times = if ($dir -eq 'mute') { 1 } else { 5 }
  for ($i = 0; $i -lt $times; $i++) {
    [Aqsa.AqsaVol]::keybd_event([byte]$vk, 0, 0, [IntPtr]::Zero)
    [Aqsa.AqsaVol]::keybd_event([byte]$vk, 0, 2, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 40
  }
}

function Watch-PrintFolder {
  $skip = '\.(tmp|crdownload|partial|part|lnk|ini)$'
  Get-ChildItem -Path $printDir -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notmatch $skip -and $_.Name -notlike '~$*' -and $_.LastWriteTime -lt (Get-Date).AddSeconds(-5) } |
    ForEach-Object {
      $file = $_
      $name = $file.Name
      try {
        $ps = Print-File $file.FullName
        # ما نحذف شي: الملف المطبوع ينتقل لمجلد «انطبع»
        Move-Item -LiteralPath $file.FullName -Destination (Join-Path $doneDir ((Get-Date -Format 'yyyyMMdd-HHmm-') + $name)) -Force
        Report ("🖨️ انرسل للطابعة: $name (تأكد من خروج الورق)" + (Print-Say $ps) + (Printer-Note))
      } catch {
        Log "print failed $name : $_"
        # ينتقل لمجلد «ما انطبع» حتى ما يعيد المحاولة كل 5 ثواني
        Move-Item -LiteralPath $file.FullName -Destination (Join-Path $failDir $name) -Force -ErrorAction SilentlyContinue
        Report "⚠️ ما انطبع: $name (انحط بمجلد «ما انطبع»)"
      }
    }
}

# ------------------------------------------------------------------- الطاقة
# حتى يبقى «عن بعد» يشتغل: ما ينام وهو على الشاحن، وينبّه إذا انفصل الشاحن أو البطارية نزلت أو صحى من نوم.
# على البطارية ما نمنع النوم (حتى ما تخلص البطارية)، بس ننبّه.

Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace Aqsa -Name Power -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll")]
public static extern uint SetThreadExecutionState(uint esFlags);
'@
$ES_CONTINUOUS = [uint32]'0x80000000'
$ES_SYSTEM_REQUIRED = [uint32]'0x00000001'

# مرة وحدة بكل تشغيل: على الشاحن ما ينام ولا يسبت، وسد الغطاء ما يسوي شي
function Set-PowerPolicy {
  $cmds = @(
    @('/change', 'standby-timeout-ac', '0'),
    @('/change', 'hibernate-timeout-ac', '0'),
    @('/setacvalueindex', 'SCHEME_CURRENT', 'SUB_BUTTONS', 'LIDACTION', '0'),
    # مؤقتات الصحوة مسموحة (على الشاحن والبطارية) حتى مهمة «يصحى كل ساعة» تشتغل
    @('/setacvalueindex', 'SCHEME_CURRENT', 'SUB_SLEEP', 'RTCWAKE', '1'),
    @('/setdcvalueindex', 'SCHEME_CURRENT', 'SUB_SLEEP', 'RTCWAKE', '1'),
    @('/setactive', 'SCHEME_CURRENT')
  )
  $failed = @()
  foreach ($a in $cmds) {
    & powercfg.exe @a 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { $failed += ($a -join ' ') }
  }
  # البطارية لمن تخلص: سبات (Hibernate) بدل الإطفاء، حتى مهمة الصحوة ترجّعه لمن ترجع الكهرباء
  $hib = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Power' -Name HibernateEnabled -ErrorAction SilentlyContinue).HibernateEnabled
  if ($hib -eq 1) {
    & powercfg.exe /setdcvalueindex SCHEME_CURRENT SUB_BATTERY BATACTIONCRIT 2 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) { $script:hibOnCrit = $true } else { $failed += 'BATACTIONCRIT' }
    & powercfg.exe /setactive SCHEME_CURRENT 2>&1 | Out-Null
  }
  # يصحى كل ساعة من النوم أو السبات: إذا الكهرباء رجعت يبقى شغّال ويتصل، وإذا بعده على البطارية يرجع ينام
  try {
    $wa = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c exit'
    $wt = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Hours 1)
    $ws = New-ScheduledTaskSettingsSet -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName 'AqsaOfficeWakeHourly' -Action $wa -Trigger $wt -Settings $ws -Force | Out-Null
  } catch { $failed += "hourly wake: $_" }
  $flag2 = Join-Path $dir 'power-set-1.5.json'
  if (-not (Test-Path -LiteralPath $flag2)) {
    $msg = '⚙️ ضبطت الصحوة: اللابتوب يصحى وحده كل ساعة من النوم'
    if ($script:hibOnCrit) { $msg += '، ولمن تخلص البطارية يدخل سبات بدل ما ينطفي، فيرجع وحده بعد ما ترجع الكهرباء' }
    else { $msg += '. (السبات مقفول بالويندوز، فلمن تخلص البطارية ينطفي وما يرجع وحده إلا من إعداد الـ BIOS)' }
    @{ at = (Get-Date).ToString('yyyy-MM-dd HH:mm'); hibernate = [bool]$script:hibOnCrit } | ConvertTo-Json | Set-Content -LiteralPath $flag2 -Encoding UTF8
    Report $msg
  }
  $flag = Join-Path $dir 'power-set.json'
  if (-not $failed.Count -and -not (Test-Path -LiteralPath $flag)) {
    @{ at = (Get-Date).ToString('yyyy-MM-dd HH:mm') } | ConvertTo-Json | Set-Content -LiteralPath $flag -Encoding UTF8
    Report '⚙️ ضبطت الطاقة: اللابتوب ما ينام ولا ينطفي وحده وهو على الشاحن، وسد الغطاء ما يطفيه. على البطارية يبقى عادي.'
  }
  if ($failed.Count) { Log ('powercfg failed: ' + ($failed -join ' | ')) }
}

$hibOnCrit = $false
$power = @{ line = ''; low = $false; critical = $false; lastLoop = Get-Date }
# رسائل الطاقة تنتظر لحد ما يرجع الإنترنت (بعد الصحوة ياخذ ثواني)
$outbox = New-Object System.Collections.ArrayList
function Report-Later($text) { [void]$outbox.Add($text) }
function Flush-Outbox {
  while ($outbox.Count) {
    try { Post-Json '/office/done' @{ text = $outbox[0]; chat = ''; print = '' } | Out-Null; $outbox.RemoveAt(0) }
    catch { return }
  }
}
function Watch-Power {
  $now = Get-Date
  $gap = ($now - $power.lastLoop).TotalSeconds
  # الحلقة تدور كل 5 ثواني؛ فجوة أكثر من دقيقتين = كان نايم
  $online = "$([System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus)" -eq 'Online'
  # على البطارية الصحوة الساعية ترجع تنام وحدها، فما نبلّغ عنها
  if ($gap -gt 120 -and $online) {
    Report-Later ('☀️ اللابتوب صحى. كان نايم من {0:HH:mm} لحد {1:HH:mm} ({2} دقيقة)' -f $power.lastLoop, $now, [int]($gap / 60))
  }
  $power.lastLoop = $now
  $st = [System.Windows.Forms.SystemInformation]::PowerStatus
  $line = "$($st.PowerLineStatus)"
  $pct = [int]($st.BatteryLifePercent * 100)
  $hasBattery = "$($st.BatteryChargeStatus)" -notmatch 'NoSystemBattery'
  if ($line -eq 'Online') {
    [Aqsa.Power]::SetThreadExecutionState($ES_CONTINUOUS -bor $ES_SYSTEM_REQUIRED) | Out-Null
  } else {
    [Aqsa.Power]::SetThreadExecutionState($ES_CONTINUOUS) | Out-Null
  }
  if ($power.line -and $line -ne $power.line -and $hasBattery) {
    if ($line -eq 'Offline') { Report-Later "🔌 انفصل الشاحن! اللابتوب على البطارية ($pct%). على البطارية ممكن ينام وتنقطع الأوامر." }
    elseif ($line -eq 'Online') { Report-Later "🔌 رجع الشاحن ($pct%)." }
  }
  $power.line = $line
  if ($line -eq 'Offline' -and $hasBattery) {
    if ($pct -le 10 -and -not $power.critical) { $power.critical = $true; Report-Later "🪫 البطارية $pct% بس! ركّب الشاحن هسه وإلا ينطفي." }
    elseif ($pct -le 20 -and -not $power.low) { $power.low = $true; Report-Later "🔋 البطارية $pct% وما مشحون. ركّب الشاحن." }
  } else {
    $power.low = $false; $power.critical = $false
  }
}

#region AQSA LIVE adapter
# محوّل AQSA LIVE: يسحب مهام الوسيط الجديدة (D1) بطلبات موقّعة بمفتاح جهاز مستقل، وينفّذ بس عمليات ثابتة
# من مكتبة البرنامج نفسها. ماكو أوامر حرة ولا كود من النموذج. مطفي إلا إذا انضبط live-device.json وlive-device.xml.
# كل مهمة إلها إيصال دائم بـ live-receipts\ قبل التنفيذ وبعده: إذا انقطع النت بعد التنفيذ، النتيجة تنرسل بعدين،
# والعملية اللي إلها أثر (مسودة) ما تتعاد أبداً حتى لو الوسيط رجّعها.
# الفحص: tests/aqsa-adapter-ps.check.mjs يشغّل هذا القسم نفسه (بين #region و#endregion).
$LiveReadOnly = @('mock_noop', 'device_status', 'printer_list')
$LiveSideEffect = @('draft_tender_request', 'laptop_command')
$LiveNeedsStart = @('draft_tender_request')   # مسودة الحزمة تتأكد من قرار المدير قبل ما تبدي
# أوامر المكتبة (laptop_command): نفس دوال البرنامج اللي چان ينفّذها الطابور القديم، بأسماء ثابتة بس.
# الوسيط يتأكد من القيم، وهنا كل مسار يمر على Allowed-Path. ماكو أمر حر.
$LivePcOps = @('roots', 'ls', 'find', 'get', 'put', 'mkdir', 'copy', 'pdf', 'print', 'tender', 'check', 'docs', 'status', 'printers', 'log', 'zip', 'office',
  'install', 'default_printer', 'clear_queue', 'close_word', 'screenshot', 'wake_time', 'open_url', 'update')
$LiveButtons = @{ print_test = 'print'; shutdown = 'shutdown'; restart = 'restart'; sleep = 'sleep'; lock = 'lock'; text = 'text'
  printfile = 'printfile'; inboxfile = 'inboxfile'; printpath = 'printpath'; voice = 'voice'; volup = 'volup'; voldown = 'voldown'; volmute = 'volmute'
  report_status = 'status'; report_docs = 'docs' }
$LiveFileOps = @('put', 'tender', 'printfile', 'inboxfile', 'voice')
$LiveResultMax = 60000
$LiveDraftKeys = @('tender_id', 'company_id', 'company_key', 'decision_id', 'binding_hash', 'title', 'number', 'entity', 'closing')

function Live-Hex([byte[]]$b) { return -join ($b | ForEach-Object { $_.ToString('x2') }) }

function Live-ToHash($o) {
  $h = @{}
  if ($null -eq $o) { return $h }
  foreach ($p in $o.PSObject.Properties) { $h[$p.Name] = $p.Value }
  return $h
}

# $live: @{ origin; deviceId; secret; receipts; handlers; http; allowLoopback }
function Live-New($origin, $deviceId, $secret, $receipts, $handlers, [switch]$AllowLoopback) {
  $o = "$origin".TrimEnd('/')
  $okOrigin = ($o -match '^https://[A-Za-z0-9.-]+(:443)?$') -or ($AllowLoopback -and $o -match '^http://127\.0\.0\.1:\d{2,5}$')
  if (-not $okOrigin) { throw 'LIVE_HTTPS_ORIGIN_REQUIRED' }
  if ("$deviceId" -notmatch '^[A-Za-z0-9_-]{1,64}$') { throw 'LIVE_BAD_DEVICE_ID' }
  if ("$secret".Length -lt 32) { throw 'LIVE_DEVICE_SECRET_TOO_SHORT' }
  New-Item -ItemType Directory -Force -Path $receipts, (Join-Path $receipts 'done') | Out-Null
  Add-Type -AssemblyName System.Net.Http
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
  $http = New-Object System.Net.Http.HttpClient
  $http.Timeout = [TimeSpan]::FromSeconds(20)
  $big = New-Object System.Net.Http.HttpClient   # ملفات (طباعة، طلب مناقصة، get): لحد 30 دقيقة
  $big.Timeout = [TimeSpan]::FromMinutes(30)
  return @{ origin = $o; deviceId = "$deviceId"; secret = "$secret"; receipts = $receipts; handlers = $handlers; http = $http; big = $big }
}

# طلب موقّع: HMAC-SHA256 على POST + المسار + بصمة الجسم + الوقت + nonce (الوسيط يرفض التكرار والوقت البعيد)
function Live-Request($live, [string]$action, $body) {
  if ($action -notmatch '^(heartbeat|claim|ack|start|result)$') { throw 'LIVE_BAD_ACTION' }
  $enc = New-Object System.Text.UTF8Encoding($false)
  $resp = Live-Send $live ('/api/aqsa/v1/agent/' + $action) $enc.GetBytes((ConvertTo-Json -InputObject $body -Compress -Depth 10)) 'application/json' $live.http
  $text = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  $obj = $null
  if ($text) { try { $obj = $text | ConvertFrom-Json } catch { $obj = $null } }
  return @{ status = [int]$resp.StatusCode; body = $obj }
}

function Live-Send($live, [string]$path, [byte[]]$bytes, [string]$type, $client) {
  if ($path -notmatch '^/api/aqsa/v1/agent/(heartbeat|claim|ack|start|result|blob|upload/job-[0-9a-f-]{36})$') { throw 'LIVE_BAD_ACTION' }
  $enc = New-Object System.Text.UTF8Encoding($false)
  $sha = [Security.Cryptography.SHA256]::Create()
  try { $bh = Live-Hex $sha.ComputeHash($bytes) } finally { $sha.Dispose() }
  $ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
  $nonce = [Guid]::NewGuid().ToString('N')
  $hm = [Security.Cryptography.HMACSHA256]::new($enc.GetBytes($live.secret))
  try { $sig = Live-Hex $hm.ComputeHash($enc.GetBytes("POST`n$path`n$bh`n$ts`n$nonce")) } finally { $hm.Dispose() }
  $req = New-Object System.Net.Http.HttpRequestMessage ([System.Net.Http.HttpMethod]::Post), ($live.origin + $path)
  $req.Headers.Add('X-Aqsa-Device-Id', $live.deviceId)
  $req.Headers.Add('X-Aqsa-Timestamp', $ts)
  $req.Headers.Add('X-Aqsa-Nonce', $nonce)
  $req.Headers.Add('X-Aqsa-Signature', $sig)
  $req.Content = New-Object System.Net.Http.ByteArrayContent (, $bytes)
  $req.Content.Headers.ContentType = New-Object System.Net.Http.Headers.MediaTypeHeaderValue $type
  return $client.SendAsync($req, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
}

# ملف المهمة (طباعة، صوت، طلب مناقصة، put) من الوسيط، بس وقت ما المهمة بإيدنا (بعد الـ ACK)
function Live-Download($live, $ctx, [string]$out) {
  $enc = New-Object System.Text.UTF8Encoding($false)
  $body = $enc.GetBytes((ConvertTo-Json -InputObject @{ job_id = $ctx.job_id; lease_token = $ctx.lease_token } -Compress))
  $resp = Live-Send $live '/api/aqsa/v1/agent/blob' $body 'application/json' $live.big
  if ([int]$resp.StatusCode -ne 200) { throw "الملف ما نزل من الوسيط ($([int]$resp.StatusCode))" }
  $in = $resp.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
  $fs = [IO.File]::Create($out)
  try { $in.CopyTo($fs) } finally { $fs.Dispose(); $in.Dispose() }
}

# ناتج كبير (ملف get، صورة الشاشة، قائمة طويلة) يصعد ملف لحاله، والنتيجة تحمل اسمه وحجمه بس
function Live-Upload($live, $ctx, [byte[]]$bytes) {
  $resp = Live-Send $live ('/api/aqsa/v1/agent/upload/' + $ctx.job_id) $bytes 'application/octet-stream' $live.big
  if ([int]$resp.StatusCode -ne 200) { throw "الملف ما صعد للوسيط ($([int]$resp.StatusCode))" }
}

function Live-ReceiptPath($live, $jobId, [switch]$Done) {
  $d = $live.receipts
  if ($Done) { $d = Join-Path $d 'done' }
  return Join-Path $d ($jobId + '.json')
}

# كتابة ذرية: ملف مؤقت بنفس المجلد ثم استبدال، حتى الانقطاع ما يخلي إيصال نص مكتوب
function Live-SaveReceipt($live, $r) {
  $r.at = (Get-Date).ToString('o')
  $path = Live-ReceiptPath $live $r.job_id
  $tmp = $path + '.tmp'
  [IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $r -Depth 8), (New-Object System.Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $path) { [IO.File]::Replace($tmp, $path, [NullString]::Value) } else { [IO.File]::Move($tmp, $path) }
  if ($r.state -eq 'reported' -or $r.state -eq 'rejected') {
    $done = Live-ReceiptPath $live $r.job_id -Done
    if (Test-Path -LiteralPath $done) { Remove-Item -LiteralPath $done -Force }
    [IO.File]::Move($path, $done)
  }
}

function Live-LoadReceipt($live, $jobId) {
  foreach ($p in @((Live-ReceiptPath $live $jobId), (Live-ReceiptPath $live $jobId -Done))) {
    if (Test-Path -LiteralPath $p) { return Live-ToHash (Get-Content -LiteralPath $p -Raw -Encoding UTF8 | ConvertFrom-Json) }
  }
  return $null
}

function Live-Report($live, $r) {
  $resp = Live-Request $live 'result' @{ job_id = $r.job_id; lease_token = $r.lease_token; state = $r.outcome; result = $r.result }
  if ($resp.status -eq 200) { $r.state = 'reported' }
  elseif ($resp.status -eq 400 -or $resp.status -eq 409) { $r.state = 'rejected'; $r.reject = $resp.status }
  else { return $false }   # شبكة أو خطأ بالوسيط: الإيصال يبقى «executed» وينرسل بالدورة الجاية
  Live-SaveReceipt $live $r
  return $true
}

# بعد إعادة تشغيل أو انقطاع: نكمّل من الإيصالات. ما نعيد تنفيذ أي عملية إلها أثر.
function Live-Resume($live) {
  foreach ($f in @(Get-ChildItem -LiteralPath $live.receipts -Filter '*.json' -File -ErrorAction SilentlyContinue)) {
    $r = Live-ToHash (Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json)
    if ($r.state -eq 'executed') { Live-Report $live $r | Out-Null }
    elseif ($r.state -eq 'executing') {
      if ($r.side_effect) {
        # انقطع وقت التنفيذ: ما نعرف إذا الملف انكتب. نبلّغ «غير مؤكد» حتى حارث يراجع، وما نعيد.
        $r.outcome = 'uncertain'; $r.result = @{ code = 'INTERRUPTED_DURING_EXECUTION' }; $r.state = 'executed'
        Live-SaveReceipt $live $r; Live-Report $live $r | Out-Null
      } else { $r.state = 'abandoned'; Live-SaveReceipt $live $r }
    }
    elseif ($r.state -eq 'starting') {
      # Start token may have been reserved before a network timeout. Never replay
      # the side effect; owner must reconcile with the decision gate / device.
      $r.outcome = 'uncertain'; $r.result = @{ code = 'START_RESPONSE_AMBIGUOUS' }; $r.state = 'executed'
      Live-SaveReceipt $live $r; Live-Report $live $r | Out-Null
    }
    elseif ($r.state -eq 'acking') {
      # الـ ACK ما تأكد ولا بدينا: نبلّغ إن العملية ما بدت (إذا الوسيط سجّل الـ ACK، هذا يسوّي التسوية)
      $r.outcome = 'failed'; $r.result = @{ code = 'NOT_STARTED' }; $r.state = 'executed'
      Live-SaveReceipt $live $r; Live-Report $live $r | Out-Null
    }
  }
}

function Live-CheckParams($type, $p) {
  $h = Live-ToHash $p
  $keys = @($h.Keys)
  if ($type -eq 'mock_noop') {
    foreach ($k in $keys) { if ($k -ne 'label') { throw 'LIVE_PARAMS' } }
    return @{}
  }
  if ($type -eq 'laptop_command') {
    foreach ($k in $keys) { if (@('op', 'args') -notcontains $k) { throw 'LIVE_PARAMS' } }
    $op = "$($h.op)"
    if ($LivePcOps -notcontains $op -and -not $LiveButtons.ContainsKey($op)) { throw 'LIVE_PARAMS' }
    $a = $h.args
    if ($null -eq $a) { $a = [pscustomobject]@{} }
    if ($a -isnot [pscustomobject]) { throw 'LIVE_PARAMS' }
    # ملف الوسيط رقم بس (f + حروف)؛ مسار update يمر على Allowed-Path بالتنفيذ
    if ($LiveFileOps -contains $op -and $a.file -and "$($a.file)" -notmatch '^f[a-z0-9]{8,24}$') { throw 'LIVE_PARAMS' }
    return @{ op = $op; args = $a }
  }
  if ($type -ne 'draft_tender_request') {
    if ($keys.Count) { throw 'LIVE_PARAMS' }
    return @{}
  }
  if ($keys.Count -ne $LiveDraftKeys.Count) { throw 'LIVE_PARAMS' }
  foreach ($k in $LiveDraftKeys) {
    if (-not $h.ContainsKey($k) -or $h[$k] -isnot [string] -or $h[$k].Length -gt 300 -or $h[$k] -match '[\x00-\x1f]') { throw 'LIVE_PARAMS' }
  }
  if ($h.binding_hash -notmatch '^[a-f0-9]{64}$') { throw 'LIVE_PARAMS' }
  foreach ($k in @('tender_id', 'company_id', 'decision_id')) { if ($h[$k] -notmatch '^[A-Za-z0-9_.:-]{1,128}$') { throw 'LIVE_PARAMS' } }
  if (-not $h.title.Trim() -or -not $h.company_key.Trim()) { throw 'LIVE_PARAMS' }
  return $h
}

function Live-Tick($live) {
  Live-Resume $live
  $c = Live-Request $live 'claim' @{}
  if ($c.status -ne 200) { throw "LIVE_CLAIM_HTTP_$($c.status)" }
  $job = $c.body.job
  if ($null -eq $job) { return 'idle' }
  $jid = "$($job.job_id)"
  if ($jid -notmatch '^job-[0-9a-f-]{36}$') { throw 'LIVE_BAD_JOB_ID' }
  $type = "$($job.type)"
  $side = $LiveSideEffect -contains $type
  $r = @{ job_id = $jid; type = $type; side_effect = $side; lease_token = "$($job.lease_token)"; state = 'acking'; outcome = $null; result = $null }
  $known = ($LiveReadOnly + $LiveSideEffect) -contains $type
  $params = $null
  if ($known -and $live.handlers.ContainsKey($type)) {
    try { $params = Live-CheckParams $type $job.params } catch { $params = $null; $r.result = @{ code = 'INVALID_PARAMS' } }
  } else { $r.result = @{ code = 'OPERATION_NOT_INSTALLED' } }
  $prev = Live-LoadReceipt $live $jid
  if ($side -and $prev -and $prev.state -ne 'acking') {
    # نفس العملية رجعت تنعرض بعد ما بدينا بيها: ما ننفذها مرة ثانية
    $params = $null; $r.result = @{ code = 'ALREADY_HANDLED_SEE_RECEIPT' }
  }
  Live-SaveReceipt $live $r
  $a = Live-Request $live 'ack' @{ job_id = $jid; lease_token = $r.lease_token }
  if ($a.status -ne 200) { return 'ack_failed' }   # الإيصال «acking»: الدورة الجاية تبلّغ إنها ما بدت
  if ($null -eq $params) {
    $r.outcome = $(if ($r.result.code -eq 'ALREADY_HANDLED_SEE_RECEIPT') { 'uncertain' } else { 'failed' })
    $r.state = 'executed'; Live-SaveReceipt $live $r; Live-Report $live $r | Out-Null
    return 'refused'
  }
  if ($LiveNeedsStart -contains $type) {
    # The ACK only acknowledges receipt; it is NOT permission to start.
    # Persist starting BEFORE the network request to avoid retrying on lost replies.
    $r.state = 'starting'; Live-SaveReceipt $live $r
    $startOk = $false
    try {
      $st = Live-Request $live 'start' @{ job_id = $jid; lease_token = $r.lease_token }
      $startOk = ($st.status -eq 200 -and $st.body.started -eq $true -and $st.body.job_id -eq $jid)
    } catch { $startOk = $false }
    if (-not $startOk) {
      # Could be revoked or response lost after gate reserved start. Safe answer:
      # no side effect, no automatic rerun. Reconcile manually.
      $r.outcome = 'uncertain'; $r.result = @{ code = 'START_NOT_CONFIRMED' }
      $r.state = 'executed'; Live-SaveReceipt $live $r
      Live-Report $live $r | Out-Null
      return 'start_not_confirmed'
    }
  }
  $r.state = 'executing'; Live-SaveReceipt $live $r
  try {
    $r.result = & $live.handlers[$type] $params @{ live = $live; job_id = $jid; lease_token = $r.lease_token }
    $r.outcome = 'completed'
  } catch {
    $r.outcome = 'failed'; $r.result = @{ code = 'EXECUTION_FAILED' }
    # أوامر المكتبة: سبب الفشل (مثل «المسار خارج المجلدات المسموحة») يرجع لحارث أو Claude
    if ($type -eq 'laptop_command') { $r.result.message = Live-Text ("$_" -replace '[\x00-\x1f]', ' ') 500 }
    if (Get-Command Log -ErrorAction SilentlyContinue) { Log "live $type failed: $_" }
  }
  $r.state = 'executed'; Live-SaveReceipt $live $r
  if (Live-Report $live $r) { return $r.outcome }
  return 'result_pending'
}

function Live-Text($v, $n) { $t = "$v"; if ($t.Length -gt $n) { $t = $t.Substring(0, $n) }; return $t }

# أمر مكتبة (laptop_command): ينزّل ملف المهمة إذا اكو، ينفّذ نفس دالة البرنامج (Pc-Op أو Run-Command)،
# والناتج الكبير أو الملف يصعد لحاله. النتيجة: { op; data; blob? }
function Live-Laptop($p, $ctx) {
  $op = $p.op
  $a = $p.args
  $tmp = $null
  try {
    if ($LiveFileOps -contains $op -and $a.file) {
      $ext = [IO.Path]::GetExtension((Safe-Name $a.name 'ملف'))
      $tmp = Join-Path $tmpDir ('live-' + $a.file + $ext)
      Live-Download $ctx.live $ctx $tmp
      if ($null -ne $a.size -and (Get-Item -LiteralPath $tmp).Length -ne [long]$a.size) { throw 'حجم الملف النازل ما يطابق' }
      $a | Add-Member -NotePropertyName local -NotePropertyValue $tmp -Force
    }
    if ($LiveButtons.ContainsKey($op)) {
      $execution = Run-Command @{ cmd = $LiveButtons[$op]; text = "$($a.text)"; chat = "$($a.chat)"; name = "$($a.name)"; path = "$($a.path)"; local = $tmp; size = $a.size }
      if ($op -eq 'inboxfile') {
        if (-not $execution -or -not $execution.saved) { throw 'لم يتم إثبات حفظ مرفق المراجعة' }
        return @{ op = $op; data = $execution }
      }
      if ($op -eq 'printfile' -or $op -eq 'voice') { $tmp = $null }   # Run-Command نقله لمجلد «انطبع» أو «انشغل»
      $d = @{ done = $true }
      # أزرار الطباعة: حالة الطابعة (PRINT_STATES) من Print-File، إذا رجعت
      $ps = @($execution) | Where-Object { $_ -is [hashtable] -and $_.ContainsKey('print_state') } | Select-Object -Last 1
      if ($ps -and $ps.print_state) { $d.print_state = "$($ps.print_state)"; if ($ps.print_detail) { $d.print_detail = Live-Text $ps.print_detail 120 } }
      return @{ op = $op; data = $d }
    }
    $data = Pc-Op @{ id = 'l' + ($ctx.job_id -replace '[^0-9a-f]', '').Substring(0, 12); op = $op; args = $a }
    if ($null -eq $data) { $data = @{} }
    if ($data -isnot [hashtable] -and $data -isnot [pscustomobject]) { $data = @{ value = $data } }
    $out = @{ op = $op; data = $data }
    if ($data.b64) {
      # ملف (get، صورة الشاشة): يصعد بايتات، والنتيجة بدون b64
      $bytes = [Convert]::FromBase64String($data.b64)
      Live-Upload $ctx.live $ctx $bytes
      $name = Live-Text $(if ($data.name) { $data.name } else { 'file' }) 160
      $out.data = @{ name = $name; path = "$($data.path)"; size = $bytes.Length }
      $out.blob = @{ name = $name; size = $bytes.Length }
    } else {
      $json = ConvertTo-Json -InputObject $data -Depth 10 -Compress
      if ($json.Length -gt $LiveResultMax) {
        $jb = (New-Object System.Text.UTF8Encoding($false)).GetBytes($json)
        Live-Upload $ctx.live $ctx $jb
        $out.data = @{ truncated = $true }
        $out.blob = @{ name = 'result.json'; size = $jb.Length }
      }
    }
    return $out
  } finally {
    if ($tmp -and $op -ne 'tender') { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
  }
}

# العمليات الثابتة: كل وحدة تستدعي دالة موجودة بالبرنامج، والنتيجة بحقول محددة بس
function Live-DefaultHandlers {
  return @{
    'mock_noop' = { param($p) return @{ code = 'MOCK_NOOP_ONLY' } }
    'device_status' = { param($p)
      $s = Laptop-Status
      return @{ computer = (Live-Text $s.computer 120); version = (Live-Text $s.version 120); battery = (Live-Text $s.battery 120)
        charger = (Live-Text $s.charger 120); default_printer = (Live-Text $s.defaultPrinter 120); word = [bool]$s.word; python = [bool]$s.python
        google_drive = [bool]$s.googleDrive; print_waiting = [int]$s.printFolderWaiting; tender_jobs_waiting = [int]$s.tenderJobsWaiting
        up_since = (Live-Text $s.upSince 120); agent_since = (Live-Text $s.agentSince 120)
        disks = @($s.disks | Select-Object -First 12 | ForEach-Object { @{ drive = (Live-Text $_.drive 4); free_gb = [double]$_.freeGB } }) }
    }
    'printer_list' = { param($p)
      return @{ printers = @(Printer-List | Select-Object -First 20 | ForEach-Object { @{ name = (Live-Text $_.name 120); default = [bool]$_.default; status = (Live-Text $_.status 60); jobs = [int]$_.jobs } }) }
    }
    'laptop_command' = { param($p, $ctx) return (Live-Laptop $p $ctx) }
    'draft_tender_request' = { param($p)
      # مسودة «طلب مناقصة» بمجلد «مسودات»: المصنع ما يرقّم ولا يبني ولا يكتب بـ«طلبات»
      $spec = @{ company = $p.company_key; entity = $p.entity; number = $p.number; title = $p.title; closing = $p.closing; ref = $p.decision_id }
      $specPath = Join-Path $env:TEMP ('live-' + $p.decision_id + '.json')
      [IO.File]::WriteAllText($specPath, (ConvertTo-Json -InputObject $spec -Depth 3), (New-Object System.Text.UTF8Encoding($false)))
      try { $out = Run-Factory @('draft-request', $specPath) } finally { Remove-Item -LiteralPath $specPath -Force -ErrorAction SilentlyContinue }
      if (-not $out.ok) { throw ((@($out.errors) -join '; ')) }
      return @{ kind = "$($out.kind)"; file = (Live-Text $out.file 160); folder = (Live-Text $out.folder 160); numbered = $false; printed = $false
        missing = @($out.missing | Select-Object -First 30 | ForEach-Object { Live-Text $_ 80 }) }
    }
  }
}
#endregion AQSA LIVE adapter

# AQSA LIVE: مطفي إلا إذا حارث ضبط مفتاح الجهاز (live-setup.ps1). كل 15 ثانية دورة وحدة، بنفس الحلقة حتى ما يصير تنفيذين بنفس الوقت.
$liveState = $null
$liveCfgFile = Join-Path $dir 'live-device.json'
$liveKeyFile = Join-Path $dir 'live-device.xml'
if ((Test-Path -LiteralPath $liveCfgFile) -and (Test-Path -LiteralPath $liveKeyFile)) {
  try {
    $lc = Get-Content -LiteralPath $liveCfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($lc.enabled -eq $true) {
      $sec = Import-Clixml -LiteralPath $liveKeyFile
      $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
      try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
      $liveState = Live-New $base $lc.deviceId $plain (Join-Path $dir 'live-receipts') (Live-DefaultHandlers)
      $plain = $null
      Log 'live adapter enabled'
    }
  } catch { Log "live adapter off: $_" }
}
$liveLast = [datetime]::MinValue
Log 'agent started'
# نماذج طلبات الأدوات (دراسة كلفة، جدول كميات، القسم الرابع) بمجلد المصنع، ما يكتب فوك موجود
if ($python -and $dataDir -and (Test-Path $tools)) {
  try { $env:PYTHONIOENCODING = 'utf-8'; & $python $tools init $dataDir 2>&1 | Out-Null } catch { Log "tools init: $_" }
}
Report "💻 اللابتوب اشتغل وبرنامج المكتب متصل (نسخة $version)"
try { Set-PowerPolicy } catch { Log "power policy: $_" }
$lastBeat = [datetime]::MinValue
$confirmed = $false
$legacyOff = $false
while ($true) {
  try { Watch-Power } catch { Log "power: $_" }
  Flush-Outbox
  $beat = ((Get-Date) - $lastBeat).TotalMinutes -ge 3
  $uri = "$base/office/poll"
  if ($beat) { $uri += '?beat=1' }
  # الطابور القديم مطفي بالوسيط: نسأله بس للنبضة (كل 3 دقايق)، والأوامر تجي من AQSA LIVE
  if (-not $legacyOff -or $beat) { try {
    $r = Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 20
    $legacyOff = ($r.legacy -eq $false)
    if ($beat) { $lastBeat = Get-Date }
    if (-not $confirmed) {
      $confirmed = $true
      try { Confirm-Update } catch { Log "confirm update: $_" }
    }
    foreach ($c in $r.cmds) {
      try { $null = Run-Command $c } catch { Log "cmd failed $($c.cmd): $_"; Report "⚠️ ما تنفّذ: $($c.cmd) $($c.name) — $_" $c.chat }
    }
  } catch { Log "poll: $_" } }
  # بعد تحديث: نطلع، والـ launcher يشغّل النسخة الجديدة
  if ($restartNow) { Report "⬆️ انحطت النسخة الجديدة، البرنامج يعيد تشغيل نفسه"; exit 0 }
  if ($liveState -and ((Get-Date) - $liveLast).TotalSeconds -ge $(if ($legacyOff) { 6 } else { 15 })) {
    $liveLast = Get-Date
    try { $lr = Live-Tick $liveState; if ($lr -ne 'idle') { Log "live: $lr" } } catch { Log "live: $_" }
  }
  Watch-PrintFolder
  Watch-SoundFolder
  Watch-Jobs
  Daily-Docs
  # بعد ما تخلص الأوامر (حتى الطويلة مثل بناء مناقصة ما تنحسب نوم)
  $power.lastLoop = Get-Date
  Start-Sleep -Seconds 5
}
