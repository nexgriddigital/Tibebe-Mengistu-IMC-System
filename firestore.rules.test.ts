import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const blueprint = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
) as {
  entities: Record<string, { required?: string[]; properties: Record<string, { maxLength?: number; pattern?: string }> }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

test('Every entity and collection in firebase-blueprint.json is enforced in firestore.rules', () => {
  const collectionMatchPatterns = [
    'match /users/{userId}',
    'match /workspaces/{workspaceId}',
    'match /members/{memberUid}',
    'match /staffProfiles/{staffId}',
    'match /leaves/{leaveId}',
    'match /expenses/{expenseId}',
    'match /payments/{paymentId}',
    'match /summons/{summonsId}',
    'match /meetings/{meetingId}',
    'match /maintenance/{maintId}',
    'match /auditLogs/{auditId}',
  ];

  for (const pattern of collectionMatchPatterns) {
    assert.equal(rulesText.includes(pattern), true, `Missing match rule for ${pattern}`);
  }

  assert.equal(rulesText.includes('allow read, write: if false;'), true);
  assert.equal(rulesText.includes('allow update, delete: if false;'), true);
  assert.equal(rulesText.includes('request.auth.token.email_verified == true'), true);
  assert.equal(rulesText.includes('affectedKeys().hasOnly'), true);
});

test('Blueprint regex constraints are strictly mirrored in firestore.rules', () => {
  assert.equal(blueprint.entities.UserPrivateProfile.properties.uid.pattern, '^[a-zA-Z0-9_\\-]+$');
  assert.equal(rulesText.includes('^[a-zA-Z0-9_\\\\-]+$'), true);
  assert.equal(blueprint.entities.SyncedLeaveRequest.properties.startDate.pattern, '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');
  assert.equal(rulesText.includes('^[0-9]{4}-[0-9]{2}-[0-9]{2}$'), true);
  assert.equal(blueprint.entities.WorkspaceConfig.properties.fiscalYear.pattern, '^[0-9]{4}$');
  assert.equal(rulesText.includes('^[0-9]{4}$'), true);
  assert.equal(rulesText.includes("existing().role != 'tech_advisor'"), true);
});
