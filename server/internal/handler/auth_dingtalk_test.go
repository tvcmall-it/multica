package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/multica-ai/multica/server/internal/analytics"
	"github.com/multica-ai/multica/server/internal/auth"
	"github.com/multica-ai/multica/server/internal/dingtalklogin"
	"github.com/multica-ai/multica/server/internal/middleware"
	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

const (
	testDingTalkClientID = "dingtalk-test-client"
	testDingTalkSecret   = "dingtalk-test-secret"
	testDingTalkCorpID   = "ding-corp-test"
)

func configureDingTalkLoginEnv(t *testing.T, apiBase string) {
	t.Helper()
	t.Setenv(dingtalklogin.EnvClientID, testDingTalkClientID)
	t.Setenv(dingtalklogin.EnvClientSecret, testDingTalkSecret)
	t.Setenv(dingtalklogin.EnvCorpID, testDingTalkCorpID)
	t.Setenv(dingtalklogin.EnvRedirectURI, "http://localhost/auth/callback")
	t.Setenv(dingtalklogin.EnvAPIBase, apiBase)
	t.Setenv(dingtalklogin.EnvOAPIBase, apiBase)
}

type dingTalkTestResponse struct {
	status int
	body   string
}

func startDingTalkTestServer(
	t *testing.T,
	token func(*http.Request) dingTalkTestResponse,
	userInfo func(*http.Request) dingTalkTestResponse,
) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var resp dingTalkTestResponse
		switch r.URL.Path {
		case "/v1.0/oauth2/userAccessToken":
			if token == nil {
				t.Fatalf("unexpected token exchange request")
			}
			resp = token(r)
		case "/v1.0/contact/users/me":
			if userInfo == nil {
				t.Fatalf("unexpected userinfo request")
			}
			resp = userInfo(r)
		default:
			t.Fatalf("unexpected DingTalk request: %s %s", r.Method, r.URL.Path)
		}
		w.WriteHeader(resp.status)
		_, _ = io.WriteString(w, resp.body)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func postDingTalkLogin(t *testing.T, h *Handler, body string) *testutil.Response {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/auth/dingtalk", strings.NewReader(body))
	return testutil.Call(t, h.DingTalkLogin, req)
}

func TestGetDingTalkLoginConfig(t *testing.T) {
	for _, key := range []string{
		dingtalklogin.EnvClientID,
		dingtalklogin.EnvClientSecret,
		dingtalklogin.EnvRedirectURI,
		dingtalklogin.EnvCorpID,
		dingtalklogin.EnvAPIBase,
	} {
		t.Setenv(key, "")
	}

	req := httptest.NewRequest(http.MethodGet, "/api/auth/dingtalk/config", nil)
	var disabled DingTalkLoginConfigResponse
	testutil.Call(t, testHandler.GetDingTalkLoginConfig, req).Want(http.StatusOK).JSON(&disabled)
	if disabled.Enabled || disabled.ClientID != "" || disabled.RedirectURI != "" {
		t.Fatalf("unset config should be disabled and omit credentials: %+v", disabled)
	}

	// Client id + secret without corp id must stay disabled: login only admits
	// the configured DingTalk organization.
	t.Setenv(dingtalklogin.EnvClientID, "client-id")
	t.Setenv(dingtalklogin.EnvClientSecret, "client-secret")
	testutil.Call(t, testHandler.GetDingTalkLoginConfig, req).Want(http.StatusOK).JSON(&disabled)
	if disabled.Enabled {
		t.Fatal("config without corp id must remain disabled")
	}

	t.Setenv(dingtalklogin.EnvCorpID, "corp-id")
	testutil.Call(t, testHandler.GetDingTalkLoginConfig, req).Want(http.StatusOK).JSON(&disabled)
	if !disabled.Enabled || disabled.ClientID != "client-id" {
		t.Fatalf("enabled config should expose client id: %+v", disabled)
	}
	if strings.Contains(fmt.Sprintf("%+v", disabled), "client-secret") {
		t.Fatal("config response must never expose the client secret")
	}

	t.Setenv(dingtalklogin.EnvRedirectURI, "http://localhost:13131/auth/callback,http://192.168.0.129:13131/auth/callback")
	lanReq := httptest.NewRequest(http.MethodGet, "/api/auth/dingtalk/config", nil)
	lanReq.Header.Set("Origin", "http://192.168.0.129:13131")
	var multi DingTalkLoginConfigResponse
	testutil.Call(t, testHandler.GetDingTalkLoginConfig, lanReq).Want(http.StatusOK).JSON(&multi)
	if multi.RedirectURI != "http://192.168.0.129:13131/auth/callback" {
		t.Fatalf("LAN request redirect_uri = %q", multi.RedirectURI)
	}
	if len(multi.RedirectURIs) != 2 {
		t.Fatalf("redirect_uris = %#v", multi.RedirectURIs)
	}
}

