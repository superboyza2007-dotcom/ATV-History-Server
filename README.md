# ATV History Server

บริการคลังประวัติแยกจากแอป ATV โดยใช้ฐานข้อมูล MySQL และบัญชีเข้า Dashboard ของตัวเอง หน้าที่ของบริการนี้คือรับ history/facts/events จาก ATV ก่อนการเปลี่ยนสถานะหรือบันทึก projection และเปิด API ให้ ATV อ่านข้อมูลกลับไปคำนวณสถานะ ชั่วโมงสะสม และรอบบำรุงรักษา

Repository นี้มีเฉพาะ History Server ไม่รวม source code ของแอป ATV

## หมวดประวัติ

บริการรองรับ 10 หมวด:

- `vehicle_status_history`
- `vehicle_history_cycles`
- `vehicle_history_events`
- `repair_history_records`
- `repair_history_status_events`
- `app_operational_history`
- `maintenance_reset_history`
- `session_activity_history`
- `daily_archives`
- `mechanic_repair_records`

ข้อมูลทุกหมวดใช้ `category`, `sourceTable` และ `sourceRecordId` แบบ idempotent เพื่อให้ retry ได้โดยไม่สร้างรายการซ้ำ Registry กลางอยู่ใน `src/contract.ts`

## ตั้งค่า

คัดลอก `.env.example` เป็น `.env` สำหรับการรันในเครื่องเท่านั้น และตั้งค่าจริงใน secret store ของ deployment:

```env
HISTORY_DATABASE_URL=mysql://user:password@host:3306/atv_history
HISTORY_API_TOKEN=ตั้งเป็น secret สำหรับ Bearer API
HISTORY_ADMIN_PASSWORD=ตั้งเป็นรหัส Dashboard แยกจาก ATV
HISTORY_PORT=3000
HISTORY_COOKIE_SECURE=true
```

ห้ามใช้ `DATABASE_URL` ของ ATV เป็น `HISTORY_DATABASE_URL` และห้าม commit ค่า password, token หรือ URL ที่มี credential

## พัฒนาและตรวจสอบ

```bash
corepack enable
corepack prepare pnpm@10.18.0 --activate
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build
```

รัน local:

```bash
pnpm dev
```

ตรวจบริการด้วย `GET /health`

## API contract

- `GET /health` — health check ของบริการ
- `GET /v1/catalog` — รายการ category และ source table; ต้องใช้ Bearer token
- `POST /v1/ingest` — รับ batch history แบบ idempotent; ต้องใช้ Bearer token
- `GET /v1/history/:category` — อ่าน history แบบ cursor; ต้องใช้ Bearer token
- `GET /v1/vehicles/:vehicleNumber/history-context` — อ่าน facts/events ของรถรวมทุกหมวด; ต้องใช้ Bearer token
- `/` หรือ `/history/` — Dashboard สำหรับผู้ดูแล ต้อง login ด้วย `HISTORY_ADMIN_PASSWORD`

ตัวอย่างการเรียกแบบไม่เปิดเผย tokenใน source:

```bash
curl -fsS https://history.example.com/health
curl -fsS -H "Authorization: Bearer $HISTORY_API_TOKEN" https://history.example.com/v1/catalog
```

## ลำดับการเขียน

ATV ต้องส่ง event ไปที่ `POST /v1/ingest` และรอ acknowledgement ก่อนเขียนสถานะหรือ compatibility projection ของตัวเอง หาก History Server รับหรือบันทึกไม่สำเร็จ ATV ต้องหยุดรายการนั้นแบบ fail-closed

History Server ส่งคืน facts/events ตามลำดับเวลา ส่วนกฎธุรกิจและ derived state ยังคงคำนวณใน ATV เพื่อไม่ให้คลังประวัติผูกกับกฎหน้าจอของแอป

## Backfill และ verify

เครื่องมือ backfill เป็น dry-run โดยค่าเริ่มต้นและต้องมี `DATABASE_URL` ของ source ATV เฉพาะตอนรันคำสั่งที่ได้รับอนุญาต:

```bash
pnpm history:backfill
pnpm history:backfill -- --only=repair_history_records --limit=100
pnpm history:backfill -- --apply
pnpm history:verify
```

อย่ารัน `--apply` หรือเชื่อมฐานข้อมูล production โดยไม่ได้รับคำสั่งโดยตรง

## Deployment

Docker image ใช้ port `3000` และ health path `/health`:

```bash
docker build -t atv-history-server .
docker run --rm -p 3000:3000 --env-file .env atv-history-server
```

บริการ production ควรมี MySQL แยก, secret store แยก และ domain/API URL แยกจาก ATV
