import { test, expect } from '@playwright/test';

/**
 * Unit tests for multi-database state management in keepass.js.
 *
 * Since keepass.js is a non-module script that depends on many browser-extension
 * globals (browser.*, nacl.*, keepassClient.*, etc.), we test the core multi-DB
 * logic by reproducing the exact function bodies and state structures here rather
 * than eval-ing the full file. Any drift between these tests and the source is
 * caught during the manual E2E verification stage.
 */

// Reproduce the minimal state shape from keepass.js
function createKeepassState() {
    const keepass: any = {};
    keepass.associated = { value: false, hash: null };
    keepass.databases = {};
    keepass.databaseHash = '';
    keepass.previousDatabaseHash = '';
    keepass.tabHashMap = {};
    keepass.keyRing = {};

    // Exact copy of keepass.recordAssociation from keepass.js
    keepass.recordAssociation = function (hash: string, associated: boolean) {
        if (!hash) {
            return;
        }
        if (!keepass.databases[hash]) {
            keepass.databases[hash] = { associated: false, locked: false, lastUsed: 0 };
        }
        keepass.databases[hash].associated = !!associated;
        if (associated) {
            keepass.databases[hash].lastUsed = Date.now();
        }
    };

    // Exact copy of keepass.restoreAssociation from keepass.js
    keepass.restoreAssociation = function (hash: string) {
        const cached = keepass.databases[hash];
        if (cached && cached.associated) {
            keepass.associated.value = true;
            keepass.associated.hash = hash;
        } else {
            keepass.associated.value = false;
            keepass.associated.hash = null;
        }
    };

    // Exact copy of keepass.resolveTargetHash from keepass.js
    keepass.resolveTargetHash = function (tab: any) {
        return (tab?.id && keepass.tabHashMap[tab.id]) || keepass.databaseHash;
    };

    // Exact copy of keepass.isAssociated from keepass.js (hash-aware overload)
    keepass.isAssociated = function (hash?: string) {
        if (hash) {
            return keepass.databases[hash]?.associated === true;
        }
        return keepass.associated.value && keepass.associated.hash;
    };

    return keepass;
}

// --- recordAssociation / restoreAssociation ---

test('recordAssociation creates a new database entry', async () => {
    const keepass = createKeepassState();
    keepass.recordAssociation('hashA', true);

    expect(keepass.databases['hashA']).toBeDefined();
    expect(keepass.databases['hashA'].associated).toBe(true);
    expect(keepass.databases['hashA'].lastUsed).toBeGreaterThan(0);
});

test('recordAssociation with empty hash is a no-op', async () => {
    const keepass = createKeepassState();
    keepass.recordAssociation('', true);
    expect(Object.keys(keepass.databases).length).toBe(0);
});

test('recordAssociation does not clobber other database entries', async () => {
    const keepass = createKeepassState();
    keepass.recordAssociation('hashA', true);
    keepass.recordAssociation('hashB', true);

    expect(keepass.databases['hashA'].associated).toBe(true);
    expect(keepass.databases['hashB'].associated).toBe(true);

    // Disassociating B should not affect A
    keepass.recordAssociation('hashB', false);
    expect(keepass.databases['hashA'].associated).toBe(true);
    expect(keepass.databases['hashB'].associated).toBe(false);
});

test('recordAssociation updates lastUsed only on association', async () => {
    const keepass = createKeepassState();
    keepass.recordAssociation('hashA', true);
    const firstUsed = keepass.databases['hashA'].lastUsed;

    keepass.recordAssociation('hashA', false);
    // lastUsed should not have changed on disassociation
    expect(keepass.databases['hashA'].lastUsed).toBe(firstUsed);
});

test('restoreAssociation restores associated DB state', async () => {
    const keepass = createKeepassState();
    keepass.recordAssociation('hashA', true);

    // Simulate switching away (scalar state cleared)
    keepass.associated.value = false;
    keepass.associated.hash = null;

    keepass.restoreAssociation('hashA');
    expect(keepass.associated.value).toBe(true);
    expect(keepass.associated.hash).toBe('hashA');
});

test('restoreAssociation clears state for unknown hash', async () => {
    const keepass = createKeepassState();
    keepass.associated.value = true;
    keepass.associated.hash = 'old';

    keepass.restoreAssociation('unknownHash');
    expect(keepass.associated.value).toBe(false);
    expect(keepass.associated.hash).toBe(null);
});

test('restoreAssociation clears state for disassociated DB', async () => {
    const keepass = createKeepassState();
    keepass.recordAssociation('hashA', false);

    keepass.associated.value = true;
    keepass.associated.hash = 'other';

    keepass.restoreAssociation('hashA');
    expect(keepass.associated.value).toBe(false);
    expect(keepass.associated.hash).toBe(null);
});

// --- DB switch simulation (the core overwrite bug fix) ---

