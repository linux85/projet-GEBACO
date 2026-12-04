import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Load public Firebase web configuration (projectId, apiKey, firestoreDatabaseId)
interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig: FirebaseAppletConfig = JSON.parse(
  fs.readFileSync(firebaseConfigPath, 'utf8')
);

// Configurable idle timeout: default 30 minutes (1_800_000 ms)
const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const parsedIdleTimeout = Number(process.env.SESSION_IDLE_TIMEOUT_MS);
const IDLE_TIMEOUT_MS =
  Number.isFinite(parsedIdleTimeout) && parsedIdleTimeout >= 1000
    ? Math.floor(parsedIdleTimeout)
    : DEFAULT_IDLE_TIMEOUT_MS;

// Absolute maximum session lifetime: default 12 hours
const DEFAULT_MAX_LIFETIME_MS = 12 * 60 * 60 * 1000;
const parsedMaxLifetime = Number(process.env.SESSION_MAX_LIFETIME_MS);
const MAX_SESSION_LIFETIME_MS =
  Number.isFinite(parsedMaxLifetime) && parsedMaxLifetime >= IDLE_TIMEOUT_MS
    ? Math.floor(parsedMaxLifetime)
    : DEFAULT_MAX_LIFETIME_MS;

// Warning lead time: 1 minute before logout
const WARNING_LEAD_MS = Math.min(60 * 1000, Math.floor(IDLE_TIMEOUT_MS / 2));

const SESSION_COOKIE_NAME = 'gebaco_sid';
const SESSION_EXPIRED_MESSAGE = "Votre session a expiré pour cause d'inactivité";
const GENERIC_AUTH_ERROR =
  'Email ou mot de passe incorrect. Veuillez vérifier vos identifiants.';
const RATE_LIMIT_ERROR =
  'Trop de tentatives infructueuses. Veuillez patienter avant de réessayer.';

// Rate limit settings (sliding window)
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_ACCOUNT = 5;
const MAX_ATTEMPTS_PER_IP = 20;

// Signing key from environment or ephemeral 256-bit in-memory secret
const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const ADMIN_DEFAULT_EMAIL = 'jnoufe@gmail.com';
const FIREBASE_ADMIN_UID = 'wepPnaRsYuW3kHDuNBTQdjMZLNj1';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USER_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;

function isFirebaseAdminIdentity(uid?: string | null, email?: string | null): boolean {
  if (uid && uid.trim() === FIREBASE_ADMIN_UID) return true;
  if (email && email.trim().toLowerCase() === ADMIN_DEFAULT_EMAIL) return true;
  return false;
}

interface ServerRoleRecord {
  id: string;
  businessId?: string;
  name: string;
  isPredefined: boolean;
  permissions: string[];
}

interface ServerUserRecord {
  id: string;
  businessId: string;
  name: string;
  email: string;
  firebaseUid?: string;
  roleId: string;
  locationIds: string[];
  permissions?: string[];
  isActive: boolean;
  passwordHash?: string;
  passwordUpdatedAt?: string;
}

interface SessionRecord {
  sid: string;
  userId: string;
  firebaseUid?: string;
  email: string;
  name?: string;
  roleId: string;
  businessId: string;
  locationIds: string[];
  permissions: string[];
  createdAt: number;
  lastActivity: number;
}

