# Security Summary

**Reviewed Files**: 5 (`firestore.rules`, `storage.rules`, `firebase-blueprint.json`, `src/lib/firebase.ts`, `src/components/common/FirebaseStorageExplorer.tsx`)
**Issues Resolved**: 8

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Cross-Tenant Sub-Category Update | `firestore.rules` | 1003 | Updating a `sub_categories` document lacking `businessId` allowed another tenant's `manage_products` user to claim it. | High | Fixed | Required `'businessId' in existing()` and `incoming().businessId == existing().businessId` with `hasTenantPerm(existing().businessId, 'manage_products')`. |
| Cross-Tenant Storage Deletion & Legacy Reads | `storage.rules` | 48–55 | Any signed-in email-verified user could delete files under any `/businesses/{businessId}/...` path or read legacy root folders across tenants, and root email check was case-sensitive. | High | Fixed | Restricted `/businesses/{businessId}/...` deletes and legacy root folder reads/writes to the verified root admin and added case-insensitive `.lower()` email matching. |
| Root Admin Access Record Modification | `firestore.rules` | 591–636 | Non-root tenant admins with `manage_users` and `manage_roles` were not explicitly blocked from targeting the root admin's `/user_access/{uid}` document. | High | Fixed | Added `firebaseUid != 'wepPnaRsYuW3kHDuNBTQdjMZLNj1'` guards on non-root `create`, `update`, and `delete` branches of `/user_access`. |
| Source Store Reassignment on Transfers | `firestore.rules` | 1248 | Store-restricted users with `adjust_stock` could update a `stock_transfers` document and change `fromLocationId` to another store. | Medium | Fixed | Added `canAccessLocation(incoming().businessId, incoming().fromLocationId)` check on `update`. |
| Store-Scoped Location Modification | `firestore.rules` | 768–785 | Store-restricted users holding `manage_locations` could update or delete locations outside their assigned `locationIds`. | Medium | Fixed | Added `canAccessLocation(existing().businessId, locationId)` on `update` and `delete`. |
| Predefined Role ID Claiming | `firestore.rules` | 846–892 | Non-root `manage_roles` users could create custom roles under `role-admin`, `role-cashier`, or `role-stock` if those documents were absent. | Medium | Fixed | Blocked predefined role IDs (`role-admin`, `role-cashier`, `role-stock`) from non-admin `create`, `update`, and `delete`. |
| Unbounded Maps & Unchecked Array Elements | `firestore.rules` | 252–518 | `locationStock`, `invoiceLayout`, `variations`, `items`, and `categoryIds` lacked size caps or element-type checks on index `0`. | Medium | Fixed | Added `map.size()` limits (`<= 500` / `<= 50`) and index `0` checks (`is map` / `isValidId`). |
| Mutable `createdAt` & Arbitrary `/test` Doc Reads | `firestore.rules` | 570, 746 | `businesses` allowed changing `createdAt` on update, and `/test/{docId}` allowed reading any valid ID. | Low | Fixed | Enforced `createdAt` immutability on `businesses` updates and restricted `/test/{docId}` strictly to `docId == 'connection'`. |
| Storage Multi-Tenant Read/Upload Isolation | `storage.rules` | 46–47 | Storage rules cannot query `/user_access` in a named Firestore database (`ai-studio-erpposmultimagas-...`), so verified users from one business can still read/upload to another `businessId` path if known. | High | Needs Follow-Up | Enforce custom Auth claims (`businessId`) via a backend Cloud Function / Admin SDK or restrict Storage Explorer route access by role. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Default-Deny Catch-All | `firestore.rules` | Global `match /{document=**} { allow read, write: if false; }` at the top denies any unlisted collection or subcollection. |
| Multi-Tenant Database Isolation | `firestore.rules` | Every business collection enforces `businessId == accessDoc().businessId` on both `get`/`write` and `list` queries (never trusting client filters alone). |
| Privilege Escalation Protection | `firestore.rules` | `/admins` is locked to `isRootAdmin()`, `/user_access` blocks self-elevation (`request.auth.uid != firebaseUid`) and caps delegated permissions (`hasOnly(accessDoc().permissions)`), and `/users` forbids `passwordHash` and self-role edits. |
| Email Spoofing Guard | `firestore.rules` / `storage.rules` | Super-admin email fallback strictly requires `request.auth.token.email_verified == true`. |
| Strict Schema & ID Validation | `firestore.rules` | Every entity validates `id == pathId`, `isValidId()` regex, `keys().hasAll(...)` + `keys().hasOnly(...)`, and explicit string/number/list bounds. |

