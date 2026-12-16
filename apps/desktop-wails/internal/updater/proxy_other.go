//go:build !darwin

package updater

import (
	"net/http"
	"net/url"
)

func resolveProxyURL(req *http.Request) (*url.URL, error) {
	return http.ProxyFromEnvironment(req)
}
