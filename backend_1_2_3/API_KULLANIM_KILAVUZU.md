# API Kullanim Kilavuzu

Bu kilavuzdaki adimlari elle yapmak istemezseniz `deploy/windows/api-scenario-runner.bat` araci ayni senaryolari etkilesimli olarak calistirir.

Bu dokuman Windows PowerShell uzerinden API'yi uctan uca test etmek icin hazirlandi.
Tum endpointler `/api` prefix'i ile calisir.

Ornek base URL:

```text
http://91.151.95.213:3000/api
```

Genel kural:

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/refresh`

haricindeki tum endpointler `Authorization: Bearer <accessToken>` ister.

## 1. Hazirlik

VDS uzerinde bootstrap sonrasinda olusan admin bilgilerini su dosyadan alin:

- `deploy/windows/setup-summary.txt`

PowerShell icin once su degiskenleri tanimlayin:

```powershell
$BaseUrl = 'http://91.151.95.213:3000/api'
$AdminEmail = 'admin@localhost'
$AdminPassword = 'BURAYA_ADMIN_PASSWORD'
$UserPassword = 'User12345!'
```

Kullanim boyunca isleri kisaltmak icin su helper'i tanimlayin:

```powershell
function Invoke-Api {
    param(
        [Parameter(Mandatory = $true)][string]$Method,
        [Parameter(Mandatory = $true)][string]$Path,
        [object]$Body,
        [string]$Token
    )

    $params = @{
        Method = $Method
        Uri    = "$BaseUrl$Path"
    }

    if ($Token) {
        $params.Headers = @{ Authorization = "Bearer $Token" }
    }

    if ($null -ne $Body) {
        $params.ContentType = 'application/json'
        $params.Body = ($Body | ConvertTo-Json -Depth 10)
    }

    Invoke-RestMethod @params
}
```

## 2. Admin ile giris yap

```powershell
$AdminAuth = Invoke-Api -Method POST -Path '/auth/login' -Body @{
    emailOrUsername = $AdminEmail
    password        = $AdminPassword
}

$AdminAccessToken = $AdminAuth.accessToken
$AdminRefreshToken = $AdminAuth.refreshToken
$AdminUser = $AdminAuth.user

$AdminAuth
```

Beklenen sonuc:

- `user`
- `accessToken`
- `refreshToken`

`user` nesnesi `roles` alanini da doner.

## 3. Mevcut admin kullanicisini gor

```powershell
Invoke-Api -Method GET -Path '/auth/me' -Token $AdminAccessToken
```

## 4. Test kullanicisi olustur

Register endpoint'i hem kullaniciyi olusturur hem de token verir.

```powershell
$UserRegister = Invoke-Api -Method POST -Path '/auth/register' -Body @{
    firstName = 'Test'
    lastName = 'User'
    username = 'testuser01'
    email = 'testuser01@example.com'
    password = $UserPassword
}

$UserAccessToken = $UserRegister.accessToken
$UserRefreshToken = $UserRegister.refreshToken
$User = $UserRegister.user
$UserId = $User.id

$UserRegister
```

Notlar:

- `username` ve `email` uniq olmalidir.
- Yeni kayit olan kullanici varsayilan olarak `USER` roluyla gelir.

## 5. USER davranisini kontrol et

### 5.1 Kendi profilini gor

```powershell
Invoke-Api -Method GET -Path '/auth/me' -Token $UserAccessToken
```

### 5.2 Kullanici listesi

```powershell
Invoke-Api -Method GET -Path '/users' -Token $UserAccessToken
```

Beklenen davranis:

- `USER` icin genelde sadece kendi kullanicisi gelir.
- `ADMIN` icin tum kullanicilar gelir.

### 5.3 Kendi kullanicisini guncelle

```powershell
Invoke-Api -Method PATCH -Path "/users/$UserId" -Token $UserAccessToken -Body @{
    firstName = 'TestGuncel'
    lastName = 'UserGuncel'
}
```

Istersen burada `password` da gonderebilirsin.

## 6. Roller ve yetkiler

Varsayilan roller:

- `ADMIN`
- `MODERATOR`
- `USER`

### 6.1 Rolleri listele

```powershell
$Roles = Invoke-Api -Method GET -Path '/roles' -Token $AdminAccessToken
$Roles
```

### 6.2 USER rolunu bul

```powershell
$UserRole = $Roles | Where-Object { $_.name -eq 'USER' }
$ModeratorRole = $Roles | Where-Object { $_.name -eq 'MODERATOR' }
$AdminRole = $Roles | Where-Object { $_.name -eq 'ADMIN' }
```

### 6.3 Ozel rol olustur

```powershell
$CustomRole = Invoke-Api -Method POST -Path '/roles' -Token $AdminAccessToken -Body @{
    name = 'SUPPORT_AGENT'
    permissionKeys = @(
        'products:read',
        'categories:read',
        'comments:read',
        'orders:read:any'
    )
}

