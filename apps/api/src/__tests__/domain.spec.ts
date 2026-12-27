import { allowedOrderTransitions, canTransitionOrder, CANCELLATION_TARGETS, inventoryEffectOnTransition, isTerminalOrderStatus, mapBasalamParcelStatus, ORDER_STATUSES, ORDER_TRANSITIONS, resolveSyncedOrderStatus } from '@rasana/shared';
import { PERMISSIONS, PERMISSION_DEFINITIONS, ROLE_NAMES, ROLE_PERMISSIONS, ROLE_RANK } from '@rasana/shared';
import { decryptSecret, encryptSecret, parseEncryptionKey, randomToken, safeEqual, sha256Hex } from '@rasana/shared';
import { clampInt, normalizePhone, normalizeSku, parseAmount, sanitizePlainText, slugify } from '@rasana/shared';
import { parseRange } from '../modules/analytics/analytics.service';
import { defaultSettings } from '../modules/organizations/organizations.service';
import { scrubMetadata } from '../common/audit/audit.service';
import { detectImage } from '../modules/uploads/uploads.service';

describe('Order state machine', () => {
  it('allows exactly the documented transitions', () => {
    expect(ORDER_TRANSITIONS.PENDING).toEqual(['CONFIRMED', 'CANCELLED']);
    expect(canTransitionOrder('PENDING', 'CONFIRMED')).toBe(true);
    expect(canTransitionOrder('PENDING', 'SHIPPED')).toBe(false);
    expect(canTransitionOrder('CONFIRMED', 'PROCESSING')).toBe(true);
    expect(canTransitionOrder('CONFIRMED', 'DELIVERED')).toBe(false);
    expect(canTransitionOrder('PROCESSING', 'SHIPPED')).toBe(true);
    expect(canTransitionOrder('SHIPPED', 'DELIVERED')).toBe(true);
    expect(canTransitionOrder('DELIVERED', 'SHIPPED')).toBe(false);
    expect(canTransitionOrder('DELIVERED', 'REFUNDED')).toBe(true);
    expect(canTransitionOrder('CANCELLED', 'CONFIRMED')).toBe(false);
    expect(canTransitionOrder('REFUNDED', 'DELIVERED')).toBe(false);
    expect(allowedOrderTransitions('DELIVERED')).toEqual(['REFUNDED']);
  });

  it('marks CANCELLED and REFUNDED as terminal and nothing else', () => {
    for (const s of ORDER_STATUSES) expect(isTerminalOrderStatus(s)).toBe(['CANCELLED', 'REFUNDED'].includes(s));
  });

  it('rejects every transition not listed in the table', () => {
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUSES) {
        const listed = ORDER_TRANSITIONS[from].includes(to);
        expect(canTransitionOrder(from, to)).toBe(listed);
        if (from === to) expect(listed).toBe(false);
      }
    }
  });

  it('derives inventory effects only from the documented edges', () => {
    expect(inventoryEffectOnTransition('PENDING', 'CONFIRMED')).toBe('decrement');
    expect(inventoryEffectOnTransition('CONFIRMED', 'CANCELLED')).toBe('restore');
    expect(inventoryEffectOnTransition('PROCESSING', 'CANCELLED')).toBe('restore');
    expect(inventoryEffectOnTransition('SHIPPED', 'CANCELLED')).toBe('restore');
    expect(inventoryEffectOnTransition('CONFIRMED', 'REFUNDED')).toBe('restore');
    expect(inventoryEffectOnTransition('DELIVERED', 'REFUNDED')).toBeNull();
    expect(inventoryEffectOnTransition('CONFIRMED', 'PROCESSING')).toBeNull();
    expect(CANCELLATION_TARGETS).toEqual(['CANCELLED', 'REFUNDED']);
  });

  it('maps Basalam parcel status ids to Rasana statuses and resolves sync conflicts safely', () => {
    expect(mapBasalamParcelStatus(3739)).toBe('PENDING');
    expect(mapBasalamParcelStatus('3237')).toBe('CONFIRMED');
    expect(mapBasalamParcelStatus(3238)).toBe('SHIPPED');
    expect(mapBasalamParcelStatus(5017)).toBe('SHIPPED');
    expect(mapBasalamParcelStatus(3195)).toBe('DELIVERED');
    expect(mapBasalamParcelStatus(3067)).toBe('CANCELLED');
    expect(mapBasalamParcelStatus(3233)).toBe('REFUNDED');
    expect(mapBasalamParcelStatus(4633)).toBeNull();
    expect(mapBasalamParcelStatus(undefined)).toBeNull();
    // Never regress or overwrite a local cancellation with a stale remote state.
    expect(resolveSyncedOrderStatus('SHIPPED', 'CONFIRMED')).toBe('SHIPPED');
    expect(resolveSyncedOrderStatus('CONFIRMED', 'DELIVERED')).toBe('DELIVERED');
    expect(resolveSyncedOrderStatus('CANCELLED', 'DELIVERED')).toBe('CANCELLED');
    expect(resolveSyncedOrderStatus('DELIVERED', 'CANCELLED')).toBe('CANCELLED');
    expect(resolveSyncedOrderStatus('PENDING', null)).toBe('PENDING');
  });
});

