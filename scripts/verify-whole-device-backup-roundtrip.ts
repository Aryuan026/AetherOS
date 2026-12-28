import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';
import type {
  CharacterProfile,
  CompanionWakeupLog,
  CompanionWakeupRule,
  FullBackupData,
  Message,
  OSTheme,
  WorldGrowthCandidate,
  WorldbookGroupAssignment,
  WorldbookProjectionDeliveryReceipt,
} from '../types';
import { createHistoryScopeKey } from '../domain/historyImport/contract';
import {
  createWorldbookEntry,
  getActiveWorldbookRevision,
  reviseWorldbookEntry,
} from '../domain/worldbook/contract';
import { CHAT_PREFIX_REVISION, DB } from '../utils/db';
import {
  BACKUP_SOURCE_ASSET_ID, MOMENTS_PROFILE_ASSET_ID, PENDING_CHARACTER_MEDIA, backupSource, isTextBackup, stripBase64, textThemeSettings,
} from '../utils/systemBackup/textMedia';
import {
  assignMainDatabaseBackupStore,
  MAIN_DATABASE_BACKUP_STORES,
} from '../utils/systemBackup/mainDatabaseBackupContract';
import {
  createCreativeScheme,
  createDefaultCreativeSchemeSettings,
} from '../domain/creativeScheme/index.ts';

const readSource = (relativePath: string): string => (
  readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')
);

const dbSource = readSource('utils/db.ts');
const concreteStoreNames = Array.from(
  dbSource.matchAll(/^const STORE_[A-Z0-9_]+\s*=\s*'([^']+)'\s*;/gm),
  match => match[1],
);

assert.equal(
  new Set(concreteStoreNames).size,
  concreteStoreNames.length,
  'AetherOS_Data STORE_* declarations must remain unique',
);
assert.deepEqual(
  [...MAIN_DATABASE_BACKUP_STORES].sort(),
  [...concreteStoreNames].sort(),
  'every AetherOS_Data store needs an explicit whole-device backup registration',
);

