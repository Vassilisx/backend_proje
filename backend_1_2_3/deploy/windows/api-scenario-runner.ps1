param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CliArgs = @()
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName 'System.Net.Http'


function Write-Info([string]$Message) { Write-Host "[INFO] $Message" }
function Write-WarnLine([string]$Message) { Write-Host "[WARN] $Message" }
function Write-PassLine([string]$Message) { Write-Host "[PASS] $Message" }
function Write-FailLine([string]$Message) { Write-Host "[FAIL] $Message" }
function Write-Section([string]$Message) {
  Write-Host ''
  Write-Host '============================================================'
  Write-Host "  $Message"
  Write-Host '============================================================'
}
function Show-Help {
  @(
    'Usage:',
    '  deploy\windows\api-scenario-runner.bat',
    '  deploy\windows\api-scenario-runner.bat --help',
    '',
    'Interactive end-to-end API test wizard.',
    'The script asks simple yes/no and quantity questions, then runs',
    'the scenarios from the API guide automatically and writes a report.',
    '',
    'Report output:',
    '  deploy\windows\api-scenario-report-latest.txt'
  ) | ForEach-Object { Write-Host $_ }
}
function Load-KeyValueFile([string]$Path) {
  $data = @{}
  if (-not (Test-Path -LiteralPath $Path)) { return $data }
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    if ($line.TrimStart().StartsWith('#')) { continue }
    $idx = $line.IndexOf('=')
    if ($idx -lt 1) { continue }
    $key = $line.Substring(0, $idx).Trim()
    $value = $line.Substring($idx + 1)
    if ($key) { $data[$key] = $value }
  }
  return $data
}
function Prompt-Text([string]$Message, [string]$Default = '', [switch]$AllowEmpty) {
  while ($true) {
    $suffix = if ($Default) { " [$Default]" } else { '' }
    $value = Read-Host "$Message$suffix"
    if ([string]::IsNullOrWhiteSpace($value)) {
      if ($Default) { return $Default }
      if ($AllowEmpty) { return '' }
      Write-WarnLine 'Bos birakamazsiniz.'
      continue
    }
    return $value.Trim()
  }
}
function Prompt-Secret([string]$Message) {
  while ($true) {
    $secure = Read-Host $Message -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
      $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    }
    if (-not [string]::IsNullOrWhiteSpace($value)) { return $value }
    Write-WarnLine 'Bos birakamazsiniz.'
  }
}
function Prompt-YesNo([string]$Message, [bool]$Default = $true) {
  $defaultLabel = if ($Default) { 'E' } else { 'H' }
  while ($true) {
    $value = Read-Host "$Message [E/H] (Varsayilan: $defaultLabel)"
    if ([string]::IsNullOrWhiteSpace($value)) { return $Default }
    switch -Regex ($value.Trim().ToLower()) {
      '^(e|evet|y|yes|1)$' { return $true }
      '^(h|hayir|n|no|0)$' { return $false }
      default { Write-WarnLine 'Lutfen E veya H girin.' }
    }
  }
}
function Prompt-Int([string]$Message, [int]$Default, [int]$Min = 0) {
  while ($true) {
    $value = Read-Host "$Message [$Default]"
    if ([string]::IsNullOrWhiteSpace($value)) { return $Default }
    $parsed = 0
    if ([int]::TryParse($value.Trim(), [ref]$parsed) -and $parsed -ge $Min) {
      return $parsed
    }
    Write-WarnLine "Lutfen $Min veya daha buyuk bir tam sayi girin."
  }
}
function Normalize-BaseUrl([string]$Value) {
  $url = $Value.Trim()
  if (-not $url) { throw 'Base URL bos olamaz.' }
  if ($url -notmatch '^https?://') { $url = "http://$url" }
  $url = $url.TrimEnd('/')
  if ($url -notmatch '/api$') { $url = "$url/api" }
  return $url
}
function Convert-JsonSafe([string]$Text) {
  if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
  $trim = $Text.Trim()
  if ($trim.StartsWith('{') -or $trim.StartsWith('[')) {
    try { return $trim | ConvertFrom-Json } catch { return $trim }
  }
  return $trim
}
function Invoke-ApiRequest {
  param(
    [Parameter(Mandatory = $true)][string]$Method,
    [Parameter(Mandatory = $true)][string]$Path,
    $Body,
    [string]$Token,
    [int[]]$AllowedStatusCodes = @(200, 201, 204)
  )

  $uri = if ($Path -match '^https?://') { $Path } else { "$($script:BaseUrl.TrimEnd('/'))/$($Path.TrimStart('/'))" }
  $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($Method.ToUpperInvariant()), $uri)
  $request.Headers.Accept.Clear()
  [void]$request.Headers.Accept.Add([System.Net.Http.Headers.MediaTypeWithQualityHeaderValue]::new('application/json'))
  if ($Token) {
    $request.Headers.Authorization = [System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $Token)
  }
  if ($null -ne $Body) {
    $json = $Body | ConvertTo-Json -Depth 20
    $request.Content = [System.Net.Http.StringContent]::new($json, [System.Text.Encoding]::UTF8, 'application/json')
  }
  $response = $script:HttpClient.SendAsync($request).GetAwaiter().GetResult()
  $content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  $data = Convert-JsonSafe $content
  $statusCode = [int]$response.StatusCode
  if ($AllowedStatusCodes -notcontains $statusCode) {
    $errorText = if ([string]::IsNullOrWhiteSpace($content)) { "HTTP $statusCode" } else { "HTTP $statusCode - $content" }
    throw $errorText
  }
  [pscustomobject]@{
    Uri        = $uri
    StatusCode = $statusCode
    Raw        = $content
    Data       = $data
  }
}
function Add-Result([string]$Name, [string]$Status, [string]$Details = '') {
  $script:Results.Add([pscustomobject]@{
    Name = $Name
    Status = $Status
    Details = $Details
  }) | Out-Null
}
function Invoke-Step {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][scriptblock]$Action,
    [switch]$ContinueOnError,
    [switch]$ExpectFailure
  )

  Write-Info $Name
  try {
    $result = & $Action
    if ($ExpectFailure) {
      Add-Result -Name $Name -Status 'FAIL' -Details 'Expected failure did not happen.'
      throw 'Expected failure did not happen.'
    }
    Add-Result -Name $Name -Status 'PASS'
    Write-PassLine $Name
    return $result
  } catch {
    $message = $_.Exception.Message
    if ($ExpectFailure) {
      Add-Result -Name $Name -Status 'PASS' -Details "Beklenen hata: $message"
      Write-PassLine "$Name (beklenen hata alindi)"
      return $null
    }
    Add-Result -Name $Name -Status 'FAIL' -Details $message
    Write-FailLine "$Name -> $message"
    if (-not $ContinueOnError) { throw }
    return $null
  }
}
function Save-Report {
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add("Run started: $($script:RunStartedAt.ToString('yyyy-MM-dd HH:mm:ss'))")
  $lines.Add("Run ended  : $((Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))")
  $lines.Add("Base URL   : $script:BaseUrl")
  $lines.Add('')
  $lines.Add('Settings:')
  foreach ($entry in $script:Settings.GetEnumerator()) {
    if ($entry.Key -eq 'AdminPassword') { continue }
    $lines.Add("- $($entry.Key): $($entry.Value)")
  }
  $lines.Add('')
  $lines.Add('Generated entities:')
  foreach ($entry in $script:State.GetEnumerator()) {
    if ($entry.Key -in @('AdminAccessToken', 'AdminRefreshToken', 'UserAccessToken', 'UserRefreshToken', 'UserPassword')) { continue }
    $value = $entry.Value
    if ($value -is [System.Collections.IEnumerable] -and -not ($value -is [string])) {
      $joined = (($value | ForEach-Object { [string]$_ }) -join ', ')
      $lines.Add("- $($entry.Key): $joined")
    } else {
      $lines.Add("- $($entry.Key): $value")
    }
  }
  $lines.Add('')
  $lines.Add('Step results:')
  foreach ($result in $script:Results) {
    $line = "- [$($result.Status)] $($result.Name)"
    if ($result.Details) { $line += " -> $($result.Details)" }
    $lines.Add($line)
  }
  [System.IO.File]::WriteAllLines($script:ReportPath, $lines, [System.Text.Encoding]::ASCII)
}
function Get-RoleByName($Roles, [string]$Name) {
  return $Roles | Where-Object { $_.name -eq $Name } | Select-Object -First 1
}
function Ensure-AuthTokens($AuthResponse, [string]$Prefix) {
  if (-not $AuthResponse.user -or -not $AuthResponse.accessToken -or -not $AuthResponse.refreshToken) {
    throw "$Prefix auth response missing expected fields."
  }
}

