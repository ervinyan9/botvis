//go:build darwin

package updater

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

const darwinProxyCacheTTL = 10 * time.Second

type darwinProxySettings struct {
	httpEnabled  bool
	httpHost     string
	httpPort     int
	httpsEnabled bool
	httpsHost    string
	httpsPort    int
	socksEnabled bool
	socksHost    string
	socksPort    int
	exceptions   []string
}

var (
	darwinProxyMu       sync.Mutex
	darwinProxyCached   darwinProxySettings
	darwinProxyCachedAt time.Time
)

func resolveProxyURL(req *http.Request) (*url.URL, error) {
	if envURL, err := http.ProxyFromEnvironment(req); envURL != nil || err != nil {
		return envURL, err
	}
	if req == nil || req.URL == nil {
		return nil, nil
	}
	host := req.URL.Hostname()
	if isLoopbackOrLocalHost(host) {
		return nil, nil
	}
	settings := loadDarwinSystemProxy()
	return settings.proxyForURL(req.URL), nil
}

func loadDarwinSystemProxy() darwinProxySettings {
	darwinProxyMu.Lock()
	defer darwinProxyMu.Unlock()

	if time.Since(darwinProxyCachedAt) < darwinProxyCacheTTL {
		return darwinProxyCached
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "scutil", "--proxy").Output()
	if err == nil {
		darwinProxyCached = parseScutilProxyOutput(string(out))
	} else {
		darwinProxyCached = darwinProxySettings{}
	}
	darwinProxyCachedAt = time.Now()
	return darwinProxyCached
}

func parseScutilProxyOutput(raw string) darwinProxySettings {
	var s darwinProxySettings
	inExceptions := false
	for _, line := range strings.Split(raw, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if inExceptions {
			if trimmed == "}" {
				inExceptions = false
				continue
			}
			if _, val, ok := strings.Cut(trimmed, " : "); ok {
				if entry := strings.TrimSpace(val); entry != "" {
					s.exceptions = append(s.exceptions, entry)
				}
			}
			continue
		}
		key, val, ok := strings.Cut(trimmed, " : ")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		val = strings.TrimSpace(val)
		switch key {
		case "ExceptionsList":
			if strings.Contains(val, "<array>") {
				inExceptions = true
			}
		case "HTTPEnable":
			s.httpEnabled = val == "1"
		case "HTTPProxy":
			s.httpHost = val
		case "HTTPPort":
			if p, err := strconv.Atoi(val); err == nil && p > 0 && p <= 65535 {
				s.httpPort = p
			}
		case "HTTPSEnable":
			s.httpsEnabled = val == "1"
		case "HTTPSProxy":
			s.httpsHost = val
		case "HTTPSPort":
			if p, err := strconv.Atoi(val); err == nil && p > 0 && p <= 65535 {
				s.httpsPort = p
			}
		case "SOCKSEnable":
			s.socksEnabled = val == "1"
		case "SOCKSProxy":
			s.socksHost = val
		case "SOCKSPort":
			if p, err := strconv.Atoi(val); err == nil && p > 0 && p <= 65535 {
				s.socksPort = p
			}
		}
	}
	return s
}

func (s darwinProxySettings) proxyForURL(target *url.URL) *url.URL {
	if target == nil {
		return nil
	}
	host := strings.ToLower(strings.TrimSpace(target.Hostname()))
	if host == "" || isLoopbackOrLocalHost(host) || s.isBypassed(host) {
		return nil
	}
	scheme := strings.ToLower(target.Scheme)
	if scheme == "https" && s.httpsEnabled && s.httpsHost != "" && s.httpsPort > 0 {
		return &url.URL{
			Scheme: "http",
			Host:   net.JoinHostPort(s.httpsHost, strconv.Itoa(s.httpsPort)),
		}
	}
	if scheme == "http" && s.httpEnabled && s.httpHost != "" && s.httpPort > 0 {
		return &url.URL{
			Scheme: "http",
			Host:   net.JoinHostPort(s.httpHost, strconv.Itoa(s.httpPort)),
		}
	}
	if s.socksEnabled && s.socksHost != "" && s.socksPort > 0 {
		return &url.URL{
			Scheme: "socks5",
			Host:   net.JoinHostPort(s.socksHost, strconv.Itoa(s.socksPort)),
		}
	}
	return nil
}

func (s darwinProxySettings) isBypassed(host string) bool {
	ip := net.ParseIP(host)
	for _, rawPattern := range s.exceptions {
		pattern := strings.ToLower(strings.TrimSpace(rawPattern))
		if pattern == "" {
			continue
		}
		if pattern == host {
			return true
		}
		if strings.HasPrefix(pattern, "*.") {
			suffix := pattern[1:] // ".local"
			if strings.HasSuffix(host, suffix) {
				return true
			}
		}
		if ip != nil && strings.Contains(pattern, "/") {
			if _, network, err := net.ParseCIDR(pattern); err == nil && network.Contains(ip) {
				return true
			}
		}
	}
	return false
}

func isLoopbackOrLocalHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "" || h == "localhost" || strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".local") {
		return true
	}
	if ip := net.ParseIP(h); ip != nil && ip.IsLoopback() {
		return true
	}
	return false
}
