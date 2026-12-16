//go:build darwin

package updater

import (
	"net/url"
	"testing"
)

func TestParseScutilProxyOutputAndResolution(t *testing.T) {
	raw := `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : 169.254.0.0/16
    2 : internal.corp.example
  }
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7891
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7892
  SOCKSProxy : 127.0.0.1
}`

	settings := parseScutilProxyOutput(raw)

	httpsTarget, _ := url.Parse("https://botvis.dev/api/v1/updates/latest")
	if got := settings.proxyForURL(httpsTarget); got == nil || got.String() != "http://127.0.0.1:7891" {
		t.Fatalf("https proxy = %v, want http://127.0.0.1:7891", got)
	}

	httpTarget, _ := url.Parse("http://downloads.botvis.dev/latest.json")
	if got := settings.proxyForURL(httpTarget); got == nil || got.String() != "http://127.0.0.1:7890" {
		t.Fatalf("http proxy = %v, want http://127.0.0.1:7890", got)
	}

	for _, bypassed := range []string{
		"http://127.0.0.1:8080/test",
		"http://localhost:3000/test",
		"https://printer.local/status",
		"https://internal.corp.example/api",
		"http://169.254.10.20/meta",
	} {
		u, _ := url.Parse(bypassed)
		if got := settings.proxyForURL(u); got != nil {
			t.Fatalf("expected %s to bypass proxy, got %v", bypassed, got)
		}
	}

	// Falls back to SOCKS5 when HTTP/HTTPS proxies are disabled.
	socksOnly := parseScutilProxyOutput(`<dictionary> {
  HTTPEnable : 0
  HTTPSEnable : 0
  SOCKSEnable : 1
  SOCKSPort : 1080
  SOCKSProxy : 127.0.0.1
}`)
	if got := socksOnly.proxyForURL(httpsTarget); got == nil || got.String() != "socks5://127.0.0.1:1080" {
		t.Fatalf("socks fallback = %v, want socks5://127.0.0.1:1080", got)
	}
}
