package dingtalklogin

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestConfigFromEnv(t *testing.T) {
	t.Setenv(EnvClientID, " client-id ")
	t.Setenv(EnvClientSecret, " client-secret ")
	t.Setenv(EnvRedirectURI, " https://app.example/auth/callback ")
	t.Setenv(EnvCorpID, " corp-123 ")
	t.Setenv(EnvAPIBase, "")

	cfg := ConfigFromEnv()
	if cfg.ClientID != "client-id" || cfg.ClientSecret != "client-secret" ||
		cfg.RedirectURI != "https://app.example/auth/callback" || cfg.CorpID != "corp-123" {
		t.Fatalf("unexpected config: %+v", cfg)
	}
	if !cfg.Enabled() {
		t.Fatal("full config should be enabled")
	}
	if cfg.apiBase() != defaultAPIBase {
		t.Fatalf("default api base = %q, want %q", cfg.apiBase(), defaultAPIBase)
	}

	cfg.CorpID = ""
	if cfg.Enabled() {
		t.Fatal("corp id is required")
	}
}

func TestConfigFromEnvParsesMultipleRedirectURIs(t *testing.T) {
	t.Setenv(EnvRedirectURI, " http://localhost:13131/auth/callback , http://192.168.0.129:13131/auth/callback,http://localhost:13131/auth/callback , ")

	cfg := ConfigFromEnv()
	if cfg.RedirectURI != "http://localhost:13131/auth/callback" {
		t.Fatalf("RedirectURI = %q, want first entry", cfg.RedirectURI)
	}
	if len(cfg.RedirectURIs) != 2 ||
		cfg.RedirectURIs[0] != "http://localhost:13131/auth/callback" ||
		cfg.RedirectURIs[1] != "http://192.168.0.129:13131/auth/callback" {
		t.Fatalf("RedirectURIs = %#v", cfg.RedirectURIs)
	}
}

func TestExchangeCodeSuccess(t *testing.T) {
	var gotBody map[string]string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != userTokenPath {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if ct := r.Header.Get("Content-Type"); ct != "application/json" {
			t.Fatalf("content-type = %q", ct)
		}
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Fatalf("decode body: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"accessToken":"user-token","refreshToken":"refresh","expireIn":7200,"corpId":"corp-123"}`)
	}))
	defer srv.Close()

	cfg := Config{ClientID: "client", ClientSecret: "secret", CorpID: "corp-123", APIBase: srv.URL}
	token, err := NewClient(nil).ExchangeCode(context.Background(), cfg, " auth-code ")
	if err != nil {
		t.Fatalf("ExchangeCode: %v", err)
	}
	if token.AccessToken != "user-token" || token.CorpID != "corp-123" || token.ExpireIn != 7200 {
		t.Fatalf("unexpected token: %+v", token)
	}
	if gotBody["clientId"] != "client" || gotBody["clientSecret"] != "secret" ||
		gotBody["code"] != "auth-code" || gotBody["grantType"] != "authorization_code" {
		t.Fatalf("unexpected request body: %+v", gotBody)
	}
}

func TestExchangeCodeInvalidCodeClassification(t *testing.T) {
	tests := []struct {
		name       string
		status     int
		body       string
		wantErr    error
		wantAPIErr bool
	}{
		{name: "invalid_grant", status: http.StatusBadRequest, body: `{"code":"invalid_grant","message":"bad code"}`, wantErr: ErrInvalidCode},
		{name: "invalid parameter code", status: http.StatusBadRequest, body: `{"code":"invalidParameter.code","message":"code is invalid"}`, wantErr: ErrInvalidCode},
		{name: "invalid code message", status: http.StatusBadRequest, body: `{"code":"invalidParameter","message":"code is invalid"}`, wantErr: ErrInvalidCode},
		{name: "expired code message", status: http.StatusBadRequest, body: `{"code":"invalidParameter","message":"code is expired"}`, wantErr: ErrInvalidCode},
		{name: "invalid client is upstream", status: http.StatusBadRequest, body: `{"code":"invalid_client","message":"client is invalid"}`, wantAPIErr: true},
		{name: "5xx takes precedence", status: http.StatusInternalServerError, body: `{"code":"invalid_grant"}`, wantAPIErr: true},
		{name: "401 is upstream", status: http.StatusUnauthorized, body: `{"code":"invalid_grant"}`, wantAPIErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tt.status)
				_, _ = io.WriteString(w, tt.body)
			}))
			defer srv.Close()
			cfg := Config{ClientID: "client", ClientSecret: "secret", CorpID: "corp", APIBase: srv.URL}
			_, err := NewClient(nil).ExchangeCode(context.Background(), cfg, "code")
			if err == nil {
				t.Fatal("expected error")
			}
			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("error = %v, want %v", err, tt.wantErr)
				}
				return
			}
			var apiErr *APIError
			if !tt.wantAPIErr || !errors.As(err, &apiErr) {
				t.Fatalf("error = %v, want *APIError", err)
			}
			if apiErr.StatusCode != tt.status {
				t.Fatalf("APIError status = %d, want %d", apiErr.StatusCode, tt.status)
			}
		})
	}
}

