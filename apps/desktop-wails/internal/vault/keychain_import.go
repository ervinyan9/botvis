package vault

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os/exec"
	"os/user"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/yaakua/botvis/apps/desktop-wails/internal/domain"
)

type parsedKeychainGenericItem struct {
	Service     string
	Account     string
	Label       string
	Description *string
}

var (
	jsonSecretFieldRe = regexp.MustCompile(`(?i)secret|token|api[_-]?key|access[_-]?key|private[_-]?key|pass(?:word)?|pwd|auth|cred|cookie|cert|signature|webhook|dsn|connection[_-]?string|key$`)
	camelSplitRe      = regexp.MustCompile(`([a-z0-9])([A-Z])`)
	nonKeySegRe       = regexp.MustCompile(`[^a-z0-9_-]+`)
	nonPathSegRe      = regexp.MustCompile(`[^a-z0-9/_-]+`)
	multiSlashRe      = regexp.MustCompile(`/{2,}`)
	uuidServiceRe     = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	classGenpRe       = regexp.MustCompile(`(?m)^\s*class:\s*"([^"]+)"`)
	hexBlobRe         = regexp.MustCompile(`^0x([0-9A-Fa-f]+)(?:\s|$)`)
	quotedBlobRe      = regexp.MustCompile(`^"((?:\\.|[^"\\])*)"`)
	octalEscapeRe     = regexp.MustCompile(`\\([0-7]{3})`)
)

var systemKeychainPrefixes = []string{
	"com.apple.",
	"apple ",
	"appleid",
	"icloud",
	"airport",
	"wi-fi",
	"wifi",
	"cloudkit",
	"homekit",
	"findmy",
	"handoff",
	"continuity",
	"apsd",
	"ids:",
	"safari",
	"facetime",
	"imessage",
	"siri",
	"time machine",
	"timemachine",
	"kerberos",
	"login.keychain",
	"com.microsoft.oneauth",
	"com.microsoft.adal",
	"com.microsoft.identity",
	"com.google.chrome",
	"chrome safe storage",
	"chromium safe storage",
	"brave safe storage",
	"edge safe storage",
	"electron safe storage",
	"slack safe storage",
	"code safe storage",
	"cursor safe storage",
	"discord safe storage",
	"figma safe storage",
	"notion safe storage",
	"antigravity safe storage",
	"botvis-vault",
	"t3code",
}

var systemKeychainExact = map[string]bool{
	"AirPort":                           true,
	"iCloud":                            true,
	"Apple ID":                          true,
	"Apple Persistent State Encryption": true,
	"IDS":                               true,
	"Messages":                          true,
	"Mail":                              true,
	"Calendar":                          true,
	"Contacts":                          true,
	"Keychain":                          true,
	"Local Items":                       true,
}

func normalizeJSONPathSegment(seg string) string {
	s := camelSplitRe.ReplaceAllString(strings.TrimSpace(seg), "${1}_${2}")
	s = strings.ToLower(s)
	s = nonKeySegRe.ReplaceAllString(s, "_")
	return strings.Trim(s, "_")
}

