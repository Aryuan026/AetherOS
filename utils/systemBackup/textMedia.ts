import type { CharacterProfile, FullBackupData, GalleryImage, Message, OSTheme, UserProfile } from '../../types';
import { DEFAULT_USER_PERSONA_MASK_ID, DEFAULT_USER_PROGRESS_BUNDLE_ID } from '../userPersonaMasks';

// This is a random save lineage, not a device or user identifier. A full or
// media export carries the same record in assets so split restores work too.
export const BACKUP_SOURCE_ASSET_ID = 'system_backup_media_origin_v1';

export const MOMENTS_PROFILE_ASSET_ID = 'moments_profile';
export const PENDING_CHARACTER_MEDIA = 'system_backup_pending_character_media_v1';

type CharacterMedia = NonNullable<FullBackupData['mediaAssets']>[number];

export const applyCharacterMedia = (c: CharacterProfile, media?: CharacterMedia): CharacterProfile => {
  if (!media) return c;
  return {
    ...c,
    avatar: media.avatar || c.avatar,
    sprites: media.sprites || c.sprites,
    chatBackground: media.backgrounds?.chat || c.chatBackground,
    dateBackground: media.backgrounds?.date || c.dateBackground,
    roomConfig: c.roomConfig ? {
      ...c.roomConfig,
      wallImage: media.backgrounds?.roomWall || c.roomConfig.wallImage,
      floorImage: media.backgrounds?.roomFloor || c.roomConfig.floorImage,
      items: c.roomConfig.items.map(item => {
        const image = media.roomItems?.[item.id];
        return image ? { ...item, image } : item;
      }),
    } : c.roomConfig,
  };
};

// A built-in character may already exist even though its custom room or
// some of its furniture will only arrive with the text part.
export const unmatchedRoomMedia = (c: CharacterProfile, media: CharacterMedia): CharacterMedia | undefined => {
  const roomItems = { ...media.roomItems };
  for (const item of c.roomConfig?.items ?? []) delete roomItems[item.id];
  const { roomWall, roomFloor } = (!c.roomConfig && media.backgrounds) || {};
  if (roomWall || roomFloor || Object.keys(roomItems).length) {
    return { charId: c.id, backgrounds: { roomWall, roomFloor }, roomItems };
  }
};

export const backupSource = (current: string | null) => {
  const data = current || globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return { data, result: data };
};

export const isTextBackup = (data: Partial<FullBackupData>): boolean => {
  if (data.backupMode !== undefined) {
    if (!['text_only', 'media_only', 'full'].includes(data.backupMode)) throw new Error('无法识别备份类型');
    return data.backupMode === 'text_only';
  }
  // Legacy ZIPs always initialized mediaAssets. Only text exported the
  // characters and messages stores while omitting the assets store.
  return Array.isArray(data.characters) && Array.isArray(data.messages)
    && Array.isArray(data.mediaAssets) && data.mediaAssets.length === 0
    && data.assets === undefined;
};

export const stripBase64 = (value: any): any => {
  if (typeof value === 'string') return value.startsWith('data:image') ? '' : value;
  if (Array.isArray(value)) return value.map(stripBase64);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stripBase64(item)]));
};

// The text exporter drops image decorations entirely. Do not feed absent
// assets to updateTheme, which treats empty image fields as delete requests.
export const textThemeSettings = (theme: OSTheme): Partial<OSTheme> => {
  const { wallpaper, launcherWidgetImage, launcherWidgets, desktopDecorations,
    avatarFramePresets, customFont, chatBackgroundImage, ...settings } = theme;
  return settings;
};

const restoreImages = (incoming: any, local: any): any => {
  if (incoming === '' && typeof local === 'string' && local.startsWith('data:image')) return local;
  if (!incoming || !local || typeof incoming !== 'object' || typeof local !== 'object') return incoming;
  if (Array.isArray(incoming) && Array.isArray(local)) {
    const byId = new Map(local.filter(item => item?.id != null).map(item => [item.id, item]));
    return incoming.map((item, i) => restoreImages(item, item?.id != null
      ? byId.get(item.id) : incoming.length === local.length ? local[i] : undefined));
  }
  if (incoming.id !== local.id || incoming.createdAt !== local.createdAt
    || incoming.progressBundleId !== local.progressBundleId) return incoming;
  return Object.fromEntries(Object.entries(incoming).map(([key, value]) => [key, restoreImages(value, local[key])]));
};

const restoreProfileImages = (incoming: UserProfile, local: UserProfile, legacy: boolean): UserProfile => {
  const activeId = incoming.activePersonaMaskId ?? DEFAULT_USER_PERSONA_MASK_ID;
  const progress = incoming.activeProgressBundleId ?? DEFAULT_USER_PROGRESS_BUNDLE_ID;
  const sameActive = activeId === (local.activePersonaMaskId ?? DEFAULT_USER_PERSONA_MASK_ID)
    && progress === (local.activeProgressBundleId ?? DEFAULT_USER_PROGRESS_BUNDLE_ID)
    && (!legacy || incoming.name === local.name);
  const restored: UserProfile = restoreImages(incoming, sameActive
    ? local : { ...local, avatar: undefined, callPortrait: undefined });
  if (!restored.personaMasks?.length) return restored;
  // The profile normalizer uses root visuals as defaults for every mask.
  // Bind them to the active mask first so an absent sibling gets no copy.
  const personaMasks = restored.personaMasks.map(mask => {
    const active = mask.id === activeId && mask.progressBundleId === progress;
    return {
      ...mask,
      avatar: mask.avatar || (active ? restored.avatar : ''),
      callPortrait: mask.callPortrait ?? (active ? restored.callPortrait : ''),
    };
  });
  return { ...restored, avatar: '', callPortrait: undefined, personaMasks };
};

