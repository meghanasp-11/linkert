<#
.SYNOPSIS
Deploy LinkRet (frontend + backend) to Azure App Service free tier (Linux F1, Java 21).

.DESCRIPTION
Builds the Spring Boot jar and deploys it to an Azure App Service F1 app using the 'azure'
profile (persistent H2 file at /home/linkret.mv.db; no external DB account required).
Requires Azure CLI (logged in via 'az login') and, unless -SkipBuild, JDK 21 + Maven.
Optional environment variables copied to App Service settings when present:
  VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, GEMINI_API_KEY, GEMINI_MODEL, APP_CORS_ORIGINS
#>
param(
    [string]$ResourceGroup = 'linkret-rg',
    [string]$Location = 'uaenorth',
    [string]$PlanName = 'linkret-plan',
    [string]$AppName = 'linkret-java',
    [string]$JarPath = 'target/linkret-0.1.0-SNAPSHOT.jar',
    [string]$Runtime = 'JAVA:21-java21',
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'

if (-not (Get-Command az -ErrorAction SilentlyContinue)) {
    throw 'Azure CLI (az) is required. Install it and run: az login'
}
az account show --query id -o tsv | Out-Null

if (-not $SkipBuild) {
    if (-not (Get-Command mvn -ErrorAction SilentlyContinue)) {
        throw 'Maven (mvn) is required unless -SkipBuild is used.'
    }
    & mvn -q -DskipTests clean package
    if ($LASTEXITCODE -ne 0) { throw 'Maven build failed.' }
}
if (-not (Test-Path $JarPath)) { throw "Jar not found: $JarPath (build first or omit -SkipBuild)" }

Write-Host '==> Ensuring resource group and free Linux F1 App Service plan...'
az group create -n $ResourceGroup -l $Location -o none
az appservice plan create -g $ResourceGroup -n $PlanName --is-linux --sku F1 --location $Location --number-of-workers 1 -o none

$existing = az webapp list -g $ResourceGroup --query "[?name=='$AppName'].name" -o tsv 2>$null
if (-not $existing) {
    Write-Host "==> Creating web app $AppName ($Runtime)..."
    az webapp create -g $ResourceGroup -p $PlanName -n $AppName --runtime $Runtime -o none
}

$linuxFx = $Runtime -replace ':', '|'
az webapp config set -g $ResourceGroup -n $AppName --linux-fx-version $linuxFx --ftps-state Disabled --min-tls-version 1.2 --http20-enabled true -o none
az webapp update -g $ResourceGroup -n $AppName --https-only true -o none

Write-Host '==> Setting app settings...'
$settings = @(
    'SPRING_PROFILES_ACTIVE=azure',
    'PORT=8080',
    'WEBSITES_PORT=8080',
    'WEBSITES_CONTAINER_START_TIME_LIMIT=300',
    'JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=65 -XX:+UseSerialGC -XX:TieredStopAtLevel=1'
)
foreach ($name in @('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'APP_CORS_ORIGINS')) {
    $value = [Environment]::GetEnvironmentVariable($name)
    if ($value) { $settings += "$name=$value" }
}
az webapp config appsettings set -g $ResourceGroup -n $AppName --settings $settings -o none

Write-Host "==> Deploying $JarPath (jar)..."
az webapp deploy -g $ResourceGroup -n $AppName --src-path $JarPath --type jar --restart true -o none

$url = "https://$AppName.azurewebsites.net"
Write-Host "Deployed: $url"
Write-Host "Health:   $url/api/health"