$script:HelpMode = $CliArgs -contains '--help' -or $CliArgs -contains '-Help' -or $CliArgs -contains '/?'
if ($script:HelpMode) { Show-Help; exit 0 }

$script:ScriptDir = Split-Path -Parent $PSCommandPath
$script:ProjectRoot = (Resolve-Path (Join-Path $script:ScriptDir '..\..')).Path
$script:SummaryPath = Join-Path $script:ProjectRoot 'deploy\windows\setup-summary.txt'
$script:EnvProductionPath = Join-Path $script:ProjectRoot '.env.production'
$script:ReportPath = Join-Path $script:ProjectRoot 'deploy\windows\api-scenario-report-latest.txt'
$script:RunStartedAt = Get-Date
$script:Results = New-Object System.Collections.Generic.List[object]
$script:State = [ordered]@{}
$script:Settings = [ordered]@{}
$summary = Load-KeyValueFile $script:SummaryPath
$envProduction = Load-KeyValueFile $script:EnvProductionPath

$defaultPort = if ($summary.ContainsKey('APP_PORT')) { $summary['APP_PORT'] } else { '3000' }
$defaultBaseUrl = "http://localhost:$defaultPort/api"
$defaultAdminEmail = if ($summary.ContainsKey('ADMIN_EMAIL')) { $summary['ADMIN_EMAIL'] } elseif ($envProduction.ContainsKey('ADMIN_EMAIL')) { $envProduction['ADMIN_EMAIL'] } else { 'admin@localhost' }
$storedAdminPassword = if ($summary.ContainsKey('ADMIN_PASSWORD')) { $summary['ADMIN_PASSWORD'] } elseif ($envProduction.ContainsKey('ADMIN_PASSWORD')) { $envProduction['ADMIN_PASSWORD'] } else { '' }
$defaultBaseInput = Prompt-Text -Message 'Base URL girin' -Default $defaultBaseUrl
$script:BaseUrl = Normalize-BaseUrl $defaultBaseInput
$script:Settings['BaseUrl'] = $script:BaseUrl
$script:Settings['RunCustomRoleScenario'] = Prompt-YesNo -Message 'Ozel rol olusturma ve yetki guncelleme testi yapilsin mi?' -Default $true
$script:Settings['RunPhotoScenario'] = Prompt-YesNo -Message 'Urun fotografi ekleme ve siralama testi yapilsin mi?' -Default $true
$script:Settings['RunCommentDeleteScenario'] = Prompt-YesNo -Message 'Yorum silme testi de yapilsin mi?' -Default $true
$script:Settings['RunCartEndpointExtras'] = Prompt-YesNo -Message 'Sepetten tek urun silme ve sepet temizleme testleri de yapilsin mi?' -Default $true
$script:Settings['RunSecondOrderScenario'] = Prompt-YesNo -Message 'Ikinci siparis acip admin status guncelleme testi yapilsin mi?' -Default $true
$script:Settings['RunLogoutScenario'] = Prompt-YesNo -Message 'Logout ve logout-all testleri yapilsin mi?' -Default $true
$script:Settings['RunBestEffortCleanup'] = Prompt-YesNo -Message 'Senaryo sonunda mumkun olan veriler temizlensin mi?' -Default $false
$script:Settings['InitialCartQuantity'] = Prompt-Int -Message 'Sepete ilk eklenecek adet' -Default 2 -Min 1
$script:Settings['UpdatedCartQuantity'] = Prompt-Int -Message 'Sepette guncellenecek adet' -Default 3 -Min 1
$script:Settings['ProductStockQuantity'] = Prompt-Int -Message 'Olusturulacak urunun stok adedi' -Default 25 -Min 2
$script:Settings['TestUserPassword'] = Prompt-Text -Message 'Test kullanicisi sifresi' -Default 'User12345!'
$script:State['UserPassword'] = $script:Settings['TestUserPassword']
$script:Settings['AdminEmail'] = Prompt-Text -Message 'Admin e-posta' -Default $defaultAdminEmail
$script:Settings['AdminPassword'] = if ($storedAdminPassword -and (Prompt-YesNo -Message 'setup-summary.txt icindeki admin sifresi kullanilsin mi?' -Default $true)) { $storedAdminPassword } else { Prompt-Secret -Message 'Admin sifresi girin' }