$CustomRole
```

### 6.4 Bir role yetki guncelle

```powershell
Invoke-Api -Method PATCH -Path "/roles/$($CustomRole.id)/permissions" -Token $AdminAccessToken -Body @{
    permissionKeys = @(
        'products:read',
        'categories:read',
        'comments:read'
    )
}
```

### 6.5 Kullaniciya rol ata

Asagidaki ornek test kullanicisina `USER + MODERATOR` verir.

```powershell
Invoke-Api -Method PATCH -Path "/users/$UserId/roles" -Token $AdminAccessToken -Body @{
    roleIds = @($UserRole.id, $ModeratorRole.id)
}
```

Not:

- `PATCH /users/:id/roles` mevcut role atamalarini silip yeni listeyi yazar.

## 7. Kategori akisi

### 7.1 Kategori olustur

```powershell
$Category = Invoke-Api -Method POST -Path '/categories' -Token $AdminAccessToken -Body @{
    name = 'Elektronik'
    slug = 'elektronik'
    order = 1
}

$CategoryId = $Category.id
$Category
```

### 7.2 Kategorileri listele

```powershell
Invoke-Api -Method GET -Path '/categories' -Token $AdminAccessToken
```

### 7.3 Tek kategori getir

```powershell
Invoke-Api -Method GET -Path "/categories/$CategoryId" -Token $AdminAccessToken
```

### 7.4 Kategori guncelle

```powershell
Invoke-Api -Method PATCH -Path "/categories/$CategoryId" -Token $AdminAccessToken -Body @{
    name = 'Elektronik ve Aksesuar'
    order = 2
}
```

## 8. Urun akisi

### 8.1 Urun olustur

```powershell
$Product = Invoke-Api -Method POST -Path '/products' -Token $AdminAccessToken -Body @{
    categoryId = $CategoryId
    name = 'Kablosuz Mouse'
    slug = 'kablosuz-mouse'
    shortDescription = 'Gunluk kullanim icin kablosuz mouse'
    longDescription = '2.4G baglanti, sessiz tiklama ve uzun pil omru sunar.'
    price = 499.90
    stockQuantity = 25
}

$ProductId = $Product.id
$Product
```

### 8.2 Urunleri listele

```powershell
Invoke-Api -Method GET -Path '/products' -Token $AdminAccessToken
```

### 8.3 Filtre ve siralama dene

```powershell
Invoke-Api -Method GET -Path "/products?category_id=$CategoryId&min_price=100&max_price=1000&min_rating=0&sort=price:asc" -Token $AdminAccessToken
```

Desteklenen query alanlari:

- `categoryId` veya `category_id`
- `minPrice` veya `min_price`
- `maxPrice` veya `max_price`
- `minRating` veya `min_rating`
- `sort=price:asc|desc`
- `sort=rating:asc|desc`
- `sort=created_at:asc|desc`

### 8.4 Tek urun getir

```powershell
Invoke-Api -Method GET -Path "/products/$ProductId" -Token $AdminAccessToken
```

### 8.5 Urun guncelle

```powershell
Invoke-Api -Method PATCH -Path "/products/$ProductId" -Token $AdminAccessToken -Body @{
    price = 549.90
    stockQuantity = 40
}
```

## 9. Urun fotograf akisi

### 9.1 Fotograf ekle

`url` veya `data` alanlarindan biri gonderilmelidir.
Ilk eklenen fotograf otomatik olarak `isPrimary = true` olur.
`order` otomatik verilir.

```powershell
$Photo1 = Invoke-Api -Method POST -Path '/product-photos' -Token $AdminAccessToken -Body @{
    productId = $ProductId
    url = 'https://example.com/mouse-1.jpg'
    size = 102400
}

$Photo2 = Invoke-Api -Method POST -Path '/product-photos' -Token $AdminAccessToken -Body @{
    productId = $ProductId
    url = 'https://example.com/mouse-2.jpg'
    size = 112400
}

