// Package dingtalklogin implements the DingTalk OAuth2 user-login client used
// by the sign-in endpoint. It only talks to DingTalk's user-access-token and
// contact-users-me APIs; account creation and session issuance stay in the
// handler layer so this package remains a small, testable HTTP seam.
package dingtalklogin

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	EnvClientID     = "DINGTALK_LOGIN_CLIENT_ID"
	EnvClientSecret = "DINGTALK_LOGIN_CLIENT_SECRET"
	EnvRedirectURI  = "DINGTALK_LOGIN_REDIRECT_URI"
	EnvCorpID       = "DINGTALK_LOGIN_CORP_ID"
	EnvAPIBase      = "DINGTALK_LOGIN_API_BASE"

	defaultAPIBase = "https://api.dingtalk.com"
	userTokenPath  = "/v1.0/oauth2/userAccessToken"
	userInfoPath   = "/v1.0/contact/users/me"
	maxBodyBytes   = 1 << 20
)

// Config holds the deployment-wide DingTalk login application credentials.
// DingTalk login happens before workspace selection, so it cannot reuse the
// per-workspace BYO bot installations.
type Config struct {
	ClientID     string
	ClientSecret string
	RedirectURI  string
	// CorpID is required: the login endpoint only admits users from this
	// DingTalk organization.
	CorpID  string
	APIBase string
}

// ConfigFromEnv reads the DingTalk login configuration from the environment.
func ConfigFromEnv() Config {
	return Config{
		ClientID:     strings.TrimSpace(os.Getenv(EnvClientID)),
		ClientSecret: strings.TrimSpace(os.Getenv(EnvClientSecret)),
		RedirectURI:  strings.TrimSpace(os.Getenv(EnvRedirectURI)),
		CorpID:       strings.TrimSpace(os.Getenv(EnvCorpID)),
		APIBase:      strings.TrimSpace(os.Getenv(EnvAPIBase)),
	}
}

// Enabled reports whether the deployment is configured to offer DingTalk
// login. CorpID is required so an unconfigured deployment never accepts
// arbitrary DingTalk organizations.
func (c Config) Enabled() bool {
	return c.ClientID != "" && c.ClientSecret != "" && c.CorpID != ""
}

func (c Config) apiBase() string {
	if base := strings.TrimRight(strings.TrimSpace(c.APIBase), "/"); base != "" {
		return base
	}
	return defaultAPIBase
}

// ErrInvalidCode marks an OAuth authorization code that DingTalk rejected as
// invalid, expired, or already used. The handler maps it to oauth_code_invalid.
var ErrInvalidCode = errors.New("dingtalklogin: authorization code is invalid, expired, or already used")

// ErrNotConfigured is returned when client credentials are missing.
var ErrNotConfigured = errors.New("dingtalklogin: client credentials are not configured")

// APIError preserves DingTalk's HTTP status and machine-readable error code
// for upstream failures. The message is safe to log and never includes the
// client secret or user access token.
type APIError struct {
	Path       string
	StatusCode int
	Code       string
	Message    string
}

func (e *APIError) Error() string {
	switch {
	case e.Code != "" && e.Message != "":
		return fmt.Sprintf("dingtalklogin: %s: http %d code=%q message=%q", e.Path, e.StatusCode, e.Code, e.Message)
	case e.Code != "":
		return fmt.Sprintf("dingtalklogin: %s: http %d code=%q", e.Path, e.StatusCode, e.Code)
	case e.Message != "":
		return fmt.Sprintf("dingtalklogin: %s: http %d message=%q", e.Path, e.StatusCode, e.Message)
	default:
		return fmt.Sprintf("dingtalklogin: %s: http %d", e.Path, e.StatusCode)
	}
}

// UserAccessToken is the successful response from DingTalk's userAccessToken
// endpoint. CorpID is present for enterprise-internal apps and is used to
// enforce the configured organization allowlist.
type UserAccessToken struct {
	AccessToken  string `json:"accessToken"`
	RefreshToken string `json:"refreshToken"`
	ExpireIn     int64  `json:"expireIn"`
	CorpID       string `json:"corpId"`
}

// UserInfo is the subset of /v1.0/contact/users/me consumed by the login
// handler. Email may be absent when the DingTalk app lacks the corresponding
// profile/email permission; the handler treats that as an error.
type UserInfo struct {
	Nick      string `json:"nick"`
	AvatarURL string `json:"avatarUrl"`
	Mobile    string `json:"mobile"`
	OpenID    string `json:"openId"`
	UnionID   string `json:"unionId"`
	Email     string `json:"email"`
	CorpID    string `json:"corpId"`
}

// Client calls DingTalk's OAuth2 APIs. A nil HTTPClient uses a 15-second
// timeout client, matching the Google OAuth client's bounds.
type Client struct {
	HTTPClient *http.Client
}

// NewClient returns a DingTalk login client. A nil httpClient selects the
// default client with a bounded timeout.
func NewClient(httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 15 * time.Second}
	}
	return &Client{HTTPClient: httpClient}
}

