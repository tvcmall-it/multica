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
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	EnvClientID     = "DINGTALK_LOGIN_CLIENT_ID"
	EnvClientSecret = "DINGTALK_LOGIN_CLIENT_SECRET"
	EnvRedirectURI  = "DINGTALK_LOGIN_REDIRECT_URI"
	EnvCorpID       = "DINGTALK_LOGIN_CORP_ID"
	EnvAPIBase      = "DINGTALK_LOGIN_API_BASE"
	EnvOAPIBase     = "DINGTALK_LOGIN_OAPI_BASE"

	defaultAPIBase  = "https://api.dingtalk.com"
	defaultOAPIBase = "https://oapi.dingtalk.com"
	appTokenPath    = "/v1.0/oauth2/accessToken"
	userTokenPath   = "/v1.0/oauth2/userAccessToken"
	userInfoPath    = "/v1.0/contact/users/me"
	unionIDPath     = "/topapi/user/getbyunionid"
	userDetailPath  = "/topapi/v2/user/get"
	userListPath    = "/topapi/v2/user/list"
	maxBodyBytes    = 1 << 20
)

// Config holds the deployment-wide DingTalk login application credentials.
// DingTalk login happens before workspace selection, so it cannot reuse the
// per-workspace BYO bot installations.
type Config struct {
	ClientID     string
	ClientSecret string
	RedirectURI  string
	// RedirectURIs contains every allowed callback URL parsed from the
	// comma-separated DINGTALK_LOGIN_REDIRECT_URI setting. RedirectURI is
	// kept as the first entry for backwards compatibility.
	RedirectURIs []string
	// CorpID is required: the login endpoint only admits users from this
	// DingTalk organization.
	CorpID   string
	APIBase  string
	OAPIBase string
}

// ParseRedirectURIs splits a comma-separated callback URL list, trimming
// whitespace and dropping blanks/duplicates while preserving order.
func ParseRedirectURIs(raw string) []string {
	seen := make(map[string]bool)
	var uris []string
	for _, part := range strings.Split(raw, ",") {
		uri := strings.TrimSpace(part)
		if uri == "" || seen[uri] {
			continue
		}
		seen[uri] = true
		uris = append(uris, uri)
	}
	return uris
}

