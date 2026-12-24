/**
 * Built-in Local Asset Hub contracts (PAH-compatible local edition).
 */

export type AssetHubStorageSource =
  | "custom"
  | "auto_windows_drive"
  | "auto_macos_home"
  | "auto_macos_volume"
  | "auto_linux_mount"
  | "default_fallback";

export interface LocalAssetHubDiskCandidate {
  readonly path: string;
  readonly label: string;
  readonly mountPoint: string;
  readonly freeBytes: number;
  readonly totalBytes: number;
  readonly isSystemDrive: boolean;
  readonly writable: boolean;
  readonly recommended: boolean;
  readonly reason: string;
}

export interface LocalAssetHubSettings {
  readonly enabled: boolean;
  readonly customStorageDir: string | null;
  readonly stagingRetentionDays: number;
  readonly apiPort: number;
  readonly allowRemoteAccess: boolean;
  readonly allowLocalNoAuth: boolean;
  readonly apiToken: string;
}

export interface LocalAssetHubStorageStats {
  readonly totalAssets: number;
  readonly totalPackages: number;
  readonly totalProjects: number;
  readonly totalPublishRecords: number;
  readonly totalMediaBytes: number;
  readonly diskFreeBytes: number;
  readonly diskTotalBytes: number;
  readonly byMediaType: Readonly<Record<string, { count: number; bytes: number }>>;
}

export interface LocalAssetHubStatus {
  readonly enabled: boolean;
  readonly customStorageDir: string | null;
  readonly effectiveStorageDir: string;
  readonly storageSource: AssetHubStorageSource;
  readonly stagingRetentionDays: number;
  readonly apiPort: number;
  readonly allowRemoteAccess: boolean;
  readonly allowLocalNoAuth: boolean;
  readonly apiToken: string;
  readonly serverListening: boolean;
  readonly serverError: string | null;
  readonly localApiUrl: string;
  readonly lanApiUrls: ReadonlyArray<string>;
  readonly diskCandidates: ReadonlyArray<LocalAssetHubDiskCandidate>;
  readonly stats: LocalAssetHubStorageStats | null;
}

export type AssetHubProjectType =
  | "brand_group"
  | "ios_app"
  | "android_app"
  | "website"
  | "game"
  | "other";

export type AssetHubScope = "project" | "public";

export type AssetHubMediaType = "image" | "video" | "audio" | "document" | "archive";

export type AssetHubAssetCategory =
  | "brand_kit"
  | "product_capture"
  | "topic_material"
  | "final_creative"
  | "template"
  | "execution_proof"
  | "b_roll"
  | "bgm_sfx"
  | "stock_image"
  | "document"
  | "general";

export type AssetHubAssetStatus = "draft" | "approved" | "rejected" | "archived";

export type AssetHubPackageStatus =
  | "pending_review"
  | "revision_requested"
  | "approved"
  | "scheduled"
  | "published"
  | "archived";

export type AssetHubPackageAssetRole = "primary_media" | "cover" | "carousel_slide" | "attachment";

export type AssetHubReviewDecision = "approve" | "revision_requested" | "reject";

export interface AssetHubProject {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly project_type: AssetHubProjectType;
  readonly category: string | null;
  readonly description: string | null;
  readonly logo_url: string | null;
  readonly botvis_project_id: string | null;
  readonly brand_spec: Readonly<Record<string, unknown>>;
  readonly is_active: boolean;
  readonly asset_count?: number;
  readonly package_count?: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface AssetHubPlatform {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly english_name: string | null;
  readonly region: "cn" | "global" | "custom";
  readonly category: string;
  readonly website_url: string | null;
  readonly max_title_length: number | null;
  readonly max_body_length: number | null;
  readonly is_active: boolean;
  readonly sort_order: number;
}

export interface AssetHubAsset {
  readonly id: string;
  readonly project_id: string | null;
  readonly project_name?: string | null;
  readonly scope: AssetHubScope;
  readonly title: string;
  readonly description: string | null;
  readonly asset_category: AssetHubAssetCategory;
  readonly production_role: string;
  readonly media_type: AssetHubMediaType;
  readonly mime_type: string | null;
  readonly r2_key: string;
  readonly thumbnail_r2_key: string | null;
  readonly original_filename: string | null;
  readonly local_file_path?: string;
  readonly file_size_bytes: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly duration_sec: number | null;
  readonly aspect_ratio: string | null;
  readonly tags: ReadonlyArray<string>;
  readonly status: AssetHubAssetStatus;
  readonly is_reusable: boolean;
  readonly is_public_shared: boolean;
  readonly origin_type: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly media_url: string;
  readonly thumbnail_url: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface AssetHubPackageAttachedAsset {
  readonly asset_id: string;
  readonly sort_order: number;
  readonly role_in_package: AssetHubPackageAssetRole;
  readonly title: string;
  readonly asset_category: AssetHubAssetCategory;
  readonly production_role: string;
  readonly media_type: AssetHubMediaType;
  readonly mime_type: string | null;
  readonly r2_key: string;
  readonly thumbnail_r2_key: string | null;
  readonly file_size_bytes: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly duration_sec: number | null;
  readonly aspect_ratio: string | null;
  readonly status: AssetHubAssetStatus;
  readonly is_reusable: boolean;
  readonly media_url: string;
  readonly thumbnail_url: string | null;
}

export interface AssetHubPublishRecord {
  readonly id: string;
  readonly package_id: string;
  readonly account_id: string | null;
  readonly account_handle?: string | null;
  readonly account_display_name?: string | null;
  readonly platform: string;
  readonly external_post_id: string | null;
  readonly post_url: string | null;
  readonly status: "published" | "failed" | "captcha_blocked";
  readonly error_message: string | null;
  readonly published_at: string;
}

export interface AssetHubContentPackage {
  readonly id: string;
  readonly project_id: string;
  readonly project_name?: string;
  readonly project_slug?: string;
  readonly proposal_id: string;
  readonly version: number;
  readonly platform: string;
  readonly target_platforms: ReadonlyArray<string>;
  readonly title: string | null;
  readonly body_text: string;
  readonly first_comment: string | null;
  readonly hashtags: ReadonlyArray<string>;
  readonly platform_meta: Readonly<Record<string, unknown>>;
  readonly generation_cost_usd: number;
  readonly status: AssetHubPackageStatus;
  readonly review_feedback: string | null;
  readonly reviewed_at: string | null;
  readonly created_by_agent_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly attached_assets: ReadonlyArray<AssetHubPackageAttachedAsset>;
  readonly publish_records: ReadonlyArray<AssetHubPublishRecord>;
}

export interface UpdateLocalAssetHubSettingsInput {
  readonly enabled?: boolean;
  readonly customStorageDir?: string | null;
  readonly stagingRetentionDays?: number;
  readonly apiPort?: number;
  readonly allowRemoteAccess?: boolean;
  readonly allowLocalNoAuth?: boolean;
  readonly rotateToken?: boolean;
}