const rule: CompanionWakeupRule = {
  id: 'backup-rule-sentinel',
  charId: 'backup-char',
  title: '傍晚来信',
  enabled: true,
  kind: 'window',
  mode: 'render',
  repeat: 'daily',
  windowStart: '18:00',
  windowEnd: '19:00',
  value: '问问今天过得怎么样',
  source: 'user',
  createdAt: 1_720_000_000_000,
  updatedAt: 1_720_000_000_000,
};
const log: CompanionWakeupLog = {
  id: 'backup-log-sentinel',
  ruleId: rule.id,
  charId: rule.charId,
  triggeredAt: 1_720_000_060_000,
  status: 'sent',
  mode: rule.mode,
  kind: rule.kind,
  message: '今天过得怎么样？',
};
const worldGrowthCandidate: WorldGrowthCandidate = {
  schemaVersion: 1,
  id: 'backup-world-growth-candidate',
  source: { kind: 'manual', refId: 'manual:backup-fixture' },
  draft: {
    title: '海边观察站',
    content: '等待玩家审核的世界书补充。',
    category: '地点',
    bindings: [{ id: 'binding-global', kind: 'global' }],
    knowledgePolicy: { kind: 'public' },
    sourceRefs: [{ kind: 'player', refId: 'manual:backup-fixture' }],
  },
  status: 'pending',
  truthEffect: 'none',
  createdAt: 1_720_000_000_000,
  updatedAt: 1_720_000_000_000,
};
const receiptScope = {
  progressBundleId: 'backup-bundle',
  personaMaskId: 'backup-mask',
  charId: 'backup-char',
};
const worldbookProjectionReceipt: WorldbookProjectionDeliveryReceipt = {
  schemaVersion: 1,
  id: 'backup-worldbook-delivery',
  selectionId: 'backup-worldbook-selection',
  requestId: 'backup-worldbook-request',
  scope: receiptScope,
  scopeKey: createHistoryScopeKey(receiptScope),
  consumer: { kind: 'chat', id: 'chat:backup', revision: '1' },
  knowledgeSubjects: [{ kind: 'user', id: 'user' }],
  delivered: [],
  budgetChars: 120,
  usedChars: 0,
  status: 'delivered',
  truthEffect: 'none',
  deliveredAt: 1_720_000_000_000,
};
const backupWorldbookGroup: WorldbookGroupAssignment = {
  id: 'worldbook-group:backup-char:places',
  name: '地点',
  owner: { kind: 'character', charId: 'backup-char' },
};
const backupWorldbookV1 = createWorldbookEntry({
  book: {
    id: 'backup-live-worldbook',
    title: '潮汐观察站',
    content: '第一版：观察站记录潮位。',
    category: '地点',
    group: backupWorldbookGroup,
    createdAt: 1_720_000_000_000,
    updatedAt: 1_720_000_000_000,
  },
  bindings: [{ id: 'backup-worldbook-global', kind: 'global' }],
  knowledgePolicy: { kind: 'public' },
  sourceRef: { kind: 'player', refId: 'backup-worldbook:create' },
});
const backupWorldbookV2 = reviseWorldbookEntry({
  current: backupWorldbookV1,
  patch: { content: '第二版：观察站新增了潮汐钟。' },
  sourceRef: { kind: 'player', refId: 'backup-worldbook:update' },
  updatedAt: 1_720_000_060_000,
});
const backupCharacter: CharacterProfile = {
  id: 'backup-char',
  name: '备份角色',
  avatar: '',
  description: '',
  systemPrompt: '',
  memories: [],
  earlierQuoteRecallEnabled: true,
  earlierQuoteRecallWeeks: 3,
  mountedWorldbooks: [{
    id: backupWorldbookV1.id,
    title: '旧便携标题',
    content: '旧便携正文',
    category: '旧分组',
  }],
  mountedWorldbookGroupIds: [backupWorldbookGroup.id],
} as CharacterProfile;

const envelope: Partial<FullBackupData> = {};
const backupCreativeScheme = createCreativeScheme({
  id: 'creative-scheme:backup',
  name: '备份创作方案',
  source: 'player',
  modules: [{
    id: 'creative-module:backup',
    title: '备份笔触',
    content: '保留具体的空间连续性。',
    category: '文体表达',
    enabled: true,
    order: 1,
    surfaces: ['plain_novel'],
  }],
  now: 1_720_000_000_000,
});
const backupCreativeSchemeSettings = {
  ...createDefaultCreativeSchemeSettings(1_720_000_000_000),
  defaultSchemeId: backupCreativeScheme.id,
};
assignMainDatabaseBackupStore(envelope, 'companion_wakeups', [rule], 'full');
assignMainDatabaseBackupStore(envelope, 'companion_wakeup_logs', [log], 'full');
assignMainDatabaseBackupStore(
  envelope,
  'worldbook_growth_candidates',
  [worldGrowthCandidate],
  'full',
);
assignMainDatabaseBackupStore(envelope, 'worldbook_groups', [backupWorldbookGroup], 'full');
assignMainDatabaseBackupStore(
  envelope,
  'creative_schemes',
  [backupCreativeScheme, backupCreativeSchemeSettings],
  'full',
);
assignMainDatabaseBackupStore(
  envelope,
  'worldbook_projection_receipts',
  [worldbookProjectionReceipt],
  'full',
);
assert.deepEqual(envelope.companionWakeupRules, [rule]);
assert.deepEqual(envelope.companionWakeupLogs, [log]);
assert.deepEqual(envelope.worldbookGrowthCandidates, [worldGrowthCandidate]);
assert.deepEqual(envelope.worldbookProjectionDeliveryReceipts, [worldbookProjectionReceipt]);
assert.deepEqual(envelope.worldbookGroups, [backupWorldbookGroup]);
assert.deepEqual(envelope.creativeSchemeRecords, [backupCreativeScheme, backupCreativeSchemeSettings]);