func TestExchangeCodeFailures(t *testing.T) {
	tests := []struct {
		name    string
		handler http.HandlerFunc
	}{
		{name: "malformed response", handler: func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{`) }},
		{name: "missing access token", handler: func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{}`) }},
		{name: "wrong token type", handler: func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{"accessToken":42}`) }},
		{name: "empty response", handler: func(w http.ResponseWriter, r *http.Request) {}},
		{name: "transport aborted", handler: func(w http.ResponseWriter, r *http.Request) { panic(http.ErrAbortHandler) }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(tt.handler)
			defer srv.Close()
			cfg := Config{ClientID: "client", ClientSecret: "secret", CorpID: "corp", APIBase: srv.URL}
			if _, err := NewClient(nil).ExchangeCode(context.Background(), cfg, "code"); err == nil || errors.Is(err, ErrInvalidCode) {
				t.Fatalf("error = %v, want upstream failure", err)
			}
		})
	}
}

func TestExchangeCodeNotConfigured(t *testing.T) {
	if _, err := NewClient(nil).ExchangeCode(context.Background(), Config{}, "code"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("error = %v, want ErrNotConfigured", err)
	}
	if _, err := NewClient(nil).ExchangeCode(context.Background(), Config{ClientID: "client", ClientSecret: "secret"}, "  "); !errors.Is(err, ErrInvalidCode) {
		t.Fatalf("blank code error = %v, want ErrInvalidCode", err)
	}
}

func TestGetUserInfo(t *testing.T) {
	var gotToken string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != userInfoPath {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		gotToken = r.Header.Get("x-acs-dingtalk-access-token")
		_, _ = io.WriteString(w, `{"nick":"Alice","avatarUrl":"https://img.example/a.png","openId":"open-1","unionId":"union-1","email":"Alice@Example.com","mobile":"13800000000","corpId":"corp-123"}`)
	}))
	defer srv.Close()

	cfg := Config{APIBase: srv.URL}
	info, err := NewClient(nil).GetUserInfo(context.Background(), cfg, "user-token")
	if err != nil {
		t.Fatalf("GetUserInfo: %v", err)
	}
	if gotToken != "user-token" {
		t.Fatalf("user access token header = %q", gotToken)
	}
	if info.Email != "Alice@Example.com" || info.Nick != "Alice" || info.UnionID != "union-1" || info.CorpID != "corp-123" {
		t.Fatalf("unexpected userinfo: %+v", info)
	}
}

func TestGetUserInfoFailures(t *testing.T) {
	tests := []struct {
		name    string
		handler http.HandlerFunc
	}{
		{name: "unauthorized", handler: func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = io.WriteString(w, `{"code":"InvalidAuthentication","message":"bad token"}`)
		}},
		{name: "server error with profile fields", handler: func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = io.WriteString(w, `{"email":"alice@example.com"}`)
		}},
		{name: "malformed json", handler: func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{`) }},
		{name: "wrong field type", handler: func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{"email":42}`) }},
		{name: "transport aborted", handler: func(w http.ResponseWriter, r *http.Request) { panic(http.ErrAbortHandler) }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(tt.handler)
			defer srv.Close()
			if _, err := NewClient(nil).GetUserInfo(context.Background(), Config{APIBase: srv.URL}, "token"); err == nil {
				t.Fatal("expected error")
			}
		})
	}
	if _, err := NewClient(nil).GetUserInfo(context.Background(), Config{}, " "); err == nil {
		t.Fatal("blank token should error")
	}
}

func TestAPIErrorDoesNotLeakSecrets(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"code":"InvalidAuthentication","message":"token secret-token is invalid"}`)
	}))
	defer srv.Close()
	cfg := Config{ClientID: "client-id", ClientSecret: "top-secret-value", CorpID: "corp", APIBase: srv.URL}
	_, err := NewClient(nil).ExchangeCode(context.Background(), cfg, "code")
	if err == nil {
		t.Fatal("expected error")
	}
	if strings.Contains(err.Error(), "top-secret-value") {
		t.Fatalf("error leaked client secret: %v", err)
	}
}

