# Channel API Notes (Stage 6 preparation)

> English translation of [docs/kanal-api-notlari.md](../kanal-api-notlari.md). The Turkish file is the source of truth; if they differ, the Turkish one wins. Field names, endpoints and quoted marketplace texts are kept verbatim.

**Date:** 2026-11-16 · **Source:** official developer documentation only (no third-party blogs).
**Scope decisions:** single warehouse (ADR-015); price push was added with ADR-028 (see §3d; disabled on channels whose VAT handling is unverified). Needed: **stock push + result query, order fetch, return/cancellation fetch, reading channel stock for reconciliation.**

Markers: ✅ read in the official docs · ⚠️ not in the docs / unclear → `// TODO: doğrulanmalı` ("must be verified")

---

## 1. Trendyol — https://developers.trendyol.com (v2.0)

| Topic | Information | Source |
|---|---|---|
| Auth | ✅ Basic Auth: user = API Key, password = API Secret (seller panel → Account Information → Integration Information; only the main user sees it). Prod and stage credentials differ. | `/v2.0/docs/authorization` |
| User-Agent | ✅ **Required**, otherwise 403. Format: `"{sellerId} - SelfIntegration"` (own software) | same |
| Environment | ✅ Prod `https://apigw.trendyol.com/integration` · Stage `https://stageapigw.trendyol.com/integration` (requires an **IP allow-list**, otherwise 503) | `/v2.0/docs/3-prod-stage-environments-1` |
| Push stock | ✅ `POST /inventory/sellers/{sellerId}/products/price-and-inventory`, body `{"items":[{"barcode","quantity"}]}` — stock can be sent alone (price fields optional). At most **1000 items**, at most 20,000 stock per product. Response `{"batchRequestId"}`. **The same request cannot be resent within 15 minutes** → only changed values should be sent (our debounce + "only if different from last sent" rule fits this). | `/v2.0/reference/updatepriceandinventory` |
| Batch result | ✅ `GET /product/sellers/{sellerId}/products/batch-requests/{batchRequestId}` → `status` (COMPLETED / IN_PROGRESS), `items[].status` (SUCCESS / FAILED), `items[].failureReasons[]`, `items[].requestItem`. Visible for 4 hours after completion. ⚠️ **Seen in production (2026-11-23):** for stock updates (`batchRequestType: ProductInventoryUpdate`) the top-level `status` field is **missing entirely**; only `items[].status`, `itemCount`, `failedItemCount`. If the field is missing and all items are SUCCESS/FAILED we treat the batch as completed (recorded response in a contract test). | `/v2.0/reference/getbatchrequestresult` |
| Orders | ✅ `GET /order/sellers/{sellerId}/orders?startDate&endDate` (epoch **ms**), `page` (from 0), `size` (≤200), `orderByField=PackageLastModifiedDate`, `status`. Response `{page,size,totalPages,totalElements,content[]}`. Package: `id`, `orderNumber`, `status`, `customerFirstName/LastName`, `shipmentAddress.city/district`, `cargoProviderName`, `cargoTrackingNumber`, `totalPrice`, `packageHistory[]`, `lines[]` (`barcode`, `merchantSku`, `quantity`, `price`, `amount`). | `/v2.0/reference/getshipmentpackages` |
| Package statuses | ✅ Created, Picking, Invoiced, Shipped, Delivered, Cancelled, UnDelivered, Returned (+ in queries Awaiting, AtCollectionPoint, UnSupplied). Meanings are not defined in the docs ⚠️ | same |
| Status update | ✅ `PUT /order/sellers/{sellerId}/shipment-packages/{packageId}` `{status: Picking|Invoiced, lines[], params}` | `/v2.0/reference/updatepackagestatus` |
| Returns | ✅ `GET /order/sellers/{sellerId}/claims` (`startDate/endDate`, `page`, `size≤200`, `claimItemStatus`) → `orderNumber`, `items[].orderLine.barcode`, `claimItems[].claimItemStatus.name` | `/v2.0/reference/getclaims` |
| Channel stock | ✅ `GET /product/sellers/{sellerId}/products/approved/inventory-and-price?barcodes=` (≤50) → `variants[].barcode`, `quantity` | `/v2.0/reference/filterapprovedproductsinventoryandprice` |
| Catalog | ✅ `GET /product/sellers/{sellerId}/products/approved?page&size(≤100)&nextPageToken` (page×size ≤ 10,000) → `content[]{productMainId, title, brand{name}, category{name}, attributes[], variants[]{barcode, stockCode, attributes[]{attributeName, attributeValue}, onSale, locked, archived, blacklisted}}`. ✅ Production (2026-11-26): content `attributes[]` is flat `{attributeId, attributeName, attributeValueId?, attributeValue}` (the documented `attributeValues[]` does not exist); Colour 47 = seller colour, 348 = platform colour; variant `Beden` (size, 338) / `Ölçü`; product-level `Boyut/Ebat` (92) holds values like "2'li"/"Standart", not dimensions (ADR-058) | `/v2.0/reference/filterapprovedproducts` (2026-11-17) |
| Limits | ✅ At most 50 requests per 10 s to the same endpoint (51st → 429). Order listing (Get Shipment Packages) 30 / 40 / 50 / 100 / 100 requests/min (by listing tier: 50,000 / 75,000 / 150,000 / 500,000 / unlimited products; re-read 2026-11-18). Package notification starts at 300 requests/min. On the product side, group-based limits apply from 14.09.2026 (Inventory & Price Write starts at 350 requests/min; price updates to the same barcode 30 requests/min). | authorization, 1-service-limitations |
| ⚠️ Unclear | Maximum date range for order queries; status meanings; no commission field on lines; the claims date unit is not stated explicitly (the others are ms). | |

