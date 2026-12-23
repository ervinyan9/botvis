export const BOTVIS_EXTENSION_OWNER_ID = "botvis.core" as const;
export const BOTVIS_HTTP_BASE_PATH = `/api/extensions/${BOTVIS_EXTENSION_OWNER_ID}` as const;

export interface MemoryHistoryOptimizationStatus {
  status: "pending" | "running" | "completed" | "failed" | "rolled_back";
  scanned: number;
  saved: number;
  proposed: number;
  skipped: number;
  canRollback: boolean;
}

export const BOTVIS_HTTP_ROUTES = {
  // Project Discovery & Registry (Section 14.1)
  rootGroups: `${BOTVIS_HTTP_BASE_PATH}/project-root-groups`,
  rootGroupScan: `${BOTVIS_HTTP_BASE_PATH}/project-root-groups/:id/scan`,
  rootGroupCandidates: `${BOTVIS_HTTP_BASE_PATH}/project-root-groups/:id/candidates`,
  candidateConfirm: `${BOTVIS_HTTP_BASE_PATH}/project-candidates/:id/confirm`,
  candidateIgnore: `${BOTVIS_HTTP_BASE_PATH}/project-candidates/:id/ignore`,
  projectsSearch: `${BOTVIS_HTTP_BASE_PATH}/projects/search`,
  projectsSync: `${BOTVIS_HTTP_BASE_PATH}/projects/sync`,
  projectById: `${BOTVIS_HTTP_BASE_PATH}/projects/:projectId`,
  projectSessions: `${BOTVIS_HTTP_BASE_PATH}/projects/:projectId/sessions`,
  projectHealth: `${BOTVIS_HTTP_BASE_PATH}/projects/:projectId/health`,

  // Bots, Conversations & Tasks (Section 14.2)
  conversations: `${BOTVIS_HTTP_BASE_PATH}/conversations`,
  conversationById: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId`,
  conversationArchive: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId/archive`,
  conversationUnarchive: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId/unarchive`,
  conversationsBulkArchive: `${BOTVIS_HTTP_BASE_PATH}/conversations/bulk-archive`,
  conversationsMaintenance: `${BOTVIS_HTTP_BASE_PATH}/conversations/maintenance`,
  conversationEnsureThread: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId/ensure-thread`,
  conversationMessages: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId/messages`,
  conversationMessageCancel: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId/messages/:messageId/cancel`,
  conversationMessageRetry: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId/messages/:messageId/retry`,
  conversationMessageProjectAction: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId/messages/:messageId/project-action`,
  conversationTimeline: `${BOTVIS_HTTP_BASE_PATH}/conversations/:conversationId/timeline`,
  threadContext: `${BOTVIS_HTTP_BASE_PATH}/threads/:threadId/context`,
  threadDispatchMention: `${BOTVIS_HTTP_BASE_PATH}/threads/:threadId/dispatch-mention`,
  threadProjectAction: `${BOTVIS_HTTP_BASE_PATH}/threads/:threadId/project-action`,
  tasks: `${BOTVIS_HTTP_BASE_PATH}/tasks`,
  taskChildren: `${BOTVIS_HTTP_BASE_PATH}/tasks/:taskId/children`,
  taskRoute: `${BOTVIS_HTTP_BASE_PATH}/tasks/:taskId/route`,
  taskInbox: `${BOTVIS_HTTP_BASE_PATH}/tasks/inbox`,
  taskProposalResolve: `${BOTVIS_HTTP_BASE_PATH}/tasks/:taskId/proposal/resolve`,
  taskReadReceipts: `${BOTVIS_HTTP_BASE_PATH}/tasks/read-receipts`,
  taskBatch: `${BOTVIS_HTTP_BASE_PATH}/tasks/batch`,
  taskTimeline: `${BOTVIS_HTTP_BASE_PATH}/tasks/:taskId/timeline`,
  bots: `${BOTVIS_HTTP_BASE_PATH}/bots`,
  botSidebarPreferences: `${BOTVIS_HTTP_BASE_PATH}/bot-sidebar-preferences`,
  botById: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId`,
  botRead: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/read`,
  botChatProfile: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/chat-profile`,
  botActivity: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/activity`,
  botProjects: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/projects`,
  botTemplates: `${BOTVIS_HTTP_BASE_PATH}/bot-templates`,
  botTemplateDependenciesCheck: `${BOTVIS_HTTP_BASE_PATH}/bot-templates/:templateId/dependencies/check`,
  botTemplateDependencyInstall: `${BOTVIS_HTTP_BASE_PATH}/bot-templates/:templateId/dependencies/:dependencyId/install`,
  botTemplateInstall: `${BOTVIS_HTTP_BASE_PATH}/bot-templates/:templateId/install`,
  botStoreCloudListings: `${BOTVIS_HTTP_BASE_PATH}/bot-store/listings`,
  botStoreCloudListingById: `${BOTVIS_HTTP_BASE_PATH}/bot-store/listings/:slugOrId`,
  botStoreCloudPublish: `${BOTVIS_HTTP_BASE_PATH}/bot-store/publish`,
  botStoreCloudPull: `${BOTVIS_HTTP_BASE_PATH}/bot-store/listings/:slugOrId/pull`,
  botMemories: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/memories`,
  botMemoryById: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/memories/:memoryId`,
  botMemoryProposals: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/memory-proposals`,
  botMemoryProposalResolve: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/memory-proposals/:proposalId/resolve`,
  botSkills: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/skills`,
  botSkillById: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/skills/:skillId`,
  botContextPreview: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/context/preview`,
  botConflictsResolve: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/conflicts/resolve`,
  botSchedules: `${BOTVIS_HTTP_BASE_PATH}/bots/:botId/schedules`,

  // Schedules (Section 9.5)
  schedules: `${BOTVIS_HTTP_BASE_PATH}/schedules`,
  scheduleOccurrencesAll: `${BOTVIS_HTTP_BASE_PATH}/schedules/occurrences`,
  scheduleOccurrenceById: `${BOTVIS_HTTP_BASE_PATH}/schedules/occurrences/:occurrenceId`,
  scheduleOccurrenceSession: `${BOTVIS_HTTP_BASE_PATH}/schedules/occurrences/:occurrenceId/session`,
  scheduleAiRefine: `${BOTVIS_HTTP_BASE_PATH}/schedules/ai-refine`,
  schedulesStopActive: `${BOTVIS_HTTP_BASE_PATH}/schedules/stop-active`,
  scheduleById: `${BOTVIS_HTTP_BASE_PATH}/schedules/:scheduleId`,
  scheduleTrigger: `${BOTVIS_HTTP_BASE_PATH}/schedules/:scheduleId/trigger`,
  scheduleOccurrences: `${BOTVIS_HTTP_BASE_PATH}/schedules/:scheduleId/occurrences`,

  // Handoff & Runs (Section 14.3)
  taskHandoffs: `${BOTVIS_HTTP_BASE_PATH}/tasks/:taskId/handoffs`,
  runPause: `${BOTVIS_HTTP_BASE_PATH}/runs/:runId/pause`,
  runResume: `${BOTVIS_HTTP_BASE_PATH}/runs/:runId/resume`,
  runCancel: `${BOTVIS_HTTP_BASE_PATH}/runs/:runId/cancel`,

  // Providers, Accounts, Usage, Events & Operations (Section 14.4, 18)
  providers: `${BOTVIS_HTTP_BASE_PATH}/providers`,
  accounts: `${BOTVIS_HTTP_BASE_PATH}/accounts`,
  accountHealthCheck: `${BOTVIS_HTTP_BASE_PATH}/accounts/:accountId/health-check`,
  usage: `${BOTVIS_HTTP_BASE_PATH}/usage`,
  usageByAccount: `${BOTVIS_HTTP_BASE_PATH}/usage/accounts/:accountId`,
  runLeases: `${BOTVIS_HTTP_BASE_PATH}/runs/:runId/leases`,
  runLeaseById: `${BOTVIS_HTTP_BASE_PATH}/runs/:runId/leases/:leaseId`,
  approvals: `${BOTVIS_HTTP_BASE_PATH}/approvals`,
  approvalDecide: `${BOTVIS_HTTP_BASE_PATH}/approvals/:approvalId/decide`,
  audit: `${BOTVIS_HTTP_BASE_PATH}/audit`,
  memories: `${BOTVIS_HTTP_BASE_PATH}/memories`,
  globalMemories: `${BOTVIS_HTTP_BASE_PATH}/memories/global`,
  memoryHistoryOptimization: `${BOTVIS_HTTP_BASE_PATH}/memories/history-optimization`,
  memoryById: `${BOTVIS_HTTP_BASE_PATH}/memories/:memoryId`,
  memoryPromote: `${BOTVIS_HTTP_BASE_PATH}/memories/:memoryId/promote`,
  memoryProposalsAll: `${BOTVIS_HTTP_BASE_PATH}/memory-proposals`,
  memoryProposalResolveGlobal: `${BOTVIS_HTTP_BASE_PATH}/memory-proposals/:proposalId/resolve`,
  ontologyGraph: `${BOTVIS_HTTP_BASE_PATH}/ontology/graph`,
  ontologyDiscover: `${BOTVIS_HTTP_BASE_PATH}/ontology/discover`,
  ontologyEntities: `${BOTVIS_HTTP_BASE_PATH}/ontology/entities`,
  ontologyEntityById: `${BOTVIS_HTTP_BASE_PATH}/ontology/entities/:entityId`,
  ontologyEntityDetail: `${BOTVIS_HTTP_BASE_PATH}/ontology/entities/:entityId/detail`,
  ontologyRelations: `${BOTVIS_HTTP_BASE_PATH}/ontology/relations`,
  ontologyRelationById: `${BOTVIS_HTTP_BASE_PATH}/ontology/relations/:relationId`,
  ontologyMemoryLinks: `${BOTVIS_HTTP_BASE_PATH}/ontology/memory-links`,
  ontologySessionsLink: `${BOTVIS_HTTP_BASE_PATH}/ontology/sessions/link`,
  events: `${BOTVIS_HTTP_BASE_PATH}/events`,
  notifications: `${BOTVIS_HTTP_BASE_PATH}/notifications`,
  projectionsRebuild: `${BOTVIS_HTTP_BASE_PATH}/projections/rebuild`,
  backupExport: `${BOTVIS_HTTP_BASE_PATH}/backup/export`,
  backupRestore: `${BOTVIS_HTTP_BASE_PATH}/backup/restore`,
  artifactById: `${BOTVIS_HTTP_BASE_PATH}/artifacts/:artifactId`,

  // Secret Vault & Cross-Device Migration (Section 14.5, 18)
  secrets: `${BOTVIS_HTTP_BASE_PATH}/secrets`,
  secretById: `${BOTVIS_HTTP_BASE_PATH}/secrets/:secretId`,
  secretAccessLogs: `${BOTVIS_HTTP_BASE_PATH}/secrets/:secretId/access-logs`,
  secretsAllAccessLogs: `${BOTVIS_HTTP_BASE_PATH}/secrets/access-logs`,
  secretsExport: `${BOTVIS_HTTP_BASE_PATH}/secrets/export`,
  secretsImportPreview: `${BOTVIS_HTTP_BASE_PATH}/secrets/import/preview`,
  secretsImport: `${BOTVIS_HTTP_BASE_PATH}/secrets/import`,
  secretsKeychainDiscover: `${BOTVIS_HTTP_BASE_PATH}/secrets/keychain/discover`,
  secretsKeychainImport: `${BOTVIS_HTTP_BASE_PATH}/secrets/keychain/import`,
  systemDataDir: `${BOTVIS_HTTP_BASE_PATH}/system/data-dir`,
  migrationExport: `${BOTVIS_HTTP_BASE_PATH}/migration/export`,
  migrationImport: `${BOTVIS_HTTP_BASE_PATH}/migration/import`,

  // Quick Commands & Execution Runs
  quickCommands: `${BOTVIS_HTTP_BASE_PATH}/quick-commands`,
  quickCommandById: `${BOTVIS_HTTP_BASE_PATH}/quick-commands/:commandId`,
  quickCommandRun: `${BOTVIS_HTTP_BASE_PATH}/quick-commands/:commandId/run`,
  quickCommandRuns: `${BOTVIS_HTTP_BASE_PATH}/quick-commands/:commandId/runs`,
  quickCommandRunById: `${BOTVIS_HTTP_BASE_PATH}/quick-command-runs/:runId`,
  quickCommandRunStop: `${BOTVIS_HTTP_BASE_PATH}/quick-command-runs/:runId/stop`,
  quickCommandRunLogs: `${BOTVIS_HTTP_BASE_PATH}/quick-command-runs/:runId/logs`,
  quickCommandRunStream: `${BOTVIS_HTTP_BASE_PATH}/quick-command-runs/:runId/stream`,
  quickCommandProposals: `${BOTVIS_HTTP_BASE_PATH}/quick-command-proposals`,
  quickCommandProposalResolve: `${BOTVIS_HTTP_BASE_PATH}/quick-command-proposals/:proposalId/resolve`,
  // Ephemeral Session Background Runs
  backgroundRuns: `${BOTVIS_HTTP_BASE_PATH}/background-runs`,
  backgroundRunById: `${BOTVIS_HTTP_BASE_PATH}/background-runs/:runId`,
  backgroundRunStop: `${BOTVIS_HTTP_BASE_PATH}/background-runs/:runId/stop`,
  backgroundRunRestart: `${BOTVIS_HTTP_BASE_PATH}/background-runs/:runId/restart`,
  backgroundRunLogs: `${BOTVIS_HTTP_BASE_PATH}/background-runs/:runId/logs`,
  backgroundRunStream: `${BOTVIS_HTTP_BASE_PATH}/background-runs/:runId/stream`,

  // Lightweight (Agentless) SSH Hosts
  sshHosts: `${BOTVIS_HTTP_BASE_PATH}/ssh-hosts`,
  sshHostById: `${BOTVIS_HTTP_BASE_PATH}/ssh-hosts/:hostId`,
  sshHostTest: `${BOTVIS_HTTP_BASE_PATH}/ssh-hosts/:hostId/test`,
  sshHostExec: `${BOTVIS_HTTP_BASE_PATH}/ssh-hosts/:hostId/exec`,

  // Built-in Local Asset Hub (PAH-compatible)
  assetHubStatus: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/status`,
  assetHubSettings: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/settings`,
  assetHubProjects: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/projects`,
  assetHubProjectSync: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/projects/sync-botvis`,
  assetHubProjectById: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/projects/:projectId`,
  assetHubPlatforms: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/platforms`,
  assetHubAssets: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/assets`,
  assetHubAssetImportPath: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/assets/import-path`,
  assetHubAssetById: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/assets/:assetId`,
  assetHubPackages: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/packages`,
  assetHubPackageById: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/packages/:packageId`,
  assetHubPackageReview: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/packages/:packageId/review`,
  assetHubPublishRecords: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/publish-records`,
  assetHubPublishRecordById: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/publish-records/:recordId`,
  assetHubMedia: `${BOTVIS_HTTP_BASE_PATH}/asset-hub/media/*`,

  // Botvis Account, Official Capability Gateway & BYOK
  accountState: `${BOTVIS_HTTP_BASE_PATH}/account/state`,
  accountOAuthStart: `${BOTVIS_HTTP_BASE_PATH}/account/oauth/start`,
  accountOAuthComplete: `${BOTVIS_HTTP_BASE_PATH}/account/oauth/complete`,
  accountApiKeyConnect: `${BOTVIS_HTTP_BASE_PATH}/account/api-key`,
  accountWalletRefresh: `${BOTVIS_HTTP_BASE_PATH}/account/wallet/refresh`,
  accountCliCredentials: `${BOTVIS_HTTP_BASE_PATH}/account/cli-credentials`,
  accountLogout: `${BOTVIS_HTTP_BASE_PATH}/account/logout`,
  capabilitiesCatalog: `${BOTVIS_HTTP_BASE_PATH}/capabilities/catalog`,
  capabilitiesConfig: `${BOTVIS_HTTP_BASE_PATH}/capabilities/config`,
  capabilitiesInvoke: `${BOTVIS_HTTP_BASE_PATH}/capabilities/invoke`,

  // GetToken Agent Provider Integration (decoupled from Botvis Credits Gateway)
  getTokenStatus: `${BOTVIS_HTTP_BASE_PATH}/providers/gettoken/status`,
  getTokenPortalLogin: `${BOTVIS_HTTP_BASE_PATH}/providers/gettoken/portal-login`,
  getTokenTest: `${BOTVIS_HTTP_BASE_PATH}/providers/gettoken/test`,
  getTokenConfigure: `${BOTVIS_HTTP_BASE_PATH}/providers/gettoken/configure`,

  // Bot Native Asset Hub
  assets: `${BOTVIS_HTTP_BASE_PATH}/assets`,
  assetById: `${BOTVIS_HTTP_BASE_PATH}/assets/:assetId`,
  assetContent: `${BOTVIS_HTTP_BASE_PATH}/assets/:assetId/content`,
  assetsBundle: `${BOTVIS_HTTP_BASE_PATH}/assets/bundle`,
  assetRelay: `${BOTVIS_HTTP_BASE_PATH}/assets/:assetId/relay`,
  assetFeishuSync: `${BOTVIS_HTTP_BASE_PATH}/assets/:assetId/feishu-sync`,

  // User Feedback & Support Replies
  feedbackList: `${BOTVIS_HTTP_BASE_PATH}/feedback`,
  feedbackReply: `${BOTVIS_HTTP_BASE_PATH}/feedback/:feedbackId/reply`,
  feedbackMarkRead: `${BOTVIS_HTTP_BASE_PATH}/feedback/:feedbackId/read`,
} as const;

export type BotvisHttpRoute = (typeof BOTVIS_HTTP_ROUTES)[keyof typeof BOTVIS_HTTP_ROUTES];
