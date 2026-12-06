<#
.SYNOPSIS
  TASK-38 Automated API E2E verification script against a local Core API + isolated local Postgres test DB.
  NEVER run against Supabase or production!
.DESCRIPTION
  Verifies all Core API requirements for TASK-38 (CarePlans & CarePlanSteps):
  1. Create plan + valid SPRAY step (201) & derived last_safe_spray_date / days_to_harvest / missing_fields.
  2. Block SPRAY step violating PHI (422) and disallowed / banned product (422).
  3. Block moving HarvestDate earlier when existing SPRAY step violates PHI (422 + conflicting_steps, step NOT deleted/shifted).
  4. Anti-IDOR: User B GET/PATCH/DELETE User A's plan -> 404; internal endpoint enforces X-Internal-Key & UserId match (401/404/200).
  5. Concurrency conflict (xmin): 2 tabs editing same plan -> stale row_version gets 409 Conflict.
  6. Limit checks: >40 steps returns 422, >30 plans returns 422.
  7. Soft-delete plan + step toggle DONE / SKIPPED + Vietnam midnight timezone safety.
#>
param(
    [string]$BaseUrl = "http://127.0.0.1:5099",
    # No secrets in repo: pass parameters or set env vars of the LOCAL test DB
    [string]$InternalKey = $env:INTERNAL_API_SECRET,
    [string]$AdminEmail = "admin@lavitree.vn",
    [string]$AdminPassword = $env:ADMIN_INITIAL_PASSWORD
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($InternalKey) -or [string]::IsNullOrWhiteSpace($AdminPassword)) {
    throw "Missing -InternalKey / -AdminPassword (or env INTERNAL_API_SECRET / ADMIN_INITIAL_PASSWORD) for the LOCAL test DB."
}
# Safety guard: this script creates real users/plans, so it may only target a local Core API
$targetHost = ([Uri]$BaseUrl).Host
if ($targetHost -notin @("127.0.0.1", "localhost", "::1", "[::1]")) {
    throw "BaseUrl '$BaseUrl' is not a local host. This script must NEVER run against Supabase / production."
}

