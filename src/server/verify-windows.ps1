# Validates DOMAIN\user and its password against Active Directory for Forge Dojo sign-in.
# Input: one JSON object on standard input: { "domain": "...", "user": "...", "password": "..." }.
# Output: one JSON line: { "ok": true|false, "displayName", "email", "enabled" }.
$ErrorActionPreference = 'Stop'
$raw = [Console]::In.ReadToEnd()
$in = $raw | ConvertFrom-Json
Add-Type -AssemblyName System.DirectoryServices.AccountManagement
$ct = [System.DirectoryServices.AccountManagement.ContextType]::Domain
$ctx = New-Object System.DirectoryServices.AccountManagement.PrincipalContext($ct, $in.domain)
$ok = $ctx.ValidateCredentials($in.user, $in.password, [System.DirectoryServices.AccountManagement.ContextOptions]::Negotiate)
$out = @{ ok = [bool]$ok }
if ($ok) {
  $u = [System.DirectoryServices.AccountManagement.UserPrincipal]::FindByIdentity($ctx, [System.DirectoryServices.AccountManagement.IdentityType]::SamAccountName, $in.user)
  if ($u) { $out.displayName = $u.DisplayName; $out.email = $u.EmailAddress; $out.enabled = $u.Enabled }
}
$out | ConvertTo-Json -Compress