await DB.deleteDB();
await DB.saveCharacter(backupCharacter);
await DB.saveWorldbookGroup(backupWorldbookGroup);
await DB.saveWorldbookRevision(backupWorldbookV1, null);
await DB.saveWorldbookRevision(
  backupWorldbookV2,
  getActiveWorldbookRevision(backupWorldbookV1).id,
);
await DB.saveCompanionWakeupRule(rule);
await DB.saveCompanionWakeupLog(log);
await DB.saveWorldGrowthCandidate(worldGrowthCandidate);
await DB.saveWorldbookProjectionDeliveryReceipt(worldbookProjectionReceipt);
await DB.saveCreativeSchemeRecord(backupCreativeScheme);
await DB.saveCreativeSchemeRecord(backupCreativeSchemeSettings);

const exported = await DB.exportFullData();
assert.equal(exported.companionWakeupRules?.length, 1);
assert.equal(exported.companionWakeupRules?.[0]?.id, rule.id);
assert.deepEqual(exported.companionWakeupLogs, [log]);
assert.deepEqual(exported.worldbookGrowthCandidates, [worldGrowthCandidate]);
assert.deepEqual(exported.worldbookProjectionDeliveryReceipts, [worldbookProjectionReceipt]);
assert.deepEqual(exported.worldbookGroups, [backupWorldbookGroup]);
assert.deepEqual(
  exported.creativeSchemeRecords?.slice().sort((left, right) => left.id.localeCompare(right.id)),
  [backupCreativeScheme, backupCreativeSchemeSettings].sort((left, right) => left.id.localeCompare(right.id)),
);
const exportedWorldbook = exported.worldbooks?.find(book => book.id === backupWorldbookV2.id);
assert.equal(exportedWorldbook?.revisionSnapshots?.length, 2);
assert.equal(exportedWorldbook?.activeRevisionId, backupWorldbookV2.activeRevisionId);
const exportedCharacter = exported.characters?.find(character => character.id === backupCharacter.id);
assert.equal(exportedCharacter?.earlierQuoteRecallEnabled, true);
assert.equal(exportedCharacter?.earlierQuoteRecallWeeks, 3);
assert.deepEqual(exportedCharacter?.mountedWorldbooks, [{
  id: backupWorldbookV2.id,
  title: backupWorldbookV2.title,
  content: backupWorldbookV2.content,
  category: backupWorldbookV2.category,
  publicationStatus: 'published',
}]);

const originalBackupGetAll = IDBObjectStore.prototype.getAll;
for (const failingStore of [
  'worldbook_groups',
  'worldbooks',
  'worldbook_growth_candidates',
  'worldbook_projection_receipts',
  'creative_schemes',
]) {
  (IDBObjectStore.prototype as any).getAll = function failingBackupRead(this: IDBObjectStore) {
    if (this.name === failingStore) {
      throw new DOMException(`fixture blocks ${failingStore}`, 'InvalidStateError');
    }
    return originalBackupGetAll.call(this);
  };
  try {
    await assert.rejects(
      () => DB.exportFullData(),
      /fixture blocks/,
      `${failingStore} read failure must reject the whole backup`,
    );
  } finally {
    IDBObjectStore.prototype.getAll = originalBackupGetAll;
  }
}

