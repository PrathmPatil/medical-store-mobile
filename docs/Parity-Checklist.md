# Desktop ↔ Mobile parity checklist

| Area | Desktop | Mobile | Status |
| --- | --- | --- | --- |
| Roles (7) | admin, shop, pharmacist, inventory, accountant, supplier, delivery | Same + portals | Done |
| Dual SQLite | local + service | `expo-sqlite` dual files | Done |
| POS / FEFO | Expired & quarantined blocked | `api.sales` / `searchStock` | Done |
| Park / void / split pay | Electron IPC | `parkCart`, `voidSale`, payments array | Done |
| Medicines + batches | Full | List, detail, upsert batch | Done |
| Customers / returns | Full | Screens + API | Done |
| Suppliers / purchases / payments | Admin | Admin screens | Done |
| Invoice OCR → Purchase | Desktop Scan invoice + IPC | Mobile camera/gallery + `invoiceScan` API | Done |
| PO → receive | Yes | `purchaseOrders` API + screen | Done |
| Stocktake | Yes | Create / lines / post | Done |
| Supplier returns | Yes | Admin screen | Done |
| Reports | Admin / accountant | Reports screen | Done |
| Deliveries + POD | Status machine | Create / accept / deliver / fail | Done |
| Chat + WhatsApp | Yes | Threads + `Linking` | Done |
| Supplier portal | Separate shell | `/(supplier)` | Done |
| Delivery portal | Separate shell | `/(delivery)` | Done |
| Offline ops | Always | Always (`offlineOpsAllowed`) | Done |
| Online sync | Outbox + audit backup + messaging | `src/cloud/sync.ts` + Settings | Done |
| Connectivity UI | Banner | `ConnectivityBanner` | Done |
| Print invoice | Windows print | Share/view detail (mobile) | Adapted |
| CSV import | Desktop file | Document picker deferred | Partial |
| EAS Android + iOS | N/A | `eas.json` preview profiles | Done |
