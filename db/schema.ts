import {
  bigint,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const privacyModeEnum = pgEnum("privacy_mode", ["private", "public"]);

export type MediaShard = {
  part: number;
  tgMessageId: number;
  size: number;
  iv: string;
  plainSize?: number;
};

export type MediaExifRecord = {
  make?: string;
  model?: string;
  dateTimeOriginal?: string;
  latitude?: number;
  longitude?: number;
  orientation?: number;
};

export type WrappedSharePayload = {
  mediaItemId: string;
  wrappedFek: string;
  filename?: string;
  mimeType?: string;
  sizeBytes?: number;
  encryptionVersion?: number;
  blockSize?: number | null;
  shards?: MediaShard[];
  thumbMsgId?: number | null;
  thumbIv?: string | null;
};

export const secondaryAccountStatusEnum = pgEnum("secondary_account_status", [
  "active",
  "revoked",
]);

export const masterTelegramSessions = pgTable(
  "master_telegram_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    masterEmail: text("master_email").notNull(),
    telegramUserId: text("telegram_user_id").notNull(),
    encryptedPayload: text("encrypted_payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("master_telegram_sessions_email_idx").on(table.masterEmail),
  ],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    telegramUserId: text("telegram_user_id"),
    email: text("email"),
    encryptedMasterKey: text("encrypted_master_key").notNull(),
    salt: text("salt").notNull(),
    publicKey: text("public_key").notNull(),
    encryptedPrivateKey: text("encrypted_private_key").notNull(),
    keyWrapVersion: integer("key_wrap_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("users_telegram_user_id_idx").on(table.telegramUserId),
    uniqueIndex("users_email_idx").on(table.email),
  ],
);

export const mediaItems = pgTable(
  "media_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    privacyMode: privacyModeEnum("privacy_mode").notNull().default("private"),
    ownerWrappedFek: text("owner_wrapped_fek").notNull(),
    fileIv: text("file_iv"),
    encryptionVersion: integer("encryption_version").notNull().default(1),
    blockSize: integer("block_size"),
    shards: jsonb("shards").$type<MediaShard[]>().notNull().default([]),
    tgTopicId: integer("tg_topic_id"),
    tgMessageId: integer("tg_message_id"),
    thumbTopicId: integer("thumb_topic_id"),
    thumbMsgId: integer("thumb_msg_id"),
    thumbIv: text("thumb_iv"),
    exif: jsonb("exif").$type<MediaExifRecord | null>(),
    dHash: text("d_hash"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("media_items_owner_id_idx").on(table.ownerId),
    index("media_items_privacy_mode_idx").on(table.privacyMode),
    index("media_items_d_hash_idx").on(table.dHash),
  ],
);

export const albums = pgTable(
  "albums",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("albums_owner_id_idx").on(table.ownerId)],
);

export const albumItems = pgTable(
  "album_items",
  {
    albumId: uuid("album_id")
      .notNull()
      .references(() => albums.id, { onDelete: "cascade" }),
    mediaItemId: uuid("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.albumId, table.mediaItemId] }),
    index("album_items_media_item_id_idx").on(table.mediaItemId),
  ],
);

export const mediaAccessGrants = pgTable(
  "media_access_grants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mediaItemId: uuid("media_item_id")
      .notNull()
      .references(() => mediaItems.id, { onDelete: "cascade" }),
    grantorId: uuid("grantor_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    granteeId: uuid("grantee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    wrappedFek: text("wrapped_fek").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("media_access_grants_item_grantee_idx").on(
      table.mediaItemId,
      table.granteeId,
    ),
    index("media_access_grants_grantee_id_idx").on(table.granteeId),
  ],
);

export const shareLinks = pgTable(
  "share_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    albumId: uuid("album_id")
      .notNull()
      .references(() => albums.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    wrappedFeks: jsonb("wrapped_feks")
      .$type<WrappedSharePayload[]>()
      .notNull()
      .default([]),
    publicChannelId: text("public_channel_id"),
    publicInviteLink: text("public_invite_link"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("share_links_album_id_idx").on(table.albumId),
    index("share_links_created_by_idx").on(table.createdBy),
  ],
);

export const secondaryAccounts = pgTable(
  "secondary_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    telegramUserId: text("telegram_user_id"),
    viewerEmail: text("viewer_email"),
    displayName: text("display_name"),
    publicKey: text("public_key").notNull(),
    wrappedSession: text("wrapped_session"),
    status: secondaryAccountStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("secondary_accounts_owner_id_idx").on(table.ownerId),
    uniqueIndex("secondary_accounts_viewer_email_idx").on(table.viewerEmail),
    index("secondary_accounts_user_id_idx").on(table.userId),
  ],
);