func parseJSONImportEntries(payload string) ([]exportEntryPayload, []string, error) {
	var parsed any
	if err := json.Unmarshal([]byte(payload), &parsed); err != nil {
		return nil, nil, domain.NewValidationError("invalid JSON payload: %v", err)
	}
	warnings := []string{
		"Plaintext JSON credentials will be encrypted into the local vault; review keys before importing.",
	}

	if arr, ok := parsed.([]any); ok {
		entries := []exportEntryPayload{}
		for _, raw := range arr {
			obj, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			rawKey, _ := obj["key"].(string)
			rawVal, _ := obj["value"].(string)
			key := normalizeSecretKey(rawKey)
			if key == "" || rawVal == "" {
				continue
			}
			label, _ := obj["label"].(string)
			if strings.TrimSpace(label) == "" {
				label = key
			}
			kind, _ := obj["kind"].(string)
			if strings.TrimSpace(kind) == "" {
				kind = inferSecretKind(key)
			}
			scope, _ := obj["scope"].(string)
			if scope != "bot" && scope != "project" {
				scope = "global"
			}
			entries = append(entries, exportEntryPayload{
				Key:   key,
				Label: strings.TrimSpace(label),
				Kind:  kind,
				Scope: scope,
				Value: rawVal,
			})
		}
		return entries, warnings, nil
	}

	rootObj, ok := parsed.(map[string]any)
	if !ok {
		return nil, warnings, domain.NewValidationError("JSON payload must be an object or array of { key, value } entries")
	}

	type leafCandidate struct {
		pathSegments []string
		value        string
		isSecretLike bool
	}
	leaves := []leafCandidate{}
	maxDepth := 0

	var walk func(node map[string]any, prefix []string)
	walk = func(node map[string]any, prefix []string) {
		keys := make([]string, 0, len(node))
		for k := range node {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			trimmedKey := strings.TrimSpace(k)
			if trimmedKey == "" {
				continue
			}
			nextPath := append(append([]string{}, prefix...), trimmedKey)
			switch v := node[k].(type) {
			case string:
				if strings.TrimSpace(v) == "" {
					continue
				}
				if len(nextPath) > maxDepth {
					maxDepth = len(nextPath)
				}
				joined := strings.Join(nextPath, ".")
				isSecret := jsonSecretFieldRe.MatchString(trimmedKey) ||
					jsonSecretFieldRe.MatchString(joined) ||
					strings.Contains(v, "PRIVATE KEY-----")
				leaves = append(leaves, leafCandidate{
					pathSegments: nextPath,
					value:        v,
					isSecretLike: isSecret,
				})
			case map[string]any:
				walk(v, nextPath)
			}
		}
	}
	walk(rootObj, nil)

	secretLeaves := []leafCandidate{}
	for _, leaf := range leaves {
		if leaf.isSecretLike {
			secretLeaves = append(secretLeaves, leaf)
		}
	}
	useOnlySecret := maxDepth > 1 && len(secretLeaves) > 0 && len(secretLeaves) < len(leaves)
	selected := leaves
	if useOnlySecret {
		selected = secretLeaves
		warnings = append(warnings, fmt.Sprintf(
			"Detected nested JSON config: extracted %d credential field(s) and skipped %d non-secret config field(s).",
			len(secretLeaves),
			len(leaves)-len(secretLeaves),
		))
	}

	entries := []exportEntryPayload{}
	seen := map[string]bool{}
	for _, leaf := range selected {
		segs := make([]string, 0, len(leaf.pathSegments))
		for _, seg := range leaf.pathSegments {
			n := normalizeJSONPathSegment(seg)
			if n != "" {
				segs = append(segs, n)
			}
		}
		if len(segs) == 0 {
			continue
		}
		key := normalizeSecretKey(strings.Join(segs, "/"))
		if key == "" || seen[key] {
			continue
		}
		seen[key] = true
		label := strings.Join(leaf.pathSegments, ".")
		entries = append(entries, exportEntryPayload{
			Key:   key,
			Label: label,
			Kind:  inferSecretKind(key + " " + label),
			Scope: "global",
			Value: leaf.value,
		})
	}
	return entries, warnings, nil
}