func TestDingTalkLoginNotConfigured(t *testing.T) {
	t.Setenv(dingtalklogin.EnvClientID, "")
	t.Setenv(dingtalklogin.EnvClientSecret, "")
	t.Setenv(dingtalklogin.EnvCorpID, "")
	t.Setenv(dingtalklogin.EnvAPIBase, "")

	h := newTestHandler(Config{AllowSignup: true})
	resp := postDingTalkLogin(t, h, `{"code":"test-code"}`)
	resp.Want(http.StatusForbidden)
	got := resp.Map()
	if got["code"] != dingTalkLoginCodeNotConfigured || got["error"] == "" {
		t.Fatalf("unexpected response: %v", got)
	}

	req := httptest.NewRequest(http.MethodPost, "/auth/dingtalk", strings.NewReader(`{}`))
	testutil.Call(t, h.DingTalkLogin, req).Want(http.StatusBadRequest)
}

func TestDingTalkLoginTokenFailures(t *testing.T) {
	tests := []struct {
		name       string
		status     int
		body       string
		wantStatus int
		wantCode   string
	}{
		{name: "invalid grant", status: http.StatusBadRequest, body: `{"code":"invalid_grant","message":"bad code"}`, wantStatus: http.StatusBadRequest, wantCode: "oauth_code_invalid"},
		{name: "invalid parameter code", status: http.StatusBadRequest, body: `{"code":"invalidParameter.code","message":"code is invalid"}`, wantStatus: http.StatusBadRequest, wantCode: "oauth_code_invalid"},
		{name: "invalid client", status: http.StatusBadRequest, body: `{"code":"invalid_client","message":"bad client"}`, wantStatus: http.StatusBadGateway},
		{name: "unauthorized", status: http.StatusUnauthorized, body: `{"code":"InvalidAuthentication"}`, wantStatus: http.StatusBadGateway},
		{name: "rate limited", status: http.StatusTooManyRequests, body: `{"code":"TooManyRequests"}`, wantStatus: http.StatusBadGateway},
		{name: "5xx with invalid grant", status: http.StatusInternalServerError, body: `{"code":"invalid_grant"}`, wantStatus: http.StatusBadGateway},
		{name: "malformed token response", status: http.StatusOK, body: `{`, wantStatus: http.StatusBadGateway},
		{name: "missing access token", status: http.StatusOK, body: `{"corpId":"ding-corp-test"}`, wantStatus: http.StatusBadGateway},
		{name: "wrong access token type", status: http.StatusOK, body: `{"accessToken":42}`, wantStatus: http.StatusBadGateway},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var userInfoRequests atomic.Int32
			srv := startDingTalkTestServer(t,
				func(r *http.Request) dingTalkTestResponse {
					var body map[string]string
					if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
						t.Fatalf("decode token request: %v", err)
					}
					if body["clientId"] != testDingTalkClientID || body["clientSecret"] != testDingTalkSecret ||
						body["code"] != "test-code" || body["grantType"] != "authorization_code" {
						t.Fatalf("unexpected token request: %v", body)
					}
					return dingTalkTestResponse{status: tt.status, body: tt.body}
				},
				func(r *http.Request) dingTalkTestResponse {
					userInfoRequests.Add(1)
					return dingTalkTestResponse{status: http.StatusOK, body: `{}`}
				},
			)
			configureDingTalkLoginEnv(t, srv.URL)
			h := newTestHandler(Config{AllowSignup: true})
			resp := postDingTalkLogin(t, h, `{"code":"test-code"}`)
			resp.Want(tt.wantStatus)
			got := resp.Map()
			if tt.wantCode != "" && got["code"] != tt.wantCode {
				t.Fatalf("code = %v, want %q (error=%v)", got["code"], tt.wantCode, got["error"])
			}
			if userInfoRequests.Load() != 0 {
				t.Fatal("token failure must not fetch userinfo")
			}
		})
	}
}

