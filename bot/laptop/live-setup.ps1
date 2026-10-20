# ضبط محوّل AQSA LIVE على لابتوب المكتب (مرة وحدة، يشغّله حارث بنفسه على اللابتوب).
# يسأل عن رقم الجهاز ومفتاحه (نفس AQSA_DEVICE_ID وAQSA_DEVICE_SECRET بإعدادات الوسيط) ويحفظ المفتاح
# مشفّر بحساب ويندوز هذا (DPAPI). المفتاح ما ينكتب بأي ملف عادي ولا ينرسل بالمحادثة.
#   تشغيل:  powershell -ExecutionPolicy Bypass -File live-setup.ps1          (يفعّل)
#           powershell -ExecutionPolicy Bypass -File live-setup.ps1 -Off     (يطفي ويخلي الإيصالات)
param([switch]$Off)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:APPDATA 'AqsaOffice'
$cfgFile = Join-Path $dir 'live-device.json'
$keyFile = Join-Path $dir 'live-device.xml'
if (-not (Test-Path -LiteralPath (Join-Path $dir 'agent.ps1'))) { throw 'برنامج المكتب مو منصّب بهذا الحساب' }
if ($Off) {
  @{ enabled = $false } | ConvertTo-Json | Set-Content -LiteralPath $cfgFile -Encoding UTF8
  Write-Host 'انطفى محوّل AQSA LIVE. أعد تشغيل البرنامج (أو انتظر إعادة التشغيل) حتى يتطبق.'
  return
}
$id = (Read-Host 'رقم الجهاز (AQSA_DEVICE_ID)').Trim()
if ($id -notmatch '^[A-Za-z0-9_-]{1,64}$') { throw 'رقم الجهاز لازم حروف إنكليزية وأرقام و - _ بس' }
$secret = Read-Host 'مفتاح الجهاز (AQSA_DEVICE_SECRET)' -AsSecureString
if ($secret.Length -lt 32) { throw 'المفتاح لازم 32 حرف أو أكثر' }
$secret | Export-Clixml -LiteralPath $keyFile
@{ enabled = $true; deviceId = $id } | ConvertTo-Json | Set-Content -LiteralPath $cfgFile -Encoding UTF8
Write-Host 'انضبط. البرنامج يشغّل المحوّل بأول إعادة تشغيل. للإطفاء: live-setup.ps1 -Off'
