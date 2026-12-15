package vault

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yaakua/botvis/apps/desktop-wails/internal/domain"
	"github.com/yaakua/botvis/apps/desktop-wails/internal/store"
)

func openVaultTestEnv(t *testing.T) (*store.Store, *Service, string) {
	t.Helper()
	dataDir := t.TempDir()
	st, err := store.Open(context.Background(), store.Options{
		DataDir: dataDir,
		DBPath:  filepath.Join(dataDir, "state", "botvis.db"),
	})
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	vaultPath := filepath.Join(dataDir, "vault", "secrets.vault.enc")
	svc := NewService(st, Options{VaultPath: vaultPath})
	return st, svc, vaultPath
}

func TestVaultEncryptPermissionsAndEphemeralResolve(t *testing.T) {
	ctx := context.Background()
	_, svc, vaultPath := openVaultTestEnv(t)

	botA := "bot-a"
	botB := "bot-b"
	skillDeploy := "skill-deploy"
	plaintext := "cf_live_super_secret_token_987654321"

	sec, err := svc.CreateSecret(ctx, domain.CreateSecretInput{
		Key:             "cloudflare/api-token",
		Label:           "Cloudflare API Token",
		Value:           plaintext,
		Kind:            "token",
		Scope:           "bot",
		BotID:           &botA,
		AllowedBotIDs:   []string{botA},
		AllowedSkillIDs: []string{skillDeploy},
		RequireApproval: true,
	})
	if err != nil {
		t.Fatalf("CreateSecret failed: %v", err)
	}
	if sec.SecretRef != "secret://cloudflare/api-token" {
		t.Fatalf("unexpected secretRef: %q", sec.SecretRef)
	}

	// Verify file/dir permissions and that plaintext never appears on disk.
	dirInfo, err := os.Stat(filepath.Dir(vaultPath))
	if err != nil || dirInfo.Mode().Perm() != 0o700 {
		t.Fatalf("expected vault dir 0700, got %v err=%v", dirInfo.Mode().Perm(), err)
	}
	fileInfo, err := os.Stat(vaultPath)
	if err != nil || fileInfo.Mode().Perm() != 0o600 {
		t.Fatalf("expected vault file 0600, got %v err=%v", fileInfo.Mode().Perm(), err)
	}
	rawDisk, err := os.ReadFile(vaultPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawDisk), plaintext) {
		t.Fatalf("plaintext secret leaked into vault file on disk")
	}

	// Wrong bot is denied.
	if _, err := svc.ResolveSecret(ctx, domain.ResolveSecretInput{
		SecretRef: sec.SecretRef,
		BotID:     &botB,
		SkillID:   &skillDeploy,
		Approved:  true,
	}); err == nil {
		t.Fatalf("expected wrong bot resolution to be denied")
	}

	// Unapproved call is denied when requireApproval=true.
	if _, err := svc.ResolveSecret(ctx, domain.ResolveSecretInput{
		SecretRef: sec.SecretRef,
		BotID:     &botA,
		SkillID:   &skillDeploy,
		Approved:  false,
	}); err == nil {
		t.Fatalf("expected unapproved resolution to be denied")
	}

	// Authorized + approved call succeeds and redactor scrubs output.
	resolved, err := svc.ResolveSecret(ctx, domain.ResolveSecretInput{
		SecretRef: sec.SecretRef,
		BotID:     &botA,
		SkillID:   &skillDeploy,
		Approved:  true,
	})
	if err != nil {
		t.Fatalf("expected authorized resolution to succeed: %v", err)
	}
	if resolved.Value != plaintext {
		t.Fatalf("decrypted value mismatch")
	}
	scrubbed := resolved.Redact("curl -H 'Authorization: " + plaintext + "' https://api.cloudflare.com")
	if strings.Contains(scrubbed, plaintext) || !strings.Contains(scrubbed, "[REDACTED:cloudflare/api-token]") {
		t.Fatalf("redactor failed to scrub secret: %q", scrubbed)
	}

	// Verify audit logs recorded create, denies, and resolve without plaintext.
	logs, err := svc.ListSecretAccessLogs(ctx, sec.ID, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) < 4 {
		t.Fatalf("expected >=4 access logs (create, 2x deny, resolve), got %d", len(logs))
	}
	for _, l := range logs {
		if l.Reason != nil && strings.Contains(*l.Reason, plaintext) {
			t.Fatalf("plaintext leaked into access log")
		}
	}
}

