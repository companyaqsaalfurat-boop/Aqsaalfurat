# SUPERSEDED (2026-10-20): the real adapter is the "#region AQSA LIVE adapter" inside bot/laptop/agent.ps1.
# Kept only as the original mock-only protocol reference from the parallel builder; not shipped or installed.
# AQSA LIVE isolated poller. NO installation, printing, shell, or factory invocation.
# Windows PowerShell 5.1+; script must run under the intended Windows account.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-AqsaDeviceSecret {
    param([Parameter(Mandatory=$true)][string]$SecretFile)
    if (-not (Test-Path -LiteralPath $SecretFile -PathType Leaf)) { throw 'DEVICE_SECRET_NOT_CONFIGURED' }
    # Create secret using ConvertFrom-SecureString/Export-Clixml by deployment owner in SAME Windows user context.
    $secure = Import-Clixml -LiteralPath $SecretFile
    if ($secure -isnot [System.Security.SecureString]) { throw 'DEVICE_SECRET_INVALID' }
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Invoke-AqsaSignedRequest {
    param(
      [Parameter(Mandatory=$true)][string]$Origin,
      [Parameter(Mandatory=$true)][string]$DeviceId,
      [Parameter(Mandatory=$true)][string]$Secret,
      [Parameter(Mandatory=$true)][string]$Path,
      [Parameter(Mandatory=$true)][hashtable]$Body
    )
    if ($Origin -notmatch '^https://[a-zA-Z0-9.-]+(:443)?$') { throw 'HTTPS_ORIGIN_REQUIRED' }
    if ($Path -notmatch '^/api/aqsa/v1/agent/(heartbeat|claim|ack|result)$') { throw 'INVALID_API_PATH' }
    if ($DeviceId -notmatch '^[a-zA-Z0-9_-]{1,64}$') { throw 'INVALID_DEVICE_ID' }
    $json = ConvertTo-Json -InputObject $Body -Compress -Depth 5
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $bytes = $utf8.GetBytes($json)
    $sha=[System.Security.Cryptography.SHA256]::Create()
    try { $bodyHash=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose() }
    $timestamp=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
    $nonce=[Guid]::NewGuid().ToString('N')
    $message="POST`n$Path`n$bodyHash`n$timestamp`n$nonce"
    $hmac=[System.Security.Cryptography.HMACSHA256]::new($utf8.GetBytes($Secret))
    try { $sig=[BitConverter]::ToString($hmac.ComputeHash($utf8.GetBytes($message))).Replace('-','').ToLowerInvariant() }
    finally { $hmac.Dispose() }
    $headers=@{
      'X-Aqsa-Device-Id'=$DeviceId
      'X-Aqsa-Timestamp'=$timestamp
      'X-Aqsa-Nonce'=$nonce
      'X-Aqsa-Signature'=$sig
    }
    # Never log headers, JSON job parameters, or secret.
    Invoke-RestMethod -Uri ($Origin+$Path) -Method POST -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 15
}

function Invoke-AqsaSafePoll {
    param(
      [Parameter(Mandatory=$true)][string]$Origin,
      [Parameter(Mandatory=$true)][string]$DeviceId,
      [Parameter(Mandatory=$true)][string]$SecretFile
    )
    $secret=Get-AqsaDeviceSecret -SecretFile $SecretFile
    $base='/api/aqsa/v1/agent/'
    $claim=Invoke-AqsaSignedRequest -Origin $Origin -DeviceId $DeviceId -Secret $secret -Path ($base+'claim') -Body @{}
    if ($null -eq $claim.job) { return @{state='idle'} }
    $job=$claim.job
    # IMPORTANT: this adapter only implements harmless mock_noop.
    # Neither arbitrary PowerShell nor Python factory command is exposed to an LLM.
    if ($job.type -ne 'mock_noop') {
      # No execution: report blocked, even if server misconfigures allowlist.
      Invoke-AqsaSignedRequest -Origin $Origin -DeviceId $DeviceId -Secret $secret -Path ($base+'ack') `
        -Body @{job_id=$job.job_id;lease_token=$job.lease_token} | Out-Null
      Invoke-AqsaSignedRequest -Origin $Origin -DeviceId $DeviceId -Secret $secret -Path ($base+'result') `
        -Body @{job_id=$job.job_id;lease_token=$job.lease_token;state='failed';result=@{code='OPERATION_NOT_INSTALLED'}} | Out-Null
      return @{state='blocked';job_id=$job.job_id}
    }
    Invoke-AqsaSignedRequest -Origin $Origin -DeviceId $DeviceId -Secret $secret -Path ($base+'ack') `
      -Body @{job_id=$job.job_id;lease_token=$job.lease_token} | Out-Null
    # If network drops after ACK and before result, server marks uncertain, never falsely "completed".
    Invoke-AqsaSignedRequest -Origin $Origin -DeviceId $DeviceId -Secret $secret -Path ($base+'result') `
      -Body @{job_id=$job.job_id;lease_token=$job.lease_token;state='completed';result=@{code='MOCK_NOOP_ONLY'}} | Out-Null
    return @{state='mock_noop_completed';job_id=$job.job_id}
}

Export-ModuleMember -Function Invoke-AqsaSafePoll