$Photo1
$Photo2
```

### 9.2 Fotografi primary yap veya sirasini degistir

```powershell
Invoke-Api -Method PATCH -Path "/product-photos/$($Photo2.id)" -Token $AdminAccessToken -Body @{
    order = 1
    isPrimary = $true
}
```

Notlar:

- `order` veya `isPrimary` alanlarindan en az biri gonderilmelidir.
- Sira degisince diger fotograflarin sirasini sistem otomatik duzeltir.

### 9.3 Fotograf sil

```powershell
Invoke-Api -Method DELETE -Path "/product-photos/$($Photo1.id)" -Token $AdminAccessToken
```

## 10. Yorum akisi

### 10.1 USER ile urune yorum yap

```powershell
$Comment = Invoke-Api -Method POST -Path '/comments' -Token $UserAccessToken -Body @{
    productId = $ProductId
    title = 'Basarili urun'
    content = 'Fiyat performans olarak iyi buldum.'
    rating = 5
}

$CommentId = $Comment.id
$Comment
```

Yorum kurali:

- `content` tek basina dolu olamaz.
- `title = null` ise `content` de `null` olmalidir.

### 10.2 Yorumlari listele

```powershell
Invoke-Api -Method GET -Path '/comments' -Token $UserAccessToken
```

### 10.3 Yorum filtrele

```powershell
Invoke-Api -Method GET -Path "/comments?product_id=$ProductId&rating=5" -Token $UserAccessToken
```

### 10.4 Yorumu guncelle

```powershell
Invoke-Api -Method PATCH -Path "/comments/$CommentId" -Token $UserAccessToken -Body @{
    title = 'Cok basarili urun'
    content = 'Pil omru ve sessizligi bekledigimden iyi.'
    rating = 4
}
```

### 10.5 Yorumu sil

```powershell
Invoke-Api -Method DELETE -Path "/comments/$CommentId" -Token $UserAccessToken
```

## 11. Sepet akisi

### 11.1 Sepete urun ekle

```powershell
$CartItem = Invoke-Api -Method POST -Path '/cart-items' -Token $UserAccessToken -Body @{
    productId = $ProductId
    quantity = 2
}

$CartItemId = $CartItem.id
$CartItem
```

Notlar:

- Ayni urun tekrar eklenirse miktar birlestirilir.
- Stok yetersizse hata doner.

### 11.2 Sepeti listele

```powershell
Invoke-Api -Method GET -Path '/cart-items' -Token $UserAccessToken
```

### 11.3 Sepet miktar guncelle

```powershell
Invoke-Api -Method PATCH -Path "/cart-items/$CartItemId" -Token $UserAccessToken -Body @{
    quantity = 3
}
```

### 11.4 Sepetten tek kalem sil

```powershell
Invoke-Api -Method DELETE -Path "/cart-items/$CartItemId" -Token $UserAccessToken
```

### 11.5 Sepeti tekrar doldur

```powershell
$null = Invoke-Api -Method POST -Path '/cart-items' -Token $UserAccessToken -Body @{
    productId = $ProductId
    quantity = 2
}
```

## 12. Siparis akisi

### 12.1 Sepetten siparis olustur

Bu endpoint body istemez. Aktif kullanicinin sepetindeki urunlerden siparis olusturur.

```powershell
$Order = Invoke-Api -Method POST -Path '/orders' -Token $UserAccessToken
$OrderId = $Order.id
$Order
```

Beklenen davranis:

- Sepet temizlenir.
- Stok dusurulur.
- Siparis `PENDING` status'u ile acilir.

### 12.2 USER kendi siparislerini gorur

```powershell
Invoke-Api -Method GET -Path '/orders' -Token $UserAccessToken
```

### 12.3 ADMIN tum siparisleri gorur

```powershell
Invoke-Api -Method GET -Path '/orders' -Token $AdminAccessToken
```

### 12.4 Siparis detayini getir

```powershell
Invoke-Api -Method GET -Path "/orders/$OrderId" -Token $UserAccessToken
Invoke-Api -Method GET -Path "/orders/$OrderId" -Token $AdminAccessToken
```

### 12.5 USER sadece kendi siparisini CANCELLED yapabilir

```powershell
Invoke-Api -Method PATCH -Path "/orders/$OrderId" -Token $UserAccessToken -Body @{
    status = 'CANCELLED'
}
```

### 12.6 ADMIN siparis statusunu istedigi gibi degistirebilir

Gecerli status degerleri:

- `PENDING`
- `PAID`
- `SHIPPED`
- `DELIVERED`
- `CANCELLED`

```powershell
Invoke-Api -Method PATCH -Path "/orders/$OrderId" -Token $AdminAccessToken -Body @{
    status = 'PAID'
}
```

## 13. Kullanici yonetimi

### 13.1 ADMIN tum kullanicilari listeler

```powershell
$Users = Invoke-Api -Method GET -Path '/users' -Token $AdminAccessToken
$Users
```

### 13.2 ADMIN tek kullanici gorur

```powershell
Invoke-Api -Method GET -Path "/users/$UserId" -Token $AdminAccessToken
```

### 13.3 ADMIN kullaniciyi gunceller

```powershell
Invoke-Api -Method PATCH -Path "/users/$UserId" -Token $AdminAccessToken -Body @{
    email = 'testuser01+updated@example.com'
}
```

## 14. Refresh token rotation testi

Refresh endpoint'i yeni access ve refresh token doner. Eski refresh token tekrar kullanilamaz.

```powershell
$Refreshed = Invoke-Api -Method POST -Path '/auth/refresh' -Body @{
    refreshToken = $UserRefreshToken
}

