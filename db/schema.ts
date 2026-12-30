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
};

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    telegramUserId: text("telegram_user_id"),
    encryptedMasterKey: text("encrypted_master_key").notNull(),
    salt: text("salt").notNull(),
    publicKey: text("public_key").notNull(),
    encryptedPrivateKey: text("encrypted_private_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("users_telegram_user_id_idx").on(table.telegramUserId),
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