**Proposed status mapping:** Created/Awaiting → Yeni; Picking/Invoiced → Hazırlanıyor; Shipped/AtCollectionPoint → Kargoda; Delivered → TeslimEdildi; Cancelled/UnSupplied → İptal; Returned/UnDelivered → İade *(to be verified for UnDelivered)*.

## 2. Hepsiburada — https://developers.hepsiburada.com (portal is rendered client-side; read with the in-app browser)

| Topic | Information |
|---|---|
| Auth | ✅ HTTP Basic Auth ("user name and password"); **User-Agent header required**. The docs say the auth structure changed across all services and a **service key** is obtained from the seller panel (My Information → Integration → Integrator Information). ⚠️ Is the user name = merchantId and the password = service key? → **to be verified** (with the HB integration team / a test account). |
| Environment | ✅ URLs in the docs are the test environment; **production = the URL without `-sit`**. E.g. `listing-external-sit.hepsiburada.com` → `listing-external.hepsiburada.com`, `oms-external-sit…` → `oms-external…` |
| Push stock | ✅ `POST https://listing-external-sit.hepsiburada.com/listings/merchantid/{merchantId}/stock-uploads`, array body: `[{"hepsiburadaSku" or "merchantSku", "availableStock", "maximumPurchasableQuantity"?}]`. For bulk updates **at most 4000 SKUs** per request, and **no more than 5** pending operations at the same time. Stock 0 → listing goes off sale. |
| Result | ✅ `GET …/listings/merchantid/{merchantId}/stock-uploads/id/{id}` ⚠️ response schema not shown on the page (the price example response has `id`, `status:"Done"`, `total`, `errors`) → **to be verified** |
| Channel stock | ✅ `GET …/listings/merchantid/{merchantId}?offset&limit&merchantSkuList&hbSkuList` → `MerchantSku`, `HepsiburadaSku`, `AvailableStock`, `IsSalable` |
| Orders | ✅ The model is **line-item based**: `GET https://oms-external-sit.hepsiburada.com/orders/merchantid/{merchantId}?offset&limit(≤100, required)&begindate&enddate` → paid (Open/Unpacked) items: `items[].id` (line item), `orderNumber`, `orderDate`, `lastStatusUpdateDate`, `sku` (HBSKU), `merchantSku`, `quantity`, `unitPrice.amount`, `totalPrice.amount`, `commission.amount`, `customerName`, `shippingAddress`, `cargoCompany`. Other statuses come from separate endpoints: `/orders/merchantid/{id}/paymentawaiting` (awaiting payment — **per the docs, stock should be reserved**), `/orders/merchantid/{id}/cancelled`, `/packages/merchantid/{id}/shipped`, `/packages/merchantid/{id}/delivered` (+ undeliverable, unpack). Limit ≤50. |
| Limits | ✅ Order services: 1000 requests per second, 429 when exceeded (`X-RateLimit-*` headers). Commission query 240/min. |
| Status endpoints | ✅ Cancelled (`/orders/merchantid/{id}/cancelled`: orderNumber, lineItemId, cancelDate, cancelledBy, quantity, sku, merchantSku), shipped (`/packages/merchantid/{id}/shipped`: orderNumber, PackageNumber, Barcode, ShippedDate), delivered (`/packages/merchantid/{id}/delivered`: orderNumber, DeliveredDate). All **last 1 month only**, limit ≤50, date window ≤24 hours. Line statuses: Open, Packaged, InTransit, Delivered, CancelledByMerchant, CancelledByCustomer, CancelledBySap, ClaimCreated. |
| ⚠️ Unclear | `begindate/enddate` format; POST stock response; root schema of list responses; return (Claim Integration) endpoints not read yet. |