await DB.importFullData({
  timestamp: 1_720_000_120_000,
  version: 5,
  characters: [],
  worldbookGroups: [],
  worldbooks: [],
  companionWakeupRules: [],
  companionWakeupLogs: [],
  worldbookGrowthCandidates: [],
  worldbookProjectionDeliveryReceipts: [],
  creativeSchemeRecords: [],
});
assert.deepEqual(await DB.getAllCompanionWakeupRules(), []);
assert.deepEqual(await DB.getCompanionWakeupLogsByCharId(rule.charId), []);
assert.deepEqual(await DB.getAllWorldGrowthCandidates(), []);
assert.deepEqual(await DB.getWorldbookProjectionDeliveryReceipts(worldbookProjectionReceipt.scopeKey), []);
assert.deepEqual(await DB.getAllWorldbooks(), []);
assert.deepEqual(await DB.getAllWorldbookGroups(), []);
assert.deepEqual(await DB.getAllCreativeSchemeRecords(), []);
assert.deepEqual(await DB.getAllCharacters(), []);

await DB.importFullData({
  timestamp: 1_720_000_180_000,
  version: 5,
  characters: exported.characters,
  worldbookGroups: exported.worldbookGroups,
  worldbooks: exported.worldbooks,
  companionWakeupRules: exported.companionWakeupRules,
  companionWakeupLogs: exported.companionWakeupLogs,
  worldbookGrowthCandidates: exported.worldbookGrowthCandidates,
  worldbookProjectionDeliveryReceipts: exported.worldbookProjectionDeliveryReceipts,
  creativeSchemeRecords: exported.creativeSchemeRecords,
});
const restoredRules = await DB.getAllCompanionWakeupRules();
const restoredLogs = await DB.getCompanionWakeupLogsByCharId(rule.charId);
assert.equal(restoredRules.length, 1);
assert.equal(restoredRules[0]?.id, rule.id);
assert.equal(restoredRules[0]?.value, rule.value);
assert.deepEqual(restoredLogs, [log]);
assert.deepEqual(await DB.getAllWorldGrowthCandidates(), [worldGrowthCandidate]);
assert.deepEqual(await DB.getAllWorldbookGroups(), [backupWorldbookGroup]);
assert.deepEqual(
  (await DB.getAllCreativeSchemeRecords()).sort((left, right) => left.id.localeCompare(right.id)),
  [backupCreativeScheme, backupCreativeSchemeSettings].sort((left, right) => left.id.localeCompare(right.id)),
);
assert.deepEqual(
  await DB.getWorldbookProjectionDeliveryReceipts(worldbookProjectionReceipt.scopeKey),
  [worldbookProjectionReceipt],
);
const restoredWorldbook = (await DB.getAllWorldbooks())
  .find(book => book.id === backupWorldbookV2.id);
assert.equal(restoredWorldbook?.revisionSnapshots?.length, 2);
assert.equal(restoredWorldbook?.activeRevisionId, backupWorldbookV2.activeRevisionId);
const restoredCharacter = (await DB.getAllCharacters())
  .find(character => character.id === backupCharacter.id);
assert.equal(restoredCharacter?.earlierQuoteRecallEnabled, true);
assert.equal(restoredCharacter?.earlierQuoteRecallWeeks, 3);
assert.deepEqual(restoredCharacter?.mountedWorldbooks, exportedCharacter?.mountedWorldbooks);

