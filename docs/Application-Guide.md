# Mobile Application Guide

Pitch and UAT packs (shared with desktop): see desktop repo `docs/Business-Pitch.md` and `docs/Testing-Guide.md`.

## Roles and portals

| Role | Portal route | Notes |
|------|--------------|-------|
| `admin` | `/(admin)` | Full catalog, purchases, settings, reports, void sales |
| `shop`, `pharmacist` | `/(shop)` | Billing, sales, customers; no admin settings |
| `inventory` | `/(shop)` | Shop menus plus purchase orders, **Scan invoice**, & stocktake when gated |
| `accountant` | `/(shop)` | Shop menus plus reports when gated |
| `supplier` | `/(supplier)` | Purchases, payments, customers, deliveries, chat |
| `delivery` | `/(delivery)` | Job queue, accept/deliver, chat |

After login, `app/index.tsx` sends each user to `homeHrefForRole()`.

## Admin sections

Dashboard, Billing, Medicines (+ batch detail), Sales (+ void on detail), Customers, Returns, Alerts, Deliveries, Chat, Suppliers, Purchases, **Scan invoice**, Purchase orders, Supplier returns, Stocktake, Reports, Settings (shop fields, users, cloud sync, OCR API keys).

## Shop sections

Same operational screens as admin except **Settings**, **Suppliers**, **Purchases**, and **Supplier returns**. **Purchase orders**, **Scan invoice**, **Stocktake**, and **Reports** appear only for `inventory` / `accountant` (and admin uses the admin portal).

## Supplier sections

Home summary, purchase history, payment ledger, downstream customers, supplier-store deliveries, chat (including WhatsApp deep link when phone is configured).

## Delivery sections

Home counts, job list with accept/deliver actions, chat.

## Offline and sync

The connectivity banner reads `useRuntimeStore`: modes `offline`, `online`, `syncing`, `local_only`, plus outbox/chat/audit pending counts. Admins enable cloud sync and API URL under **Settings**; **Sync now** runs `runOnlineSyncCycle`.

## Key flows (mobile)

1. **Billing** — search batches, cart, tax/discount, `api.sales.create`.
2. **Medicine detail** — view batches; admin/inventory can `api.medicines.batches.upsert`.
3. **Returns** — load sale by id, pick line quantities, credit note.
4. **Stocktake** — new session → add batch lines → post variances.
5. **Chat** — threads via `api.chat.*`; WhatsApp via `Linking.openURL` on `api.chat.whatsappUrl`.
6. **Scan invoice** — camera/gallery → OCR draft (`api.invoiceScan`) → review/edit → confirm Purchase (stock + supplier balance). Configure `ocr_api_base_url`, `ocr_api_key`, `ocr_model` in Settings; without a key, enter lines manually.

Data lives on-device in SQLite until sync is enabled and the device is online.