**Proposed status mapping:** paymentawaiting → Yeni (reserve); Open → Onaylandı; packaged → Hazırlanıyor; shipped → Kargoda; delivered → TeslimEdildi; cancelled → İptal; undeliverable/claim → İade.

## 3. Beymen — https://partner-docs.beymen.com/en (+ Turkish version)

| Topic | Information |
|---|---|
| Auth | ✅ `Authorization: Basic Base64(ApiKey:ApiPassword)` (Partner Portal → Account Information → Integration Information). `Accept-Language: en` for English responses. |
| Environment | ✅ Prod `https://partner-api.beymen.com` · Stage `https://stage-partner-api.beymen.com` |
| Push stock | ✅ `POST /batch/products/price-stock`, `{"items":[{"productId"(GUID), "quantity"}]}` — price fields optional. ≤1000 items, quantity 0–1,000,000, **the same request cannot be resent within 15 minutes**. Response `{"processId"}`. ⚠️ The key is the **Beymen productId (GUID)**: this must be stored as `KanalUrunKodu` in matching (it can be found by barcode via `GET /products?barcode=`). |
| Result | ✅ `GET /batch/products/price-stock/{processId}` → `items[]{productId, success, message}`; if not finished, **HTTP 400 "The matching is incomplete."** (= pending). |
| Channel stock | ✅ `GET /products/price-stock/search?barcodes=`(≤50)`&size`(≤1000) → `items[]{id, barcode, stock.count}` |
| Orders | ✅ `GET /orders?page&size&startDate&endDate&shipmentStatus` → `orderNumber`, `orderDate`, `shipmentStatus` (NewOrder 1, ReadyToShip 2, Shipped 4, DeliveredToCustomer 8, Cancelled 16, Divided 32), `customerName`, `shipmentAddress.city/district`, `shipmentProvider`, `shipmentTrackingNumber`, `totalAmount`, `shipmentLines[]{productId, quantity, price, commission, product.barcode, product.stockCode}` |
| Cancellation / return | ✅ Cancellations `GET /orders?shipmentStatus=Cancelled` (by CanceledDateTime). Returns `GET /claims` (New 0, ActionNeeded 1, Approved 2, Reject 3, Dispute 4). |
| ⚠️ Unclear | Date parameter format (only "DateTime"); orders have no "last updated" field → the overlapping window is based on order date, and status changes need separate status-based queries; rate limit not documented. |

## 3a. Seller reference data (read 2026-11-18, ADR-025)

| Channel | Cargo providers | Return rejection reasons |
|---|---|---|
| Trendyol | ✅ `GET /product/lookup/cargo-providers` → `[{code, name}]` (docs/cargo-providers-service). Per the docs, for the `cargoProviders` field in product create/update. ⚠️ Whether the order side uses the same codes must be verified. | ✅ `GET /order/claim-issue-reasons` → `[{id, name}]` (docs/claim-issue-reasons-getclaimsissuereasons). `id` → createClaimIssue `claimIssueReasonId`. 1651 cannot be chosen in the first 24 hours. |
| Hepsiburada | ⚠️ `GET https://shipping-external-sit.hepsiburada.com/cargoFirms/{merchantId}` ("used when creating a delivery profile"); response schema not on the page. | ⚠️ `POST oms-external-sit…/claims/number/{claimNumber}/reject` body `{ClaimRejectionReason (string, required), MerchantStatement (required), Reports[], UploadedReportsUrls[]}`; no value list (example "PhotoNotClear"). |
| Beymen | ✅ A fixed "Cargo Companies" table (Code / Description) in the docs, no service. | ✅ "Problem Reporting of Return" → `PATCH /claims/{id}/dispute`, `reasonType` = `SellerReasonType` (0–11); `images` required except for PackageIsEmpty. |

