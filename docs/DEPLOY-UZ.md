# JM Board: hozirgi holat va serverga joylash

## 1. Hozirgi holat (14.11.2026)

| Qism                                                     | Holat                                                                                                                                                       |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kod (board, Gross, CEO/Admin sahifalari, dizayn, loglar) | Tayyor, testlar o'tadi, `main` branch'da commit qilingan                                                                                                    |
| Board jadvali (`1PxFsv...`)                              | Today, Yesterday, Gross, validation ko'chirilgan; #REF! yo'q. Board'ning texnik varaqlari (Trucks, Drivers, Dispatchers, Settings, Events...) **hali yo'q** |
| Users jadvali (`1z-BuE...`)                              | Users varag'i bor: `admin` va `ceo` (vaqtinchalik parol, birinchi kirishda almashtiriladi)                                                                  |
| Logs jadvali (`1g9FVt...`)                               | `Logs_2026-11` varag'i bor; server ishga tushgach yozila boshlaydi                                                                                          |
| Gross arxiv jadvali                                      | Tegilmagan (siz aytganingizdek)                                                                                                                             |
| Server                                                   | **Hali yo'q.** Board faqat sizning kompyuteringizda test ma'lumotlari bilan ishlaydi                                                                        |

Ishga tushirishdan oldin qolgan yagona qaror: board ulanganda **Today varag'ini o'z tuzilishida qayta yozadi**
(ma'lumot saqlanadi, eski ko'rinish va formulalar o'rniga board'niki keladi). Shuning uchun avval
**nusxada** sinab ko'rish tavsiya qilinadi (2-bo'lim).

## 2. Haqiqiy ma'lumot bilan xavfsiz ko'rib chiqish (serverdan oldin)

Asl Board jadvaliga tegmasdan, uning nusxasida board'ni o'z kompyuteringizda ishlatib ko'rasiz:

1. Google Drive'da Board jadvalini oching → **File → Make a copy** → nomi "JM Board (sinov)".
2. Nusxani `jm-board-sync@jm-board-514018.iam.gserviceaccount.com` ga **Editor** qilib ulashing.
3. Nusxaning ID'sini menga bering (yoki `.env` da `SHEET_BOARD_ID` ni o'zingiz almashtiring).
4. Keyin men nusxada `setup-sheets` va `migrate` ni bajarib, board'ni ulab ishga tushiraman → http://localhost:3000,
   `admin` bilan kirasiz. Loglar haqiqiy Logs jadvaliga yoziladi.
5. Natija yoqsa, xuddi shu qadamlar asl Board jadvalida bajariladi (yoki nusxaning o'zi asosiy bo'lib qoladi).

## 3. Serverga joylash

### Kerak bo'ladigan narsalar

- **VPS**: Ubuntu 22.04 yoki 24.04, kamida 1 GB RAM, 1 CPU (Hetzner, DigitalOcean, Contabo...; oyiga ~5-6 $).
- **Domen**: masalan `dispatch.joshua-llc.com`. Domen DNS'ida **A yozuvi** → serverning IP manzili.
  (Boshqa domen bo'lsa, `deploy/Caddyfile` birinchi qatorini va `APP_ORIGIN` ni o'zgartiring.)