$UserAccessToken = $Refreshed.accessToken
$UserRefreshToken = $Refreshed.refreshToken
$Refreshed
```

## 15. Logout senaryolari

### 15.1 Mevcut oturumu kapat

```powershell
Invoke-Api -Method POST -Path '/auth/logout' -Token $UserAccessToken
```

### 15.2 Tekrar login ol

```powershell
$UserLogin = Invoke-Api -Method POST -Path '/auth/login' -Body @{
    emailOrUsername = 'testuser01'
    password = $UserPassword
}

$UserAccessToken = $UserLogin.accessToken
$UserRefreshToken = $UserLogin.refreshToken
```

### 15.3 Tum oturumlardan cikis yap

```powershell
Invoke-Api -Method POST -Path '/auth/logout-all' -Token $UserAccessToken
```

## 16. Temizlik senaryosu

Asagidaki silme akisini istersen test sonunda calistirabilirsin:

```powershell
Invoke-Api -Method DELETE -Path "/products/$ProductId" -Token $AdminAccessToken
Invoke-Api -Method DELETE -Path "/categories/$CategoryId" -Token $AdminAccessToken
```

Not:

- Fotograf silme islemini urun silmeden once tek tek test etmek daha dogrudur.
- Siparis ve yorum olusmus urunlerde iliskili veri kurallari devreye girebilir.

## 17. Hata gorursen ilk kontrol listesi

- Base URL dogru mu: `http://VDS_IP:3000/api`
- `Authorization: Bearer <token>` header'i gonderiliyor mu
- Kullanilan token admin mi user mi
- UUID bekleyen alanlara gercek UUID gonderiliyor mu
- `price`, `quantity`, `rating`, `order`, `stockQuantity` alanlari sayisal mi
- `refresh` icin en guncel refresh token mi kullaniliyor

## 18. Hizli endpoint ozeti

### Auth

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/refresh`
- `GET /api/auth/me`
- `POST /api/auth/logout`
- `POST /api/auth/logout-all`

### Users

- `GET /api/users`
- `GET /api/users/:id`
- `PATCH /api/users/:id`
- `PATCH /api/users/:id/roles`

### Roles

- `POST /api/roles`
- `GET /api/roles`
- `GET /api/roles/:id`
- `PATCH /api/roles/:id/permissions`

### Categories

- `POST /api/categories`
- `GET /api/categories`
- `GET /api/categories/:id`
- `PATCH /api/categories/:id`
- `DELETE /api/categories/:id`

### Products

- `POST /api/products`
- `GET /api/products`
- `GET /api/products/:id`
- `PATCH /api/products/:id`
- `DELETE /api/products/:id`

### Product Photos

- `POST /api/product-photos`
- `PATCH /api/product-photos/:id`
- `DELETE /api/product-photos/:id`

### Comments

- `POST /api/comments`
- `GET /api/comments`
- `GET /api/comments/:id`
- `PATCH /api/comments/:id`
- `DELETE /api/comments/:id`

### Cart Items

- `POST /api/cart-items`
- `GET /api/cart-items`
- `PATCH /api/cart-items/:id`
- `DELETE /api/cart-items/:id`
- `DELETE /api/cart-items`

### Orders

- `POST /api/orders`
- `GET /api/orders`
- `GET /api/orders/:id`
- `PATCH /api/orders/:id`