## 3b. Order status notification (read 2026-11-18, ADR-026)

- **Trendyol:**
  - ⚠️ **Order V2:** `/order/sellers/{sellerId}/orders` is deprecated as of 15.10.2026 → `/order/sellers/{sellerId}/v2/orders` (getShipmentPackages page).
    - Same parameters (startDate/endDate ms, page, size, status, orderByField, orderByDirection, shipmentPackageIds); at most a two-week range.
    - `Verified` was added to the V2 status list (no meaning given; skipped as an unknown status).
    - Response: `shipmentPackageId`, `shipmentPackageStatus`, `packageHistories`, `packageTotalPrice`, `orderDate`, `lines[].lineId`, `lineUnitPrice`, `stockCode`, `commission` (a rate; not used).
  - ✅ **Order Process Flow:** Picking → Invoiced (**optional**) → Shipped when the package is handed to the carrier (tracking number from Trendyol).
  - ✅ **updatePackage:** `PUT /order/sellers/{sellerId}/shipment-packages/{packageId}` `{lines:[{lineId, quantity}], params:{}, status:"Picking"}`. Invoiced requires `params.invoiceNumber` → not used.
  - ✅ **Shipping Alternative Delivery:** `PUT …/{packageId}/alternative-delivery` `{isPhoneNumber, trackingInfo, params:{}}`; Shipped on success. ⚠️ The data type table says "isPhoneNumber should be always true", which contradicts the link example.
- **Hepsiburada:**
  - ✅ **Packaging:** `POST oms-external-sit…/packages/merchantid/{merchantId}` `{lineItemRequests:[{id, quantity, serialNumbers?}], cargoCompany?, carrier? (required for seller shipping), deci?, parcelQuantity?, warehouse?}`. ⚠️ No response schema.
  - ✅ **In transit (store account):** `POST …/packages/merchantid/{merchantId}/packagenumber/{packagenumber}/intransit` `{shippedDate (required), trackingNumber?, trackingUrl?, trackingPhoneNumber?, …}`. ⚠️ Package number and date format not verified.
- **Beymen:**
  - ✅ **Picking:** `PUT /orders/{id or mpOrderId}/status/picking`.
  - ✅ **Manual Progression:** `PUT /orders/{id}/shipment/status` `{trackingNumber*, trackingUrl, cargoCompanyCode*, status (4 Shipped, 8 DeliveredToCustomer, 16 Undeliverable)}` → 202.
  - ✅ **Alternative delivery:** `PUT /orders/{id}/alternativeDelivery` `{shipmentTrackingUrl, deliveryType (0 different carrier, 1 own vehicle), shipmentTrackingNumber, cargoCompanyCode}`.

## 3c. Return requests (read 2026-11-18, ADR-027)

- **Trendyol:**
  - ✅ getClaims `GET /order/sellers/{sellerId}/claims`.
    - Parameters: claimIds, claimItemStatus (Created, WaitingInAction, Accepted, Cancelled, Rejected, Unresolved, InAnalysis), startDate/endDate (**by lastModifiedDate**, ms), orderNumber, page, size.
    - Response: `id/claimId`, `orderNumber`, `orderShipmentPackageId` ("the id of the return package"), `claimDate`, `items[].orderLine{id, barcode, merchantSku}`, `items[].claimItems[]{id, claimItemStatus.name, customerClaimItemReason, acceptedBySeller, autoAccepted}`.
    - Returns waiting for action for 48 hours are accepted automatically.
  - ✅ approveClaimLineItems `PUT …/claims/{claimId}/items/approve` `{claimLineItemIdList, params:{}}`. Only WaitingInAction; WaitingFraudCheck may be seen afterwards.
  - ✅ createClaimIssue `POST …/claims/{claimId}/issue?claimIssueReasonId&claimItemIdList&description(≤500)`. A file attachment (form-data `files`, ≤5 MB) is **required** except for 1651, 451 and 2101.