func TestDingTalkLoginUserInfoAndCorpEmailValidation(t *testing.T) {
	tests := []struct {
		name       string
		tokenBody  string
		userStatus int
		userBody   string
		wantStatus int
		wantCode   string
	}{
		{
			name:       "missing email",
			tokenBody:  `{"accessToken":"tok","corpId":"ding-corp-test"}`,
			userStatus: http.StatusOK,
			userBody:   `{"nick":"Alice","corpId":"ding-corp-test"}`,
			wantStatus: http.StatusBadRequest,
			wantCode:   dingTalkLoginCodeAccountNoEmail,
		},
		{
			name:       "blank email",
			tokenBody:  `{"accessToken":"tok","corpId":"ding-corp-test"}`,
			userStatus: http.StatusOK,
			userBody:   `{"email":"   ","corpId":"ding-corp-test"}`,
			wantStatus: http.StatusBadRequest,
			wantCode:   dingTalkLoginCodeAccountNoEmail,
		},
		{
			name:       "token corp mismatch",
			tokenBody:  `{"accessToken":"tok","corpId":"other-corp"}`,
			userStatus: http.StatusOK,
			userBody:   `{"email":"alice@example.com","corpId":"ding-corp-test"}`,
			wantStatus: http.StatusForbidden,
			wantCode:   dingTalkLoginCodeCorpNotAllowed,
		},
		{
			name:       "userinfo corp mismatch",
			tokenBody:  `{"accessToken":"tok","corpId":"ding-corp-test"}`,
			userStatus: http.StatusOK,
			userBody:   `{"email":"alice@example.com","corpId":"other-corp"}`,
			wantStatus: http.StatusForbidden,
			wantCode:   dingTalkLoginCodeCorpNotAllowed,
		},
		{
			name:       "missing corp id",
			tokenBody:  `{"accessToken":"tok"}`,
			userStatus: http.StatusOK,
			userBody:   `{"email":"alice@example.com"}`,
			wantStatus: http.StatusForbidden,
			wantCode:   dingTalkLoginCodeCorpNotAllowed,
		},
		{
			name:       "userinfo unauthorized",
			tokenBody:  `{"accessToken":"tok","corpId":"ding-corp-test"}`,
			userStatus: http.StatusUnauthorized,
			userBody:   `{"code":"InvalidAuthentication"}`,
			wantStatus: http.StatusBadGateway,
		},
		{
			name:       "userinfo malformed",
			tokenBody:  `{"accessToken":"tok","corpId":"ding-corp-test"}`,
			userStatus: http.StatusOK,
			userBody:   `{`,
			wantStatus: http.StatusBadGateway,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var infoRequests atomic.Int32
			srv := startDingTalkTestServer(t,
				func(r *http.Request) dingTalkTestResponse {
					return dingTalkTestResponse{status: http.StatusOK, body: tt.tokenBody}
				},
				func(r *http.Request) dingTalkTestResponse {
					infoRequests.Add(1)
					if got := r.Header.Get("x-acs-dingtalk-access-token"); got != "tok" {
						t.Fatalf("userinfo token header = %q", got)
					}
					return dingTalkTestResponse{status: tt.userStatus, body: tt.userBody}
				},
			)
			configureDingTalkLoginEnv(t, srv.URL)
			h := newTestHandler(Config{AllowSignup: true})
			resp := postDingTalkLogin(t, h, `{"code":"test-code"}`)
			resp.Want(tt.wantStatus)
			got := resp.Map()
			if tt.wantCode != "" && got["code"] != tt.wantCode {
				t.Fatalf("code = %v, want %q (error=%v)", got["code"], tt.wantCode, got["error"])
			}
			if infoRequests.Load() != 1 {
				t.Fatalf("userinfo requests = %d, want 1", infoRequests.Load())
			}
		})
	}
}