interface RateLimitEntry {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

interface AuthenticatedRequest extends Request {
  authSession?: SessionRecord;
  authToken?: string;
}

const activeSessions = new Map<string, SessionRecord>();
const revokedSessions = new Map<string, number>();
const rateLimits = new Map<string, RateLimitEntry>();

const serverRolesById = new Map<string, ServerRoleRecord>([
  [
    'role-admin',
    {
      id: 'role-admin',
      name: 'Administrateur',
      isPredefined: true,
      permissions: [
        'manage_businesses',
        'manage_locations',
        'manage_users',
        'manage_roles',
        'view_contacts',
        'manage_contacts',
        'view_products',
        'manage_products',
        'view_purchases',
        'manage_purchases',
        'access_pos',
        'view_sales',
        'manage_sales',
        'view_expenses',
        'manage_expenses',
        'view_reports',
        'adjust_stock',
        'print_barcodes',
        'manage_settings',
      ],
    },
  ],
  [
    'role-cashier',
    {
      id: 'role-cashier',
      name: 'Caissier / Vendeur',
      isPredefined: true,
      permissions: [
        'access_pos',
        'view_sales',
        'manage_sales',
        'view_contacts',
        'manage_contacts',
        'view_products',
      ],
    },
  ],
  [
    'role-stock',
    {
      id: 'role-stock',
      name: 'Responsable Stock',
      isPredefined: false,
      permissions: [
        'view_products',
        'manage_products',
        'view_purchases',
        'manage_purchases',
        'adjust_stock',
        'print_barcodes',
      ],
    },
  ],
]);

const serverUsersByEmail = new Map<string, ServerUserRecord>([
  [
    ADMIN_DEFAULT_EMAIL,
    {
      id: 'usr-firebase-admin',
      businessId: 'biz-1',
      name: 'Administrateur Firebase',
      email: ADMIN_DEFAULT_EMAIL,
      firebaseUid: FIREBASE_ADMIN_UID,
      roleId: 'role-admin',
      locationIds: ['all'],
      isActive: true,
    },
  ],
]);

const DIRECTORY_DATA_DIR = path.resolve(__dirname, '.data');
const DIRECTORY_FILE_PATH = path.join(DIRECTORY_DATA_DIR, 'auth-directory.json');

function loadDirectoryFromDisk(): void {
  try {
    if (!fs.existsSync(DIRECTORY_FILE_PATH)) return;
    const raw = fs.readFileSync(DIRECTORY_FILE_PATH, 'utf8');
    if (!raw) return;
    const parsed = JSON.parse(raw);

    if (Array.isArray(parsed?.roles)) {
      for (const r of parsed.roles) {
        if (!r || typeof r.id !== 'string' || !Array.isArray(r.permissions)) continue;
        const existing = serverRolesById.get(r.id);
        if (existing?.isPredefined) continue;
        serverRolesById.set(r.id, {
          id: r.id,
          businessId: typeof r.businessId === 'string' ? r.businessId : undefined,
          name: String(r.name || r.id),
          isPredefined: Boolean(r.isPredefined),
          permissions: r.permissions.filter((p: unknown): p is string => typeof p === 'string'),
        });
      }
    }

    if (Array.isArray(parsed?.users)) {
      for (const u of parsed.users) {
        if (!u || typeof u.email !== 'string' || typeof u.id !== 'string') continue;
        const emailKey = u.email.trim().toLowerCase();
        if (!emailKey) continue;
        const fbUid = typeof u.firebaseUid === 'string' ? u.firebaseUid : undefined;
        const isFbAdmin = isFirebaseAdminIdentity(fbUid, emailKey) || u.id === 'usr-firebase-admin';
        serverUsersByEmail.set(emailKey, {
          id: u.id,
          businessId: typeof u.businessId === 'string' && u.businessId ? u.businessId : 'biz-1',
          name: String(u.name || emailKey),
          email: emailKey,
          firebaseUid: fbUid || (isFbAdmin ? FIREBASE_ADMIN_UID : undefined),
          roleId: isFbAdmin ? 'role-admin' : String(u.roleId || 'role-cashier'),
          locationIds: Array.isArray(u.locationIds)
            ? u.locationIds.filter((l: unknown): l is string => typeof l === 'string')
            : [],
          permissions: Array.isArray(u.permissions)
            ? u.permissions.filter((p: unknown): p is string => typeof p === 'string')
            : undefined,
          isActive: isFbAdmin ? true : u.isActive !== false,
          passwordHash: typeof u.passwordHash === 'string' ? u.passwordHash : undefined,
          passwordUpdatedAt: typeof u.passwordUpdatedAt === 'string' ? u.passwordUpdatedAt : undefined,
        });
      }
    }
  } catch (err) {
    console.warn('Could not load persisted auth directory from disk:', err);
  }
}

function saveDirectoryToDisk(): void {
  try {
    fs.mkdirSync(DIRECTORY_DATA_DIR, { recursive: true });
    const payload = JSON.stringify(
      {
        updatedAt: new Date().toISOString(),
        roles: Array.from(serverRolesById.values()),
        users: Array.from(serverUsersByEmail.values()),
      },
      null,
      2
    );
    const tmpPath = `${DIRECTORY_FILE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, DIRECTORY_FILE_PATH);
  } catch (err) {
    console.warn('Could not persist auth directory to disk:', err);
  }
}

loadDirectoryFromDisk();

// =========================================================================
// SERVER-SIDE PASSWORD HASHING (crypto.scrypt + legacy PBKDF2 compatibility)
// =========================================================================

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

function scryptAsync(
  password: string,
  salt: string,
  keylen: number,
  options: crypto.ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

function pbkdf2Async(
  password: string,
  salt: Buffer,
  iterations: number,
  keylen: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(password, salt, iterations, keylen, 'sha256', (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

async function hashPasswordScrypt(plainPassword: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(plainPassword, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

async function verifyStoredPasswordHash(
  plainPassword: string,
  storedHash: string
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  if (!plainPassword || !storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsUpgrade: false };
  }

  const parts = storedHash.split('$');
  if (parts[0] === 'scrypt' && parts.length === 6) {
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const expectedHex = parts[5];
    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || !salt || !expectedHex) {
      return { valid: false, needsUpgrade: false };
    }
    const expected = Buffer.from(expectedHex, 'hex');
    if (expected.length === 0) return { valid: false, needsUpgrade: false };

    const derived = await scryptAsync(plainPassword, salt, expected.length, { N, r, p });
    const valid =
      derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    return { valid, needsUpgrade: false };
  }

  if (parts[0] === 'pbkdf2' && parts.length === 4) {
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10000 || !saltHex || !expectedHex) {
      return { valid: false, needsUpgrade: false };
    }
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(expectedHex, 'hex');
    if (salt.length === 0 || expected.length === 0) {
      return { valid: false, needsUpgrade: false };
    }
    const derived = await pbkdf2Async(plainPassword, salt, iterations, expected.length);
    const valid =
      derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    return { valid, needsUpgrade: valid };
  }

  return { valid: false, needsUpgrade: false };
}

// Pre-computed dummy scrypt hash to keep response timing uniform when a user is absent
let dummyScryptHashPromise: Promise<string> | null = null;
function getDummyScryptHash(): Promise<string> {
  if (!dummyScryptHashPromise) {
    dummyScryptHashPromise = hashPasswordScrypt(crypto.randomBytes(24).toString('hex'));
  }
  return dummyScryptHashPromise;
}

// =========================================================================
// FIRESTORE DIRECTORY & CREDENTIAL SYNCHRONIZATION
// =========================================================================

function getFirestoreBaseUrl(): string {
  return `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
}

function readFirestoreString(field: any): string | undefined {
  return typeof field?.stringValue === 'string' ? field.stringValue : undefined;
}

function readFirestoreBool(field: any): boolean | undefined {
  return typeof field?.booleanValue === 'boolean' ? field.booleanValue : undefined;
}

function readFirestoreNumber(field: any): number | undefined {
  if (typeof field?.integerValue === 'string' || typeof field?.integerValue === 'number') {
    const n = Number(field.integerValue);
    return Number.isFinite(n) ? n : undefined;
  }
  if (typeof field?.doubleValue === 'number') {
    return Number.isFinite(field.doubleValue) ? field.doubleValue : undefined;
  }
  return undefined;
}

function readFirestoreStringArray(field: any): string[] {
  const values = field?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  return values
    .map((v: any) => readFirestoreString(v))
    .filter((s: unknown): s is string => typeof s === 'string' && s.length > 0);
}

interface FirestoreUserAccessInfo {
  uid: string;
  userId?: string;
  businessId?: string;
  email?: string;
  roleId?: string;
  permissions: string[];
  locationIds: string[];
  isActive: boolean;
}

async function fetchUserAccessFromFirestoreWithToken(
  uid: string,
  idToken: string
): Promise<FirestoreUserAccessInfo | null> {
  if (!uid || !idToken) return null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch(`${getFirestoreBaseUrl()}/user_access/${encodeURIComponent(uid)}`, {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const docJson = (await res.json()) as any;
      const fields = docJson?.fields;
      if (!fields) return null;
      return {
        uid: readFirestoreString(fields.uid) || uid,
        userId: readFirestoreString(fields.userId),
        businessId: readFirestoreString(fields.businessId),
        email: readFirestoreString(fields.email)?.trim().toLowerCase(),
        roleId: readFirestoreString(fields.roleId),
        permissions: readFirestoreStringArray(fields.permissions),
        locationIds: readFirestoreStringArray(fields.locationIds),
        isActive: readFirestoreBool(fields.isActive) !== false,
      };
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return null;
  }
}

function ingestDirectoryPayload(parsed: any): void {
  if (!parsed || typeof parsed !== 'object') return;
  let dirty = false;

  if (Array.isArray(parsed.roles)) {
    for (const r of parsed.roles) {
      if (r && typeof r.id === 'string' && Array.isArray(r.permissions)) {
        const existing = serverRolesById.get(r.id);
        if (!existing?.isPredefined) {
          serverRolesById.set(r.id, {
            id: r.id,
            businessId: typeof r.businessId === 'string' ? r.businessId : existing?.businessId,
            name: String(r.name || r.id),
            isPredefined: Boolean(r.isPredefined),
            permissions: r.permissions.filter((p: unknown): p is string => typeof p === 'string'),
          });
          dirty = true;
        }
      }
    }
  }

  if (Array.isArray(parsed.users)) {
    for (const u of parsed.users) {
      if (u && typeof u.email === 'string' && typeof u.id === 'string') {
        const emailKey = u.email.trim().toLowerCase();
        if (!emailKey) continue;
        const existing = serverUsersByEmail.get(emailKey);
        const resolvedHash =
          existing?.passwordHash?.startsWith('scrypt$')
            ? existing.passwordHash
            : typeof u.passwordHash === 'string'
            ? u.passwordHash
            : existing?.passwordHash;

        const fbUid = typeof u.firebaseUid === 'string' ? u.firebaseUid : existing?.firebaseUid;
        const isFbAdmin = isFirebaseAdminIdentity(fbUid, emailKey) || u.id === 'usr-firebase-admin';
        const roleId = isFbAdmin ? 'role-admin' : String(u.roleId || existing?.roleId || 'role-cashier');
        const rolePermissions = serverRolesById.get(roleId)?.permissions;

        serverUsersByEmail.set(emailKey, {
          id: u.id,
          businessId: String(u.businessId || existing?.businessId || 'biz-1'),
          name: String(u.name || existing?.name || emailKey),
          email: emailKey,
          firebaseUid: fbUid,
          roleId,
          locationIds: Array.isArray(u.locationIds)
            ? u.locationIds.filter((l: unknown): l is string => typeof l === 'string')
            : existing?.locationIds || [],
          permissions: rolePermissions || existing?.permissions,
          isActive: isFbAdmin ? true : u.isActive !== false,
          passwordHash: resolvedHash,
          passwordUpdatedAt: u.passwordUpdatedAt || existing?.passwordUpdatedAt,
        });
        dirty = true;
      }
    }
  }

  if (dirty) {
    saveDirectoryToDisk();
  }
}

async function fetchTenantErpStateWithToken(
  businessId: string,
  idToken: string
): Promise<boolean> {
  if (!businessId || !idToken) return false;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const headers = { Authorization: `Bearer ${idToken}` };
      const res = await fetch(
        `${getFirestoreBaseUrl()}/erp_state/${encodeURIComponent(businessId)}`,
        { headers, signal: controller.signal }
      );
      if (!res.ok) return false;
      const stateDoc = (await res.json()) as any;
      const fields = stateDoc?.fields;
      if (!fields) return false;

      const chunkCount = readFirestoreNumber(fields.chunkCount) || 0;
      let payloadStr = readFirestoreString(fields.payload) || '';

      if (chunkCount > 0) {
        const chunksRes = await fetch(
          `${getFirestoreBaseUrl()}/erp_state/${encodeURIComponent(businessId)}/chunks?pageSize=200`,
          { headers, signal: controller.signal }
        );
        if (chunksRes.ok) {
          const chunksJson = (await chunksRes.json()) as any;
          const chunkMap = new Map<number, string>();
          if (Array.isArray(chunksJson?.documents)) {
            for (const cDoc of chunksJson.documents) {
              const idx = readFirestoreNumber(cDoc?.fields?.index);
              const data = readFirestoreString(cDoc?.fields?.data);
              if (typeof idx === 'number' && typeof data === 'string') {
                chunkMap.set(idx, data);
              }
            }
          }
          const ordered: string[] = [];
          for (let i = 0; i < chunkCount; i++) {
            const part = chunkMap.get(i);
            if (typeof part !== 'string') break;
            ordered.push(part);
          }
          if (ordered.length === chunkCount) {
            payloadStr = ordered.join('');
          }
        }
      }

      if (!payloadStr) return false;
      const parsed = JSON.parse(payloadStr);
      ingestDirectoryPayload(parsed);
      return true;
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return false;
  }
}

let lastDirectorySyncAt = 0;

async function syncDirectoryFromFirestore(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastDirectorySyncAt < 5000) return;
  lastDirectorySyncAt = now;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);