- **Beymen:**
  - ✅ `GET /claims`: `id`, `orderNumber`, `shipmentNumber`, `shipmentLines[]{id, productId, quantity, status, product.barcode, customerReason, sellerReason}`.
  - ✅ `PATCH /claims/{id}/receive` (202), `PATCH /claims/{id}/approve` `[{productId, quantity}]` (202), `PATCH /claims/{id}/dispute` (images required except PackageIsEmpty).
- **Hepsiburada (Claim Integration):**
  - ⚠️ `GET oms-external-sit…/claims/merchantId/{merchantId}?beginDate&endDate (yyyy-MM-dd HH:mm)&offset&limit`, per status `…/status/{status}`. **No response schema.**
  - ✅ `POST …/claims/number/{claimNumber}/accept` (FinalizedWith: Refund/Change), `…/reject` `{ClaimRejectionReason*, MerchantStatement*, Reports?, UploadedReportsUrls?}`, `…/preapprovalconfirm`.

## 3d. Price (read 2026-11-18, ADR-028)

- **Trendyol:**
  - ✅ `POST https://apigw.trendyol.com/integration/inventory/sellers/{sellerId}/products/price-and-inventory` (stage: `stageapigw…`).
    - `items[]{barcode*, quantity, salePrice, listPrice}`; ≤1000 items.
    - "listPrice cannot be lower than salePrice"; "When updating only stock or price, sending the other field is not required."
    - "List price is product original price. It is the price crossed out when the selling price is low."
    - The same request cannot be repeated within 15 minutes. Response `{batchRequestId}`.
    - Source: `/v2.0/docs/stock-and-price-update-updatepriceandinventory`, `/v2.0/reference/updatepriceandinventory`.
  - ⚠️ **The docs do not say whether prices include VAT.** Product creation has a separate `vatRate` field; whether the price includes VAT is not stated.
- **Hepsiburada (Listing):**
  - ✅ `POST https://listing-external-sit.hepsiburada.com/listings/merchantid/{merchantId}/price-uploads`, body `[{hepsiburadaSku | merchantSku, price*}]`.
  - ✅ Result `GET …/price-uploads/id/{id}` (`op=uploadPrice`, `op=getPriceUpload`).
  - ✅ Guide "Updating Listing Information":
    - ≤4000 SKUs; at most 5 pending uploads at once.
    - Price 0 → listing goes off sale.
    - A price outside the category threshold locks the listing; the result has `priceValidations[]{hepsiburadaSku, type: MinLock|MaxLock, minPrice, maxPrice, description}`.
  - ⚠️ **The docs do not say whether prices include VAT**; no list price field; no POST response schema.
  - ✅ Accepted as VAT-inclusive with the owner's approval (ADR-065, 2026-11-27): the `price` in the listing API equals the price the customer sees on hepsiburada.com.
- **Beymen:**
  - ✅ `POST /batch/products/price-stock` `items[]{productId*, quantity, salesPrice, platformPrice}`.
    - "salesPrice: Market sales price (**VAT included**)", "platformPrice: Beymen sales price (**VAT included**)".
    - If both are sent, salesPrice ≥ platformPrice.
    - Repeating the same productId → all fail. ≤1000 items. The same request cannot be repeated within 15 minutes.
  - ✅ Result: "Different price information was detected for size variants of the same product. The same price must be sent for all size variants."

## 3e. Questions & answers (read 2026-11-18, ADR-029)

- **Trendyol** (`/v2.0/docs/getting-customer-questions`, `/answering-customer-questions`):
  - ✅ `GET https://apigw.trendyol.com/integration/qna/sellers/{sellerId}/questions/filter`
    - Parameters: barcode, page (from 0), size (≤50), startDate/endDate (ms; without dates the last week, at most 2 weeks), status, orderByField (LastModifiedDate | CreatedDate), orderByDirection.
    - Statuses: WAITING_FOR_ANSWER, WAITING_FOR_APPROVE, ANSWERED, REPORTED, REJECTED, UNANSWERED.
    - Response `content[]{id, text, status, creationDate, productName, productMainId, imageUrl, webUrl, answer{text,…}, rejectedAnswer, customerId, userName, showUserName}`. **customerId and userName are not read.**
  - ✅ `POST …/questions/{id}/answers` `{"text"}` → `{answerId}`.
    - 10–2000 characters; only WAITING_FOR_ANSWER can be answered.
    - Answers with banned words are rejected and the question waits again; if the time limit passes the question becomes UNANSWERED.
  - ⚠️ Which date startDate/endDate apply to is unclear.