func TestDingTalkLoginActionableSignupErrors(t *testing.T) {
	tests := []struct {
		name       string
		cfg        Config
		wantStatus int
		wantCode   string
		wantError  string
	}{
		{
			name:       "signup prohibited",
			cfg:        Config{AllowSignup: false},
			wantStatus: http.StatusForbidden,
			wantCode:   "signup_prohibited",
			wantError:  "user registration is disabled on this self-hosted instance",
		},
		{
			name:       "email not allowed",
			cfg:        Config{AllowSignup: true, AllowedEmailDomains: []string{"company.com"}},
			wantStatus: http.StatusForbidden,
			wantCode:   "email_not_allowed",
			wantError:  "email address or domain not allowed on this instance",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := startDingTalkTestServer(t,
				func(r *http.Request) dingTalkTestResponse {
					return dingTalkTestResponse{status: http.StatusOK, body: `{"accessToken":"tok","corpId":"ding-corp-test"}`}
				},
				func(r *http.Request) dingTalkTestResponse {
					return dingTalkTestResponse{status: http.StatusOK, body: `{"email":"dingtalk-signup-blocked@example.com","corpId":"ding-corp-test"}`}
				},
			)
			configureDingTalkLoginEnv(t, srv.URL)
			h := newTestHandler(tt.cfg)
			h.Queries = db.New(&mockDB{getUserErr: pgx.ErrNoRows})
			resp := postDingTalkLogin(t, h, `{"code":"test-code"}`)
			resp.Want(tt.wantStatus)
			got := resp.Map()
			if got["code"] != tt.wantCode || got["error"] != tt.wantError {
				t.Fatalf("got code=%q error=%q, want code=%q error=%q", got["code"], got["error"], tt.wantCode, tt.wantError)
			}
		})
	}
}

func TestDingTalkLoginSuccessfulExistingUser(t *testing.T) {
	email := "dingtalk-login-existing@example.com"
	userID := dbfx.User(t, "DingTalk Existing", email)
	srv := startDingTalkTestServer(t,
		func(r *http.Request) dingTalkTestResponse {
			return dingTalkTestResponse{status: http.StatusOK, body: `{"accessToken":"user-token","corpId":"ding-corp-test"}`}
		},
		func(r *http.Request) dingTalkTestResponse {
			if got := r.Header.Get("x-acs-dingtalk-access-token"); got != "user-token" {
				t.Fatalf("userinfo token header = %q", got)
			}
			return dingTalkTestResponse{status: http.StatusOK, body: `{"email":" DINGTALK-LOGIN-EXISTING@EXAMPLE.COM ","nick":"Should Not Overwrite","corpId":"ding-corp-test"}`}
		},
	)
	configureDingTalkLoginEnv(t, srv.URL)
	// Existing users can sign in even when new registrations are disabled.
	h := newTestHandler(Config{AllowSignup: false})
	h.Queries = testHandler.Queries
	h.Analytics = analytics.NoopClient{}

	req := httptest.NewRequest(http.MethodPost, "/auth/dingtalk", bytes.NewBufferString(`{"code":"test-code","redirect_uri":"http://localhost/auth/callback"}`))
	var got LoginResponse
	resp := testutil.Call(t, h.DingTalkLogin, req).Want(http.StatusOK).JSON(&got)
	if got.Token == "" || got.User.ID != userID || got.User.Email != email || got.User.Name != "DingTalk Existing" {
		t.Fatalf("unexpected login response: token present=%t user=%+v", got.Token != "", got.User)
	}
	if got.IsNewUser {
		t.Fatal("existing DingTalk user must not be marked new")
	}
	var authCookie, csrfCookie *http.Cookie
	for _, cookie := range resp.Result().Cookies() {
		switch cookie.Name {
		case auth.AuthCookieName:
			authCookie = cookie
		case auth.CSRFCookieName:
			csrfCookie = cookie
		}
	}
	if authCookie == nil || authCookie.Value != got.Token || csrfCookie == nil || csrfCookie.Value == "" {
		t.Fatal("successful DingTalk login must return matching auth and CSRF cookies")
	}

	meReq := httptest.NewRequest(http.MethodGet, "/users/me", nil)
	meReq.AddCookie(authCookie)
	protected := middleware.Auth(h.Queries, nil, nil)(http.HandlerFunc(h.GetMe))
	var me UserResponse
	testutil.Call(t, protected.ServeHTTP, meReq).Want(http.StatusOK).JSON(&me)
	if me.ID != userID || me.Email != email {
		t.Fatalf("DingTalk session resolved to wrong user: %+v", me)
	}
}