// Roundtrip through the production image stripper, envelope mapper and
// importer, including two saves with identical row ids, roles and times.
const image = 'data:image/png;base64,QUJD';
const changedImage = 'data:image/png;base64,REVG';
const source = await DB.updateAsset(BACKUP_SOURCE_ASSET_ID, backupSource);
assert.equal(await DB.updateAsset(BACKUP_SOURCE_ASSET_ID, backupSource), source);
const sourceAsset = { id: BACKUP_SOURCE_ASSET_ID, data: source };
const char = { ...backupCharacter, avatar: image, sprites: { happy: image }, description: '旧设定' };
const scope = { charId: char.id, personaMaskId: 'mask', progressBundleId: 'progress' };
const photo: Message = {
  id: 51, timestamp: 1_740_000_000_000, charId: char.id,
  role: 'user', type: 'image', content: image, metadata: { relationshipScope: scope },
};
const words: Message = { ...photo, id: 52, type: 'text', content: '旧消息' };
const gallery = { id: 'shared', charId: char.id, timestamp: photo.timestamp, url: image };
const localOnly = { ...gallery, id: 'new', url: changedImage };
const current: FullBackupData = {
  timestamp: 123, version: 5, backupMode: 'full', backupSourceId: source,
  assets: [sourceAsset, { id: 'wallpaper', data: changedImage },
    { id: MOMENTS_PROFILE_ASSET_ID, data: JSON.stringify({ name: '旅人', avatar: image, bio: '新简介' }) }],
  characters: [{ ...char, avatar: changedImage, description: '新设定' }],
  messages: [{ ...photo, content: changedImage }, { ...words, content: '新消息' }, { ...words, id: 53 }],
  galleryImages: [gallery, localOnly],
  savedJournalStickers: [{ name: '贴图', url: changedImage }],
  savedEmojis: [{ name: '表情', url: image, categoryId: 'cats' }],
  userProfile: { name: '旅人', avatar: image, bio: '新简介' },
};
const archived: FullBackupData = {
  version: 5, timestamp: 99, backupMode: 'text_only', backupSourceId: source, mediaAssets: [],
  momentsData: { userProfile: { name: '旅人', avatar: '', bio: '旧简介' } },
};
assignMainDatabaseBackupStore(archived, 'characters', stripBase64([char]), 'text_only');
assignMainDatabaseBackupStore(archived, 'messages', stripBase64([photo, words]), 'text_only');
assignMainDatabaseBackupStore(archived, 'gallery', stripBase64([gallery]), 'text_only');
assignMainDatabaseBackupStore(archived, 'emojis', stripBase64(current.savedEmojis), 'text_only');
assignMainDatabaseBackupStore(archived, 'journal_stickers', stripBase64(current.savedJournalStickers), 'text_only');
assignMainDatabaseBackupStore(archived, 'user_profile', stripBase64([{ ...current.userProfile, bio: '旧简介' }]), 'text_only');
const restore = (backup: FullBackupData) => DB.importFullData(JSON.parse(JSON.stringify(backup)));
const getChar = async () => (await DB.getAllCharacters()).find(c => c.id === char.id)!;
const getMessages = () => DB.getMessagesByCharId(char.id);
const getPhoto = async () => (await getMessages()).find(m => m.id === photo.id)!;
const { backupMode: _mode, backupSourceId: _source, ...legacy } = archived;
assert.equal(isTextBackup(legacy), true);
assert.equal(isTextBackup({ ...legacy, assets: [] }), false, 'legacy full, including empty assets');
assert.equal(isTextBackup({ ...legacy, mediaAssets: undefined }), false, 'unmarked sparse JSON');
assert.equal(isTextBackup({ ...legacy, backupMode: 'full' }), false);
assert.equal(isTextBackup({ ...legacy, characters: undefined }), false);
assert.equal(archived.characters![0].avatar, '');
assert.equal(archived.messages![0].content, '');
assert.deepEqual(textThemeSettings({ wallpaper: '', chatBackgroundImage: '', desktopDecorations: [],
  launcherWidgetImage: '', launcherWidgets: [], customFont: '', avatarFramePresets: [] } as unknown as OSTheme), {});