- **Beymen** (Question-Answer Integration):
  - ✅ `GET /questions/filter?size&page&productName&modelCode&color&brandName&status&startDate&endDate`.
    - Response: `items[]{id, productName, modelCode, color, size, brandName, question, answer, imageUrl, status, maxPermittedResponseTime, actionDate, createdDate}`, `page`, `itemsPerPage`, `pageCount`, `total`.
    - No customer information.
  - ✅ `POST /questions/{id}/answer` `{"answer"}` (200).
  - ✅ `POST /questions/{id}/report-issue` `{"reportReason"}` (not used).
  - ⚠️ `status` is numeric with no enum values given (order assumed); date format; no answer length limit.
- **Hepsiburada** (Ask-the-Seller Integration):
  - ✅ List: `GET https://api-asktoseller-merchant-sit.hepsiburada.com/api/v1.0/issues`
    - Headers: merchantId, User-Agent.
    - Parameters: source, subject, min/maxCreatedAt, min/maxModifiedAt, issueNumber, status (1 WaitingForAnswer, 2 Answered, 3 Rejected, 4 AutoClosed), search, sortBy, desc, page (from 1), size (25).
  - ✅ Answer: `POST …/issues/{number}/answer`, multipart (`Answer` ≤2000, `Files`). Answer deadline 1 business day (`expireDate`).
  - ✅ Field descriptions: issueNumber, customerId, orderNumber, lineItemId, status, subject, lastContent, conversations[], product{sku, name, stockCode}, expireDate, lastModifiedAt.
  - ⚠️ **No root schema for the list response and no date parameter format** → mock.

## 3f. Catalog: variant, price, product link (read 2026-11-18, ADR-031)

- **Trendyol** (filterApprovedProducts):
  - ✅ `content.contentId`, `variants[].attributes[]{attributeName, attributeValue}`.
  - ✅ `variants[].productUrl`.
  - ✅ `variants[].price{salePrice, listPrice}`.
- **Beymen** (Product Listing, `GET /products?size&page&barcode&modelCode&brand&stockCode&status&substatus`):
  - ✅ `items[]{id, name, barcode, modelCode, stockCode, brand{name}, category{name}, merchantColorCode, size{name}, platformColor{name}, salesPrice{value}, platformSalesPrice{value}, stock{count}, status{status, localizedDescription}}`, `page`, `itemsPerPage`, `pageCount`, `total`.
  - ⚠️ No product page URL. No upper limit for page size.
- **Hepsiburada** (Querying Listing Information):
  - ✅ Field table: HepsiburadaSku, MerchantSku, Price, AvailableStock, Pricing.FinalPrice, IsSalable…
  - ⚠️ No JSON example (the XML example has `ProductName`, `Price`). No product page URL.

## 4. softcotton.com.tr
Platform still unknown → the mock adapter stays (to be asked).

## 5. Common conclusions
- All three channels use an **asynchronous batch stock** + **result query** model: the existing `PushStockAsync` / `CheckBatchAsync` contract fits.
- Trendyol and Beymen **reject resending the same request within 15 minutes**: a retry with unchanged content may get a 400 → this error should be treated as "already sent" (to be verified).
- Matching keys: Trendyol **barcode**, Hepsiburada **merchantSku** (or HBSKU), Beymen **productId (GUID)**.
- Credentials are stored encrypted with `IDataProtector` in `Channel.KimlikSifreli`.

## Hepsiburada test environment (SIT) verification — go-live steps (2026-11-19, ADR-037)

Source: developers.hepsiburada.com, read with the in-app browser (automated requests get 403). Pages: "Catalog Product Integration Test Process Steps", "Listing Integration Test Process Steps", "Order Integration Test Process Steps" and the related endpoint pages. Auth: Basic Auth + User-Agent. Production credentials: after the test steps, open a ticket in the live Merchant Panel → Help Center → Requests → API Integration Technical Support (for the catalog, the trackingId is sent).