func TestDingTalkLoginCreatesNewUser(t *testing.T) {
	email := "dingtalk-login-new@example.com"
	dbfx.Cleanup(t, testutil.DeleteUserByEmail, email)
	srv := startDingTalkTestServer(t,
		func(r *http.Request) dingTalkTestResponse {
			return dingTalkTestResponse{status: http.StatusOK, body: `{"accessToken":"user-token","corpId":"ding-corp-test"}`}
		},
		func(r *http.Request) dingTalkTestResponse {
			return dingTalkTestResponse{status: http.StatusOK, body: `{"email":"dingtalk-login-new@example.com","nick":"DingTalk New User","avatarUrl":"https://img.example/avatar.png","corpId":"ding-corp-test"}`}
		},
	)
	configureDingTalkLoginEnv(t, srv.URL)
	h := newTestHandler(Config{AllowSignup: true})
	h.Queries = testHandler.Queries
	h.DB = testPool
	h.Analytics = analytics.NoopClient{}

	req := httptest.NewRequest(http.MethodPost, "/auth/dingtalk", bytes.NewBufferString(`{"code":"test-code"}`))
	var got LoginResponse
	testutil.Call(t, h.DingTalkLogin, req).Want(http.StatusOK).JSON(&got)
	if got.Token == "" || got.User.Email != email || got.User.Name != "DingTalk New User" {
		t.Fatalf("unexpected new-user login response: %+v", got.User)
	}
	if !got.IsNewUser || got.TicketRole != "business" {
		t.Fatalf("new DingTalk user flags = is_new=%t role=%q, want true/business", got.IsNewUser, got.TicketRole)
	}
	var name string
	var avatarURL *string
	dbfx.QueryRow(t, `SELECT name, avatar_url FROM "user" WHERE email = $1`, email).Scan(&name, &avatarURL)
	if name != "DingTalk New User" {
		t.Fatalf("created user name = %q, want nickname", name)
	}
	if avatarURL == nil || *avatarURL != "https://img.example/avatar.png" {
		t.Fatalf("created user avatar = %v, want DingTalk avatar", avatarURL)
	}
	var ticketMemberRole string
	if err := testPool.QueryRow(context.Background(), `SELECT m.role FROM tk.ticket_member m JOIN "user" u ON u.id = m.user_id WHERE u.email = $1`, email).Scan(&ticketMemberRole); err == nil {
		if ticketMemberRole != "business" {
			t.Fatalf("new DingTalk user ticket role = %q, want business", ticketMemberRole)
		}
		t.Cleanup(func() {
			_, _ = testPool.Exec(context.Background(), `DELETE FROM tk.ticket_member WHERE user_id IN (SELECT id FROM "user" WHERE email = $1)`, email)
		})
	}
}