describe('RBAC matrix', () => {
  it('defines a permission for every key and keeps roles strictly hierarchical', () => {
    const defined = new Set(PERMISSION_DEFINITIONS.map((p) => p.key));
    expect(defined.size).toBe(Object.keys(PERMISSIONS).length);
    for (const key of Object.values(PERMISSIONS)) expect(defined.has(key)).toBe(true);
    const order = ['VIEWER', 'OPERATOR', 'MANAGER', 'ADMIN', 'OWNER'] as const;
    for (let i = 1; i < order.length; i++) {
      const lower = new Set(ROLE_PERMISSIONS[order[i - 1]]);
      for (const p of lower) expect(ROLE_PERMISSIONS[order[i]]).toContain(p);
      expect(ROLE_RANK[order[i]]).toBeGreaterThan(ROLE_RANK[order[i - 1]]);
    }
  });

  it('grants the right sensitive permissions only to the right roles', () => {
    expect(ROLE_PERMISSIONS.VIEWER).not.toContain(PERMISSIONS.PRODUCTS_CREATE);
    expect(ROLE_PERMISSIONS.OPERATOR).not.toContain(PERMISSIONS.PRODUCTS_DELETE);
    expect(ROLE_PERMISSIONS.OPERATOR).not.toContain(PERMISSIONS.ORDERS_CANCEL);
    expect(ROLE_PERMISSIONS.MANAGER).toContain(PERMISSIONS.PRODUCTS_DELETE);
    expect(ROLE_PERMISSIONS.MANAGER).not.toContain(PERMISSIONS.MEMBERS_UPDATE);
    expect(ROLE_PERMISSIONS.MANAGER).not.toContain(PERMISSIONS.ORG_DELETE);
    expect(ROLE_PERMISSIONS.ADMIN).toContain(PERMISSIONS.MEMBERS_REMOVE);
    expect(ROLE_PERMISSIONS.ADMIN).not.toContain(PERMISSIONS.ORG_DELETE);
    expect(ROLE_PERMISSIONS.OWNER).toContain(PERMISSIONS.ORG_DELETE);
    expect(ROLE_NAMES).toEqual(['OWNER', 'ADMIN', 'MANAGER', 'OPERATOR', 'VIEWER']);
    // No duplicate permissions per role.
    for (const role of ROLE_NAMES) expect(new Set(ROLE_PERMISSIONS[role]).size).toBe(ROLE_PERMISSIONS[role].length);
  });
});