for (const backup of [archived, legacy]) {
  await restore(current);
  await restore(backup);
  await restore(backup); // retry must not consume the only remaining media
  assert.equal((await getChar()).description, '旧设定');
  assert.equal((await getChar()).avatar, changedImage);
  assert.equal((await getChar()).sprites?.happy, image);
  assert.deepEqual((await getMessages()).map(m => [m.id, m.content]), [[51, changedImage], [52, '旧消息']]);
  assert.deepEqual((await DB.getGalleryImages()).sort((a, b) => a.id.localeCompare(b.id)), [localOnly, gallery]);
  assert.equal((await DB.getUserProfile())?.avatar, image);
  assert.equal((await DB.getUserProfile())?.bio, '旧简介');
  assert.equal((await DB.getRawStoreData('journal_stickers'))[0].url, changedImage);
  assert.equal((await DB.getRawStoreData('emojis'))[0].url, image);
  assert.equal(await DB.getAsset('wallpaper'), changedImage);
  assert.deepEqual(JSON.parse((await DB.getAsset(MOMENTS_PROFILE_ASSET_ID))!),
    { name: '旅人', avatar: image, bio: '旧简介' });
}
for (const mismatch of [
  { timestamp: photo.timestamp + 1 }, { role: 'assistant' }, { charId: 'other' }, { groupId: 'g' },
  { metadata: { source: 'date', relationshipScope: scope } },
  { metadata: { relationshipScope: { ...scope, personaMaskId: 'other' } } },
  { metadata: { relationshipScope: { ...scope, progressBundleId: 'other' } } },
] as Partial<Message>[]) {
  await restore({ ...current, messages: [{ ...photo, ...mismatch }] });
  await restore(legacy);
  assert.equal((await getPhoto()).content, '', 'same numeric id must not transplant an unrelated image');
}
await restore(current);
await restore({ ...archived, backupSourceId: 'other-save' });
assert.equal((await getPhoto()).content, '');
assert.equal((await getChar()).avatar, '');
await restore(current);
await restore({ ...legacy, characters: [{ ...legacy.characters![0], name: '别的角色' }] });
assert.equal((await getChar()).avatar, '', 'legacy id alone does not identify a character');
assert.equal((await getPhoto()).content, '', 'a different legacy character must not inherit message photos');

const media: FullBackupData = {
  timestamp: 99, version: 5, backupMode: 'media_only', backupSourceId: source,
  assets: [], messages: [photo], mediaAssets: [{ charId: char.id, avatar: image }],
  galleryImages: [gallery],
};
for (const pair of [[media, archived], [archived, media]]) {
  await restore({ version: 5, timestamp: 1, backupMode: 'full', assets: [], characters: [], messages: [], galleryImages: [] });
  await restore(pair[0]);
  if (pair[0] === media) {
    assert.ok(await DB.getAsset(PENDING_CHARACTER_MEDIA));
    const portable = await DB.exportFullData();
    assert.equal(portable.assets?.some(a => a.id === PENDING_CHARACTER_MEDIA || a.id === CHAT_PREFIX_REVISION), false);
  }
  await restore(pair[1]);
  assert.equal(await DB.getAsset(PENDING_CHARACTER_MEDIA), null);
  assert.equal((await getChar()).description, '旧设定');
  assert.equal((await getChar()).avatar, image);
  assert.equal((await getPhoto()).content, image);
  assert.equal((await getMessages()).find(m => m.id === 52)?.content, '旧消息');
  assert.deepEqual(await DB.getGalleryImages(), [gallery]);
}
await restore(current);
await restore({ ...legacy, assets: [] });
assert.equal((await getChar()).avatar, '', 'full snapshots are authoritative, even for empty image fields');
assert.equal((await getPhoto()).content, '');
assert.deepEqual(await DB.getGalleryImages(), [{ ...gallery, url: '' }]);
await restore(current);
await assert.rejects(restore({ ...archived, assets: [] }), /inconsistent stores/);
await assert.rejects(restore({ ...media, backupSourceId: 'other-save' }), /另一份存档/);
assert.equal(await DB.getAsset(BACKUP_SOURCE_ASSET_ID), source);
assert.equal((await getPhoto()).content, changedImage);
await assert.rejects(restore({ ...archived, messages: [{ ...photo, id: null! }] }));
assert.equal((await getChar()).description, '新设定');
assert.equal((await getPhoto()).content, changedImage);
const originalGet = IDBObjectStore.prototype.get;
try {
  IDBObjectStore.prototype.get = function (key) {
    const request = originalGet.call(this, key);
    if (this.name === 'messages' && key === photo.id) {
      request.addEventListener('success', () => this.transaction.abort());
    }
    return request;
  };
  await assert.rejects(restore(archived));
} finally {
  IDBObjectStore.prototype.get = originalGet;
}
assert.equal((await getChar()).description, '新设定', 'an interrupted repair must roll back all writes');
assert.equal((await getPhoto()).content, changedImage);
await restore(archived);
assert.equal((await getPhoto()).content, changedImage);
await restore({ ...archived, messages: [], galleryImages: [] });
assert.equal((await getMessages()).length, 0);
assert.equal((await DB.getGalleryImages()).length, 2);