func TestVaultEncryptedExportImportAndDotEnvStrategies(t *testing.T) {
	ctx := context.Background()
	_, srcVault, _ := openVaultTestEnv(t)

	_, err := srcVault.CreateSecret(ctx, domain.CreateSecretInput{
		Key:   "openai/api-key",
		Label: "OpenAI Key",
		Value: "sk-test-1234567890abcdef1234",
		Kind:  "api_key",
		Scope: "global",
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = srcVault.CreateSecret(ctx, domain.CreateSecretInput{
		Key:   "db/password",
		Label: "DB Password",
		Value: "s3cr3t-db-pass!",
		Kind:  "password",
		Scope: "global",
	})
	if err != nil {
		t.Fatal(err)
	}

	exported, err := srcVault.ExportVault(ctx, "migration-pass-2026")
	if err != nil {
		t.Fatalf("ExportVault failed: %v", err)
	}
	if exported.Envelope.Format != "botvis-vault-enc-v1" || exported.Envelope.KDF != "scrypt" || exported.Envelope.SecretCount != 2 {
		t.Fatalf("unexpected export envelope: %+v", exported.Envelope)
	}
	envJSON, err := json.Marshal(exported.Envelope)
	if err != nil {
		t.Fatal(err)
	}

	// Import into a brand new vault with its own local master key.
	_, dstVault, _ := openVaultTestEnv(t)

	// Wrong passphrase fails.
	if _, err := dstVault.PreviewImportVault(ctx, domain.ImportVaultInput{
		Format:     "botvis_vault",
		Payload:    string(envJSON),
		Passphrase: "wrong-password",
	}); err == nil {
		t.Fatalf("expected wrong passphrase preview to fail")
	}

	preview, err := dstVault.PreviewImportVault(ctx, domain.ImportVaultInput{
		Format:     "botvis_vault",
		Payload:    string(envJSON),
		Passphrase: "migration-pass-2026",
		Strategy:   "skip",
	})
	if err != nil {
		t.Fatalf("PreviewImportVault failed: %v", err)
	}
	if preview.Total != 2 || preview.NewCount != 2 || preview.ConflictCount != 0 {
		t.Fatalf("unexpected preview counts: %+v", preview)
	}

	res, err := dstVault.ImportVault(ctx, domain.ImportVaultInput{
		Format:     "botvis_vault",
		Payload:    string(envJSON),
		Passphrase: "migration-pass-2026",
		Strategy:   "skip",
	})
	if err != nil || res.Imported != 2 {
		t.Fatalf("ImportVault failed: res=%+v err=%v", res, err)
	}

	resolved, err := dstVault.ResolveSecret(ctx, domain.ResolveSecretInput{SecretRef: "secret://db/password"})
	if err != nil || resolved.Value != "s3cr3t-db-pass!" {
		t.Fatalf("re-encrypted secret value mismatch: val=%q err=%v", resolved.Value, err)
	}

	// Test .env import with skip, rename, and overwrite strategies.
	dotenv := "# Production env\nexport DB_URL=\"postgres://user:pass@host/db\"\ndb/password=new-overwritten-pass\n"
	prevDot, err := dstVault.PreviewImportVault(ctx, domain.ImportVaultInput{
		Format:   "dotenv",
		Payload:  dotenv,
		Strategy: "rename",
	})
	if err != nil {
		t.Fatalf("dotenv preview failed: %v", err)
	}
	if prevDot.ConflictCount != 1 || prevDot.NewCount != 1 {
		t.Fatalf("unexpected dotenv preview: %+v", prevDot)
	}

	resRename, err := dstVault.ImportVault(ctx, domain.ImportVaultInput{
		Format:   "dotenv",
		Payload:  dotenv,
		Strategy: "rename",
	})
	if err != nil || resRename.Imported != 1 || resRename.Renamed != 1 {
		t.Fatalf("dotenv rename import failed: res=%+v err=%v", resRename, err)
	}

	renamedSec, err := dstVault.ResolveSecret(ctx, domain.ResolveSecretInput{SecretRef: "secret://db/password-imported"})
	if err != nil || renamedSec.Value != "new-overwritten-pass" {
		t.Fatalf("expected renamed secret to hold new value: %q err=%v", renamedSec.Value, err)
	}

	resOverwrite, err := dstVault.ImportVault(ctx, domain.ImportVaultInput{
		Format:   "dotenv",
		Payload:  "db/password=final-pass\n",
		Strategy: "overwrite",
	})
	if err != nil || resOverwrite.Overwritten != 1 {
		t.Fatalf("dotenv overwrite import failed: res=%+v err=%v", resOverwrite, err)
	}
	overSec, err := dstVault.ResolveSecret(ctx, domain.ResolveSecretInput{SecretRef: "secret://db/password"})
	if err != nil || overSec.Value != "final-pass" {
		t.Fatalf("expected overwritten secret value 'final-pass', got %q err=%v", overSec.Value, err)
	}

	// JSON nested config import extracts credentials and skips non-secret config fields
	jsonPayload := `{"cdn":{"enabled":true,"zoneId":"zone-123","secretId":"AKID_GO_1","secretKey":"SK_GO_2"}}`
	prevJSON, err := dstVault.PreviewImportVault(ctx, domain.ImportVaultInput{
		Format:   "json",
		Payload:  jsonPayload,
		Strategy: "skip",
	})
	if err != nil || prevJSON.Total != 2 {
		t.Fatalf("json preview failed: prev=%+v err=%v", prevJSON, err)
	}
	resJSON, err := dstVault.ImportVault(ctx, domain.ImportVaultInput{
		Format:   "json",
		Payload:  jsonPayload,
		Strategy: "skip",
	})
	if err != nil || resJSON.Imported != 2 {
		t.Fatalf("json import failed: res=%+v err=%v", resJSON, err)
	}
	resolvedJSON, err := dstVault.ResolveSecret(ctx, domain.ResolveSecretInput{SecretRef: "secret://cdn/secret_id"})
	if err != nil || resolvedJSON.Value != "AKID_GO_1" {
		t.Fatalf("expected JSON imported secret AKID_GO_1, got %q err=%v", resolvedJSON.Value, err)
	}

	// macOS Keychain dump parser & system filter
	dump := "keychain: \"/Users/test/Library/Keychains/login.keychain-db\"\n" +
		"class: \"genp\"\n" +
		"attributes:\n" +
		"    \"svce\"<blob>=\"com.apple.network\"\n" +
		"    \"acct\"<blob>=\"user\"\n" +
		"keychain: \"/Users/test/Library/Keychains/login.keychain-db\"\n" +
		"class: \"genp\"\n" +
		"attributes:\n" +
		"    \"svce\"<blob>=\"mirasim-tencent-100030430473-edgeone\"\n" +
		"    \"acct\"<blob>=\"TENCENT_EDGEONE_SECRET_ID\"\n"
	parsedKC := parseMacOsKeychainDump(dump)
	if len(parsedKC) != 2 {
		t.Fatalf("expected 2 parsed keychain items, got %d", len(parsedKC))
	}
	if !isSystemKeychainItem(parsedKC[0].Service) || isSystemKeychainItem(parsedKC[1].Service) {
		t.Fatalf("unexpected system classification: %+v", parsedKC)
	}
}

func TestVaultMigratesLegacyNodeSchemaAndReadsLegacyRecords(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	dbPath := filepath.Join(dataDir, "state", "botvis.db")
	vaultDir := filepath.Join(dataDir, "vault")
	vaultPath := filepath.Join(vaultDir, "secrets.vault.enc")

	if err := os.MkdirAll(filepath.Dir(dbPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(vaultDir, 0o700); err != nil {
		t.Fatal(err)
	}

	// Simulate an older Node-created secret_metadata table (no secret_ref column).
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rawDB.ExecContext(ctx, `
		CREATE TABLE secret_metadata (
			id TEXT PRIMARY KEY,
			key TEXT NOT NULL UNIQUE,
			label TEXT NOT NULL,
			kind TEXT NOT NULL DEFAULT 'other',
			scope TEXT NOT NULL DEFAULT 'global',
			bot_id TEXT,
			project_id TEXT,
			allowed_bot_ids TEXT NOT NULL DEFAULT '[]',
			allowed_skill_ids TEXT NOT NULL DEFAULT '[]',
			require_approval INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			last_used_at TEXT
		);
		INSERT INTO secret_metadata (id, key, label, kind, scope, created_at, updated_at)
		VALUES ('sec_legacy_node', 'legacy/api-key', 'Legacy API Key', 'api_key', 'global', '2026-12-04T09:00:00Z', '2026-12-04T09:00:00Z');
	`); err != nil {
		_ = rawDB.Close()
		t.Fatal(err)
	}
	_ = rawDB.Close()

	// Write a legacy Node secrets.vault.enc (records[id], AES-GCM with empty AAD).
	masterKeyHex := "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
	masterKey, err := hex.DecodeString(masterKeyHex)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(vaultDir, ".master.key"), []byte(masterKeyHex+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	iv, tag, ct, err := encryptAESGCM(masterKey, []byte("legacy_node_plaintext"), nil)
	if err != nil {
		t.Fatal(err)
	}
	legacyPayload, err := json.Marshal(map[string]any{
		"format": "botvis-local-vault-v1",
		"records": map[string]any{
			"sec_legacy_node": map[string]any{
				"ivBase64":         base64.StdEncoding.EncodeToString(iv),
				"authTagBase64":    base64.StdEncoding.EncodeToString(tag),
				"ciphertextBase64": base64.StdEncoding.EncodeToString(ct),
				"updatedAt":        "2026-12-04T09:00:00Z",
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(vaultPath, legacyPayload, 0o600); err != nil {
		t.Fatal(err)
	}

	// Opening the Go store must add and backfill secret_metadata.secret_ref.
	st, err := store.Open(ctx, store.Options{DataDir: dataDir, DBPath: dbPath})
	if err != nil {
		t.Fatalf("store.Open failed on legacy Node DB: %v", err)
	}
	defer func() { _ = st.Close() }()

	svc := NewService(st, Options{VaultPath: vaultPath})
	metas, err := svc.ListSecrets(ctx, domain.SecretFilter{})
	if err != nil || len(metas) != 1 || metas[0].SecretRef != "secret://legacy/api-key" {
		t.Fatalf("expected backfilled secret_ref, got metas=%+v err=%v", metas, err)
	}

	// Go must resolve the legacy Node record, and creating a new secret must not wipe it.
	if _, err := svc.CreateSecret(ctx, domain.CreateSecretInput{
		Key:   "go/new-secret",
		Value: "go_secret_value",
		Scope: "global",
	}); err != nil {
		t.Fatalf("CreateSecret failed: %v", err)
	}

	legacyResolved, err := svc.ResolveSecret(ctx, domain.ResolveSecretInput{SecretRef: "secret://legacy/api-key"})
	if err != nil || legacyResolved.Value != "legacy_node_plaintext" {
		t.Fatalf("expected legacy Node record to remain resolvable, got val=%q err=%v", legacyResolved.Value, err)
	}
	goResolved, err := svc.ResolveSecret(ctx, domain.ResolveSecretInput{SecretRef: "secret://go/new-secret"})
	if err != nil || goResolved.Value != "go_secret_value" {
		t.Fatalf("expected new Go secret to resolve, got val=%q err=%v", goResolved.Value, err)
	}

	// Metadata-only row without an encrypted entry in secrets.vault.enc reports HasValue=false until populated.
	if _, err := st.DB().ExecContext(ctx, `
		INSERT INTO secret_metadata (id, key, secret_ref, label, kind, scope, created_at, updated_at)
		VALUES ('sec_empty_go', 'missing/go-key', 'secret://missing/go-key', 'Missing Go Key', 'api_key', 'global', '2026-12-04T09:00:00Z', '2026-12-04T09:00:00Z')
	`); err != nil {
		t.Fatal(err)
	}
	listed, err := svc.ListSecrets(ctx, domain.SecretFilter{})
	if err != nil {
		t.Fatal(err)
	}
	hasByKey := map[string]bool{}
	for _, m := range listed {
		hasByKey[m.Key] = m.HasValue
	}
	if !hasByKey["legacy/api-key"] || !hasByKey["go/new-secret"] || hasByKey["missing/go-key"] {
		t.Fatalf("unexpected HasValue map: %+v", hasByKey)
	}
	newVal := "restored_go_secret"
	updated, err := svc.UpdateSecret(ctx, "sec_empty_go", domain.UpdateSecretInput{Value: &newVal})
	if err != nil || !updated.HasValue {
		t.Fatalf("expected UpdateSecret to set HasValue=true, got %+v err=%v", updated, err)
	}

	// Secret expiration lifecycle: default nil, expiresInDays, YYYY-MM-DD, expired rejection, and clear.
	days := 30
	expByDays, err := svc.CreateSecret(ctx, domain.CreateSecretInput{
		Key:           "go/exp-days",
		Value:         "days-val",
		Scope:         "global",
		ExpiresInDays: &days,
	})
	if err != nil || expByDays.ExpiresAt == nil || *expByDays.ExpiresAt == "" {
		t.Fatalf("expected ExpiresAt from ExpiresInDays, got %+v err=%v", expByDays, err)
	}

	pastDate := "2020-01-15"
	expiredSec, err := svc.CreateSecret(ctx, domain.CreateSecretInput{
		Key:       "go/exp-past",
		Value:     "expired-val",
		Scope:     "global",
		ExpiresAt: &pastDate,
	})
	if err != nil || expiredSec.ExpiresAt == nil || !strings.HasPrefix(*expiredSec.ExpiresAt, "2020-01-15T23:59:59.999") {
		t.Fatalf("expected normalized end-of-day ExpiresAt, got %+v err=%v", expiredSec, err)
	}
	if _, err := svc.ResolveSecret(ctx, domain.ResolveSecretInput{SecretRef: expiredSec.SecretRef}); err == nil || !strings.Contains(err.Error(), "expired on 2020-01-15") {
		t.Fatalf("expected expired secret resolution to fail with expiration notice, got err=%v", err)
	}

	var updateWithDateAndNullDays domain.UpdateSecretInput
	if err := json.Unmarshal([]byte(`{"expiresAt":"2099-06-30","expiresInDays":null}`), &updateWithDateAndNullDays); err != nil {
		t.Fatal(err)
	}
	renewed, err := svc.UpdateSecret(ctx, expiredSec.ID, updateWithDateAndNullDays)
	if err != nil || renewed.ExpiresAt == nil || !strings.HasPrefix(*renewed.ExpiresAt, "2099-06-30") {
		t.Fatalf("expected explicit expiresAt to win over null expiresInDays, got %+v err=%v", renewed, err)
	}
	if res, err := svc.ResolveSecret(ctx, domain.ResolveSecretInput{SecretRef: expiredSec.SecretRef}); err != nil || res.Value != "expired-val" {
		t.Fatalf("expected renewed secret to resolve, got val=%q err=%v", res.Value, err)
	}

	var clearInput domain.UpdateSecretInput
	if err := json.Unmarshal([]byte(`{"expiresAt":null}`), &clearInput); err != nil {
		t.Fatal(err)
	}
	cleared, err := svc.UpdateSecret(ctx, expiredSec.ID, clearInput)
	if err != nil || cleared.ExpiresAt != nil {
		t.Fatalf("expected expiresAt:null to clear expiration, got %+v err=%v", cleared, err)
	}
}