// ConfigFromEnv reads the DingTalk login configuration from the environment.
func ConfigFromEnv() Config {
	redirectURIs := ParseRedirectURIs(os.Getenv(EnvRedirectURI))
	redirectURI := ""
	if len(redirectURIs) > 0 {
		redirectURI = redirectURIs[0]
	}
	return Config{
		ClientID:     strings.TrimSpace(os.Getenv(EnvClientID)),
		ClientSecret: strings.TrimSpace(os.Getenv(EnvClientSecret)),
		RedirectURI:  redirectURI,
		RedirectURIs: redirectURIs,
		CorpID:       strings.TrimSpace(os.Getenv(EnvCorpID)),
		APIBase:      strings.TrimSpace(os.Getenv(EnvAPIBase)),
		OAPIBase:     strings.TrimSpace(os.Getenv(EnvOAPIBase)),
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

func (c Config) oapiBase() string {
	if base := strings.TrimRight(strings.TrimSpace(c.OAPIBase), "/"); base != "" {
		return base
	}
	return defaultOAPIBase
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

// AppAccessToken is the successful response from DingTalk's enterprise app
// access-token endpoint. It is used only for server-to-server directory
// lookups when the personal profile does not expose an email address.
type AppAccessToken struct {
	AccessToken string `json:"accessToken"`
	ExpireIn    int64  `json:"expireIn"`
}

// DirectoryUser is the subset of topapi/v2/user/get used to recover an
// enterprise email address. OrgEmail is the corporate mailbox; Email is the
// employee email field. Either may be empty depending on the user's profile
// and the app's fieldEmail permission.
type DirectoryUser struct {
	UserID   string `json:"userid"`
	UnionID  string `json:"unionid"`
	Name     string `json:"name"`
	Email    string `json:"email"`
	OrgEmail string `json:"org_email"`
	Mobile   string `json:"mobile"`
	Avatar   string `json:"avatar"`
}

// FindUsersByEmail searches the enterprise directory and returns users whose
// employee or corporate email exactly matches email. The directory API does
// not provide a direct email-to-userid endpoint for every app permission set,
// so the search walks the paged root contact list and performs the exact match
// locally. Callers must still reject zero or multiple matches.
func (c *Client) FindUsersByEmail(ctx context.Context, cfg Config, appAccessToken, email string) ([]DirectoryUser, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return nil, errors.New("dingtalklogin: email is required")
	}
	appAccessToken = strings.TrimSpace(appAccessToken)
	if appAccessToken == "" {
		return nil, errors.New("dingtalklogin: app access token is required")
	}

	var matches []DirectoryUser
	var cursor int64
	seenCursors := map[int64]bool{}
	for page := 0; page < 100; page++ {
		if seenCursors[cursor] {
			break
		}
		seenCursors[cursor] = true
		var result struct {
			HasMore    bool            `json:"has_more"`
			NextCursor int64           `json:"next_cursor"`
			List       []DirectoryUser `json:"list"`
			Users      []DirectoryUser `json:"users"`
		}
		if err := c.postOAPI(ctx, cfg, userListPath, appAccessToken, map[string]any{
			"dept_id": int64(1),
			"cursor":  cursor,
			"size":    int64(100),
		}, &result); err != nil {
			return nil, err
		}
		users := append(result.List, result.Users...)
		for _, user := range users {
			if strings.EqualFold(strings.TrimSpace(user.Email), email) ||
				strings.EqualFold(strings.TrimSpace(user.OrgEmail), email) {
				matches = append(matches, user)
			}
		}
		if !result.HasMore || result.NextCursor == cursor {
			break
		}
		cursor = result.NextCursor
	}
	return matches, nil
}

// FetchAppAccessToken mints the enterprise-internal-app access token used for
// directory lookups.
func (c *Client) FetchAppAccessToken(ctx context.Context, cfg Config) (AppAccessToken, error) {
	if cfg.ClientID == "" || cfg.ClientSecret == "" {
		return AppAccessToken{}, ErrNotConfigured
	}
	body, err := json.Marshal(map[string]string{
		"appKey":    cfg.ClientID,
		"appSecret": cfg.ClientSecret,
	})
	if err != nil {
		return AppAccessToken{}, fmt.Errorf("dingtalklogin: encode app token request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.apiBase()+appTokenPath, bytes.NewReader(body))
	if err != nil {
		return AppAccessToken{}, fmt.Errorf("dingtalklogin: build app token request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient().Do(req)
	if err != nil {
		return AppAccessToken{}, fmt.Errorf("dingtalklogin: app token request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes))
	if err != nil {
		return AppAccessToken{}, fmt.Errorf("dingtalklogin: read app token response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var envelope apiErrorEnvelope
		_ = json.Unmarshal(respBody, &envelope)
		return AppAccessToken{}, &APIError{Path: appTokenPath, StatusCode: resp.StatusCode, Code: envelope.Code, Message: envelope.Message}
	}
	var token AppAccessToken
	if err := json.Unmarshal(respBody, &token); err != nil {
		return AppAccessToken{}, fmt.Errorf("dingtalklogin: decode app token response: %w", err)
	}
	if strings.TrimSpace(token.AccessToken) == "" {
		return AppAccessToken{}, errors.New("dingtalklogin: app token response missing accessToken")
	}
	return token, nil
}

// flexInt accepts both JSON numbers and numeric strings, because DingTalk's
// oapi responses have used both encodings for errcode/contact_type.
type flexInt int

func (f *flexInt) UnmarshalJSON(data []byte) error {
	raw := strings.TrimSpace(string(data))
	if raw == "null" {
		*f = 0
		return nil
	}
	raw = strings.Trim(raw, "\"")
	if raw == "" {
		*f = 0
		return nil
	}
	var n int
	if _, err := fmt.Sscanf(raw, "%d", &n); err != nil {
		return fmt.Errorf("invalid integer %q: %w", raw, err)
	}
	*f = flexInt(n)
	return nil
}

type oapiEnvelope struct {
	ErrCode flexInt         `json:"errcode"`
	ErrMsg  string          `json:"errmsg"`
	Result  json.RawMessage `json:"result"`
}

// OAPIError preserves DingTalk's legacy oapi errcode/errmsg for directory
// lookup failures without exposing request credentials.
type OAPIError struct {
	Path    string
	Code    int
	Message string
}

func (e *OAPIError) Error() string {
	if e.Message != "" {
		return fmt.Sprintf("dingtalklogin: %s: errcode=%d message=%q", e.Path, e.Code, e.Message)
	}
	return fmt.Sprintf("dingtalklogin: %s: errcode=%d", e.Path, e.Code)
}

func (c *Client) postOAPI(ctx context.Context, cfg Config, path, appAccessToken string, payload any, out any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("dingtalklogin: encode %s request: %w", path, err)
	}
	endpoint := cfg.oapiBase() + path + "?access_token=" + url.QueryEscape(appAccessToken)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("dingtalklogin: build %s request: %w", path, err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient().Do(req)
	if err != nil {
		return fmt.Errorf("dingtalklogin: %s request: %w", path, err)
	}
	defer func() { _ = resp.Body.Close() }()
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes))
	if err != nil {
		return fmt.Errorf("dingtalklogin: read %s response: %w", path, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var envelope oapiEnvelope
		_ = json.Unmarshal(respBody, &envelope)
		return &APIError{Path: path, StatusCode: resp.StatusCode, Code: strconv.Itoa(int(envelope.ErrCode)), Message: envelope.ErrMsg}
	}
	var envelope oapiEnvelope
	if err := json.Unmarshal(respBody, &envelope); err != nil {
		return fmt.Errorf("dingtalklogin: decode %s response: %w", path, err)
	}
	if int(envelope.ErrCode) != 0 {
		return &OAPIError{Path: path, Code: int(envelope.ErrCode), Message: envelope.ErrMsg}
	}
	if out != nil {
		if len(envelope.Result) == 0 || string(envelope.Result) == "null" {
			return fmt.Errorf("dingtalklogin: %s response missing result", path)
		}
		if err := json.Unmarshal(envelope.Result, out); err != nil {
			return fmt.Errorf("dingtalklogin: decode %s result: %w", path, err)
		}
	}
	return nil
}

// GetUserIDByUnionID resolves an enterprise userid from the OAuth unionId.
// Requires the app's qyapi_get_member permission.
func (c *Client) GetUserIDByUnionID(ctx context.Context, cfg Config, appAccessToken, unionID string) (string, error) {
	unionID = strings.TrimSpace(unionID)
	if unionID == "" {
		return "", errors.New("dingtalklogin: unionId is required")
	}
	var result struct {
		UserID string `json:"userid"`
	}
	if err := c.postOAPI(ctx, cfg, unionIDPath, appAccessToken, map[string]string{"unionid": unionID}, &result); err != nil {
		return "", err
	}
	if strings.TrimSpace(result.UserID) == "" {
		return "", errors.New("dingtalklogin: getbyunionid response missing result.userid")
	}
	return strings.TrimSpace(result.UserID), nil
}

// GetUserDetail fetches the enterprise user profile for a userid. The email
// and org_email fields require the fieldEmail permission (邮箱等个人信息);
// org_email is the enterprise mailbox, email is the employee email field.
func (c *Client) GetUserDetail(ctx context.Context, cfg Config, appAccessToken, userID string) (DirectoryUser, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return DirectoryUser{}, errors.New("dingtalklogin: userid is required")
	}
	var user DirectoryUser
	if err := c.postOAPI(ctx, cfg, userDetailPath, appAccessToken, map[string]string{"userid": userID}, &user); err != nil {
		return DirectoryUser{}, err
	}
	return user, nil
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