const sameRecord = (name: string, incoming: any, local: any, legacy: boolean): boolean => {
  if (!local || incoming.id !== local.id || incoming.charId !== local.charId
    || incoming.groupId !== local.groupId || incoming.timestamp !== local.timestamp
    || incoming.source !== local.source) return false;
  if (name === 'messages') {
    const a = incoming.metadata?.relationshipScope;
    const b = local.metadata?.relationshipScope;
    return Number.isFinite(incoming.timestamp) && incoming.type === local.type && incoming.role === local.role
      && ['source', 'temporalClass', 'sessionId', 'dateSessionId', 'callSessionId'].every(
        key => incoming.metadata?.[key] === local.metadata?.[key])
      && JSON.stringify(incoming.metadata?.relationshipScopes) === JSON.stringify(local.metadata?.relationshipScopes)
      && a?.charId === b?.charId
      && a?.progressBundleId === b?.progressBundleId && a?.personaMaskId === b?.personaMaskId;
  }
  if (name === 'gallery') return Number.isFinite(incoming.timestamp);
  if (name === 'emojis') return incoming.categoryId === local.categoryId
    && incoming.packId === local.packId && incoming.stickerId === local.stickerId;
  return !legacy || incoming.name === local.name;
};

// In the media → text direction the text writer already checks identity.
// In the reverse direction only the image field belongs to the media archive.
// Keep the local reply, revisions, review and any other activity since export.
export const mergeMediaRows = (store: IDBObjectStore, items: Message[] | GalleryImage[]) => {
  for (const item of items) {
    if (store.name === 'messages' && (!('type' in item) || !['image', 'emoji'].includes(item.type))) continue;
    const field = store.name === 'messages' ? 'content' : 'url';
    const image = 'content' in item ? item.content : item.url;
    if (!image) continue;
    const read = store.get(item.id);
    read.onsuccess = () => {
      const local = read.result;
      if (!local) store.put(item);
      else if (sameRecord(store.name, item, local, false)) {
        store.put({ ...local, [field]: image });
      }
    };
  }
};

const hasPlaceholder = (value: any): boolean =>
  value === '' || (!!value && typeof value === 'object' && Object.values(value).some(hasPlaceholder));

// Queue each lookup before clear(), then enqueue the repaired rows from
// onsuccess (after clear). All requests share the import transaction. Plain
// messages need no read and there is never a getAll() of local history.
export const textMediaWriter = (tx: IDBTransaction, data: FullBackupData) => {
  const legacy = data.backupSourceId === undefined;
  const pending = new Map<string, CharacterMedia>();
  const otherCharacters = new Set<string>();
  const assets = tx.objectStore('assets');
  let sameSource = legacy;
  if (!legacy) {
    const source = assets.get(BACKUP_SOURCE_ASSET_ID);
    source.onsuccess = () => { sameSource = source.result?.data === data.backupSourceId; };
    // Both sides of a new split backup carry the same origin. Never
    // attach an earlier device's staged media just because a row id matches.
    const staged = assets.get(PENDING_CHARACTER_MEDIA);
    staged.onsuccess = () => {
      if (!sameSource || !staged.result) return;
      const batch = JSON.parse(staged.result.data);
      if (batch.source !== data.backupSourceId) return;
      for (const media of batch.items) pending.set(media.charId, media);
    };
    assets.delete(PENDING_CHARACTER_MEDIA);
    assets.put({ id: BACKUP_SOURCE_ASSET_ID, data: data.backupSourceId });
  }

  const profile = data.momentsData?.userProfile;
  if (profile) {
    const read = assets.get(MOMENTS_PROFILE_ASSET_ID);
    read.onsuccess = () => {
      const local = read.result?.data ? JSON.parse(read.result.data) : null;
      const match = sameSource && local && (!legacy || local.name === profile.name);
      const merged = match ? restoreImages(profile, local) : profile;
      assets.put({ id: MOMENTS_PROFILE_ASSET_ID, data: JSON.stringify(merged) });
    };
  }

  return (store: IDBObjectStore, items: any[], replace: boolean, normalize = (item: any) => item) => {
    const name = store.name;
    const plain: any[] = [];
    for (const item of items) {
      if (name !== 'characters' && !hasPlaceholder(item)) {
        plain.push(item);
        continue;
      }
      const key = item[store.keyPath as string];
      if (key == null) {
        plain.push(item);
        continue;
      }
      const request = store.get(key);
      request.onsuccess = () => {
        const local = request.result;
        if (name === 'characters') {
          if (legacy && local && item.name !== local.name) otherCharacters.add(item.id);
        }
        if (name === 'user_profile' && sameSource && local) {
          store.put(normalize(restoreProfileImages(item, local, legacy)));
          return;
        }
        const match = sameSource && !otherCharacters.has(item.charId) && sameRecord(name, item, local, legacy);
        // A text archive has no replacement for a standalone device photo.
        if (['gallery', 'emojis', 'journal_stickers'].includes(name) && !match && !item.url) return;
        const restored = match ? restoreImages(item, local) : item;
        store.put(normalize(name === 'characters' ? applyCharacterMedia(restored, pending.get(item.id)) : restored));
      };
    }
    if (replace && name !== 'gallery') store.clear();
    for (const item of plain) store.put(normalize(item));
  };
};