- Serverga **SSH** kirish (sudo huquqli foydalanuvchi).
- Kompyuteringizda **WSL (Ubuntu)** yoki Linux/Mac terminal: `release.sh` bash, ssh va rsync bilan ishlaydi
  (Windows'ning oddiy PowerShell/Git Bash'ida rsync yo'q).
- `jm-board.json` (service account kaliti) — sizda bor.

### 0. Yangi serverni tayyorlash (root bilan, bir marta)

Server: `87.192.234.132`, SSH port `2429`.

1. Kirish va yangilash: `ssh -p 2429 root@87.192.234.132`, keyin `lsb_release -a` (Ubuntu 22.04/24.04
   bo'lishi kerak) va `apt update && apt -y upgrade && reboot`.
2. Root o'rniga ishlaydigan foydalanuvchi: `adduser deploy` va `usermod -aG sudo deploy`.
3. Kompyuteringizda SSH kalit: `ssh-keygen -t ed25519`, keyin kalitni serverga nusxalash
   (Windows'da `ssh-copy-id` yo'q, shuning uchun `type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh -p 2429 deploy@87.192.234.132 "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys"`).
4. `ssh -p 2429 deploy@87.192.234.132` parolsiz kirishini tekshiring. **Shundan keyingina**
   `/etc/ssh/sshd_config` da `PermitRootLogin no` va `PasswordAuthentication no` qo'ying va
   `sudo systemctl restart ssh` qiling. Eski oynani yopmasdan yangi oynada kirib ko'ring.
5. Kompyuteringizdagi `~/.ssh/config` (WSL ichida ham) ga qisqa nom qo'shing, shunda `release.sh jm` ishlaydi:

```
Host jm
  HostName 87.192.234.132
  Port 2429
  User deploy
```

6. Vaqt zonasi o'zgarmaydi (UTC qoladi, board Central vaqtni o'zi hisoblaydi).
   `install.sh` firewall'da 2429-portni avtomatik ochadi.

### Oddiy yo'l: kodni yuklab, serverning o'zida build qilish (WSL kerak emas)

1. Kompyuterda (PowerShell, loyiha papkasida): `scp -P 2429 data\jm-board-src.tar.gz jm-board.json root@87.192.234.132:/root/`
2. Serverda: `mkdir -p /root/jm-src && tar -xzf /root/jm-board-src.tar.gz -C /root/jm-src && cd /root/jm-src && bash deploy/install.sh`
3. Kalit: `mv /root/jm-board.json /etc/jm-board/sa.json && chown jm-board:jm-board /etc/jm-board/sa.json && chmod 600 /etc/jm-board/sa.json`
4. Sozlamalar: `nano /etc/jm-board/env` (quyidagi 2-qadam).
5. Domen: `nano /etc/caddy/Caddyfile` birinchi qatori, keyin `systemctl reload caddy`.
6. Release: `cd /root/jm-src && bash deploy/server-release.sh`, keyin `systemctl start jm-board-health.timer jm-board-backup.timer`.

Keyingi yangilanishlarda faqat 1 (yangi arxiv), 2 (`tar` qismi) va 6-qadamlar.

### Qadamlar (release.sh bilan, WSL orqali)

**1. Kodni serverga olib borib, bir martalik o'rnatish** (serverda):

```bash
git clone <repo> /tmp/jm-board-src     # yoki loyihani scp bilan nusxalang
sudo bash /tmp/jm-board-src/deploy/install.sh
```

Bu Node.js 22, Caddy (HTTPS sertifikatini o'zi oladi), firewall, swap, systemd xizmatlari, health va
backup taymerlarini o'rnatadi.

**2. Sozlamalar** (serverda):

```bash
sudo nano /etc/jm-board/env
```

`.env.example` dagi maydonlarni to'ldiring: `SHEET_BOARD_ID`, `SHEET_USERS_ID`, `SHEET_LOGS_ID`,
`SHEET_GROSS_ARCHIVE_ID` (arxivga hali yozmaslik uchun **bo'sh qoldiring**), `ADMIN_EMAIL`,
`APP_ORIGIN=https://<domeningiz>`. Qolganlari o'zgarmaydi.

**3. Service account kaliti** (kompyuteringizdan, keyin serverda):

```bash
scp jm-board.json user@SERVER_IP:/tmp/sa.json
```

```bash
sudo mv /tmp/sa.json /etc/jm-board/sa.json && sudo chown jm-board:jm-board /etc/jm-board/sa.json && sudo chmod 600 /etc/jm-board/sa.json
```

**4. Jadvallarni tayyorlash** (bir marta, kompyuteringizdan `.env` bilan; 1-bo'limdagi qaror bilan).
`today-export.txt` — Today'dagi truck va haydovchilar ro'yxati, uni men tayyorlab beraman:

```bash
node --env-file=.env --import tsx tools/setup-sheets/index.ts --dry-run
node --env-file=.env --import tsx tools/setup-sheets/index.ts
node --env-file=.env --import tsx tools/migrate/index.ts --file today-export.txt --dry-run
node --env-file=.env --import tsx tools/migrate/index.ts --file today-export.txt
```

**5. Release** (kompyuteringizdan, WSL terminalida, loyiha papkasida):

```bash
deploy/release.sh user@SERVER_IP
```

Build qiladi, testlarni o'tkazadi, serverga yuklaydi, xizmatni qayta ishga tushiradi; `/health` javob
bermasa avtomatik eski versiyaga qaytaradi.

**6. Taymerlarni yoqish** (serverda, bir marta):

```bash
sudo systemctl start jm-board-health.timer jm-board-backup.timer
```

**7. Tekshirish**: `https://<domeningiz>` → `admin` bilan kiring → yangi parol qo'ying →
Admin → Users'da dispatcher va updater'larni yarating. Logs jadvalida yozuvlar paydo bo'ladi.

### Keyingi yangilanishlar

Kodni o'zgartirgandan keyin faqat `deploy/release.sh user@SERVER_IP`. Orqaga qaytarish:
`sudo /opt/jm-board/current/deploy/rollback.sh`.

### 02.12.2026 yangilanishi: Today asl jadval ko'rinishida

Bu yangilanish Today va Yesterday varaqlarini asl "JM LLC Dispatch board" ko'rinishiga o'tkazadi. Truck
kaliti A ustundan yashirin O ustunga ko'chadi. Tartib muhim:

1. Kompyuterda (PowerShell, loyiha papkasida) yangi arxivni serverga yuboring:
   `scp -P 2429 data\jm-board-src.tar.gz root@87.192.234.132:/root/`
2. Serverda: `tar -xzf /root/jm-board-src.tar.gz -C /root/jm-src && cd /root/jm-src && bash deploy/server-release.sh`
3. Board ishga tushgach (bir necha soniya), u Today va Yesterday'ni o'zi bir marta yangi ko'rinishga
   o'tkazadi. Logs jadvalida `sheets.layout` yozuvi paydo bo'ladi ("Today va Yesterday varaqlari asl
   jadval ko'rinishiga o'tkazildi"). Jadvalni ochib ko'ring.
4. **Faqat shundan keyin**, kompyuterdan himoyalarni (protections) yangi qator va ustunlarga ko'chiring:

```bash
node --env-file=.env --import tsx tools/setup-sheets/index.ts --dry-run
node --env-file=.env --import tsx tools/setup-sheets/index.ts
```

Ko'rinish (shriftlar, ranglar, status va Dispatch ro'yxatlari ranglari bilan) Board'dagi yashirin
"Today style" varag'idan olinadi: bu asl jadval Today'ining nusxasi, u qo'shib qo'yilgan. Asl jadval
ko'rinishi o'zgarsa, uni qayta olish uchun (keyin `setup-sheets`):

```bash
node --env-file=.env --import tsx tools/import-style/index.ts --from <asl jadval ID>
```

Today hali eski ko'rinishda bo'lsa, `setup-sheets` hech narsani o'zgartirmaydi va shuni aytadi: bir
daqiqa kutib, qayta ishga tushiring. Orqaga qaytarilsa (`rollback.sh`), eski versiya jadvalni eski
ko'rinishda qayta yozadi; yangi versiya qayta o'rnatilganda u yana o'zi yangi ko'rinishga o'tkazadi.

### 10.12.2026 yangilanishi: Drivers sahifasida EQ va arxivdan o'chirish

Bu yangilanish uchun sozlama, `.env` yoki `setup-sheets` kerak emas: yangi versiyani qo'yish yetarli
(`deploy/release.sh`). Keyin admin va CEO quyidagilarni qila oladi:

- **EQ.** Drivers sahifasida EQ katagi bosiladi, qiymat yoziladi, Enter bosiladi yoki boshqa joy
  bosiladi. Esc bekor qiladi. Board'dagi EQ ham yangilanadi.
- **O'chirish.** Ishlamaydigan truck avval **Archive truck** bilan arxivlanadi. Keyin **Show archived**
  yoqiladi va o'sha qatorda **Delete** bosiladi. Truck ham, undagi driverlar ham Drivers sahifasidan
  butunlay ketadi. Gross tarixi saqlanadi. Trucks varag'ida qator qoladi: active ustunida `DELETED`
  yoziladi, shuning uchun bu ID yangi truckka berilmaydi.
- **Trucksiz arxivlangan driver.** Ular ilgari hech qayerda ko'rinmasdi. Endi **Show archived**
  yoqilganda "Drivers without a truck" bo'limida **Restore** va **Delete** bilan chiqadi.

Orqaga qaytarilsa (`rollback.sh`), eski versiya `DELETED` trucklarni oddiy arxivlangan truck deb
o'qiydi: ular "Show archived"da yana ko'rinadi, board'ga esa chiqmaydi.

### Gross arxivini ulash (02.12.2026)

Board Gross arxivini ("Gross archive Joshua Meuzelaar LLC") har 15 daqiqada **faqat o'qiydi** va
Gross history'da ko'rsatadi. Arxivga hech narsa yozmaydi: haftalik tab yozish alohida kalit bilan
(`GROSS_ARCHIVE_WRITE`) yoqiladi va u hozircha o'chiq. Tartib muhim:

1. Avval yangi versiyani qo'ying (yuqoridagi 2 ta buyruq). Eski versiya arxiv ID'si qo'yilsa o'zi
   tab yoza boshlardi; yangisi esa faqat o'qiydi.
2. Keyin serverda sozlamalar fayliga arxiv ID'sini yozing:

```bash
sudo nano /etc/jm-board/env
```

`SHEET_GROSS_ARCHIVE_ID=` qatorini shunday qiling (qator bo'lmasa, qo'shing).
`GROSS_ARCHIVE_WRITE` qatorini **qo'shmang**. Haftalik yozish uchun pastdagi 10.12.2026 bo'limiga
qarang: u nusxaga yozadi, asl arxivga emas.

```
SHEET_GROSS_ARCHIVE_ID=1fizu7k-1foMND6PNcul0bykhGjMAu5LhI3BNZte3Xvk
```

3. Saqlab (Ctrl+O, Enter, Ctrl+X), board'ni qayta ishga tushiring:

```bash
sudo systemctl restart jm-board
```

4. Tekshirish: Admin → Metrics'da "Gross archive: 60 weeks read"; Gross history'da "Whole archive"
   tugmasi, "Summarize by: Driver". Logs jadvalida `gross.archive.read` yozuvi chiqadi.

### 10.12.2026: har dushanba o'tgan hafta arxiv nusxasiga yoziladi

Board har dushanba **00:00 Central** (Amerika vaqti) dan keyin 30 soniya ichida o'tgan haftaning
Gross'ini arxiv **nusxasiga** yangi tab qilib yozadi.

- **Tab nomi** jamoanikidek bo'ladi (`30-Nov - 06-Dec`), tab oxiriga qo'shiladi.
- **Ichi jamoa shablonida bo'ladi:**
  - guruh nomi;
  - har driverga 3 qator: summa, mil/holat, load;
  - `C@lc` qatori;
  - o'ngda guruh xulosasi;
  - pastda `Total drivers` va kunlik jami qatorlar;
  - jamilar formula bilan hisoblanadi.
- **Rang va formatlar** nusxadagi eng oxirgi haftalik tabdan olinadi.
- **Asl arxivga** ("Gross archive Joshua Meuzelaar LLC") board hech qachon yozmaydi. ID asl arxivniki
  bo'lsa, yozish o'chiq qoladi. Startup logida
  `GROSS_ARCHIVE_WRITE: refused` chiqadi.

Yoqish:

1. Yangi versiyani qo'ying (`deploy/release.sh`).
2. Nusxani `jm-board-sync@jm-board-514018.iam.gserviceaccount.com` ga **Editor** qilib ulashing.
3. Sozlamalar fayli (`sudo nano /etc/jm-board/env`) da ikkita qator shunday bo'lsin. ID — nusxa
   havolasidagi `/d/` bilan `/edit` orasidagi qism:

```
SHEET_GROSS_ARCHIVE_ID=<nusxaning ID'si>
GROSS_ARCHIVE_WRITE=1
```

4. `sudo systemctl restart jm-board`

Nima bo'ladi:

- **Qaysi haftadan boshlanadi.** Birinchi ishga tushganda board nusxadagi eng yangi haftalik tabni
  topadi (hozir `23-Nov - 29-Nov`) va keyingi haftadan boshlaydi. Yarim daqiqa ichida
  `30-Nov - 06-Dec` tabi paydo bo'ladi, unga board'dagi o'sha hafta Gross'i yoziladi. Keyin har
  dushanba bitta tab qo'shiladi.
- **Board'ning o'sha haftadagi Gross'i to'liq bo'lmasa** (dispetcherlar hali eski jadvalda ishlagan
  bo'lsa), `30-Nov - 06-Dec` da summa kam chiqadi. Asl arxivdagi shu tab bilan solishtiring, u yerda
  Weekly gross $366,183.
  - Asl tab kerak bo'lsa, **yoqishdan oldin** uni nusxaga qo'lda ko'chiring (tabni o'ng tugma bilan
    bosing → Copy to → nusxa) va nomini `30-Nov - 06-Dec` qiling.
  - Shunda board `07-Dec - 13-Dec` dan, ya'ni 14-dekabr dushanbadan boshlaydi.
- **Qo'lda qilingan tab.** Nusxada o'sha hafta tabi allaqachon bo'lsa, board unga tegmaydi va
  "(board)" nusxa ham qo'shmaydi.
- **Admin tuzatishi.** Admin o'tgan haftani tuzatsa, board yaratgan tab qayta yoziladi. Tabga qo'lda
  kiritilgan o'zgarishlar shunda yo'qoladi.
- **Gross history** nusxadagi jamoa tablarini o'qiydi. Board yozgan tablar qayta o'qilmaydi: u
  haftalar board'ning o'z yozuvidan ko'rsatiladi.

Tekshirish: Logs jadvalida `gross.archive` yozuvlari chiqadi:

- "... haftasidan boshlab har dushanba yangi tab yoziladi";
- "30-Nov - 06-Dec haftasining Gross ma'lumoti arxiv faylga yozildi".

Admin → Metrics'da Gross archive yoqilgan va oxirgi hafta ko'rinadi.

Orqaga qaytarishdan (`rollback.sh`) **oldin** `GROSS_ARCHIVE_WRITE=1` qatorini o'chiring. Aks holda
eski versiya nusxaga o'z formatida (`11.30.2026 - 12.06.2026`) tab yoza boshlaydi.

### Save board jadvalini ulash

Save board sahifasi ID'siz ham ishlaydi, lekin unda ma'lumot faqat board ichida saqlanadi. Ma'lumot
Google Sheet'ga ham yozilishi uchun:

1. Google Sheet'da **Share** tugmasini bosing va service account email'iga **Editor** huquqini bering
   (email Admin → Metrics sahifasida ko'rsatiladi).
2. Serverda sozlamalar faylini oching:

```bash
sudo nano /etc/jm-board/env
```

Fayl oxiriga shu qatorni qo'shing:

```
SHEET_SAVE_BOARD_ID=1cpR8C7i5n1A2wB-hDOt5J9QFl6YhB6B0-fwmg0WSZyo
```

3. Saqlang (Ctrl+O, Enter, Ctrl+X) va board'ni qayta ishga tushiring:

```bash
sudo systemctl restart jm-board
```

4. Tekshirish: biror dispetcher Save board'ga birinchi yukni qo'shgandan keyin 30 soniya ichida
   jadvalda shu dispetcher nomi bilan tab paydo bo'ladi. Bo'sh "Sheet1" o'zi o'chadi.

Save board sahifasi bo'sh bo'lsa, CEO yoki admin bo'lib kiring. Sahifa tepasida qizil qutida nima
qilish kerakligi yoziladi:

- **"add SHEET_SAVE_BOARD_ID…"**: 2–3-qadamlar bajarilmagan.
- **"Share it with … as Editor"**: jadval service account'ga ochilmagan. 1-qadamni bajaring.
  Qutida email to'liq yoziladi. Bir daqiqa ichida tablardagi qatorlar sahifaga chiqadi; restart
  kerak emas.
- **"was not found"**: `SHEET_SAVE_BOARD_ID` noto'g'ri yozilgan.

#### Eski Save Board'ni ko'chirish (bir marta)

Eski "JM LLC Dispatch board" jadvalidagi **Save Board** tabini yangi board'ga ko'chirish uchun:

1. Eski jadvalda **Save Board** tabini oching. **File → Download → Comma-separated values (.csv)**
   ni bosing.
   - Yoki eski jadvalni service account email'iga **Viewer** huquqi bilan Share qiling va havolasini
     ishlating. Buning uchun jadval egasi kerak bo'ladi.
2. Board'ga CEO yoki admin bo'lib kiring. **Save board → Import old board** tugmasini bosing.
3. CSV faylni tanlang yoki havolani qo'ying. **Check** tugmasini bosing. Hisobotda har bir
   dispetcher uchun qatorlar soni chiqadi. Tushib qolgan qatorlar va tuzatilgan qatorlar ham
   alohida ko'rsatiladi.
4. **Import N rows** tugmasini bosing. Har bir qator o'z dispetcherining guruhiga tushadi.
   30 soniya ichida yangi jadvalda har bir dispetcher uchun o'z tabi yoziladi.

Agar yangi jadvalda dispetcher tablari board ulanmasdan oldin to'ldirilgan bo'lsa (masalan, eski
qatorlar o'sha tablarga ko'chirib qo'yilgan bo'lsa), import tugmasi shart emas. Board ulangandan
keyin birinchi sinxronda har bir dispetcherning tabidagi qatorlarni o'zi o'qib oladi. Shundan
keyin bu qatorlar Save board sahifasida ham ko'rinadi.
Qayta import qilsangiz, avval import qilingan qatorlar ikkinchi marta qo'shilmaydi. Faqat yangilari
qo'shiladi.

Old board'dagi dispetcher ismi board'dagi guruh nomiga mos kelishi kerak. Katta-kichik harf farq
qilmaydi. Masalan, "Bob" ismi "BOB/GEORGE" guruhiga ham tushadi. Board'da guruhi yo'q dispetcherning
qatorlari tushib qoladi va hisobotda ko'rsatiladi. Kerak bo'lsa, guruhni yarating va importni yana
bir marta bosing.

### Datatruck havolalarini yoqish

Datatruck’dagi kompaniya subdomenini va Loads uchun o‘qish huquqiga ega API tokenini
`/etc/jm-board/env` faylida `DATATRUCK_COMPANY` va `DATATRUCK_API_TOKEN` sifatida saqlang.
Board yuk tafsilotini Datatruck’ning `https://app.datatruck.io/load-management/load-detail/{orderId}`
sahifasida ochadi. `DATATRUCK_LOAD_PATH` faqat boshqa manzil ishlatilganda kerak.
Sozlamalar saqlangach, `sudo systemctl restart jm-board` buyrug‘ini bajaring.

Datatruck’da mavjud bir yukning Load ID’sini Gross’ga saqlang va **Loads** jadvalidagi shu ID’ni
bosing. Yuk Datatruck’dagi akkaunt ruxsati bilan yangi tabda ochiladi.
[Datatruck API token qo‘llanmasi](https://support.datatruck.io/hc/en-us/articles/46019900598803-How-to-Use-the-Datatruck-API)

### Kundalik tekshiruv

| Nima           | Buyruq (serverda)                      |
| -------------- | -------------------------------------- |
| Ishlayaptimi   | `curl -s http://127.0.0.1:3000/health` |
| Xizmat holati  | `systemctl status jm-board`            |
| Oxirgi xatolar | `journalctl -u jm-board -n 100`        |
| Backuplar      | `/var/lib/jm-board/backups/`           |

Batafsil: `docs/RUNBOOK.md`.

## Tezlik uchun: HTTP/3 (UDP 443)

Caddy board'ni HTTP/3 orqali ham beradi: telefonda ulanish tezroq o'rnatiladi. Buning uchun:

1. Serverda firewall'da UDP 443 ochiq bo'lishi kerak (yangi `install.sh` buni o'zi qiladi, eski o'rnatishda bir marta qo'lda):

```bash
sudo ufw allow 443/udp
```

2. Provayderdan port ochishni so'raganda 80/TCP va 443/TCP bilan birga **443/UDP** ni ham 10.2.70.62 ga yo'naltirishni so'rang.

UDP ochilmasa ham board ishlayveradi (HTTP/2 bilan), faqat birinchi ulanish biroz sekinroq bo'ladi.