describe('Credential encryption', () => {
  const key = parseEncryptionKey('11'.repeat(32));
  it('encrypts with AES-256-GCM and round-trips', () => {
    const payload = encryptSecret('super-secret-token', key);
    expect(payload.ciphertext).not.toContain('super-secret-token');
    expect(payload.iv).not.toBe(encryptSecret('super-secret-token', key).iv); // random IV per call
    expect(decryptSecret(payload, key)).toBe('super-secret-token');
  });
  it('detects tampering via the auth tag', () => {
    const payload = encryptSecret('secret', key);
    const tampered = { ...payload, ciphertext: Buffer.from('evil').toString('base64') };
    expect(() => decryptSecret(tampered, key)).toThrow();
    expect(() => decryptSecret(payload, parseEncryptionKey('22'.repeat(32)))).toThrow();
  });
  it('validates key format', () => {
    expect(parseEncryptionKey(Buffer.alloc(32, 1).toString('base64')).length).toBe(32);
    expect(() => parseEncryptionKey('short')).toThrow();
    expect(() => parseEncryptionKey('')).toThrow();
    expect(() => parseEncryptionKey(undefined)).toThrow();
  });
  it('produces opaque tokens and constant-time comparable hashes', () => {
    const a = randomToken(32);
    expect(a).not.toBe(randomToken(32));
    expect(sha256Hex('x')).toHaveLength(64);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('Input sanitisation helpers', () => {
  it('strips control characters and collapses whitespace', () => {
    expect(sanitizePlainText('  hello\u0000   world\n\n\nnext  ')).toBe('hello world next');
    expect(sanitizePlainText('a\n\n\n\nb\u0007', { multiline: true })).toBe('a\n\nb');
    expect(sanitizePlainText('x'.repeat(50), { maxLength: 10 })).toHaveLength(10);
  });
  it('normalises SKUs and slugs', () => {
    expect(normalizeSku(' tsh 001/blue ')).toBe('TSH-001BLUE');
    expect(slugify('My Store Name!')).toBe('my-store-name');
    expect(slugify('فروشگاه من')).toBe('فروشگاه-من');
  });
  it('normalises Iranian phone numbers from Persian digits and +98', () => {
    expect(normalizePhone('۰۹۱۲ ۳۴۵ ۶۷۸۹')).toBe('09123456789');
    expect(normalizePhone('+98 912 345 6789')).toBe('09123456789');
    expect(normalizePhone('00989123456789')).toBe('09123456789');
    expect(normalizePhone('9123456789')).toBe('09123456789');
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
  it('parses integer amounts strictly (no floats, no negatives, no exponents)', () => {
    expect(parseAmount('1000')).toBe(1000);
    expect(parseAmount(42)).toBe(42);
    expect(parseAmount('1.5')).toBeNull();
    expect(parseAmount('-1')).toBeNull();
    expect(parseAmount('1e5')).toBeNull();
    expect(parseAmount('0x10')).toBeNull();
    expect(clampInt('500', 10, 1, 100)).toBe(100);
    expect(clampInt('abc', 10, 1, 100)).toBe(10);
    expect(clampInt(0, 10, 1, 100)).toBe(1);
  });
});

describe('Analytics date range', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  it('defaults to the last 30 days with a matching previous period', () => {
    const r = parseRange(undefined, undefined, now);
    expect(r.days).toBe(30);
    expect(r.to.toISOString()).toBe(now.toISOString());
    expect(r.from.toISOString().slice(0, 10)).toBe('2026-05-17');
    expect(r.prevTo.getTime()).toBe(r.from.getTime() - 1);
    expect(r.prevFrom.getTime()).toBe(r.from.getTime() - (r.to.getTime() - r.from.getTime()) - 1);
  });
  it('rejects inverted, invalid and oversized ranges', () => {
    expect(() => parseRange('2026-06-10', '2026-06-01', now)).toThrow();
    expect(() => parseRange('not-a-date', undefined, now)).toThrow();
    expect(() => parseRange('2020-01-01', '2026-01-01', now)).toThrow();
  });
});

describe('Audit metadata scrubbing', () => {
  it('removes secrets at any depth and truncates long strings', () => {
    const out = scrubMetadata({ password: 'p', nested: { accessToken: 't', refresh_token: 'r', clientSecret: 's', ok: 'value', deep: { apiKey: 'k', list: [{ cookie: 'c', keep: 1 }] } }, long: 'x'.repeat(900) }) as Record<string, unknown>;
    const json = JSON.stringify(out);
    expect(json).not.toContain('"password"');
    expect(json).not.toContain('accessToken');
    expect(json).not.toContain('refresh_token');
    expect(json).not.toContain('clientSecret');
    expect(json).not.toContain('apiKey');
    expect(json).not.toContain('"cookie"');
    expect(json).toContain('value');
    expect((out.long as string).length).toBe(500);
  });
});

describe('Image type detection', () => {
  it('detects raster formats by magic bytes and rejects SVG/HTML', () => {
    expect(detectImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toEqual({ ext: 'jpg', mime: 'image/jpeg' });
    expect(detectImage(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]))).toEqual({ ext: 'png', mime: 'image/png' });
    expect(detectImage(Buffer.from('RIFFxxxxWEBPVP8 '))).toEqual({ ext: 'webp', mime: 'image/webp' });
    expect(detectImage(Buffer.from('GIF89a......'))).toEqual({ ext: 'gif', mime: 'image/gif' });
    expect(detectImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(detectImage(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(detectImage(Buffer.alloc(0))).toBeNull();
  });
  it('detectImage is also exposed as a pure function', () => {
    expect(detectImage(Buffer.from('GIF87a......'))?.mime).toBe('image/gif');
  });
});

describe('Default organization settings', () => {
  it('uses sane defaults', () => {
    expect(defaultSettings()).toEqual({ timezone: 'Asia/Tehran', locale: 'fa', currency: 'IRT', lowStockThreshold: 5, orderPrefix: 'RSN', notifyOnNewOrder: true, notifyOnLowStock: true, notifyOnSyncFailure: true });
  });
});
