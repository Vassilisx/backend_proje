# E-Commerce Backend - Stage 3

NestJS + Express + Prisma + PostgreSQL ile kurulan ucuncu backend asamasi.

## Kurulum

1. `cmd /c npm install`
2. `docker compose up -d postgres`
3. `cmd /c npx prisma migrate dev --name init`
4. `cmd /c npm run prisma:generate`
5. `cmd /c npm run start:dev`

Uygulama varsayilan olarak `http://localhost:3000/api` altinda calisir.

## Windows VDS Deploy

Docker kullanmadan sifir bir Windows VDS uzerinde kurulum icin
`deploy/windows/bootstrap-vds.bat` betigi eklendi.

Bu betik:

- Node.js LTS kurar
- PostgreSQL kurar
- PostgreSQL network ayarlarini yapar
- `.env.production` dosyasini olusturur
- veritabani kullanicisi ve veritabanini hazirlar
- Prisma migration calistirir
- varsayilan `ADMIN` kullanicisini olusturur
- projeyi build eder
- port icin firewall rule acar
- uygulamayi Windows acilisinda kaldiran bir startup task kaydeder

Startup runner dosyasi `deploy/windows/run-production.bat` altindadir.

Temiz VDS uzerinde yonetici olarak:

1. `cd /d C:\path\to\backend_1_2_3`
2. `deploy\windows\bootstrap-vds.bat`

Mevcut kurulumu sifirlayip ayni komutta bastan kurmak icin:

- `deploy\windows\bootstrap-vds.bat --reset`

Isterseniz once yardim ekrani icin:

- `deploy\windows\bootstrap-vds.bat --help`

Ornek production env sablonu: `.env.production.example`

Varsayilan davranis:

- uygulama portu otomatik olarak Windows Firewall'da acilir
- PostgreSQL sadece local erisim icin ayarlanir
- ilk admin hesabi otomatik uretilir
- script tekrar calistirildiginda mevcut durumu kontrol edip eksikleri tamamlar
- `--reset` kullanilirsa app task, app process, firewall rule, env, log, dist ve uygulama veritabani temizlenip yeniden kurulur

PostgreSQL portunu disariya acmak isterseniz kurulumdan once:

- `set EXPOSE_DB_PORT=1`
- istege bagli: `set DB_ALLOWED_CIDR=1.2.3.4/32`

Ardindan `deploy\windows\bootstrap-vds.bat` calistirabilirsiniz.

## Ortam Degiskenleri

`.env` dosyasi gelistirme icin varsayilan degerlerle eklendi. Ornek degerler `.env.example` icinde de yer alir.

## Endpointler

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

Kullanicilar artik `roles` listesi ile doner. Eski uyumluluk icin `role` alani da
ilk role name olarak korunur.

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

`GET /api/products` endpoint'i su query parametrelerini destekler:

- `categoryId` veya `category_id`
- `minPrice` veya `min_price`
- `maxPrice` veya `max_price`
- `minRating` veya `min_rating`
- `sort=price:asc|desc`
- `sort=rating:asc|desc`
- `sort=created_at:asc|desc`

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

`GET /api/comments` endpoint'i `productId` veya `product_id` ve `rating` query parametrelerini destekler.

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

## Authorization

Bu asamada sistem CBAC mantigi ile calisir.

- Permission katalogu kod tarafinda nested ve hardcoded tutulur.
- Rol-permission eslesmesi `roles_permissions` tablosunda saklanir.
- Kullanici-rol eslesmesi `users_roles` tablosunda saklanir.
- Varsayilan roller: `ADMIN`, `MODERATOR`, `USER`
- Yeni kayit olan kullanicilar `USER` rolu ile eslenir.
- `own` / `any` ayrimi gereken endpointlerde servis katmaninda ownership kontrolu vardir.

Temel permission sabitleri [permissions.constants.ts](./src/authorization/permissions.constants.ts)
icindedir.

## Detayli Kullanim

Adim adim test senaryolari icin API_KULLANIM_KILAVUZU.md dosyasina bakin.
Etkilesimli senaryo sihirbazi icin `deploy\windows\api-scenario-runner.bat` dosyasini calistirin.
