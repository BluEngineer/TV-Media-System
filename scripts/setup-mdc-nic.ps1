# Gives the wired NIC (direct cable to the panel) a static IP for MDC: PC 10.0.0.1/24,
# no gateway, so internet keeps going over Wi-Fi. Run as admin on the media PC.
#
#   powershell -ExecutionPolicy Bypass -File scripts\setup-mdc-nic.ps1 -InterfaceAlias "Ethernet"

param(
  [Parameter(Mandatory = $true)][string]$InterfaceAlias,
  [string]$Address = '10.0.0.1',
  [int]$PrefixLength = 24
)

$ErrorActionPreference = 'Stop'
Get-NetIPAddress -InterfaceAlias $InterfaceAlias -AddressFamily IPv4 -ErrorAction SilentlyContinue | Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue
Set-NetIPInterface -InterfaceAlias $InterfaceAlias -Dhcp Disabled
New-NetIPAddress -InterfaceAlias $InterfaceAlias -IPAddress $Address -PrefixLength $PrefixLength | Out-Null
# Make sure this link never becomes the default route.
Set-NetIPInterface -InterfaceAlias $InterfaceAlias -InterfaceMetric 500
Write-Host "$InterfaceAlias is now $Address/$PrefixLength (no gateway). Set the panel to 10.0.0.2/24 and enable MDC over TCP + Network Standby."