// A media import is a patch, even when its origin matches: another branch
// of the same save may have reused the same key for a different action.
const emptySave: FullBackupData = {
  version: 5, timestamp: 1, backupMode: 'full', assets: [], characters: [], messages: [], galleryImages: [localOnly],
};
const conflictingWords = { ...words, id: photo.id, timestamp: photo.timestamp + 22 };
const textWithConflict = { ...archived, messages: [conflictingWords], galleryImages: [] };
const mediaWithConflict = { ...media, galleryImages: [] };
for (const pair of [[mediaWithConflict, textWithConflict], [textWithConflict, mediaWithConflict]]) {
  await restore(emptySave);
  for (const part of pair) await restore(part);
  assert.deepEqual(await getMessages(), [conflictingWords]);
  assert.deepEqual(await DB.getGalleryImages(), [localOnly]);
}
const annotated = { ...photo, content: '', metadata: { ...photo.metadata, dailyArchiveRevision: 42 },
  replyTo: { id: 3, name: '旅人', content: '回复' } };
const reviewed = { ...gallery, review: '刚刚添加的说明' };
await restore({ ...current, messages: [annotated], galleryImages: [localOnly, reviewed] });
await restore({ ...media, messages: [{ ...photo, metadata: { ...photo.metadata,
  relationshipScope: { ...scope, personaMaskId: 'different' } } }], galleryImages: [{ ...gallery,
  timestamp: gallery.timestamp - 1, url: changedImage }] });
assert.deepEqual(await getMessages(), [annotated]);
assert.deepEqual((await DB.getGalleryImages()).find(g => g.id === gallery.id), reviewed);
await restore(media);
assert.deepEqual(await getMessages(), [{ ...annotated, content: image }]);
assert.deepEqual((await DB.getGalleryImages()).find(g => g.id === gallery.id), reviewed);
assert.equal((await DB.getGalleryImages()).length, 2);

const legacyMedia = { ...media, backupMode: undefined, backupSourceId: undefined };
await restore(emptySave);
await assert.rejects(restore(legacyMedia), /请先恢复配套的旧文字备份/);
assert.deepEqual(await getMessages(), []);
assert.deepEqual(await DB.getGalleryImages(), [localOnly]);
await restore(legacy);
await restore(legacyMedia);
assert.equal((await getChar()).avatar, image);
assert.equal((await getPhoto()).content, image);
assert.equal((await DB.getGalleryImages()).length, 2);

// Synchronous failures outside the individual store writes must also
// roll back the already queued origin, profile and staged visuals.
await restore(emptySave);
await restore(media);
await DB.saveAsset(MOMENTS_PROFILE_ASSET_ID, JSON.stringify({ name: '保留', avatar: image, bio: '简介' }));
const pendingBefore = await DB.getAsset(PENDING_CHARACTER_MEDIA);
const momentsBefore = await DB.getAsset(MOMENTS_PROFILE_ASSET_ID);
assert.ok(pendingBefore);
await assert.rejects(restore({ ...archived, backupSourceId: 'other-save', characters: [null!] }));
assert.equal(await DB.getAsset(BACKUP_SOURCE_ASSET_ID), source);
assert.equal(await DB.getAsset(PENDING_CHARACTER_MEDIA), pendingBefore);
assert.equal(await DB.getAsset(MOMENTS_PROFILE_ASSET_ID), momentsBefore);
await restore(archived);
assert.equal((await getChar()).avatar, image);