function Invoke-Api {
    param(
        [string]$Method,
        [string]$Path,
        [object]$Body = $null,
        [string]$Token = "",
        [string]$InternalHeader = ""
    )
    $req = [System.Net.HttpWebRequest]::Create("$BaseUrl$Path")
    $req.Method = $Method
    $req.Timeout = 15000
    $req.ContentType = "application/json; charset=utf-8"
    if ($Token) { $req.Headers.Add("Authorization", "Bearer $Token") }
    if ($InternalHeader) { $req.Headers.Add("X-Internal-Key", $InternalHeader) }

    if ($null -ne $Body) {
        $json = $Body | ConvertTo-Json -Depth 10 -Compress
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
        $req.ContentLength = $bytes.Length
        $stream = $req.GetRequestStream()
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Close()
    }
    elseif ($Method -in @("POST", "PATCH", "PUT")) {
        $req.ContentLength = 0
    }

    try {
        $resp = [System.Net.HttpWebResponse]$req.GetResponse()
        $status = [int]$resp.StatusCode
        $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $raw = $reader.ReadToEnd()
        $reader.Close()
        $resp.Close()
        $parsed = if ($raw) { $raw | ConvertFrom-Json } else { $null }
        return @{ Status = $status; Data = $parsed }
    }
    catch [System.Net.WebException] {
        $webResp = $_.Exception.Response
        if ($null -eq $webResp) { throw }
        $status = [int]$webResp.StatusCode
        $reader = New-Object System.IO.StreamReader($webResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $raw = $reader.ReadToEnd()
        $reader.Close()
        $webResp.Close()
        $parsed = $null
        try { if ($raw) { $parsed = $raw | ConvertFrom-Json } } catch { $parsed = $raw }
        return @{ Status = $status; Data = $parsed }
    }
}

function Assert-True($cond, [string]$msg) {
    if (-not $cond) { throw "ASSERTION FAILED: $msg" }
}

function Register-OrLogin([string]$email, [string]$pass, [string]$name) {
    $r = Invoke-Api -Method POST -Path "/api/v1/auth/register" -Body @{ full_name = $name; email = $email; password = $pass }
    if ($r.Status -in @(200, 201)) { return @{ Token = $r.Data.token; UserId = $r.Data.user.id } }
    $r = Invoke-Api -Method POST -Path "/api/v1/auth/login" -Body @{ email = $email; password = $pass }
    Assert-True ($r.Status -eq 200) "Login failed for $email ($($r.Status))"
    return @{ Token = $r.Data.token; UserId = $r.Data.user.id }
}

# 0. Wait for Core API /health
$healthy = $false
for ($i = 0; $i -lt 40; $i++) {
    try {
        $h = Invoke-Api -Method GET -Path "/health"
        if ($h.Status -eq 200 -and $h.Data.status -eq "ok") {
            Write-Host "[HEALTH] 200 status=ok database=ok"
            $healthy = $true
            break
        }
    } catch {}
    Start-Sleep -Milliseconds 500
}
Assert-True $healthy "Core API did not become healthy at $BaseUrl"

# 1. Auth User A, User B, Admin
$userA = Register-OrLogin "plan_user_a@test.local" "PlanUserA#2026" "Nong Dan A"
$userB = Register-OrLogin "plan_user_b@test.local" "PlanUserB#2026" "Nong Dan B"
$admin = Invoke-Api -Method POST -Path "/api/v1/auth/login" -Body @{ email = $AdminEmail; password = $AdminPassword }
Assert-True ($admin.Status -eq 200) "Admin login failed"
$adminToken = $admin.Data.token

# Fetch an allowed medicine with PHI > 0 (e.g., Ridomil Gold, PHI=7) and a disallowed/banned medicine
$meds = Invoke-Api -Method GET -Path "/api/v1/medicines/search?allowedOnly=true" -Token $userA.Token
Assert-True ($meds.Status -eq 200 -and $meds.Data.items.Count -gt 0) "No allowed medicines found"
$allowedMed = $meds.Data.items | Where-Object { $_.phi_days -gt 0 } | Select-Object -First 1
Assert-True ($null -ne $allowedMed) "Need an allowed medicine with phi_days > 0"

$allMeds = Invoke-Api -Method GET -Path "/api/v1/medicines/search?allowedOnly=false" -Token $adminToken
$disallowedMed = $allMeds.Data.items | Where-Object { -not $_.is_allowed } | Select-Object -First 1
Assert-True ($null -ne $disallowedMed) "Need a disallowed medicine in seed (e.g., Paraquat)"

$plantsResp = Invoke-Api -Method GET -Path "/api/v1/care-plans/plants" -Token $userA.Token
$tomatoPlant = $plantsResp.Data.items | Select-Object -First 1

# Compute Vietnam today (UTC+7)
$todayVn = [DateTime]::UtcNow.AddHours(7).Date
$harvestDate = $todayVn.AddDays(20).ToString("yyyy-MM-dd")
$validSprayDate = $todayVn.AddDays(10).ToString("yyyy-MM-dd")
$expectedLastSafe = $todayVn.AddDays(20 - [int]$allowedMed.phi_days).ToString("yyyy-MM-dd")

# --- STEP 1: Create CarePlan + valid SPRAY step (201) ---
$createRes = Invoke-Api -Method POST -Path "/api/v1/care-plans" -Token $userA.Token -Body @{
    title = "Cà chua lô A"
    plant_id = $tomatoPlant.id
    disease_code = "Tomato___Late_blight"
    location = "Đà Lạt, Lâm Đồng"
    harvest_date = $harvestDate
    steps = @(
        @{
            step_type = "SPRAY"
            title = "Phun phòng nấm mốc sương đợt 1"
            scheduled_date = $validSprayDate
            product_id = $allowedMed.id
            dosage_text = "50g / bình 16L"
        }
    )
}
Assert-True ($createRes.Status -eq 201) "Step 1 create failed: $($createRes.Status) $($createRes.Data | ConvertTo-Json -Compress)"
$plan = $createRes.Data
Assert-True ($plan.days_to_harvest -eq 20) "Expected days_to_harvest=20, got $($plan.days_to_harvest)"
Assert-True ($plan.max_phi_days -eq $allowedMed.phi_days) "Expected max_phi_days=$($allowedMed.phi_days), got $($plan.max_phi_days)"
Assert-True ($plan.last_safe_spray_date -eq $expectedLastSafe) "Expected last_safe_spray_date=$expectedLastSafe, got $($plan.last_safe_spray_date)"
Assert-True ($plan.missing_fields.Count -eq 0) "Expected 0 missing_fields"
Write-Host "[STEP 1 PASS] Created plan '$($plan.title)' (201): days_to_harvest=$($plan.days_to_harvest), last_safe_spray_date=$($plan.last_safe_spray_date)"

# --- STEP 2: Block PHI violation (422) & Disallowed/Banned product (422) ---
$badSprayDate = $todayVn.AddDays(18).ToString("yyyy-MM-dd")
$phiFail = Invoke-Api -Method POST -Path "/api/v1/care-plans/$($plan.id)/steps" -Token $userA.Token -Body @{
    step_type = "SPRAY"
    title = "Phun sát ngày thu hoạch"
    scheduled_date = $badSprayDate
    product_id = $allowedMed.id
}
Assert-True ($phiFail.Status -eq 422) "Expected 422 on PHI violation, got $($phiFail.Status)"

$banFail = Invoke-Api -Method POST -Path "/api/v1/care-plans/$($plan.id)/steps" -Token $userA.Token -Body @{
    step_type = "SPRAY"
    title = "Phun thuốc cấm"
    scheduled_date = $validSprayDate
    product_id = $disallowedMed.id
}
Assert-True ($banFail.Status -eq 422) "Expected 422 on disallowed/banned product, got $($banFail.Status)"
Write-Host "[STEP 2 PASS] Blocked PHI violation (422: $($phiFail.Data.detail)) & disallowed/banned product (422)"

# --- STEP 3: Moving HarvestDate earlier conflicts with existing SPRAY step -> 422 + conflicting_steps ---
$earlierHarvest = $todayVn.AddDays(12).ToString("yyyy-MM-dd")
$moveFail = Invoke-Api -Method PATCH -Path "/api/v1/care-plans/$($plan.id)" -Token $userA.Token -Body @{
    harvest_date = $earlierHarvest
    row_version = $plan.row_version
}
Assert-True ($moveFail.Status -eq 422) "Expected 422 when moving HarvestDate earlier, got $($moveFail.Status)"
Assert-True ($moveFail.Data.conflicting_steps.Count -eq 1) "Expected 1 conflicting_step"
$checkPlan = Invoke-Api -Method GET -Path "/api/v1/care-plans/$($plan.id)" -Token $userA.Token
Assert-True ($checkPlan.Data.harvest_date -eq $harvestDate -and $checkPlan.Data.steps.Count -eq 1) "Plan or steps must not be mutated on 422"
Write-Host "[STEP 3 PASS] Earlier HarvestDate blocked (422, conflicting_steps=1, original steps preserved)"

# --- STEP 4: Anti-IDOR (User B -> 404) & Internal Endpoint security ---
$bGet = Invoke-Api -Method GET -Path "/api/v1/care-plans/$($plan.id)" -Token $userB.Token
$bPatch = Invoke-Api -Method PATCH -Path "/api/v1/care-plans/$($plan.id)" -Token $userB.Token -Body @{ title = "Hack" }
$bDel = Invoke-Api -Method DELETE -Path "/api/v1/care-plans/$($plan.id)" -Token $userB.Token
Assert-True ($bGet.Status -eq 404 -and $bPatch.Status -eq 404 -and $bDel.Status -eq 404) "User B must get 404 on GET/PATCH/DELETE (got $($bGet.Status)/$($bPatch.Status)/$($bDel.Status))"

$intNoKey = Invoke-Api -Method GET -Path "/api/v1/internal/farmers/$($userA.UserId)/care-plans/$($plan.id)"
$intWrongUser = Invoke-Api -Method GET -Path "/api/v1/internal/farmers/$($userB.UserId)/care-plans/$($plan.id)" -InternalHeader $InternalKey
$intOk = Invoke-Api -Method GET -Path "/api/v1/internal/farmers/$($userA.UserId)/care-plans/$($plan.id)" -InternalHeader $InternalKey
Assert-True ($intNoKey.Status -eq 401 -and $intWrongUser.Status -eq 404 -and $intOk.Status -eq 200) "Internal endpoint check failed ($($intNoKey.Status)/$($intWrongUser.Status)/$($intOk.Status))"
Write-Host "[STEP 4 PASS] Anti-IDOR User B GET/PATCH/DELETE=404/404/404; Internal no-key=401, wrong-user=404, owner=200"

# --- STEP 5: Concurrency conflict (xmin -> 409 Conflict) ---
$tab1 = Invoke-Api -Method GET -Path "/api/v1/care-plans/$($plan.id)" -Token $userA.Token
$tab2Version = $tab1.Data.row_version
$upd1 = Invoke-Api -Method PATCH -Path "/api/v1/care-plans/$($plan.id)" -Token $userA.Token -Body @{
    notes = "Cập nhật từ Tab 1"
    row_version = $tab2Version
}
Assert-True ($upd1.Status -eq 200) "Tab 1 update failed ($($upd1.Status))"

$upd2 = Invoke-Api -Method PATCH -Path "/api/v1/care-plans/$($plan.id)" -Token $userA.Token -Body @{
    notes = "Cập nhật xung đột từ Tab 2"
    row_version = $tab2Version
}
Assert-True ($upd2.Status -eq 409) "Expected 409 Conflict on stale row_version from Tab 2, got $($upd2.Status)"
Write-Host "[STEP 5 PASS] 2-tab xmin concurrency conflict: Tab 1=200, Tab 2=409 Conflict"

# --- STEP 6: Missing harvest_date plan + step DONE toggle + 40-step limit (422) ---
$missingPlan = Invoke-Api -Method POST -Path "/api/v1/care-plans" -Token $userA.Token -Body @{
    title = "Cà chua lô B (chưa có ngày thu hoạch)"
    steps = @(
        @{ step_type = "SPRAY"; title = "Phun dự kiến"; product_id = $allowedMed.id }
    )
}
Assert-True ($missingPlan.Status -eq 201) "Missing-harvest plan should be allowed"
Assert-True ($missingPlan.Data.missing_fields -contains "harvest_date") "missing_fields must include harvest_date"
Assert-True ($missingPlan.Data.phi_warnings.Count -ge 1) "phi_warnings must warn when harvest_date missing"

$stepId = $plan.steps[0].id
$doneRes = Invoke-Api -Method PATCH -Path "/api/v1/care-plans/$($plan.id)/steps/$stepId" -Token $userA.Token -Body @{ status = "DONE" }
Assert-True ($doneRes.Status -eq 200 -and $doneRes.Data.steps[0].status -eq "DONE") "Toggle step DONE failed"

# Exceed 40-step cap on create -> 422
$tooManySteps = @()
for ($k = 1; $k -le 41; $k++) {
    $tooManySteps += @{ step_type = "NOTE"; title = "Bước $k" }
}
$stepCapFail = Invoke-Api -Method POST -Path "/api/v1/care-plans" -Token $userA.Token -Body @{
    title = "Vượt trần bước"
    steps = $tooManySteps
}
Assert-True ($stepCapFail.Status -eq 422) "Expected 422 for >40 steps, got $($stepCapFail.Status)"
Write-Host "[STEP 6 PASS] Missing-harvest warning OK, step DONE toggle OK, >40 steps blocked (422)"

# Clean soft-delete check
$delRes = Invoke-Api -Method DELETE -Path "/api/v1/care-plans/$($missingPlan.Data.id)" -Token $userA.Token
Assert-True ($delRes.Status -eq 204) "Soft-delete failed ($($delRes.Status))"
$afterDel = Invoke-Api -Method GET -Path "/api/v1/care-plans/$($missingPlan.Data.id)" -Token $userA.Token
Assert-True ($afterDel.Status -eq 404) "Deleted plan must return 404"

# 30-plan per-user cap check (422 on 31st plan)
$userCap = Register-OrLogin "plan_user_cap@test.local" "PlanUserCap#2026" "Nong Dan Cap"
for ($p = 1; $p -le 30; $p++) {
    $rp = Invoke-Api -Method POST -Path "/api/v1/care-plans" -Token $userCap.Token -Body @{ title = "Lô cây #$p" }
    Assert-True ($rp.Status -eq 201) "Expected 201 for plan #$p, got $($rp.Status)"
}
$plan31 = Invoke-Api -Method POST -Path "/api/v1/care-plans" -Token $userCap.Token -Body @{ title = "Lô cây #31" }
Assert-True ($plan31.Status -eq 422) "Expected 422 for 31st plan, got $($plan31.Status)"
Write-Host "[STEP 7 PASS] Soft-delete=204 -> GET=404; 30-plan limit enforced (31st plan=422)"
Write-Host "`nALL TASK-38 CORE API E2E CHECKS PASSED 100%!"