func TestFetchAppAccessToken(t *testing.T) {
	var gotBody map[string]string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != appTokenPath {
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Fatalf("decode body: %v", err)
		}
		_, _ = io.WriteString(w, `{"accessToken":"app-token","expireIn":7200}`)
	}))
	defer srv.Close()
	cfg := Config{ClientID: "client", ClientSecret: "secret", APIBase: srv.URL}
	token, err := NewClient(nil).FetchAppAccessToken(context.Background(), cfg)
	if err != nil {
		t.Fatalf("FetchAppAccessToken: %v", err)
	}
	if token.AccessToken != "app-token" || token.ExpireIn != 7200 {
		t.Fatalf("unexpected token: %+v", token)
	}
	if gotBody["appKey"] != "client" || gotBody["appSecret"] != "secret" {
		t.Fatalf("unexpected request body: %v", gotBody)
	}

	if _, err := NewClient(nil).FetchAppAccessToken(context.Background(), Config{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("empty config error = %v, want ErrNotConfigured", err)
	}
	for _, body := range []string{`{`, `{}`, `{"accessToken":42}`} {
		bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.WriteString(w, body)
		}))
		if _, err := NewClient(nil).FetchAppAccessToken(context.Background(), Config{ClientID: "client", ClientSecret: "secret", APIBase: bad.URL}); err == nil {
			t.Fatalf("body %s should fail", body)
		}
		bad.Close()
	}
}

func TestDirectoryLookup(t *testing.T) {
	var unionBody, detailBody map[string]string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.URL.Query().Get("access_token"); got != "app-token" {
			t.Fatalf("access_token = %q", got)
		}
		switch r.URL.Path {
		case unionIDPath:
			if err := json.NewDecoder(r.Body).Decode(&unionBody); err != nil {
				t.Fatalf("decode union body: %v", err)
			}
			_, _ = io.WriteString(w, `{"errcode":"0","errmsg":"ok","result":{"contact_type":"0","userid":"emp-1"}}`)
		case userDetailPath:
			if err := json.NewDecoder(r.Body).Decode(&detailBody); err != nil {
				t.Fatalf("decode detail body: %v", err)
			}
			_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":{"userid":"emp-1","name":"Alice","email":"alice@example.com","org_email":"alice@corp.example","mobile":"13800000000"}}`)
		default:
			t.Fatalf("unexpected request: %s", r.URL.Path)
		}
	}))
	defer srv.Close()
	cfg := Config{OAPIBase: srv.URL}
	client := NewClient(nil)
	userID, err := client.GetUserIDByUnionID(context.Background(), cfg, "app-token", "union-1")
	if err != nil || userID != "emp-1" {
		t.Fatalf("GetUserIDByUnionID = %q, %v", userID, err)
	}
	if unionBody["unionid"] != "union-1" {
		t.Fatalf("unionid = %q", unionBody["unionid"])
	}
	detail, err := client.GetUserDetail(context.Background(), cfg, "app-token", "emp-1")
	if err != nil {
		t.Fatalf("GetUserDetail: %v", err)
	}
	if detailBody["userid"] != "emp-1" || detail.Email != "alice@example.com" || detail.OrgEmail != "alice@corp.example" {
		t.Fatalf("unexpected detail: %+v body=%v", detail, detailBody)
	}
	if _, err := client.GetUserIDByUnionID(context.Background(), cfg, "app-token", " "); err == nil {
		t.Fatal("blank unionId should error")
	}
	if _, err := client.GetUserDetail(context.Background(), cfg, "app-token", " "); err == nil {
		t.Fatal("blank userid should error")
	}
}

func TestDirectoryLookupErrors(t *testing.T) {
	tests := []struct {
		name       string
		body       string
		wantCode   int
		wantAPIErr bool
	}{
		{name: "permission denied", body: `{"errcode":88,"errmsg":"subcode=60011 requiredScopes=[qyapi_get_member]"}`, wantCode: 88},
		{name: "user not found", body: `{"errcode":"60121","errmsg":"not found"}`, wantCode: 60121},
		{name: "missing result", body: `{"errcode":0,"errmsg":"ok"}`, wantAPIErr: false},
		{name: "malformed json", body: `{`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == unionIDPath {
					_, _ = io.WriteString(w, tt.body)
					return
				}
				_, _ = io.WriteString(w, tt.body)
			}))
			defer srv.Close()
			cfg := Config{OAPIBase: srv.URL}
			_, err := NewClient(nil).GetUserIDByUnionID(context.Background(), cfg, "app-token", "union-1")
			if err == nil {
				t.Fatal("expected error")
			}
			if tt.wantCode != 0 {
				var apiErr *OAPIError
				if !errors.As(err, &apiErr) || apiErr.Code != tt.wantCode {
					t.Fatalf("error = %v, want OAPIError code %d", err, tt.wantCode)
				}
			}
			if tt.wantAPIErr {
				var apiErr *APIError
				if !errors.As(err, &apiErr) {
					t.Fatalf("error = %v, want *APIError", err)
				}
			}
		})
	}
}
