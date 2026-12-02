# Uso:  .\subir.ps1 https://github.com/TU_USUARIO/musica.git
# Requiere git instalado (winget install Git.Git) y un repo VACÍO creado en GitHub.
param([Parameter(Mandatory = $true)][string]$RepoUrl)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host 'git no está instalado. Ejecuta: winget install Git.Git  (y abre una terminal nueva)' -ForegroundColor Red
    exit 1
}

if (-not (Test-Path .git)) { git init -b main }

# Identidad de los commits: solo si no la tienes ya configurada (esto SE PUBLICA en GitHub)
if (-not (git config user.name))  { git config user.name  (Read-Host 'Nombre para los commits') }
if (-not (git config user.email)) { git config user.email (Read-Host 'Email para los commits (usa el noreply de GitHub si no quieres publicar el tuyo)') }

git add .
git commit -m "Musica: backend FastAPI + frontend React" 2>$null
if (git remote) { git remote set-url origin $RepoUrl } else { git remote add origin $RepoUrl }
git branch -M main
git push -u origin main

Write-Host "`nListo. Ahora:" -ForegroundColor Green
Write-Host '1) GitHub -> Settings -> Pages -> Source: GitHub Actions'
Write-Host '2) render.com -> New -> Blueprint -> elige este repo'
Write-Host '3) En la app: Ajustes (engranaje) -> pega la URL de Render'