func (c *Client) httpClient() *http.Client {
	if c != nil && c.HTTPClient != nil {
		return c.HTTPClient
	}
	return &http.Client{Timeout: 15 * time.Second}
}

type apiErrorEnvelope struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// ExchangeCode exchanges an OAuth authorization code for a DingTalk user
// access token.
func (c *Client) ExchangeCode(ctx context.Context, cfg Config, code string) (UserAccessToken, error) {
	if cfg.ClientID == "" || cfg.ClientSecret == "" {
		return UserAccessToken{}, ErrNotConfigured
	}
	code = strings.TrimSpace(code)
	if code == "" {
		return UserAccessToken{}, ErrInvalidCode
	}

	body, err := json.Marshal(map[string]string{
		"clientId":     cfg.ClientID,
		"clientSecret": cfg.ClientSecret,
		"code":         code,
		"grantType":    "authorization_code",
	})
	if err != nil {
		return UserAccessToken{}, fmt.Errorf("dingtalklogin: encode token request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.apiBase()+userTokenPath, bytes.NewReader(body))
	if err != nil {
		return UserAccessToken{}, fmt.Errorf("dingtalklogin: build token request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient().Do(req)
	if err != nil {
		return UserAccessToken{}, fmt.Errorf("dingtalklogin: token request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes))
	if err != nil {
		return UserAccessToken{}, fmt.Errorf("dingtalklogin: read token response: %w", err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var envelope apiErrorEnvelope
		_ = json.Unmarshal(respBody, &envelope)
		if isInvalidCodeResponse(resp.StatusCode, envelope.Code, envelope.Message) {
			return UserAccessToken{}, ErrInvalidCode
		}
		return UserAccessToken{}, &APIError{
			Path:       userTokenPath,
			StatusCode: resp.StatusCode,
			Code:       envelope.Code,
			Message:    envelope.Message,
		}
	}

	var token UserAccessToken
	if err := json.Unmarshal(respBody, &token); err != nil {
		return UserAccessToken{}, fmt.Errorf("dingtalklogin: decode token response: %w", err)
	}
	if strings.TrimSpace(token.AccessToken) == "" {
		return UserAccessToken{}, errors.New("dingtalklogin: token response missing accessToken")
	}
	return token, nil
}

// GetUserInfo fetches the signed-in DingTalk user's profile. Email is returned
// verbatim (possibly empty) for the handler to validate.
func (c *Client) GetUserInfo(ctx context.Context, cfg Config, accessToken string) (UserInfo, error) {
	accessToken = strings.TrimSpace(accessToken)
	if accessToken == "" {
		return UserInfo{}, errors.New("dingtalklogin: access token is required")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.apiBase()+userInfoPath, nil)
	if err != nil {
		return UserInfo{}, fmt.Errorf("dingtalklogin: build userinfo request: %w", err)
	}
	req.Header.Set("x-acs-dingtalk-access-token", accessToken)
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient().Do(req)
	if err != nil {
		return UserInfo{}, fmt.Errorf("dingtalklogin: userinfo request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes))
	if err != nil {
		return UserInfo{}, fmt.Errorf("dingtalklogin: read userinfo response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var envelope apiErrorEnvelope
		_ = json.Unmarshal(respBody, &envelope)
		return UserInfo{}, &APIError{
			Path:       userInfoPath,
			StatusCode: resp.StatusCode,
			Code:       envelope.Code,
			Message:    envelope.Message,
		}
	}

	var info UserInfo
	if err := json.Unmarshal(respBody, &info); err != nil {
		return UserInfo{}, fmt.Errorf("dingtalklogin: decode userinfo response: %w", err)
	}
	return info, nil
}

// isInvalidCodeResponse recognizes the provider-side code rejections whose
// user-facing outcome is "sign in again" rather than a server outage. DingTalk
// has used both invalid_grant-shaped and invalidParameter/code-shaped errors;
// match only 400 responses carrying an explicit code failure so bad client
// credentials or provider outages stay 5xx.
func isInvalidCodeResponse(statusCode int, code, message string) bool {
	if statusCode != http.StatusBadRequest {
		return false
	}
	lowerCode := strings.ToLower(strings.TrimSpace(code))
	lowerMessage := strings.ToLower(strings.TrimSpace(message))
	if strings.Contains(lowerCode, "invalidgrant") || strings.Contains(lowerCode, "invalid_grant") ||
		strings.Contains(lowerCode, "invalidcode") || strings.Contains(lowerCode, "invalid_code") {
		return true
	}
	if strings.Contains(lowerCode, "invalid") && strings.Contains(lowerCode, "code") {
		return true
	}
	if strings.Contains(lowerMessage, "code") &&
		(strings.Contains(lowerMessage, "invalid") || strings.Contains(lowerMessage, "expired") ||
			strings.Contains(lowerMessage, "used") || strings.Contains(lowerMessage, "无效") ||
			strings.Contains(lowerMessage, "过期") || strings.Contains(lowerMessage, "失效")) {
		return true
	}
	return false
}