| Area | Endpoint (SIT) | From the docs | Seen in SIT |
|---|---|---|---|
| Catalog — Fast product upload | `POST https://mpop-sit.hepsiburada.com/product/api/products/fastlisting` | ✅ array body `[{merchant*, merchantSku*, productName*, barcode, hbSku, stock(string), price(string), itemOrderID}]`; only barcodes already in the HB catalog are uploaded | ✅ `{"trackingId":"<guid>"}` |
| Catalog — Product status query | `GET …/product/api/products/status/{trackingId}?version=1&page=0&size=1000` | ✅ | ✅ `{success, totalElements, data[]{merchantSku, importStatus (PROCESSING / FAILED…), importMessages[]{severity, message}, hbSku, productStatus…}}`. The test barcodes from the docs (7541828790114, 7541828790155, 7541828790080) → "HB product not found by barcode" → FAILED in fastlisting |
| Catalog — New product (full flow) | categories `GET mpop-sit…/product/api/categories/get-all-categories?leaf&status&available&page&size`; attributes `GET …/categories/{id}/attributes`; values `GET …/categories/{id}/attribute/{attributeId}/values?page&size`; submit `POST …/products/import?version=1` (multipart `file`, integrator.json); approve/reject `POST …/products/approve-prematch` / `reject-prematch` `[{merchant, merchantSkuList}]` | ✅ endpoints and integrator.json example | ✅ category tree (≈5,000 leaf categories, `data[]{categoryId, name, paths[]}`), attributes (`data{baseAttributes[], attributes[], variantAttributes[]}`: `{id, name, mandatory, type: string/integer/enum/media/video, multiValue}`), enum values `[{id, value}]`. Required for bathrobes (60005084): merchantSku, UrunAdi, UrunAciklamasi, Barcode, Marka, GarantiSuresi(int), tax_vat_rate, kg, Image1, tipi, paket_icerigi, kumas_dokumasi_, 00000MU (package image), renk_variant_property, beden_variant_property. On 2026-11-20 import returned 200 `{"success":false,"code":3003,"message":"File not found"}` on every attempt. ✅ 2026-11-21: in the order HB asked for (category → attribute → value → submit), the same request (multipart `file`, `integrator.json`, octet-stream, unquoted boundary; code unchanged) was accepted: trackingId, `importStatus=SUCCESS`, product `Incelenecek` (to be reviewed). The 3 test-barcode products are also `Incelenecek`; approve/reject endpoints returned 200 (empty body), status unchanged because the products are not `Eşleşen` (matched). **HB support (2026-11-21): statuses cannot be advanced in the test environment; `Incelenecek` status + error-free approve/reject calls are enough → catalog test considered complete.** Docs on the new portal: developers.hepsiburada.com/tr/companies/hepsiburada → Product Management → Catalog (op=uploadProductViaFile) |
| Catalog — Store-based product information listing | `GET https://mpop-sit.hepsiburada.com/product/api/products/all-products-of-merchant/{merchantId}?barcode&merchantSku&hbSku&page(from 0)&size(default 1000)` | ✅ endpoint, parameters, "with product attribute values"; ⚠️ no response schema | ✅ 2026-11-26: `{success, code, totalElements, totalPages, number, numberOfElements, first, last, data[]}`; row `{merchantSku, barcode, hbSku, variantGroupId, productName, brand, images[], categoryId, categoryName, tax, price (empty string), description, status (MATCHED/WAITING), baseAttributes[], variantTypeAttributes[{name, value, mandatory}], productAttributes[], validationResults[], rejectReasons[]}`. Colour `renk_variant_property`, size `beden_variant_property`. The same hbSku can appear in several rows (different merchantSku). hbSku is empty for unapproved products. Production host `mpop.hepsiburada.com` ✅ (2026-11-26, 200 in production). For products without a barcode, `barcode` = an HB-generated `<seller name><GUID fragment>` (ADR-057). |
| Listing — Listing query | `GET listing-external-sit…/listings/merchantid/{id}?offset&limit` | ✅ | ✅ `{listings[]{listingId, hepsiburadaSku, merchantSku, price, availableStock, dispatchTime, cargoCompany1-3, shippingAddressLabel, claimAddressLabel, isSalable, isLocked, lockReasons, productId, …}}` — **no `productName`** |
| Listing — Inventory update | `POST https://listing-external-sit.hepsiburada.com/listings/merchantid/{merchantId}/inventory-uploads` (+ `GET …/inventory-uploads/id/{id}`) | ✅ Endpoint page (op=uploadInventory, 2026-11-21): array without wrapper; `price` number (double) required, `availableStock` int required; either `hepsiburadaSku` or `merchantSku` is enough; optional fixedShippingPrice, cargoCompany1-3, shippingAddressLabel, claimAddressLabel, maximumPurchasableQuantity, customizationText*, bt/ytCargoCompany, availableWarehouses, shippingProfileName, hasInstallation; `User-Agent` required; cURL example `Content-Type: application/json`. `dispatchTime` is not in the schema but appears in the support example and the guide (sent, no error). | ✅ 2026-11-21 SIT: `{"id"}` → `Ready` → `Done`, `errors: null`. **1) Header:** with `application/json; charset=utf-8` every variant returned 400 "An error occurred while deserializing input data"; accepted with plain `application/json`. **2) Price:** the TEXT `"200.00"` from the support example was accepted but stored as **20000** (dot as thousands separator); the NUMBER `200` was stored correctly. The test listing HBV00000001TS was set back to 200 and verified by reading. The SIT client sends numbers only. The application adapter does not use this endpoint (stock/price use `stock-uploads` / `price-uploads`, numeric price). **HB support confirmation (2026-11-21):** Content-Type must be sent without charset (the adapter now does so for all requests); numeric price ("price": 200 / 199.90) is correct; 200 only means the request was received — the operation completed without errors only if the result query shows `Done` with empty `errors` (adapter `MapUploadStatus` follows this; a non-empty `errors` that is not an array counts as an error). |
| Listing — Stock / Price | `POST …/stock-uploads`, `…/price-uploads` (+ `/id/{id}`) | ✅ | ✅ POST `{"id":"<guid>"}`; query `{id, status: Ready → Done, createdAt, total, errors, priceValidations}`. 2026-11-21: the application adapter sent stock 5 → 6 → 5 with the charset-less header; `Done` + `errors: null`, the listing read back the correct value. Note: `total` returned 0 even for successful uploads (not used as a count). |
| Listing — Activate / Deactivate | `POST …/sku/{sku}/activate`, `…/deactivate` (body `{}`) | ✅ (type of `{sku}` not stated) | ✅ 200 with HBSKU |
| Listing — Bulk unlock | `POST …/bulk-unlock` `{hbSkuList:[…]}` | ✅ | ✅ endpoint works; for an unlocked listing 400 code 1163 "Unlocked listings can not unlock." |
| Order — Test order | `POST https://oms-stub-external-sit.hepsiburada.com/orders/merchantId/{merchantId}` (TEST only) | ✅ `LineItems[]{MerchantId*, Sku*, MerchantSku, Quantity, Price{Amount, Currency}, …}`; OrderNumber "optional" | ✅ With Hepsiburada support's example (2026-11-20): `OrderNumber` (10-digit numeric), `OrderDate` (no time zone), on the line `CargoCompanyId: 21`, `DeliveryOptionId: 1` → 201 `{}`. Without them: "ShippingMethodId cannot be empty" |
| Order — next steps | paid orders `GET oms-external-sit…/orders/merchantid/{id}`; `GET …/lineitems/merchantid/{id}/packageablewith/lineitemid/{lineItemId}`; packaging `POST …/packages/merchantid/{id}`; packages `GET …/packages/merchantid/{id}` | ✅ | ✅ the test order appeared in the list (`{totalCount, items[]{id, orderId, orderNumber?, sku, quantity, dueDate, …}}`); packaging via the adapter 201 `{"packageNumber","barcode"}`; package list is an array `[{id, status, packageNumber, barcode, cargoCompany, shippingCity, shippingTown, customerName, totalPrice, items[]{lineItemId, hbSku, merchantSku, quantity, price, totalPrice, commission, orderNumber, orderDate}}]`; docs (2026-11-21, op=Get__packages_merchantid_merchantId): query begindate/enddate/timespan optional, **limit at most and by default 10**, Offset; no response schema or status list. The adapter fetches "Open" packages as Hazırlanıyor. Dates have no time zone and are **Turkey time** (SIT: 19:16:59 UTC → orderDate 22:16:59). ⚠️ packageablewith returns 404 for single-line orders (asked Hepsiburada) |