    try {
      const masterRes = await fetch(`${getFirestoreBaseUrl()}/erp_state/master_erp_state`, {
        signal: controller.signal,
      });
      if (masterRes.ok) {
        const masterDoc = (await masterRes.json()) as any;
        const payloadStr = readFirestoreString(masterDoc?.fields?.payload);
        if (payloadStr) {
          ingestDirectoryPayload(JSON.parse(payloadStr));
        }
      }

      const usersRes = await fetch(`${getFirestoreBaseUrl()}/users?pageSize=200`, {
        signal: controller.signal,
      });
      if (usersRes.ok) {
        const usersList = (await usersRes.json()) as any;
        if (Array.isArray(usersList?.documents)) {
          let dirty = false;
          for (const docItem of usersList.documents) {
            const fields = docItem?.fields;
            if (!fields) continue;
            const email = readFirestoreString(fields.email)?.trim().toLowerCase();
            const id = readFirestoreString(fields.id) || String(docItem.name || '').split('/').pop();
            if (!email || !id) continue;

            const existing = serverUsersByEmail.get(email);
            const cloudHash = readFirestoreString(fields.passwordHash);
            const resolvedHash =
              existing?.passwordHash?.startsWith('scrypt$')
                ? existing.passwordHash
                : cloudHash || existing?.passwordHash;

            const fbUid = readFirestoreString(fields.firebaseUid) || existing?.firebaseUid;
            const isFbAdmin = isFirebaseAdminIdentity(fbUid, email) || id === 'usr-firebase-admin';
            const locIds = readFirestoreStringArray(fields.locationIds);
            serverUsersByEmail.set(email, {
              id,
              businessId: readFirestoreString(fields.businessId) || existing?.businessId || 'biz-1',
              name: readFirestoreString(fields.name) || existing?.name || email,
              email,
              firebaseUid: fbUid,
              roleId: isFbAdmin ? 'role-admin' : readFirestoreString(fields.roleId) || existing?.roleId || 'role-cashier',
              locationIds: locIds.length > 0 ? locIds : existing?.locationIds || [],
              permissions: existing?.permissions,
              isActive: isFbAdmin ? true : readFirestoreBool(fields.isActive) ?? existing?.isActive ?? true,
              passwordHash: resolvedHash,
              passwordUpdatedAt:
                readFirestoreString(fields.passwordUpdatedAt) || existing?.passwordUpdatedAt,
            });
            dirty = true;
          }
          if (dirty) saveDirectoryToDisk();
        }
      }
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    // Graceful offline / unreachable Firestore fallback
  }
}

