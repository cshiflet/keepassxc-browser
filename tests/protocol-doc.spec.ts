import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';

/**
 * Verify the protocol documentation includes the multi-database extensions.
 * These are smoke checks to catch accidental removal of the new protocol fields.
 */

const protocolPath = path.resolve(__dirname, '..', 'keepassxc-protocol.md');

let protocolContent: string;

test.beforeAll(() => {
    protocolContent = fs.readFileSync(protocolPath, 'utf-8');
});

test('protocol doc contains multi-database extensions section', async () => {
    expect(protocolContent).toContain('Multi-database extensions');
});

test('protocol doc documents optional hash field on write requests', async () => {
    expect(protocolContent).toContain('`hash`');
    expect(protocolContent).toContain('set-login');
    expect(protocolContent).toContain('create-new-group');
    expect(protocolContent).toContain('lock-database');
    expect(protocolContent).toContain('get-database-groups');
    expect(protocolContent).toContain('get-totp');
});

test('protocol doc documents extended get-databasehash response', async () => {
    expect(protocolContent).toContain('databases');
    expect(protocolContent).toContain('get-databasehash');
});

test('protocol doc documents hash on lock/unlock broadcasts', async () => {
    expect(protocolContent).toContain('database-locked');
    expect(protocolContent).toContain('database-unlocked');
});