## PoC Verification

### 1. Cross-Tenant Sub-Category Claim Blocked
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Tenant Update Bypass |
| Impact | High |
| Affected File | `firestore.rules:1000` |
| Test Scenario | Non-root user from `biz-2` with `manage_products` attempts `updateDoc(doc(db, 'sub_categories', 'subcat-legacy'), { id: 'subcat-legacy', businessId: 'biz-2', categoryId: 'cat-1', name: 'Hijacked' })` where existing doc lacks `businessId`. |

#### How It Was Fixed
Removed `!('businessId' in existing())` fallback on `sub_categories` `allow update` and required `'businessId' in existing() && incoming().businessId == existing().businessId && hasTenantPerm(existing().businessId, 'manage_products')`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated non-root user submits update on `/sub_categories/subcat-legacy` | Enters `match /sub_categories/{subCategoryId}` `allow update` |
| 2 | `isAdmin()` evaluates to `false`; rule checks `'businessId' in existing()` and `incoming().businessId == existing().businessId` at `firestore.rules:1003` | Fails when `businessId` is absent or belongs to `biz-1` |
| 3 | Final result | **Handled Safely (`PERMISSION_DENIED`)** |

#### Conclusion
**Fix Verified** — Non-admin users can no longer claim unowned or cross-tenant sub-categories on update.

### 2. Cross-Tenant Storage Deletion Blocked
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Tenant File Deletion |
| Impact | High |
| Affected File | `storage.rules:48` |
| Test Scenario | Verified non-root user of `biz-2` calls `deleteObject(ref(storage, 'businesses/biz-1/documents/invoice.pdf'))`. |

#### How It Was Fixed
Restricted `allow delete` on `/businesses/{businessId}/{folder}/{fileName}` and all legacy operations on `/{folder}/{fileName}` to `isRootAdmin()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Non-root `biz-2` user requests delete on `businesses/biz-1/documents/invoice.pdf` | Enters `match /businesses/{businessId}/{folder}/{fileName}` `allow delete` |
| 2 | Evaluates `isRootAdmin()` (`uid == 'wepPnaRsYuW3kHDuNBTQdjMZLNj1'` or verified `jnoufe@gmail.com`) at `storage.rules:48` | Evaluates to `false` |
| 3 | Final result | **Handled Safely (`storage/unauthorized`)** |

#### Conclusion
**Fix Verified** — Non-root users can no longer delete files belonging to other tenants in Cloud Storage.

### 3. Stock Transfer Source Store Reassignment Blocked
#### Summary
| Field | Value |
|---|---|
| Issue Type | Store Isolation Bypass on Update |
| Impact | Medium |
| Affected File | `firestore.rules:1248` |
| Test Scenario | User restricted to `loc-1` with `adjust_stock` updates a `loc-1` transfer document to change `fromLocationId` to `loc-2`. |

#### How It Was Fixed
Added `canAccessLocation(incoming().businessId, incoming().fromLocationId)` to `match /stock_transfers/{transferId}` `allow update`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `loc-1` user submits update changing `fromLocationId` from `'loc-1'` to `'loc-2'` | Enters `match /stock_transfers/{transferId}` `allow update` |
| 2 | `canAccessLocation('biz-1', 'loc-2')` checks `'loc-2' in accessDoc().locationIds` at `firestore.rules:1248` | Evaluates to `false` |
| 3 | Final result | **Handled Safely (`PERMISSION_DENIED`)** |

#### Conclusion
**Fix Verified** — Store-restricted users cannot reassign stock transfers to originate from unauthorized stores.