async function persistUserCredentialToFirestore(user: ServerUserRecord): Promise<void> {
  if (!USER_ID_PATTERN.test(user.id)) return;
  try {
    const query = [
      'updateMask.fieldPaths=id',
      'updateMask.fieldPaths=email',
      'updateMask.fieldPaths=name',
      'updateMask.fieldPaths=businessId',
      'updateMask.fieldPaths=roleId',
      'updateMask.fieldPaths=isActive',
      ...(user.firebaseUid ? ['updateMask.fieldPaths=firebaseUid'] : []),
      ...(user.passwordHash ? ['updateMask.fieldPaths=passwordHash'] : []),
      ...(user.passwordUpdatedAt ? ['updateMask.fieldPaths=passwordUpdatedAt'] : []),
    ].join('&');

    const fields: Record<string, any> = {
      id: { stringValue: user.id },
      email: { stringValue: user.email },
      name: { stringValue: user.name },
      businessId: { stringValue: user.businessId },
      roleId: { stringValue: user.roleId },
      isActive: { booleanValue: user.isActive },
    };
    if (user.firebaseUid) {
      fields.firebaseUid = { stringValue: user.firebaseUid };
    }
    if (user.passwordHash) {
      fields.passwordHash = { stringValue: user.passwordHash };
    }
    if (user.passwordUpdatedAt) {
      fields.passwordUpdatedAt = { stringValue: user.passwordUpdatedAt };
    }

    await fetch(`${getFirestoreBaseUrl()}/users/${encodeURIComponent(user.id)}?${query}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    });
  } catch {
    // Offline fallback: serverUsersByEmail + .data/auth-directory.json retains credential
  }
}

async function verifyFirebaseIdTokenWithGoogle(idToken: string): Promise<{
  valid: boolean;
  uid?: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
}> {
  if (!idToken || idToken.length < 50 || idToken.length > 8192) {
    return { valid: false };
  }

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return { valid: false };
    const data = (await res.json()) as any;
    const fbUser = Array.isArray(data?.users) ? data.users[0] : null;
    if (!fbUser || typeof fbUser.email !== 'string') {
      return { valid: false };
    }
    return {
      valid: true,
      uid: typeof fbUser.localId === 'string' ? fbUser.localId : undefined,
      email: fbUser.email.trim().toLowerCase(),
      displayName: typeof fbUser.displayName === 'string' ? fbUser.displayName : undefined,
      photoURL: typeof fbUser.photoUrl === 'string' ? fbUser.photoUrl : undefined,
    };
  } catch {
    return { valid: false };
  }
}

async function verifyFirebaseEmailPasswordWithGoogle(
  email: string,
  password: string
): Promise<{
  valid: boolean;
  uid?: string;
  email?: string;
  idToken?: string;
  displayName?: string;
}> {
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      }
    );
    if (!res.ok) return { valid: false };
    const data = (await res.json()) as any;
    if (typeof data?.email !== 'string') return { valid: false };
    return {
      valid: true,
      uid: typeof data.localId === 'string' ? data.localId : undefined,
      email: data.email.trim().toLowerCase(),
      idToken: typeof data.idToken === 'string' ? data.idToken : undefined,
      displayName: typeof data.displayName === 'string' ? data.displayName : undefined,
    };
  } catch {
    return { valid: false };
  }
}

// =========================================================================
// RATE LIMITING & SESSION LIFECYCLE HELPERS
// =========================================================================

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function checkRateLimit(keys: string[]): { blocked: boolean; retryAfterSec: number } {
  const now = Date.now();
  let maxRetryMs = 0;

  for (const key of keys) {
    const entry = rateLimits.get(key);
    if (!entry) continue;
    if (entry.lockedUntil > now) {
      maxRetryMs = Math.max(maxRetryMs, entry.lockedUntil - now);
    } else if (now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
      rateLimits.delete(key);
    }
  }

  if (maxRetryMs > 0) {
    return { blocked: true, retryAfterSec: Math.max(1, Math.ceil(maxRetryMs / 1000)) };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function recordFailedAttempt(key: string, maxAttempts: number): void {
  const now = Date.now();
  const entry = rateLimits.get(key);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimits.set(key, { count: 1, windowStart: now, lockedUntil: 0 });
    return;
  }
  entry.count += 1;
  if (entry.count >= maxAttempts) {
    entry.lockedUntil = now + RATE_LIMIT_WINDOW_MS;
  }
}

function clearRateLimit(keys: string[]): void {
  for (const key of keys) {
    rateLimits.delete(key);
  }
}

// Periodic cleanup of expired sessions & stale rate-limit windows
const sweepInterval = setInterval(() => {
  const now = Date.now();
  for (const [sid, session] of activeSessions.entries()) {
    if (
      now - session.lastActivity > IDLE_TIMEOUT_MS ||
      now - session.createdAt > MAX_SESSION_LIFETIME_MS
    ) {
      activeSessions.delete(sid);
    }
  }
  for (const [sid, revokedAt] of revokedSessions.entries()) {
    if (now - revokedAt > IDLE_TIMEOUT_MS * 2) {
      revokedSessions.delete(sid);
    }
  }
  for (const [key, entry] of rateLimits.entries()) {
    if (entry.lockedUntil <= now && now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
      rateLimits.delete(key);
    }
  }
}, 60 * 1000);
sweepInterval.unref();

function signSessionId(sid: string): string {
  const hmac = crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(sid).digest('hex');
  return `${sid}.${hmac}`;
}

function verifySignedToken(token: string): string | null {
  if (!token || typeof token !== 'string') return null;
  const dotIndex = token.indexOf('.');
  if (dotIndex <= 0 || dotIndex === token.length - 1) return null;

  const sid = token.slice(0, dotIndex);
  const providedHmac = token.slice(dotIndex + 1);
  if (!/^[a-f0-9]{32,64}$/i.test(sid) || !/^[a-f0-9]{64}$/i.test(providedHmac)) {
    return null;
  }

  const expectedHmac = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(sid)
    .digest('hex');

  const providedBuf = Buffer.from(providedHmac, 'hex');
  const expectedBuf = Buffer.from(expectedHmac, 'hex');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  return sid;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function setSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.max(86400, Math.ceil((IDLE_TIMEOUT_MS * 2) / 1000));
  const cookieValue = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
    `Max-Age=${maxAgeSec}`,
  ].join('; ');
  res.setHeader('Set-Cookie', cookieValue);
}

function clearSessionCookie(res: Response): void {
  const cookieValue = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ].join('; ');
  res.setHeader('Set-Cookie', cookieValue);
}

function extractRequestToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || null;
}

function resolvePermissionsForRole(
  roleId: string,
  fallbackPermissions?: string[]
): string[] {
  const role = serverRolesById.get(roleId);
  if (role) return [...role.permissions];
  if (Array.isArray(fallbackPermissions) && fallbackPermissions.length > 0) {
    return [...fallbackPermissions];
  }
  return [];
}

function findServerUserBySession(session: SessionRecord): ServerUserRecord | undefined {
  const byId = Array.from(serverUsersByEmail.values()).find((u) => u.id === session.userId);
  if (byId) return byId;
  if (session.firebaseUid) {
    const byUid = Array.from(serverUsersByEmail.values()).find(
      (u) => u.firebaseUid === session.firebaseUid
    );
    if (byUid) return byUid;
  }
  const emailKey = session.email?.trim().toLowerCase();
  return emailKey ? serverUsersByEmail.get(emailKey) : undefined;
}

function issueRegeneratedSession(
  req: Request,
  res: Response,
  user: ServerUserRecord
): { token: string; session: SessionRecord } {
  const previousToken = extractRequestToken(req);
  if (previousToken) {
    const prevSid = verifySignedToken(previousToken);
    if (prevSid) {
      activeSessions.delete(prevSid);
      revokedSessions.set(prevSid, Date.now());
    }
  }

  const now = Date.now();
  const sid = crypto.randomBytes(24).toString('hex');
  const permissions = resolvePermissionsForRole(user.roleId, user.permissions);

  const session: SessionRecord = {
    sid,
    userId: user.id,
    firebaseUid: user.firebaseUid,
    email: user.email,
    name: user.name,
    roleId: user.roleId,
    businessId: user.businessId,
    locationIds: Array.isArray(user.locationIds) ? [...user.locationIds] : [],
    permissions,
    createdAt: now,
    lastActivity: now,
  };
  activeSessions.set(sid, session);

  const token = signSessionId(sid);
  setSessionCookie(res, token);
  return { token, session };
}

function isSameOriginMutationAllowed(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const origin = req.headers.origin;
  const rawHost = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  const host = rawHost.split(',')[0].trim();

  if (typeof origin === 'string' && origin.length > 0 && host) {
    try {
      const normalizeHost = (value: string) => value.toLowerCase().replace(/:(80|443)$/, '');
      const originHost = new URL(origin).host;
      if (normalizeHost(originHost) !== normalizeHost(host)) {
        return false;
      }
    } catch {
      return false;
    }
  }

  const hasBearer =
    typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
  const hasFetchHeader = req.headers['x-requested-with'] === 'fetch';
  const isJson =
    typeof req.headers['content-type'] === 'string' &&
    req.headers['content-type'].toLowerCase().includes('application/json');

  return hasBearer || hasFetchHeader || isJson;
}

function verifyOriginMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!isSameOriginMutationAllowed(req)) {
    res.status(403).json({
      code: 'FORBIDDEN_ORIGIN',
      message: 'Requête refusée : origine ou en-tête de sécurité invalide.',
    });
    return;
  }
  next();
}

function requireActiveSession(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractRequestToken(req);
  if (!token) {
    res.status(401).json({
      code: 'UNAUTHENTICATED',
      authenticated: false,
      message: 'Authentification requise.',
    });
    return;
  }

  const sid = verifySignedToken(token);
  if (!sid) {
    clearSessionCookie(res);
    res.status(401).json({
      code: 'SESSION_EXPIRED',
      authenticated: false,
      message: SESSION_EXPIRED_MESSAGE,
    });
    return;
  }

  if (revokedSessions.has(sid)) {
    clearSessionCookie(res);
    res.status(401).json({
      code: 'SESSION_REVOKED',
      authenticated: false,
      message: 'Votre session a été fermée.',
    });
    return;
  }

  const session = activeSessions.get(sid);
  if (!session) {
    clearSessionCookie(res);
    res.status(401).json({
      code: 'SESSION_EXPIRED',
      authenticated: false,
      message: SESSION_EXPIRED_MESSAGE,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
    });
    return;
  }

  const now = Date.now();
  if (
    now - session.lastActivity > IDLE_TIMEOUT_MS ||
    now - session.createdAt > MAX_SESSION_LIFETIME_MS
  ) {
    activeSessions.delete(sid);
    clearSessionCookie(res);
    res.status(401).json({
      code: 'SESSION_EXPIRED',
      authenticated: false,
      message: SESSION_EXPIRED_MESSAGE,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
    });
    return;
  }

  // Refresh live role/status from directory so admin changes apply immediately
  const liveUser = findServerUserBySession(session);
  if (liveUser) {
    if (liveUser.isActive === false) {
      activeSessions.delete(sid);
      revokedSessions.set(sid, now);
      clearSessionCookie(res);
      res.status(401).json({
        code: 'SESSION_REVOKED',
        authenticated: false,
        message: 'Votre compte a été désactivé par un administrateur.',
      });
      return;
    }
    session.name = liveUser.name;
    session.roleId = liveUser.roleId;
    session.businessId = liveUser.businessId;
    session.locationIds = Array.isArray(liveUser.locationIds) ? [...liveUser.locationIds] : [];
    session.permissions = resolvePermissionsForRole(liveUser.roleId, liveUser.permissions);
  } else {
    session.permissions = resolvePermissionsForRole(session.roleId, session.permissions);
  }

  // Update last_activity timestamp on every valid authenticated request
  session.lastActivity = now;
  setSessionCookie(res, token);

  req.authSession = session;
  req.authToken = token;
  next();
}

function requirePermission(permission: string) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const session = req.authSession;
    if (!session) {
      res.status(401).json({
        code: 'UNAUTHENTICATED',
        message: 'Authentification requise.',
      });
      return;
    }

    // Re-resolve permissions from authoritative server role record
    const effectivePermissions = resolvePermissionsForRole(session.roleId, session.permissions);
    if (!effectivePermissions.includes(permission)) {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'Accès refusé : permission insuffisante pour effectuer cette action.',
      });
      return;
    }

    next();
  };
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Defensive security headers (no X-Frame-Options to preserve AI Studio iframe preview)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Prime Firestore user/role directory in background on startup
  void syncDirectoryFromFirestore(true);

  // Enforce CSRF / Origin check on all /api state-changing calls
  app.use('/api', verifyOriginMiddleware);

  // Public health check (no secrets exposed)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
      warningLeadMs: WARNING_LEAD_MS,
    });
  });

  // Server-verified email + password login with rate limiting, scrypt, and uniform anti-enumeration errors
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || email.length > 254 || !EMAIL_PATTERN.test(email) || password.length < 8 || password.length > 256) {
      res.status(400).json({
        code: 'INVALID_INPUT',
        message: GENERIC_AUTH_ERROR,
      });
      return;
    }

    const ip = getClientIp(req);
    const ipKey = `ip:${ip}`;
    const acctKey = `acct:${ip}:${email}`;

    const limitCheck = checkRateLimit([ipKey, acctKey]);
    if (limitCheck.blocked) {
      res.setHeader('Retry-After', String(limitCheck.retryAfterSec));
      res.status(429).json({
        code: 'RATE_LIMITED',
        message: RATE_LIMIT_ERROR,
      });
      return;
    }

    await syncDirectoryFromFirestore(false);
    let user = serverUsersByEmail.get(email);
    if (!user) {
      await syncDirectoryFromFirestore(true);
      user = serverUsersByEmail.get(email);
    }

    let authenticated = false;

    if (user?.passwordHash) {
      const check = await verifyStoredPasswordHash(password, user.passwordHash);
      authenticated = check.valid;
      if (check.valid && check.needsUpgrade) {
        // Transparently upgrade legacy PBKDF2 hash to scrypt on server
        const upgradedHash = await hashPasswordScrypt(password);
        user.passwordHash = upgradedHash;
        user.passwordUpdatedAt = new Date().toISOString();
        saveDirectoryToDisk();
        void persistUserCredentialToFirestore(user);
      }
      if (check.valid && !serverRolesById.has(user.roleId)) {
        const fbCheck = await verifyFirebaseEmailPasswordWithGoogle(email, password);
        if (fbCheck.valid && fbCheck.uid && fbCheck.idToken) {
          const accessInfo = await fetchUserAccessFromFirestoreWithToken(fbCheck.uid, fbCheck.idToken);
          const bizId = accessInfo?.businessId || user.businessId;
          if (bizId) {
            await fetchTenantErpStateWithToken(bizId, fbCheck.idToken);
          }
          user = serverUsersByEmail.get(email) || user;
          if (accessInfo) {
            user.roleId = accessInfo.roleId || user.roleId;
            user.businessId = accessInfo.businessId || user.businessId;
            user.locationIds = accessInfo.locationIds.length > 0 ? accessInfo.locationIds : user.locationIds;
            user.permissions =
              resolvePermissionsForRole(user.roleId, accessInfo.permissions);
            user.isActive = accessInfo.isActive;
          }
        }
      }
    } else {
      // Uniform timing mitigation when user/hash is absent
      const dummyHash = await getDummyScryptHash();
      await verifyStoredPasswordHash(password, dummyHash);

      // Fallback to Firebase Auth Email/Password verification on server
      const fbCheck = await verifyFirebaseEmailPasswordWithGoogle(email, password);
      if (fbCheck.valid && fbCheck.email) {
        authenticated = true;
        const isFbAdmin = isFirebaseAdminIdentity(fbCheck.uid, fbCheck.email);

        let accessInfo: FirestoreUserAccessInfo | null = null;
        if (fbCheck.uid && fbCheck.idToken) {
          accessInfo = await fetchUserAccessFromFirestoreWithToken(fbCheck.uid, fbCheck.idToken);
          const targetBizId = accessInfo?.businessId || user?.businessId;
          if (targetBizId) {
            await fetchTenantErpStateWithToken(targetBizId, fbCheck.idToken);
          }
          user =
            (fbCheck.uid
              ? Array.from(serverUsersByEmail.values()).find((u) => u.firebaseUid === fbCheck.uid)
              : undefined) || serverUsersByEmail.get(fbCheck.email) || user;
        }

        if (!user) {
          const defaultAdminTaken = Array.from(serverUsersByEmail.values()).some(
            (u) => u.id === 'usr-firebase-admin' && u.email !== fbCheck.email
          );
          const resolvedRoleId = isFbAdmin
            ? 'role-admin'
            : accessInfo?.roleId || 'role-cashier';
          user = {
            id:
              accessInfo?.userId ||
              (isFbAdmin
                ? defaultAdminTaken
                  ? `usr-firebase-${fbCheck.uid || Date.now()}`
                  : 'usr-firebase-admin'
                : `usr-${fbCheck.uid || Date.now()}`),
            businessId: accessInfo?.businessId || 'biz-1',
            name:
              fbCheck.displayName ||
              (isFbAdmin ? 'Administrateur Firebase' : fbCheck.email.split('@')[0] || 'Utilisateur'),
            email: fbCheck.email,
            firebaseUid: fbCheck.uid,
            roleId: resolvedRoleId,
            locationIds: isFbAdmin
              ? ['all']
              : accessInfo?.locationIds || ['all'],
            permissions: accessInfo?.permissions,
            isActive: isFbAdmin ? true : accessInfo ? accessInfo.isActive : true,
          };
          serverUsersByEmail.set(fbCheck.email, user);
          saveDirectoryToDisk();
        } else {
          if (isFbAdmin) {
            user.roleId = 'role-admin';
            user.firebaseUid = fbCheck.uid || user.firebaseUid;
            user.isActive = true;
          } else {
            if (fbCheck.uid && !user.firebaseUid) {
              user.firebaseUid = fbCheck.uid;
            }
            if (accessInfo) {
              user.businessId = accessInfo.businessId || user.businessId;
              user.roleId = accessInfo.roleId || user.roleId;
              user.locationIds = accessInfo.locationIds;
              user.permissions =
                accessInfo.permissions.length > 0 ? accessInfo.permissions : user.permissions;
              user.isActive = accessInfo.isActive;
            }
          }
          serverUsersByEmail.set(fbCheck.email, user);
          saveDirectoryToDisk();
        }
      }
    }

    if (authenticated && user && isFirebaseAdminIdentity(user.firebaseUid, user.email)) {
      user.roleId = 'role-admin';
      user.isActive = true;
    }

    if (!authenticated || !user || user.isActive === false) {
      recordFailedAttempt(ipKey, MAX_ATTEMPTS_PER_IP);
      recordFailedAttempt(acctKey, MAX_ATTEMPTS_PER_ACCOUNT);
      res.status(401).json({
        code: 'INVALID_CREDENTIALS',
        message: GENERIC_AUTH_ERROR,
      });
      return;
    }

    clearRateLimit([acctKey]);
    const { token, session } = issueRegeneratedSession(req, res, user);

    res.status(200).json({
      authenticated: true,
      token,
      userId: session.userId,
      firebaseUid: session.firebaseUid,
      email: session.email,
      name: session.name,
      roleId: session.roleId,
      businessId: session.businessId,
      locationIds: session.locationIds,
      permissions: session.permissions,
      lastActivity: session.lastActivity,
      expiresAt: session.lastActivity + IDLE_TIMEOUT_MS,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
      warningLeadMs: WARNING_LEAD_MS,
    });
  });

  // Exchange a verified Firebase ID Token for a server session (never trusts unverified email/userId)
  app.post('/api/auth/session', async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const firebaseIdToken = typeof body.firebaseIdToken === 'string' ? body.firebaseIdToken.trim() : '';

    const ip = getClientIp(req);
    const ipKey = `session-ip:${ip}`;
    const limitCheck = checkRateLimit([ipKey]);
    if (limitCheck.blocked) {
      res.setHeader('Retry-After', String(limitCheck.retryAfterSec));
      res.status(429).json({
        code: 'RATE_LIMITED',
        message: RATE_LIMIT_ERROR,
      });
      return;
    }

    const verified = await verifyFirebaseIdTokenWithGoogle(firebaseIdToken);
    if (!verified.valid || !verified.email) {
      recordFailedAttempt(ipKey, MAX_ATTEMPTS_PER_IP);
      res.status(401).json({
        code: 'INVALID_TOKEN',
        message: 'Jeton d’authentification Firebase invalide ou expiré.',
      });
      return;
    }

    await syncDirectoryFromFirestore(false);
    const isFbAdmin = isFirebaseAdminIdentity(verified.uid, verified.email);

    let accessInfo: FirestoreUserAccessInfo | null = null;
    if (verified.uid) {
      accessInfo = await fetchUserAccessFromFirestoreWithToken(verified.uid, firebaseIdToken);
    }

    let user =
      (verified.uid
        ? Array.from(serverUsersByEmail.values()).find((u) => u.firebaseUid === verified.uid)
        : undefined) || serverUsersByEmail.get(verified.email);

    const targetBizId = accessInfo?.businessId || user?.businessId;
    if (targetBizId) {
      await fetchTenantErpStateWithToken(targetBizId, firebaseIdToken);
      user =
        (verified.uid
          ? Array.from(serverUsersByEmail.values()).find((u) => u.firebaseUid === verified.uid)
          : undefined) ||
        serverUsersByEmail.get(verified.email) ||
        user;
    }

    if (!user) {
      const defaultAdminTaken = Array.from(serverUsersByEmail.values()).some(
        (u) => u.id === 'usr-firebase-admin' && u.email !== verified.email
      );
      user = {
        id:
          accessInfo?.userId ||
          (isFbAdmin
            ? defaultAdminTaken
              ? `usr-firebase-${verified.uid || Date.now()}`
              : 'usr-firebase-admin'
            : `usr-${verified.uid || Date.now()}`),
        businessId: accessInfo?.businessId || 'biz-1',
        name:
          verified.displayName ||
          (isFbAdmin ? 'Administrateur Firebase' : verified.email.split('@')[0] || 'Utilisateur'),
        email: verified.email,
        firebaseUid: verified.uid,
        roleId: isFbAdmin ? 'role-admin' : accessInfo?.roleId || 'role-cashier',
        locationIds: isFbAdmin ? ['all'] : accessInfo?.locationIds || ['all'],
        permissions: accessInfo?.permissions,
        isActive: isFbAdmin ? true : accessInfo ? accessInfo.isActive : true,
      };
      serverUsersByEmail.set(verified.email, user);
      saveDirectoryToDisk();
    } else {
      if (isFbAdmin) {
        user.roleId = 'role-admin';
        user.firebaseUid = verified.uid || user.firebaseUid;
        user.isActive = true;
      } else {
        if (verified.uid && !user.firebaseUid) {
          user.firebaseUid = verified.uid;
        }
        if (accessInfo) {
          user.businessId = accessInfo.businessId || user.businessId;
          user.roleId = accessInfo.roleId || user.roleId;
          user.locationIds = accessInfo.locationIds;
          user.permissions =
            accessInfo.permissions.length > 0 ? accessInfo.permissions : user.permissions;
          user.isActive = accessInfo.isActive;
        }
      }
      serverUsersByEmail.set(verified.email, user);
      saveDirectoryToDisk();
    }

    if (user.isActive === false) {
      res.status(403).json({
        code: 'ACCOUNT_DISABLED',
        message: GENERIC_AUTH_ERROR,
      });
      return;
    }

    clearRateLimit([ipKey]);
    const { token, session } = issueRegeneratedSession(req, res, user);

    res.status(201).json({
      authenticated: true,
      token,
      userId: session.userId,
      firebaseUid: session.firebaseUid,
      email: session.email,
      name: session.name,
      roleId: session.roleId,
      businessId: session.businessId,
      locationIds: session.locationIds,
      permissions: session.permissions,
      lastActivity: session.lastActivity,
      expiresAt: session.lastActivity + IDLE_TIMEOUT_MS,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
      warningLeadMs: WARNING_LEAD_MS,
    });
  });

  // Validate current session & update last_activity
  app.get('/api/auth/session', requireActiveSession, (req: AuthenticatedRequest, res: Response) => {
    const session = req.authSession!;
    res.json({
      authenticated: true,
      token: req.authToken,
      userId: session.userId,
      firebaseUid: session.firebaseUid,
      email: session.email,
      name: session.name,
      roleId: session.roleId,
      businessId: session.businessId,
      locationIds: session.locationIds,
      permissions: resolvePermissionsForRole(session.roleId, session.permissions),
      lastActivity: session.lastActivity,
      expiresAt: session.lastActivity + IDLE_TIMEOUT_MS,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
      warningLeadMs: WARNING_LEAD_MS,
    });
  });

  // Keepalive / activity renewal endpoint ("Rester connecté" & throttled activity sync)
  app.post('/api/auth/ping', requireActiveSession, (req: AuthenticatedRequest, res: Response) => {
    const session = req.authSession!;
    res.json({
      ok: true,
      authenticated: true,
      lastActivity: session.lastActivity,
      expiresAt: session.lastActivity + IDLE_TIMEOUT_MS,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
      warningLeadMs: WARNING_LEAD_MS,
    });
  });

  // Server-enforced RBAC: only administrators with 'manage_users' can switch active user context
  app.post(
    '/api/auth/switch-user',
    requireActiveSession,
    requirePermission('manage_users'),
    async (req: AuthenticatedRequest, res: Response) => {
      const callerSession = req.authSession!;
      const callerIsRoot =
        isFirebaseAdminIdentity(callerSession.firebaseUid, callerSession.email) ||
        callerSession.userId === 'usr-firebase-admin';

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';

      if (!USER_ID_PATTERN.test(targetUserId)) {
        res.status(400).json({
          code: 'INVALID_INPUT',
          message: 'Identifiant utilisateur cible invalide.',
        });
        return;
      }

      await syncDirectoryFromFirestore(false);
      const targetUser = Array.from(serverUsersByEmail.values()).find((u) => u.id === targetUserId);
      if (!targetUser || targetUser.isActive === false) {
        res.status(404).json({
          code: 'USER_NOT_FOUND',
          message: 'Utilisateur cible introuvable ou inactif.',
        });
        return;
      }

      if (!callerIsRoot && targetUser.businessId !== callerSession.businessId) {
        res.status(403).json({
          code: 'FORBIDDEN',
          message: 'Accès refusé : utilisateur hors de votre entreprise.',
        });
        return;
      }

      const { token, session } = issueRegeneratedSession(req, res, targetUser);
      res.json({
        authenticated: true,
        token,
        userId: session.userId,
        firebaseUid: session.firebaseUid,
        email: session.email,
        name: session.name,
        roleId: session.roleId,
        businessId: session.businessId,
        locationIds: session.locationIds,
        permissions: session.permissions,
        lastActivity: session.lastActivity,
        expiresAt: session.lastActivity + IDLE_TIMEOUT_MS,
        idleTimeoutMs: IDLE_TIMEOUT_MS,
        warningLeadMs: WARNING_LEAD_MS,
      });
    }
  );

  // Server-enforced RBAC: synchronize tenant roles and user directory so custom roles & role changes persist immediately
  app.post(
    '/api/admin/sync-directory',
    requireActiveSession,
    requirePermission('manage_users'),
    (req: AuthenticatedRequest, res: Response) => {
      try {
        const callerSession = req.authSession!;
        const callerIsRoot =
          isFirebaseAdminIdentity(callerSession.firebaseUid, callerSession.email) ||
          callerSession.userId === 'usr-firebase-admin';
        const callerPermissions = new Set(
          resolvePermissionsForRole(callerSession.roleId, callerSession.permissions)
        );
        const canManageRoles = callerIsRoot || callerPermissions.has('manage_roles');

        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const targetBusinessId =
          typeof body.businessId === 'string' && body.businessId.trim()
            ? body.businessId.trim()
            : callerSession.businessId || 'biz-1';

        if (!callerIsRoot && targetBusinessId !== callerSession.businessId) {
          res.status(403).json({
            code: 'FORBIDDEN',
            message: 'Accès refusé : entreprise non autorisée.',
          });
          return;
        }

        if (canManageRoles && Array.isArray(body.roles)) {
          for (const rawRole of body.roles) {
            if (!rawRole || typeof rawRole.id !== 'string' || !Array.isArray(rawRole.permissions)) {
              continue;
            }
            const existing = serverRolesById.get(rawRole.id);
            if (existing?.isPredefined) continue;
            if (!callerIsRoot && rawRole.businessId && rawRole.businessId !== targetBusinessId) {
              continue;
            }
            const rawPerms = rawRole.permissions.filter(
              (p: unknown): p is string => typeof p === 'string'
            );
            const sanitizedPerms = callerIsRoot
              ? rawPerms
              : rawPerms.filter((p) => callerPermissions.has(p));

            serverRolesById.set(rawRole.id, {
              id: rawRole.id,
              businessId:
                typeof rawRole.businessId === 'string' ? rawRole.businessId : targetBusinessId,
              name: String(rawRole.name || rawRole.id),
              isPredefined: Boolean(rawRole.isPredefined),
              permissions: sanitizedPerms,
            });
          }
        }

        const syncedUserIds = new Set<string>();
        if (Array.isArray(body.users)) {
          for (const rawUser of body.users) {
            if (!rawUser || typeof rawUser.id !== 'string' || typeof rawUser.email !== 'string') {
              continue;
            }
            const emailKey = rawUser.email.trim().toLowerCase();
            if (!EMAIL_PATTERN.test(emailKey) || !USER_ID_PATTERN.test(rawUser.id)) continue;

            const userBizId =
              typeof rawUser.businessId === 'string' && rawUser.businessId.trim()
                ? rawUser.businessId.trim()
                : targetBusinessId;
            if (!callerIsRoot && userBizId !== targetBusinessId) continue;

            const existingById = Array.from(serverUsersByEmail.entries()).find(
              ([, u]) => u.id === rawUser.id
            );
            const existing = serverUsersByEmail.get(emailKey) || existingById?.[1];

            const isTargetRootAdmin =
              isFirebaseAdminIdentity(rawUser.firebaseUid || existing?.firebaseUid, emailKey) ||
              rawUser.id === 'usr-firebase-admin';

            if (!callerIsRoot && isTargetRootAdmin) {
              syncedUserIds.add(rawUser.id);
              continue;
            }

            if (existingById && existingById[0] !== emailKey) {
              serverUsersByEmail.delete(existingById[0]);
            }

            const roleId = isTargetRootAdmin
              ? 'role-admin'
              : typeof rawUser.roleId === 'string' && rawUser.roleId.trim()
              ? rawUser.roleId.trim()
              : existing?.roleId || 'role-cashier';

            if (!callerIsRoot && roleId === 'role-admin' && !callerPermissions.has('manage_roles')) {
              continue;
            }

            const rolePerms = resolvePermissionsForRole(roleId, existing?.permissions);
            const firebaseUid =
              typeof rawUser.firebaseUid === 'string' && rawUser.firebaseUid.trim()
                ? rawUser.firebaseUid.trim()
                : existing?.firebaseUid;

            serverUsersByEmail.set(emailKey, {
              id: rawUser.id,
              businessId: callerIsRoot ? userBizId : targetBusinessId,
              name: typeof rawUser.name === 'string' && rawUser.name.trim()
                ? rawUser.name.trim()
                : existing?.name || emailKey,
              email: emailKey,
              firebaseUid,
              roleId,
              locationIds: Array.isArray(rawUser.locationIds)
                ? rawUser.locationIds.filter((l: unknown): l is string => typeof l === 'string')
                : existing?.locationIds || [],
              permissions: rolePerms,
              isActive: isTargetRootAdmin ? true : rawUser.isActive !== false,
              passwordHash: existing?.passwordHash,
              passwordUpdatedAt: existing?.passwordUpdatedAt,
            });
            syncedUserIds.add(rawUser.id);
          }
        }

        if (body.pruneBusinessUsers === true) {
          for (const [emailKey, u] of Array.from(serverUsersByEmail.entries())) {
            const isTargetRootAdmin =
              isFirebaseAdminIdentity(u.firebaseUid, emailKey) || u.id === 'usr-firebase-admin';
            if (isTargetRootAdmin) continue;
            if (u.businessId === targetBusinessId && !syncedUserIds.has(u.id)) {
              serverUsersByEmail.delete(emailKey);
            }
          }
        }

        saveDirectoryToDisk();
        res.json({ ok: true });
      } catch {
        res.status(500).json({
          code: 'SERVER_ERROR',
          message: 'Impossible de synchroniser l’annuaire sur le serveur.',
        });
      }
    }
  );

  // Server-enforced RBAC: create/update user credential & scrypt hash (requires 'manage_users')
  app.post(
    '/api/admin/users/password',
    requireActiveSession,
    requirePermission('manage_users'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const callerSession = req.authSession!;
        const callerIsRoot =
          isFirebaseAdminIdentity(callerSession.firebaseUid, callerSession.email) ||
          callerSession.userId === 'usr-firebase-admin';
        const callerPermissions = new Set(
          resolvePermissionsForRole(callerSession.roleId, callerSession.permissions)
        );

        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const businessId = typeof body.businessId === 'string' && body.businessId.trim() ? body.businessId.trim() : 'biz-1';
        const requestedRoleId = typeof body.roleId === 'string' && body.roleId.trim() ? body.roleId.trim() : 'role-cashier';
        const requestedIsActive = typeof body.isActive === 'boolean' ? body.isActive : true;
        const password = typeof body.password === 'string' ? body.password : '';

        if (!USER_ID_PATTERN.test(userId) || !EMAIL_PATTERN.test(email) || email.length > 254) {
          res.status(400).json({
            code: 'INVALID_INPUT',
            message: 'Identifiant ou adresse email invalide.',
          });
          return;
        }

        if (!callerIsRoot && businessId !== callerSession.businessId) {
          res.status(403).json({
            code: 'FORBIDDEN',
            message: 'Accès refusé : entreprise non autorisée.',
          });
          return;
        }

        if (password && (password.length < 8 || password.length > 256)) {
          res.status(400).json({
            code: 'INVALID_PASSWORD',
            message: 'Le mot de passe doit contenir entre 8 et 256 caractères.',
          });
          return;
        }

        const existingById = Array.from(serverUsersByEmail.entries()).find(([, u]) => u.id === userId);
        const existing = serverUsersByEmail.get(email) || existingById?.[1];

        const firebaseUid =
          typeof body.firebaseUid === 'string' && body.firebaseUid.trim()
            ? body.firebaseUid.trim()
            : existing?.firebaseUid;

        const isFbAdmin =
          isFirebaseAdminIdentity(firebaseUid, email) ||
          isFirebaseAdminIdentity(existing?.firebaseUid, existing?.email) ||
          userId === 'usr-firebase-admin';

        if (!callerIsRoot && isFbAdmin) {
          res.status(403).json({
            code: 'FORBIDDEN',
            message: 'Le compte Administrateur Firebase ne peut pas être modifié.',
          });
          return;
        }

        if (!callerIsRoot && requestedRoleId === 'role-admin' && !callerPermissions.has('manage_roles')) {
          res.status(403).json({
            code: 'FORBIDDEN',
            message: 'Attribution du rôle administrateur refusée.',
          });
          return;
        }

        if (existingById && existingById[0] !== email) {
          serverUsersByEmail.delete(existingById[0]);
        }

        const roleId = isFbAdmin ? 'role-admin' : requestedRoleId;
        const isActive = isFbAdmin ? true : requestedIsActive;

        const bodyPermissions = Array.isArray(body.permissions)
          ? body.permissions.filter((p: unknown): p is string => typeof p === 'string')
          : undefined;

        if (
          bodyPermissions &&
          !serverRolesById.get(roleId)?.isPredefined &&
          (callerIsRoot || callerPermissions.has('manage_roles'))
        ) {
          const existingRole = serverRolesById.get(roleId);
          const safePerms = callerIsRoot
            ? bodyPermissions
            : bodyPermissions.filter((p) => callerPermissions.has(p));
          serverRolesById.set(roleId, {
            id: roleId,
            businessId,
            name: existingRole?.name || roleId,
            isPredefined: false,
            permissions: safePerms,
          });
        }

        let nextHash = existing?.passwordHash;
        let passwordUpdatedAt = existing?.passwordUpdatedAt;

        if (password) {
          nextHash = await hashPasswordScrypt(password);
          passwordUpdatedAt = new Date().toISOString();
        }

        const resolvedPermissions = resolvePermissionsForRole(
          roleId,
          bodyPermissions || existing?.permissions
        );

        const updatedRecord: ServerUserRecord = {
          id: userId,
          businessId,
          name: name || existing?.name || email,
          email,
          firebaseUid,
          roleId,
          locationIds: Array.isArray(body.locationIds)
            ? body.locationIds.filter((l: unknown): l is string => typeof l === 'string')
            : existing?.locationIds || [],
          permissions: resolvedPermissions,
          isActive,
          passwordHash: nextHash,
          passwordUpdatedAt,
        };

        serverUsersByEmail.set(email, updatedRecord);
        saveDirectoryToDisk();
        await persistUserCredentialToFirestore(updatedRecord);

        res.json({
          ok: true,
          userId: updatedRecord.id,
          firebaseUid: updatedRecord.firebaseUid,
          hasPassword: Boolean(updatedRecord.passwordHash),
          passwordUpdatedAt: updatedRecord.passwordUpdatedAt,
        });
      } catch {
        res.status(500).json({
          code: 'SERVER_ERROR',
          message: 'Impossible d’enregistrer les informations utilisateur sur le serveur.',
        });
      }
    }
  );

  // Explicit logout: remove server session & clear session cookie
  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractRequestToken(req);
    if (token) {
      const sid = verifySignedToken(token);
      if (sid) {
        activeSessions.delete(sid);
        revokedSessions.set(sid, Date.now());
      }
    }
    clearSessionCookie(res);
    res.json({ ok: true, authenticated: false });
  });

  // Protect all other /api/* endpoints with active session & idle timeout enforcement
  app.use('/api', requireActiveSession, (_req: Request, res: Response) => {
    res.status(404).json({
      code: 'NOT_FOUND',
      message: 'Point de terminaison API introuvable.',
    });
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(
      `GEBACO server listening on http://${HOST}:${PORT} (idleTimeoutMs=${IDLE_TIMEOUT_MS})`
    );
  });
}

createApp().catch((err) => {
  console.error('Failed to start GEBACO server:', err);
  process.exit(1);
});