const mask = (id: string, avatar: string) => ({
  id, label: id, name: '同名面具', avatar, callPortrait: avatar, bio: '', progressBundleId: 'p-' + id,
  createdAt: 100, updatedAt: 100,
});
const m1 = mask('m1', image);
const m2 = mask('m2', changedImage);
const profile = (active: typeof m1, masks: typeof m1[]) => ({
  name: active.name, avatar: active.avatar, callPortrait: active.callPortrait, bio: '',
  activePersonaMaskId: active.id, activeProgressBundleId: active.progressBundleId, personaMasks: masks,
});
for (const replacement of [m2, { ...m2, id: m1.id }]) {
  await restore({ ...current, userProfile: profile(replacement, [replacement]) });
  await restore({ ...legacy, userProfile: stripBase64(profile(m1, [m1, m2])) });
  const restored = (await DB.getUserProfile())!;
  assert.notEqual(restored.avatar, changedImage, 'the current mask cannot supply an absent active mask');
  assert.notEqual(restored.callPortrait, changedImage);
  assert.notEqual(restored.personaMasks![0].avatar, changedImage);
  if (replacement.id === m2.id) {
    assert.equal(restored.personaMasks![1].avatar, changedImage);
    assert.equal(restored.personaMasks![1].callPortrait, changedImage);
  }
}

const item = { id: 'desk', name: '桌子', type: 'furniture' as const, image,
  x: 0, y: 0, scale: 1, rotation: 0, isInteractive: false };
const room = { items: [item], wallImage: image, floorImage: changedImage };
const furnishedText = { ...archived, characters: stripBase64([{ ...char, roomConfig: room }]) };
const furnishedMedia = { ...media, mediaAssets: [{ charId: char.id, avatar: image,
  backgrounds: { roomFloor: changedImage, roomWall: image }, roomItems: { desk: image } }] };
for (const roomConfig of [undefined, { items: [] }]) {
  await restore({ ...emptySave, characters: [{ ...char, isBuiltIn: true, roomConfig }] });
  await restore(furnishedMedia);
  assert.ok(await DB.getAsset(PENDING_CHARACTER_MEDIA));
  await restore(furnishedText);
  assert.deepEqual((await getChar()).roomConfig, room);
  assert.equal(await DB.getAsset(PENDING_CHARACTER_MEDIA), null);
}

const osContextSource = readSource('context/OSContext.tsx');
assert.match(osContextSource, /backupMode: mode/);
assert.match(osContextSource, /id === CHAT_PREFIX_REVISION/);
assert.match(osContextSource, /id === PENDING_CHARACTER_MEDIA/);
assert.match(osContextSource, /backupSourceId: await DB.updateAsset\(BACKUP_SOURCE_ASSET_ID, backupSource\)/);
assert.match(osContextSource, /textOnly \? textThemeSettings\(data.theme\)/);
assert.match(osContextSource, /!textOnly && data.roomCustomAssets/);
assert.match(osContextSource, /!textOnly && \(data.customIcons/);
assert.match(
  osContextSource,
  /const allStores = \[\.\.\.MAIN_DATABASE_BACKUP_STORES\]/,
  'the full/text export path must consume the authoritative store registry',
);
assert.match(
  osContextSource,
  /assignMainDatabaseBackupStore\(\s*backupData,/,
  'the whole-device export path must use the tested store-to-envelope mapper',
);

console.log(
  `whole-device backup contract OK: ${MAIN_DATABASE_BACKUP_STORES.length} stores registered; Worldbook revision/cache roundtrip and fail-closed reads verified`,
);