func decodeKeychainBlobValue(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "<NULL>" {
		return ""
	}
	if m := hexBlobRe.FindStringSubmatch(trimmed); len(m) == 2 {
		if b, err := hex.DecodeString(m[1]); err == nil {
			s := strings.TrimRight(string(b), "\x00")
			if strings.TrimSpace(s) != "" {
				return s
			}
		}
	}
	if m := quotedBlobRe.FindStringSubmatch(trimmed); len(m) == 2 {
		s := octalEscapeRe.ReplaceAllStringFunc(m[1], func(tok string) string {
			v, err := strconv.ParseInt(tok[1:], 8, 32)
			if err != nil {
				return tok
			}
			return string(rune(v))
		})
		s = strings.ReplaceAll(s, `\"`, `"`)
		s = strings.ReplaceAll(s, `\\`, `\`)
		return s
	}
	return ""
}

func parseMacOsKeychainDump(dumpText string) []parsedKeychainGenericItem {
	parts := strings.Split(dumpText, "keychain: ")
	if len(parts) <= 1 {
		return nil
	}
	items := []parsedKeychainGenericItem{}
	seen := map[string]bool{}
	for _, block := range parts[1:] {
		cm := classGenpRe.FindStringSubmatch(block)
		if len(cm) != 2 || cm[1] != "genp" {
			continue
		}
		var service, account, label, desc string
		for _, rawLine := range strings.Split(strings.ReplaceAll(block, "\r\n", "\n"), "\n") {
			line := strings.TrimSpace(rawLine)
			switch {
			case strings.HasPrefix(line, `"svce"<blob>=`):
				service = decodeKeychainBlobValue(strings.TrimPrefix(line, `"svce"<blob>=`))
			case strings.HasPrefix(line, `"acct"<blob>=`):
				account = decodeKeychainBlobValue(strings.TrimPrefix(line, `"acct"<blob>=`))
			case strings.HasPrefix(line, `0x00000007 <blob>=`):
				label = decodeKeychainBlobValue(strings.TrimPrefix(line, `0x00000007 <blob>=`))
			case strings.HasPrefix(line, `"desc"<blob>=`):
				desc = decodeKeychainBlobValue(strings.TrimPrefix(line, `"desc"<blob>=`))
			}
		}
		service = strings.TrimSpace(service)
		account = strings.TrimSpace(account)
		if service == "" {
			continue
		}
		dedupe := service + "\x00" + account
		if seen[dedupe] {
			continue
		}
		seen[dedupe] = true
		label = strings.TrimSpace(label)
		if label == "" {
			label = service
		}
		var descPtr *string
		if d := strings.TrimSpace(desc); d != "" {
			descPtr = &d
		}
		items = append(items, parsedKeychainGenericItem{
			Service:     service,
			Account:     account,
			Label:       label,
			Description: descPtr,
		})
	}
	return items
}

func isSystemKeychainItem(service string) bool {
	s := strings.TrimSpace(service)
	if s == "" || systemKeychainExact[s] {
		return true
	}
	lower := strings.ToLower(s)
	for _, p := range systemKeychainPrefixes {
		if strings.HasPrefix(lower, p) {
			return true
		}
	}
	if strings.Contains(lower, "safe storage") || uuidServiceRe.MatchString(s) {
		return true
	}
	return false
}

func normalizeKeychainSeg(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = nonPathSegRe.ReplaceAllString(s, "_")
	s = strings.Trim(s, "_/")
	s = multiSlashRe.ReplaceAllString(s, "/")
	return s
}

func suggestKeychainVaultKey(service, account string) string {
	svc := normalizeKeychainSeg(service)
	acct := normalizeKeychainSeg(account)
	curUser := ""
	if u, err := user.Current(); err == nil {
		curUser = normalizeKeychainSeg(u.Username)
	}
	if acct == "" || acct == svc || acct == "default" || (curUser != "" && acct == curUser) {
		if svc == "" {
			return "keychain_secret"
		}
		return normalizeSecretKey(svc)
	}
	return normalizeSecretKey(svc + "/" + acct)
}

func (s *Service) DiscoverKeychainSecrets(ctx context.Context, filter domain.KeychainDiscoverFilter) (domain.KeychainDiscoverResult, error) {
	if runtime.GOOS != "darwin" {
		return domain.KeychainDiscoverResult{
			Supported:  false,
			Platform:   runtime.GOOS,
			Candidates: []domain.KeychainSecretCandidate{},
			Warnings:   []string{"macOS Keychain discovery is only available on macOS."},
		}, nil
	}

	runCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	out, err := exec.CommandContext(runCtx, "security", "dump-keychain").Output()
	if err != nil {
		return domain.KeychainDiscoverResult{
			Supported:  true,
			Platform:   runtime.GOOS,
			Candidates: []domain.KeychainSecretCandidate{},
			Warnings:   []string{fmt.Sprintf("Failed to inspect macOS Keychain metadata: %v", err)},
		}, nil
	}

	existingMap, err := s.existingKeyMap(ctx)
	if err != nil {
		return domain.KeychainDiscoverResult{}, err
	}

	parsed := parseMacOsKeychainDump(string(out))
	query := strings.ToLower(strings.TrimSpace(filter.Query))
	candidates := []domain.KeychainSecretCandidate{}
	filteredSystem := 0

	for _, item := range parsed {
		isSys := isSystemKeychainItem(item.Service)
		if isSys {
			filteredSystem++
			if !filter.IncludeSystem {
				continue
			}
		}
		suggestedKey := suggestKeychainVaultKey(item.Service, item.Account)
		existingID, exists := existingMap[suggestedKey]
		var existingPtr *string
		if exists {
			idCopy := existingID
			existingPtr = &idCopy
		}
		label := item.Label
		if item.Account != "" {
			label = fmt.Sprintf("%s (%s)", item.Service, item.Account)
		}
		cand := domain.KeychainSecretCandidate{
			ID:               item.Service + "::" + item.Account,
			Service:          item.Service,
			Account:          item.Account,
			Label:            label,
			Description:      item.Description,
			SuggestedKey:     suggestedKey,
			SuggestedKind:    inferSecretKind(item.Service + " " + item.Account + " " + label),
			AlreadyExists:    exists,
			ExistingSecretID: existingPtr,
			IsSystemItem:     isSys,
		}
		if query != "" {
			desc := ""
			if cand.Description != nil {
				desc = *cand.Description
			}
			hay := strings.ToLower(cand.Service + " " + cand.Account + " " + cand.Label + " " + desc + " " + cand.SuggestedKey + " " + cand.SuggestedKind)
			if !strings.Contains(hay, query) {
				continue
			}
		}
		candidates = append(candidates, cand)
	}

	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].IsSystemItem != candidates[j].IsSystemItem {
			return !candidates[i].IsSystemItem
		}
		if candidates[i].AlreadyExists != candidates[j].AlreadyExists {
			return !candidates[i].AlreadyExists
		}
		if candidates[i].Service != candidates[j].Service {
			return candidates[i].Service < candidates[j].Service
		}
		return candidates[i].Account < candidates[j].Account
	})

	return domain.KeychainDiscoverResult{
		Supported:           true,
		Platform:            runtime.GOOS,
		Candidates:          candidates,
		TotalScanned:        len(parsed),
		FilteredSystemCount: filteredSystem,
		Warnings:            []string{},
	}, nil
}

func (s *Service) ImportKeychainSecrets(ctx context.Context, input domain.KeychainImportInput) (domain.VaultImportResult, error) {
	if runtime.GOOS != "darwin" {
		return domain.VaultImportResult{}, domain.NewValidationError("macOS Keychain import is only available on macOS")
	}
	if len(input.Items) == 0 {
		return domain.VaultImportResult{}, domain.NewValidationError("At least one Keychain item must be selected for import")
	}

	defaultScope := "global"
	if input.DefaultScope == "bot" || input.DefaultScope == "project" {
		defaultScope = input.DefaultScope
	}
	warnings := []string{}
	entries := []exportEntryPayload{}

	for _, item := range input.Items {
		service := strings.TrimSpace(item.Service)
		account := strings.TrimSpace(item.Account)
		if service == "" {
			continue
		}
		args := []string{"find-generic-password", "-s", service}
		if account != "" {
			args = append(args, "-a", account)
		}
		args = append(args, "-w")
		runCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		out, err := exec.CommandContext(runCtx, "security", args...).Output()
		cancel()
		if err != nil {
			warnings = append(warnings, fmt.Sprintf("Failed to read Keychain item %q: %v", service, err))
			continue
		}
		val := strings.TrimRight(string(out), "\r\n")
		if val == "" {
			warnings = append(warnings, fmt.Sprintf("Skipped %q: empty secret value.", service))
			continue
		}
		key := normalizeSecretKey(item.Key)
		if key == "" {
			key = suggestKeychainVaultKey(service, account)
		}
		label := strings.TrimSpace(item.Label)
		if label == "" {
			if account != "" {
				label = fmt.Sprintf("%s (%s)", service, account)
			} else {
				label = service
			}
		}
		scope := item.Scope
		if scope != "bot" && scope != "project" && scope != "global" {
			scope = defaultScope
		}
		botID := item.BotID
		if scope == "bot" && botID == nil {
			botID = input.DefaultBotID
		}
		projectID := item.ProjectID
		if scope == "project" && projectID == nil {
			projectID = input.DefaultProjectID
		}
		kind := strings.TrimSpace(item.Kind)
		if kind == "" {
			kind = inferSecretKind(service + " " + account + " " + label)
		}
		entries = append(entries, exportEntryPayload{
			Key:       key,
			Label:     label,
			Kind:      kind,
			Scope:     scope,
			BotID:     botID,
			ProjectID: projectID,
			Value:     val,
		})
	}

	return s.importEntries(ctx, "keychain", entries, warnings, input.Strategy)
}