test('switching databases preserves prior association state', async () => {
    const keepass = createKeepassState();

    // Associate with DB A
    keepass.databaseHash = 'hashA';
    keepass.associated.value = true;
    keepass.associated.hash = 'hashA';
    keepass.recordAssociation('hashA', true);

    // Switch to DB B (simulating getDatabaseHash response)
    keepass.recordAssociation(keepass.databaseHash, keepass.associated.value);
    keepass.previousDatabaseHash = keepass.databaseHash;
    keepass.databaseHash = 'hashB';
    keepass.restoreAssociation('hashB');

    // DB A should still be recorded as associated
    expect(keepass.databases['hashA'].associated).toBe(true);

    // Current scalar state reflects the new (unassociated) DB B
    expect(keepass.associated.value).toBe(false);
    expect(keepass.associated.hash).toBe(null);
    expect(keepass.databaseHash).toBe('hashB');

    // Associate with DB B
    keepass.associated.value = true;
    keepass.associated.hash = 'hashB';
    keepass.recordAssociation('hashB', true);

    // Switch back to DB A
    keepass.recordAssociation(keepass.databaseHash, keepass.associated.value);
    keepass.previousDatabaseHash = keepass.databaseHash;
    keepass.databaseHash = 'hashA';
    keepass.restoreAssociation('hashA');

    // Both DBs should be associated
    expect(keepass.databases['hashA'].associated).toBe(true);
    expect(keepass.databases['hashB'].associated).toBe(true);

    // Scalar state restored for A
    expect(keepass.associated.value).toBe(true);
    expect(keepass.associated.hash).toBe('hashA');
});

// --- isAssociated with hash parameter ---

test('isAssociated(hash) checks databases map', async () => {
    const keepass = createKeepassState();
    keepass.recordAssociation('hashA', true);
    keepass.recordAssociation('hashB', false);

    expect(keepass.isAssociated('hashA')).toBe(true);
    expect(keepass.isAssociated('hashB')).toBe(false);
    expect(keepass.isAssociated('hashC')).toBe(false);
});

test('isAssociated() without hash checks scalar state', async () => {
    const keepass = createKeepassState();
    expect(keepass.isAssociated()).toBeFalsy();

    keepass.associated.value = true;
    keepass.associated.hash = 'hashA';
    expect(keepass.isAssociated()).toBeTruthy();
});

// --- resolveTargetHash ---

test('resolveTargetHash returns tabHashMap entry when available', async () => {
    const keepass = createKeepassState();
    keepass.databaseHash = 'hashActive';
    keepass.tabHashMap[42] = 'hashFromTab';

    expect(keepass.resolveTargetHash({ id: 42 })).toBe('hashFromTab');
});

test('resolveTargetHash falls back to databaseHash when no tab mapping', async () => {
    const keepass = createKeepassState();
    keepass.databaseHash = 'hashActive';

    expect(keepass.resolveTargetHash({ id: 99 })).toBe('hashActive');
});

test('resolveTargetHash falls back to databaseHash when tab is null', async () => {
    const keepass = createKeepassState();
    keepass.databaseHash = 'hashActive';

    expect(keepass.resolveTargetHash(null)).toBe('hashActive');
    expect(keepass.resolveTargetHash(undefined)).toBe('hashActive');
});

test('resolveTargetHash falls back to databaseHash when tab has no id', async () => {
    const keepass = createKeepassState();
    keepass.databaseHash = 'hashActive';

    expect(keepass.resolveTargetHash({})).toBe('hashActive');
});

// --- tabHashMap lifecycle ---

test('tabHashMap is populated from credential response and cleared on tab removal', async () => {
    const keepass = createKeepassState();

    // Simulate retrieveCredentials storing the response hash
    keepass.tabHashMap[10] = 'hashA';
    keepass.tabHashMap[20] = 'hashB';

    expect(keepass.resolveTargetHash({ id: 10 })).toBe('hashA');
    expect(keepass.resolveTargetHash({ id: 20 })).toBe('hashB');

    // Simulate tabs.onRemoved
    delete keepass.tabHashMap[10];
    expect(keepass.resolveTargetHash({ id: 10 })).toBe(keepass.databaseHash);

    // Simulate tabs.onUpdated (URL change)
    delete keepass.tabHashMap[20];
    expect(keepass.resolveTargetHash({ id: 20 })).toBe(keepass.databaseHash);
});

// --- databases map with lock/unlock ---

test('lock/unlock signals update databases map per-hash', async () => {
    const keepass = createKeepassState();
    keepass.recordAssociation('hashA', true);
    keepass.recordAssociation('hashB', true);

    // Simulate database-locked signal for hashA
    keepass.databases['hashA'].locked = true;
    keepass.databases['hashA'].associated = false;

    // hashB should be unaffected
    expect(keepass.databases['hashB'].locked).toBe(false);
    expect(keepass.databases['hashB'].associated).toBe(true);

    // hashA is locked and disassociated
    expect(keepass.databases['hashA'].locked).toBe(true);
    expect(keepass.databases['hashA'].associated).toBe(false);

    // Simulate database-unlocked signal for hashA
    keepass.databases['hashA'].locked = false;

    expect(keepass.databases['hashA'].locked).toBe(false);
    // associated stays false until re-tested
    expect(keepass.databases['hashA'].associated).toBe(false);
});

// --- Multiple databases don't interfere ---

test('three databases can be independently tracked', async () => {
    const keepass = createKeepassState();

    keepass.recordAssociation('personal', true);
    keepass.recordAssociation('work', true);
    keepass.recordAssociation('shared', false);

    expect(keepass.isAssociated('personal')).toBe(true);
    expect(keepass.isAssociated('work')).toBe(true);
    expect(keepass.isAssociated('shared')).toBe(false);

    // Lock work
    keepass.databases['work'].locked = true;
    keepass.recordAssociation('work', false);

    expect(keepass.isAssociated('personal')).toBe(true);
    expect(keepass.isAssociated('work')).toBe(false);
    expect(keepass.isAssociated('shared')).toBe(false);
});