func TestDingTalkLoginFallsBackToEnterpriseEmail(t *testing.T) {
	tests := []struct {
		name      string
		email     string
		orgEmail  string
		wantEmail string
	}{
		{name: "prefers corporate mailbox", email: "personal@example.com", orgEmail: "corp-mailbox@example.com", wantEmail: "corp-mailbox@example.com"},
		{name: "uses employee email when org email is empty", email: "employee-mail@example.com", wantEmail: "employee-mail@example.com"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			loginEmail := tt.wantEmail
			dbfx.Cleanup(t, testutil.DeleteUserByEmail, loginEmail)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/v1.0/oauth2/userAccessToken":
					_, _ = io.WriteString(w, `{"accessToken":"user-token","corpId":"ding-corp-test"}`)
				case "/v1.0/contact/users/me":
					if got := r.Header.Get("x-acs-dingtalk-access-token"); got != "user-token" {
						t.Fatalf("userinfo token header = %q", got)
					}
					_, _ = io.WriteString(w, `{"nick":"Fallback User","unionId":"union-fallback","corpId":"ding-corp-test"}`)
				case "/v1.0/oauth2/accessToken":
					var body map[string]string
					if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
						t.Fatalf("decode app token request: %v", err)
					}
					if body["appKey"] != testDingTalkClientID || body["appSecret"] != testDingTalkSecret {
						t.Fatalf("unexpected app token credentials: %v", body)
					}
					_, _ = io.WriteString(w, `{"accessToken":"app-token","expireIn":7200}`)
				case "/topapi/user/getbyunionid":
					if got := r.URL.Query().Get("access_token"); got != "app-token" {
						t.Fatalf("getbyunionid access_token = %q", got)
					}
					var body map[string]string
					if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
						t.Fatalf("decode getbyunionid request: %v", err)
					}
					if body["unionid"] != "union-fallback" {
						t.Fatalf("getbyunionid unionid = %q", body["unionid"])
					}
					_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":{"contact_type":0,"userid":"emp-1"}}`)
				case "/topapi/v2/user/get":
					if got := r.URL.Query().Get("access_token"); got != "app-token" {
						t.Fatalf("user/get access_token = %q", got)
					}
					var body map[string]string
					if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
						t.Fatalf("decode user/get request: %v", err)
					}
					if body["userid"] != "emp-1" {
						t.Fatalf("user/get userid = %q", body["userid"])
					}
					result, _ := json.Marshal(map[string]string{
						"userid":    "emp-1",
						"name":      "Fallback User",
						"email":     tt.email,
						"org_email": tt.orgEmail,
					})
					_, _ = io.WriteString(w, `{"errcode":"0","errmsg":"ok","result":`+string(result)+`}`)
				default:
					t.Fatalf("unexpected DingTalk request: %s %s", r.Method, r.URL.Path)
				}
			}))
			t.Cleanup(srv.Close)
			configureDingTalkLoginEnv(t, srv.URL)
			h := newTestHandler(Config{AllowSignup: true})
			h.Queries = testHandler.Queries
			h.Analytics = analytics.NoopClient{}

			resp := postDingTalkLogin(t, h, `{"code":"test-code"}`)
			var got LoginResponse
			resp.Want(http.StatusOK).JSON(&got)
			if got.Token == "" || got.User.Email != tt.wantEmail || got.User.Name != "Fallback User" {
				t.Fatalf("unexpected fallback login response: %+v", got.User)
			}
			if count := dbfx.Count(t, `SELECT count(*) FROM "user" WHERE email = $1`, tt.wantEmail); count != 1 {
				t.Fatalf("fallback login created %d users, want 1", count)
			}
		})
	}
}

func TestDingTalkLoginEmailFallbackPermissionDenied(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1.0/oauth2/userAccessToken":
			_, _ = io.WriteString(w, `{"accessToken":"user-token","corpId":"ding-corp-test"}`)
		case "/v1.0/contact/users/me":
			_, _ = io.WriteString(w, `{"nick":"No Email","unionId":"union-denied","corpId":"ding-corp-test"}`)
		case "/v1.0/oauth2/accessToken":
			_, _ = io.WriteString(w, `{"accessToken":"app-token","expireIn":7200}`)
		case "/topapi/user/getbyunionid":
			_, _ = io.WriteString(w, `{"errcode":88,"errmsg":"ding talk error[subcode=60011,submsg=应用尚未开通所需的权限：[qyapi_get_member], {requiredScopes=[qyapi_get_member]}]"}`)
		default:
			t.Fatalf("unexpected DingTalk request: %s %s", r.Method, r.URL.Path)
		}
	}))
	t.Cleanup(srv.Close)
	configureDingTalkLoginEnv(t, srv.URL)
	h := newTestHandler(Config{AllowSignup: true})
	h.Queries = testHandler.Queries
	h.Analytics = analytics.NoopClient{}

	resp := postDingTalkLogin(t, h, `{"code":"test-code"}`)
	resp.Want(http.StatusBadRequest)
	got := resp.Map()
	if got["code"] != dingTalkLoginCodeAccountNoEmail {
		t.Fatalf("code = %v, want %s", got["code"], dingTalkLoginCodeAccountNoEmail)
	}
}
