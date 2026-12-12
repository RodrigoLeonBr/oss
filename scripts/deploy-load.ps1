# Servidor fraco (Windows + Docker Desktop): carrega as imagens prontas e sobe tudo. NAO compila nada.
# Pre: oss-deploy.tar + docker-compose.deploy.yml + .env no diretorio ATUAL.
# Uso: cd C:\oss ; pwsh .\deploy-load.ps1   (ou powershell -File .\deploy-load.ps1)
$ErrorActionPreference = "Stop"

$tar     = "oss-deploy.tar"
$compose = "docker-compose.deploy.yml"

foreach ($f in $tar, $compose, ".env") {
  if (-not (Test-Path $f)) { throw "faltou $f (JWT_SECRET, DB_* no .env)" }
}

function Invoke-Docker {
  param([Parameter(ValueFromRemainingArguments)]$a)
  & docker @a
  if ($LASTEXITCODE -ne 0) { throw "docker $($a -join ' ') falhou" }
}

Write-Host "==> docker load $tar (api + web + redis)" -ForegroundColor Cyan
Invoke-Docker load -i $tar

Write-Host "==> up (redis + api + web)" -ForegroundColor Cyan
Invoke-Docker compose -f $compose up -d

Write-Host "==> aguardando api ficar healthy" -ForegroundColor Cyan
$s = "starting"
for ($i = 0; $i -lt 30 -and $s -ne "healthy"; $i++) {
  $s = (docker inspect -f '{{.State.Health.Status}}' oss_api 2>$null)
  if ($s -ne "healthy") { Start-Sleep -Seconds 3 }
}
if ($s -ne "healthy") { throw "api nao ficou healthy (status: $s). Veja: docker logs oss_api" }

Write-Host "==> migrate" -ForegroundColor Cyan
Invoke-Docker compose -f $compose exec -T api npm run db:migrate

# seed idempotente de referencia
Write-Host "==> seed grupos financeiros canonicos" -ForegroundColor Cyan
Invoke-Docker compose -f $compose exec -T api npx sequelize-cli db:seed --seed 20261117100000-seed-grupos-financeiros.js

# disco curto: remove imagens antigas sem tag
docker image prune -f | Out-Null

$porta = "4000"
$m = Select-String -Path .env -Pattern '^\s*WEB_PORT\s*=\s*(\d+)' | Select-Object -First 1
if ($m) { $porta = $m.Matches[0].Groups[1].Value }
Write-Host "OK -> app em http://<SERVIDOR>:$porta" -ForegroundColor Green