$script:HttpClient = [System.Net.Http.HttpClient]::new()
$script:HttpClient.Timeout = [TimeSpan]::FromSeconds(60)

$runSuffix = Get-Date -Format 'yyyyMMddHHmmss'
$script:State['ScenarioSuffix'] = $runSuffix
$script:State['TestUsername'] = "scenario$runSuffix"
$script:State['TestEmail'] = "scenario$runSuffix@example.com"
$script:State['CategoryName'] = "Scenario Category $runSuffix"
$script:State['CategorySlug'] = "scenario-category-$runSuffix"
$script:State['ProductName'] = "Scenario Product $runSuffix"
$script:State['ProductSlug'] = "scenario-product-$runSuffix"
$script:State['CustomRoleName'] = "SUPPORT_AGENT_$runSuffix"
$script:State['CreatedOrderIds'] = @()

Write-Section 'API Scenario Runner'
Write-Info "Project root : $script:ProjectRoot"
Write-Info "Base URL     : $script:BaseUrl"
Write-Info "Report file  : $script:ReportPath"

try {
  $adminLogin = Invoke-Step -Name 'Admin login' -Action {
    $response = Invoke-ApiRequest -Method 'POST' -Path '/auth/login' -Body @{
      emailOrUsername = $script:Settings['AdminEmail']
      password = $script:Settings['AdminPassword']
    }
    Ensure-AuthTokens -AuthResponse $response.Data -Prefix 'Admin'
    $script:State['AdminAccessToken'] = $response.Data.accessToken
    $script:State['AdminRefreshToken'] = $response.Data.refreshToken
    $script:State['AdminUserId'] = $response.Data.user.id
    $script:State['AdminUsername'] = $response.Data.user.username
    $response.Data
  }

  Invoke-Step -Name 'Admin me' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/auth/me' -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  $registerResponse = Invoke-Step -Name 'Register test user' -Action {
    $response = Invoke-ApiRequest -Method 'POST' -Path '/auth/register' -Body @{
      firstName = 'Scenario'
      lastName = 'User'
      username = $script:State['TestUsername']
      email = $script:State['TestEmail']
      password = $script:State['UserPassword']
    }
    Ensure-AuthTokens -AuthResponse $response.Data -Prefix 'User'
    $script:State['UserAccessToken'] = $response.Data.accessToken
    $script:State['UserRefreshToken'] = $response.Data.refreshToken
    $script:State['UserId'] = $response.Data.user.id
    $response.Data
  }

  Invoke-Step -Name 'User me' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/auth/me' -Token $script:State['UserAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'User list users (own scope expected)' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/users' -Token $script:State['UserAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'User updates own profile' -Action {
    (Invoke-ApiRequest -Method 'PATCH' -Path "/users/$($script:State['UserId'])" -Token $script:State['UserAccessToken'] -Body @{
      firstName = 'ScenarioUpdated'
      lastName = 'UserUpdated'
    }).Data
  } | Out-Null

  $oldRefreshToken = $script:State['UserRefreshToken']
  Invoke-Step -Name 'User refresh token rotation' -Action {
    $response = Invoke-ApiRequest -Method 'POST' -Path '/auth/refresh' -Body @{ refreshToken = $script:State['UserRefreshToken'] }
    Ensure-AuthTokens -AuthResponse $response.Data -Prefix 'Refresh'
    $script:State['UserAccessToken'] = $response.Data.accessToken
    $script:State['UserRefreshToken'] = $response.Data.refreshToken
    $response.Data
  } | Out-Null

  Invoke-Step -Name 'Old refresh token is rejected' -Action {
    Invoke-ApiRequest -Method 'POST' -Path '/auth/refresh' -Body @{ refreshToken = $oldRefreshToken }
  } -ExpectFailure | Out-Null

  Invoke-Step -Name 'User re-login after refresh rotation check' -Action {
    $response = Invoke-ApiRequest -Method 'POST' -Path '/auth/login' -Body @{
      emailOrUsername = $script:State['TestEmail']
      password = $script:State['UserPassword']
    }
    Ensure-AuthTokens -AuthResponse $response.Data -Prefix 'User relogin'
    $script:State['UserAccessToken'] = $response.Data.accessToken
    $script:State['UserRefreshToken'] = $response.Data.refreshToken
    $script:State['UserId'] = $response.Data.user.id
    $response.Data
  } | Out-Null

  $roles = Invoke-Step -Name 'List roles' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/roles' -Token $script:State['AdminAccessToken']).Data
  }
  $userRole = Get-RoleByName -Roles $roles -Name 'USER'
  $moderatorRole = Get-RoleByName -Roles $roles -Name 'MODERATOR'
  $adminRole = Get-RoleByName -Roles $roles -Name 'ADMIN'
  if (-not $userRole -or -not $moderatorRole -or -not $adminRole) {
    throw 'Default roles USER, MODERATOR, ADMIN could not be found.'
  }
  $script:State['UserRoleId'] = $userRole.id
  $script:State['ModeratorRoleId'] = $moderatorRole.id
  $script:State['AdminRoleId'] = $adminRole.id

  if ($script:Settings['RunCustomRoleScenario']) {
    $customRole = Invoke-Step -Name 'Create custom role' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/roles' -Token $script:State['AdminAccessToken'] -Body @{
        name = $script:State['CustomRoleName']
        permissionKeys = @(
          'products:read',
          'categories:read',
          'comments:read',
          'orders:read:any'
        )
      }).Data
    }
    $script:State['CustomRoleId'] = $customRole.id
    Invoke-Step -Name 'Update custom role permissions' -Action {
      (Invoke-ApiRequest -Method 'PATCH' -Path "/roles/$($script:State['CustomRoleId'])/permissions" -Token $script:State['AdminAccessToken'] -Body @{
        permissionKeys = @(
          'products:read',
          'categories:read',
          'comments:read'
        )
      }).Data
    } | Out-Null
  }

  Invoke-Step -Name 'Assign USER and MODERATOR roles to test user' -Action {
    (Invoke-ApiRequest -Method 'PATCH' -Path "/users/$($script:State['UserId'])/roles" -Token $script:State['AdminAccessToken'] -Body @{
      roleIds = @($script:State['UserRoleId'], $script:State['ModeratorRoleId'])
    }).Data
  } | Out-Null

  Invoke-Step -Name 'Admin get updated user' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path "/users/$($script:State['UserId'])" -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  $category = Invoke-Step -Name 'Create category' -Action {
    (Invoke-ApiRequest -Method 'POST' -Path '/categories' -Token $script:State['AdminAccessToken'] -Body @{
      name = $script:State['CategoryName']
      slug = $script:State['CategorySlug']
      order = 1
    }).Data
  }
  $script:State['CategoryId'] = $category.id

  Invoke-Step -Name 'List categories' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/categories' -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Get category by id' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path "/categories/$($script:State['CategoryId'])" -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Update category' -Action {
    (Invoke-ApiRequest -Method 'PATCH' -Path "/categories/$($script:State['CategoryId'])" -Token $script:State['AdminAccessToken'] -Body @{
      name = "$($script:State['CategoryName']) Updated"
      order = 2
    }).Data
  } | Out-Null

  $product = Invoke-Step -Name 'Create product' -Action {
    (Invoke-ApiRequest -Method 'POST' -Path '/products' -Token $script:State['AdminAccessToken'] -Body @{
      categoryId = $script:State['CategoryId']
      name = $script:State['ProductName']
      slug = $script:State['ProductSlug']
      shortDescription = 'Scenario short description'
      longDescription = 'Scenario long description for automated api testing.'
      price = 499.90
      stockQuantity = $script:Settings['ProductStockQuantity']
    }).Data
  }
  $script:State['ProductId'] = $product.id

  Invoke-Step -Name 'List products' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/products' -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Filter and sort products' -Action {
    $path = "/products?category_id=$($script:State['CategoryId'])&min_price=100&max_price=1000&min_rating=0&sort=price:asc"
    (Invoke-ApiRequest -Method 'GET' -Path $path -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Get product by id' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path "/products/$($script:State['ProductId'])" -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Update product' -Action {
    (Invoke-ApiRequest -Method 'PATCH' -Path "/products/$($script:State['ProductId'])" -Token $script:State['AdminAccessToken'] -Body @{
      price = 549.90
      stockQuantity = $script:Settings['ProductStockQuantity']
    }).Data
  } | Out-Null

  if ($script:Settings['RunPhotoScenario']) {
    $photo1 = Invoke-Step -Name 'Create product photo 1' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/product-photos' -Token $script:State['AdminAccessToken'] -Body @{
        productId = $script:State['ProductId']
        url = "https://example.com/$($script:State['ProductSlug'])-1.jpg"
        size = 102400
      }).Data
    }
    $photo2 = Invoke-Step -Name 'Create product photo 2' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/product-photos' -Token $script:State['AdminAccessToken'] -Body @{
        productId = $script:State['ProductId']
        url = "https://example.com/$($script:State['ProductSlug'])-2.jpg"
        size = 112400
      }).Data
    }
    $script:State['PhotoIds'] = @($photo1.id, $photo2.id)
    Invoke-Step -Name 'Reorder photos and set second as primary' -Action {
      (Invoke-ApiRequest -Method 'PATCH' -Path "/product-photos/$($photo2.id)" -Token $script:State['AdminAccessToken'] -Body @{
        order = 1
        isPrimary = $true
      }).Data
    } | Out-Null
  }

  $commentDeleted = $false
  $comment = Invoke-Step -Name 'Create comment as test user' -Action {
    (Invoke-ApiRequest -Method 'POST' -Path '/comments' -Token $script:State['UserAccessToken'] -Body @{
      productId = $script:State['ProductId']
      title = 'Scenario comment'
      content = 'Automated scenario comment content.'
      rating = 5
    }).Data
  }
  $script:State['CommentId'] = $comment.id

  Invoke-Step -Name 'List comments' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/comments' -Token $script:State['UserAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Filter comments by product and rating' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path "/comments?product_id=$($script:State['ProductId'])&rating=5" -Token $script:State['UserAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Update comment as owner' -Action {
    (Invoke-ApiRequest -Method 'PATCH' -Path "/comments/$($script:State['CommentId'])" -Token $script:State['UserAccessToken'] -Body @{
      title = 'Scenario comment updated'
      content = 'Updated automated scenario comment.'
      rating = 4
    }).Data
  } | Out-Null

  Invoke-Step -Name 'Filter products by rating after comment update' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/products?min_rating=4&sort=rating:desc' -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  if ($script:Settings['RunCommentDeleteScenario']) {
    Invoke-Step -Name 'Delete comment as owner' -Action {
      (Invoke-ApiRequest -Method 'DELETE' -Path "/comments/$($script:State['CommentId'])" -Token $script:State['UserAccessToken']).Data
    } | Out-Null
    $commentDeleted = $true
  }

  $cartItem = Invoke-Step -Name 'Add product to cart' -Action {
    (Invoke-ApiRequest -Method 'POST' -Path '/cart-items' -Token $script:State['UserAccessToken'] -Body @{
      productId = $script:State['ProductId']
      quantity = $script:Settings['InitialCartQuantity']
    }).Data
  }
  $script:State['CartItemId'] = $cartItem.id

  Invoke-Step -Name 'List cart items' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/cart-items' -Token $script:State['UserAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Update cart item quantity' -Action {
    (Invoke-ApiRequest -Method 'PATCH' -Path "/cart-items/$($script:State['CartItemId'])" -Token $script:State['UserAccessToken'] -Body @{
      quantity = $script:Settings['UpdatedCartQuantity']
    }).Data
  } | Out-Null

  if ($script:Settings['RunCartEndpointExtras']) {
    Invoke-Step -Name 'Delete single cart item' -Action {
      (Invoke-ApiRequest -Method 'DELETE' -Path "/cart-items/$($script:State['CartItemId'])" -Token $script:State['UserAccessToken']).Data
    } | Out-Null

    $cartItem = Invoke-Step -Name 'Re-add product to cart after single delete' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/cart-items' -Token $script:State['UserAccessToken'] -Body @{
        productId = $script:State['ProductId']
        quantity = $script:Settings['InitialCartQuantity']
      }).Data
    }
    $script:State['CartItemId'] = $cartItem.id

    Invoke-Step -Name 'Clear cart' -Action {
      (Invoke-ApiRequest -Method 'DELETE' -Path '/cart-items' -Token $script:State['UserAccessToken']).Data
    } | Out-Null

    $cartItem = Invoke-Step -Name 'Re-add product to cart after clear' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/cart-items' -Token $script:State['UserAccessToken'] -Body @{
        productId = $script:State['ProductId']
        quantity = $script:Settings['InitialCartQuantity']
      }).Data
    }
    $script:State['CartItemId'] = $cartItem.id
  }

  $firstOrder = Invoke-Step -Name 'Create order from cart' -Action {
    (Invoke-ApiRequest -Method 'POST' -Path '/orders' -Token $script:State['UserAccessToken']).Data
  }
  $script:State['FirstOrderId'] = $firstOrder.id
  $script:State['CreatedOrderIds'] = @($firstOrder.id)

  Invoke-Step -Name 'List orders as test user' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/orders' -Token $script:State['UserAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'List orders as admin' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/orders' -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Get first order as user' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path "/orders/$($script:State['FirstOrderId'])" -Token $script:State['UserAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Get first order as admin' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path "/orders/$($script:State['FirstOrderId'])" -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'User cancels own order' -Action {
    (Invoke-ApiRequest -Method 'PATCH' -Path "/orders/$($script:State['FirstOrderId'])" -Token $script:State['UserAccessToken'] -Body @{
      status = 'CANCELLED'
    }).Data
  } | Out-Null

  if ($script:Settings['RunSecondOrderScenario']) {
    Invoke-Step -Name 'Add product to cart for second order' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/cart-items' -Token $script:State['UserAccessToken'] -Body @{
        productId = $script:State['ProductId']
        quantity = 1
      }).Data
    } | Out-Null

    $secondOrder = Invoke-Step -Name 'Create second order' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/orders' -Token $script:State['UserAccessToken']).Data
    }
    $script:State['SecondOrderId'] = $secondOrder.id
    $script:State['CreatedOrderIds'] = @($script:State['CreatedOrderIds'] + $secondOrder.id)

    Invoke-Step -Name 'Admin marks second order as PAID' -Action {
      (Invoke-ApiRequest -Method 'PATCH' -Path "/orders/$($script:State['SecondOrderId'])" -Token $script:State['AdminAccessToken'] -Body @{
        status = 'PAID'
      }).Data
    } | Out-Null
  }

  Invoke-Step -Name 'Admin list users (full scope)' -Action {
    (Invoke-ApiRequest -Method 'GET' -Path '/users' -Token $script:State['AdminAccessToken']).Data
  } | Out-Null

  Invoke-Step -Name 'Admin updates test user email' -Action {
    (Invoke-ApiRequest -Method 'PATCH' -Path "/users/$($script:State['UserId'])" -Token $script:State['AdminAccessToken'] -Body @{
      email = "updated-$($script:State['TestEmail'])"
    }).Data
  } | Out-Null
  $script:State['UpdatedTestEmail'] = "updated-$($script:State['TestEmail'])"

  if ($script:Settings['RunBestEffortCleanup']) {
    Write-Section 'Best-effort cleanup'

    if (-not $commentDeleted -and $script:State['CommentId']) {
      Invoke-Step -Name 'Cleanup remaining comment' -Action {
        (Invoke-ApiRequest -Method 'DELETE' -Path "/comments/$($script:State['CommentId'])" -Token $script:State['UserAccessToken']).Data
      } -ContinueOnError | Out-Null
    }

    Invoke-Step -Name 'Cleanup clear cart' -Action {
      (Invoke-ApiRequest -Method 'DELETE' -Path '/cart-items' -Token $script:State['UserAccessToken']).Data
    } -ContinueOnError | Out-Null

    if ($script:State['PhotoIds']) {
      foreach ($photoId in $script:State['PhotoIds']) {
        Invoke-Step -Name "Cleanup delete photo $photoId" -Action {
          (Invoke-ApiRequest -Method 'DELETE' -Path "/product-photos/$photoId" -Token $script:State['AdminAccessToken']).Data
        } -ContinueOnError | Out-Null
      }
    }

    if (@($script:State['CreatedOrderIds']).Count -eq 0 -and $script:State['ProductId']) {
      Invoke-Step -Name 'Cleanup delete product' -Action {
        (Invoke-ApiRequest -Method 'DELETE' -Path "/products/$($script:State['ProductId'])" -Token $script:State['AdminAccessToken']).Data
      } -ContinueOnError | Out-Null

      Invoke-Step -Name 'Cleanup delete category' -Action {
        (Invoke-ApiRequest -Method 'DELETE' -Path "/categories/$($script:State['CategoryId'])" -Token $script:State['AdminAccessToken']).Data
      } -ContinueOnError | Out-Null
    } else {
      Write-WarnLine 'Siparis olustugu icin product/category silinmedi. OrderItem -> Product iliskisi restrict.'
      Add-Result -Name 'Cleanup note' -Status 'INFO' -Details 'Orders exist; product/category kept.'
    }
  }

  if ($script:Settings['RunLogoutScenario']) {
    Write-Section 'Logout scenarios'

    Invoke-Step -Name 'User logout current session' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/auth/logout' -Token $script:State['UserAccessToken']).Data
    } | Out-Null

    Invoke-Step -Name 'User login again after logout' -Action {
      $response = Invoke-ApiRequest -Method 'POST' -Path '/auth/login' -Body @{
        emailOrUsername = $script:State['UpdatedTestEmail']
        password = $script:State['UserPassword']
      }
      Ensure-AuthTokens -AuthResponse $response.Data -Prefix 'User relogin'
      $script:State['UserAccessToken'] = $response.Data.accessToken
      $script:State['UserRefreshToken'] = $response.Data.refreshToken
      $response.Data
    } | Out-Null

    Invoke-Step -Name 'User logout-all' -Action {
      (Invoke-ApiRequest -Method 'POST' -Path '/auth/logout-all' -Token $script:State['UserAccessToken']).Data
    } | Out-Null
  }

  Write-Section 'Scenario summary'
  $passCount = @($script:Results | Where-Object { $_.Status -eq 'PASS' }).Count
  $failCount = @($script:Results | Where-Object { $_.Status -eq 'FAIL' }).Count
  $infoCount = @($script:Results | Where-Object { $_.Status -eq 'INFO' }).Count
  Write-Info "PASS : $passCount"
  Write-Info "FAIL : $failCount"
  Write-Info "INFO : $infoCount"
  Write-Info "Report file: $script:ReportPath"
  Write-Host ''
  $script:Results | Format-Table -AutoSize | Out-Host
  Save-Report
  exit 0
} catch {
  Write-Host ''
  Write-FailLine $_.Exception.Message
  Save-Report
  exit 1
} finally {
  if ($script:HttpClient) { $script:HttpClient.Dispose() }
}
