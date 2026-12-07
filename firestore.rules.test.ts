/**
 * Security Rule Specification Test Suite (Dirty Dozen Verification)
 * Validates that every adversarial payload in security_spec.md is denied by firestore.rules.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unverified Email Profile Create',
    operation: 'create',
    path: '/users/alice',
    auth: { uid: 'alice', email_verified: false },
    payload: { uid: 'alice', email: 'alice@example.com', displayName: 'Alice', photoURL: '' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-User PII Read',
    operation: 'get',
    path: '/users/alice',
    auth: { uid: 'bob', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'User Collection List Enumeration',
    operation: 'list',
    path: '/users',
    auth: { uid: 'alice', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Identity Spoofing on Dataset Create',
    operation: 'create',
    path: '/users/alice/datasets/ds_1',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'bob', name: 'Spoofed', sourceFile: 'a.csv' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow Field Injection on Profile',
    operation: 'create',
    path: '/users/alice',
    auth: { uid: 'alice', email_verified: true },
    payload: { uid: 'alice', email: 'alice@example.com', displayName: 'Alice', photoURL: '', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'ID Poisoning via Oversized / Invalid Characters',
    operation: 'create',
    path: '/users/alice/datasets/bad$id!script',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', name: 'Bad ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned Chunk Write Without Parent Dataset',
    operation: 'create',
    path: '/users/alice/datasets/missing_parent/chunks/chunk_0',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', datasetId: 'missing_parent', chunkIndex: 0, rows: [] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Cross-Dataset Mismatch in Chunk Payload',
    operation: 'create',
    path: '/users/alice/datasets/ds_1/chunks/chunk_0',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', datasetId: 'ds_other', chunkIndex: 0, rows: [] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client-Forged Timestamp',
    operation: 'create',
    path: '/users/alice/datasets/ds_1',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', name: 'Backdated', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable ownerId / createdAt Update Tampering',
    operation: 'update',
    path: '/users/alice/datasets/ds_1',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'bob', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Oversized Chunk Array Exceeding 200 Rows',
    operation: 'create',
    path: '/users/alice/datasets/ds_1/chunks/chunk_0',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', datasetId: 'ds_1', chunkIndex: 0, rows: new Array(250).fill({ a: 1 }) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Reproducibility Audit Step Mutation Attempt',
    operation: 'update',
    path: '/users/alice/datasets/ds_1/steps/step_1',
    auth: { uid: 'alice', email_verified: true },
    payload: { action: 'Tampered Audit Entry' },
    expected: 'PERMISSION_DENIED',
  },
];
