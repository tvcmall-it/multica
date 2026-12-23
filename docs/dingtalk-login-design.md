# 钉钉登录接入设计（最小侵入）

日期：2026-12-23
目标：在尽量不修改原有核心登录代码的前提下，为 Multica 增加钉钉 OAuth2 登录。

## 1. 现有登录体系

### 后端

公开认证路由（`server/cmd/server/router.go` 的 public group，未登录可访问，带 `authRL`/`authVerifyRL` 限流）：

| 路由 | Handler | 说明 |
| --- | --- | --- |
| `POST /auth/send-code` | `SendCode` | 邮箱验证码登录/注册；检查 `ALLOWED_EMAILS`/`ALLOWED_EMAIL_DOMAINS`/`ALLOW_SIGNUP`/待接受邀请 |
| `POST /auth/verify-code` | `VerifyCode` | 校验验证码 → `findOrCreateUser` → `issueJWT` → `auth.SetAuthCookies` → 返回 `LoginResponse{token, user}` |
| `POST /auth/google` | `GoogleLogin` | 前端把 Google authorization code 发到后端；后端用 `GOOGLE_CLIENT_ID/SECRET` 换 token、拉 userinfo，要求 email，调用同一套 `findOrCreateUser` / `issueJWT` / cookie 逻辑 |
| `POST /auth/cli-login` | `ExchangeCLILoginCode` | CLI 远程登录一次性 code 兑换 |
| `POST /auth/logout` | `Logout` | 清除 cookie |
| `GET /api/config` | `GetConfig` | 公开配置；其中 `google_client_id` 决定前端是否显示 Google 登录按钮 |

共享登录核心在 `server/internal/handler/auth.go`：

- `findOrCreateUser(ctx, email)`：按 email 查找或创建 `user`，统一执行临时禁用、邮箱访问白名单、注册开关/邀请校验。
- `issueJWT(user)`：生成 HMAC JWT（`sub/email/name/sid/exp/iat`），`sid` 供会话续期与 CSRF 绑定。
- `auth.SetAuthCookies(w, token)`：设置 HttpOnly 会话 cookie 和 CSRF cookie；调用方还会设置 CloudFront signed cookies（如配置）。
- `LoginResponse{token, user}`：所有登录方式的统一响应。

### 前端

- `packages/views/auth/login-page.tsx`：`LoginPage` 组件，支持邮箱验证码步骤 + 可选 Google 按钮（`google` / `onGoogleLogin` 两个 prop）。
- `packages/views/auth/google-oauth-state.ts`：在前端 `sessionStorage` 保存随机 `state` 及元数据（`next`、`cliCallback`、`cliState`、`platform=desktop`、`desktopNonce`），回调时校验并一次性消费。
- `apps/web/app/(auth)/login/page.tsx`：从 `useConfigStore().googleClientId` 判断是否显示 Google 按钮，构造 Google 授权 URL 并跳转；`statePayload` 负责把 `next`、CLI、Desktop 上下文带过 OAuth 往返。
- `apps/web/app/auth/callback/page.tsx`：处理 OAuth 回调（校验 state → 用 code 调后端 → 写入 auth store/workspace 缓存 → 处理 `next`/邀请/onboarding/CLI 卡片/Desktop deep link）。
- `packages/core/api/client.ts`：`googleLogin(code, redirectUri)` 调用 `POST /auth/google`。
- `packages/core/auth/store.ts`：`loginWithGoogle(code, redirectUri)` 保存 token/user 并触发 `onLogin`。
- `apps/desktop/src/renderer/src/pages/login.tsx`：Desktop 登录页传 `onGoogleLogin`，点击后由主进程在默认浏览器打开 web 登录页并带 `platform=desktop&desktop_nonce=...`，登录成功后浏览器通过 `multica://auth/callback` 回传 token。

## 2. 是否支持扩展？

**结论：可以扩展，且能在几乎不改原有代码的情况下加入钉钉登录。**

现状没有抽象的 Provider 接口（Google 流程直接写在 `handler/auth.go` 和前端 `LoginPage`/callback 中），但扩展条件很好：

- 认证路由是公开的独立入口，新增一条 `/auth/dingtalk` 即可；
- `findOrCreateUser`、`issueJWT`、cookie 设置、登录响应、前端登录后跳转（`next`/邀请/onboarding/CLI/Desktop）都是可复用的；
- 在 `server/internal/handler` 包内**新增文件**（如 `auth_dingtalk.go`）可以直接调用现有未导出的 `h.findOrCreateUser`、`h.issueJWT`、`writeErrorCode` 等，不需要改 `auth.go`/`handler.go`。

需要重点解决的唯一问题是**钉钉用户身份与 Multica 用户的映射**：
- 首选方案：钉钉应用有读取企业邮箱权限，拿到的 `email` 与现有 `users.email` 对齐，直接复用 `findOrCreateUser`（无需改表）；
- 如果钉钉应用拿不到 email：需要新增 `user_oauth_identity` 表（provider + unionId/openId → user_id）或合成邮箱，改动和产品决策会明显增加，见第 6 节待确认问题。

## 3. 推荐架构（最小改动）

```text
前端 /login
  ├─ GET /api/auth/dingtalk/config          （新端点，判断是否显示钉钉按钮，不修改 /api/config）
  └─ 点击「使用钉钉登录」
       └─ 生成 state + 元数据（next / cliCallback / desktopNonce）存 sessionStorage
       └─ 跳转 https://login.dingtalk.com/oauth2/auth?...
            回调到 https://<app>/auth/callback?code=...&state=...

前端 /auth/callback（复用现有回调页）
  └─ 根据 state 中的 provider=dingtalk 分支
       └─ POST /auth/dingtalk { code, redirect_uri }
            └─ server/internal/handler/auth_dingtalk.go（新文件，同 package handler）
                 ├─ 调 server/internal/dingtalklogin（新包，纯 HTTP 客户端）
                 │    └─ 换 userAccessToken → 拉 /v1.0/contact/users/me
                 ├─ 校验 corpId（可选）、email
                 ├─ 复用 h.findOrCreateUser(email)（白名单/注册开关/邀请规则不变）
                 ├─ 更新昵称/头像（仅在符合现有 Google 同款条件时）
                 ├─ 复用 h.issueJWT(user) + auth.SetAuthCookies + CFSigner cookies
                 └─ 返回统一 LoginResponse{token, user}
            └─ 写入 auth store / workspace 缓存
            └─ 复用现有 web / CLI / Desktop 后续跳转逻辑

Desktop / CLI
  └─ 复用现有浏览器登录 + multica://auth/callback / CLI 授权卡片流程
```

## 4. 后端设计

### 4.1 新增文件（不改现有逻辑文件）

```text
server/internal/dingtalklogin/
├── client.go          # 钉钉 OAuth2 客户端：授权 URL、换 token、拉 userinfo、配置/错误类型
└── client_test.go     # httptest 测试

server/internal/handler/
├── auth_dingtalk.go   # Handler.DingTalkLogin + GetDingTalkLoginConfig
└── auth_dingtalk_test.go
```

### 4.2 `internal/dingtalklogin` 客户端

配置（来自环境变量，或由调用方组装 Config）：

| 环境变量 | 说明 |
| --- | --- |
| `DINGTALK_LOGIN_CLIENT_ID` | 钉钉企业内部应用 AppKey / client_id |
| `DINGTALK_LOGIN_CLIENT_SECRET` | AppSecret / client_secret（仅服务端持有） |
| `DINGTALK_LOGIN_REDIRECT_URI` | 可选；由配置端点返回给 Web 登录页作为 OAuth 回调地址，未设置时前端使用 `${origin}/auth/callback`（需与钉钉后台登记的一致） |
| `DINGTALK_LOGIN_CORP_ID` | **必填**；只允许该钉钉企业的用户登录；未配置时钉钉登录整体禁用 |
| `DINGTALK_LOGIN_API_BASE` | 可选，默认 `https://api.dingtalk.com`；测试/代理用 |
| `DINGTALK_LOGIN_OAPI_BASE` | 可选，默认 `https://oapi.dingtalk.com`；企业通讯录邮箱兜底接口用 |

注意：
- 这与现有 `MULTICA_DINGTALK_SECRET_KEY`（BYO 机器人集成，按 workspace 安装、加密保存 AppSecret）**不是同一套凭据**。登录发生在选择 workspace 之前，需要部署级统一的应用凭据，因此使用独立的 `DINGTALK_LOGIN_*` 环境变量。
- 不要复用 `channel_installation` 中的机器人 AppKey/AppSecret；那是每个 workspace/agent 自己的机器人身份，不适合作为全局登录入口。

核心类型/函数：

```go
type Config struct {
    ClientID     string
    ClientSecret string
    RedirectURI  string
    CorpID       string // required: only this DingTalk org may sign in
    APIBase      string // default https://api.dingtalk.com
}

type UserInfo struct {
    UnionID   string
    OpenID    string
    Nick      string
    AvatarURL string
    Email     string
    Mobile    string
    CorpID    string
}

type Client struct {
    HTTP *http.Client // 默认 15s 超时，allow tests inject
}

// 授权页 URL 由前端构造（https://login.dingtalk.com/oauth2/auth）。

// ExchangeCode：POST {APIBase}/v1.0/oauth2/userAccessToken
// body: {"clientId":..., "clientSecret":..., "code":..., "grantType":"authorization_code"}
func (c *Client) ExchangeCode(ctx context.Context, cfg Config, code string) (string, error)

// GetUserInfo：GET {APIBase}/v1.0/contact/users/me
// header: x-acs-dingtalk-access-token: <userAccessToken>
func (c *Client) GetUserInfo(ctx context.Context, cfg Config, accessToken string) (UserInfo, error)
```

钉钉 OAuth2.0 流程（新版，推荐）：

1. 授权页：
   `https://login.dingtalk.com/oauth2/auth?redirect_uri=<urlencoded>&response_type=code&client_id=<AppKey>&scope=openid%20corpid%20Contact.User.Read&state=<random>&prompt=consent`
2. 回调 code → 换用户 token：
   `POST https://api.dingtalk.com/v1.0/oauth2/userAccessToken`
   JSON `{ "clientId", "clientSecret", "code", "grantType": "authorization_code" }`
   → `accessToken`、`expireIn` 等。
3. 拉用户信息：
   `GET https://api.dingtalk.com/v1.0/contact/users/me`
   Header `x-acs-dingtalk-access-token: <accessToken>`
   → `nick`、`avatarUrl`、`unionId`、`openId`、`email`（仅当用户在钉钉客户端绑定个人邮箱时返回；不代表企业邮箱）、`mobile`、`corpId` 等。
4. 邮箱兜底（当 `contact/users/me` 未返回 `email` 且拿到 `unionId` 时）：
   - `POST {APIBase}/v1.0/oauth2/accessToken` 用 AppKey/AppSecret 获取企业应用 `accessToken`；
   - `POST {OAPIBase}/topapi/user/getbyunionid?access_token=...` 用 `unionId` 换企业 `userid`（需权限 `qyapi_get_member`）；
   - `POST {OAPIBase}/topapi/v2/user/get?access_token=...` 查询用户详情（需 `qyapi_get_member` + `fieldEmail` 邮箱等个人信息权限），优先取 `result.org_email`（企业邮箱），否则 `result.email`。
   - 如果两步都拿不到邮箱，仍返回 `400 dingtalk_account_no_email`；如果是权限不足，handler 记录 provider 错误（含 requiredScopes）便于管理员排查。

错误处理：区分网络/HTTP 502、非 2xx 上游错误、无效 code（对应 `oauth_code_invalid`），不把 client secret 或 token 写入日志。

### 4.3 `handler/auth_dingtalk.go`（与现有 auth.go 同 package）

新增两个方法（**不改动 `auth.go`/`handler.go`/`config.go`**）：

```go
type DingTalkLoginRequest struct {
    Code        string `json:"code"`
    RedirectURI string `json:"redirect_uri"`
}

func (h *Handler) DingTalkLogin(w http.ResponseWriter, r *http.Request)
func (h *Handler) GetDingTalkLoginConfig(w http.ResponseWriter, r *http.Request)
```

`DingTalkLogin` 流程：

1. 读取/解析 JSON body，校验 `code` 非空；读取 `DINGTALK_LOGIN_*`，未配置返回 403 `dingtalk_login_not_configured`（复用 `writeFeatureDisabled`）。
2. 用 `dingtalklogin.Client` 调 `ExchangeCode`（失败：`invalid_grant` 类型映射 `oauth_code_invalid`，其余 502）。
3. 调 `GetUserInfo`；校验 token 与 userinfo 返回的 `corpId` 必须等于必填的 `DINGTALK_LOGIN_CORP_ID`，缺失或不匹配返回 403 `dingtalk_corp_not_allowed`。
4. 校验 email：
   - 为空 → 返回 400/403 `dingtalk_account_no_email`（若决定支持无邮箱方案，改为查 `user_oauth_identity`，见 Q-01）。
   - 统一转小写并 trim；检查 `auth.IsTemporarilyDisabledUserEmail(email)`（复用现有禁用逻辑）。
5. 调用 `user, isNew, err := h.findOrCreateUser(r.Context(), email)`：
   - 完全复用原有 `ALLOW_SIGNUP` / `ALLOWED_EMAILS` / `ALLOWED_EMAIL_DOMAINS` / pending invitation / 账号禁用规则；
   - 错误用现有错误码映射：`account_disabled`、`signup_prohibited`、`email_not_allowed`（可以复用 `writeGoogleLoginActionableError` 的映射逻辑，或在新文件里放一份不依赖 Google 命名的等价函数；直接复用同 package 的现有函数也不需改原文件）。
6. 更新用户昵称/头像（与 Google 相同策略：仅在用户仍为默认邮箱前缀名称或没有头像时更新；是否对已有用户覆盖昵称由产品确认），调用 `h.Queries.UpdateUser`。
7. 新用户记录 analytics signup 事件（`h.Analytics`、`h.Metrics` 在 Handler 上），`evt.Properties["auth_method"] = "dingtalk"`。
8. 调用 `h.issueJWT(user)` → `auth.SetAuthCookies(w, token)` → 如 `h.CFSigner != nil` 设置 CloudFront cookies。
9. 返回与 Google/验证码相同的 `LoginResponse{Token, User}`。

`GetDingTalkLoginConfig`：

```json
{
  "enabled": true,
  "client_id": "dingxxxxxxxx",
  "redirect_uri": "https://your-app.example/auth/callback"
}
```

- `enabled` 由客户端 ID + Secret 是否均配置决定；
- 不返回 secret；`redirect_uri` 如果配置了 env 则返回，未配置时前端使用 `${window.location.origin}/auth/callback`；
- 用独立端点而不是修改 `handler/config.go` 的 `AppConfig`，避免改动现有公开配置结构与前端 config schema/store。

测试性：在 `auth_dingtalk.go` 内保留一个包级可替换的交换函数/HTTP client 变量（或通过 `dingtalklogin.Client` 注入，测试文件同 package 可替换并 `t.Cleanup` 恢复），不要在测试中访问真实钉钉 API。

### 4.4 路由注册（唯一需要修改的现有后端文件之一）

在 `server/cmd/server/router.go` 的 public auth group（`/auth/google` 附近）增加：

```go
r.With(authRL).Post("/auth/dingtalk", h.DingTalkLogin)
r.Get("/api/auth/dingtalk/config", h.GetDingTalkLoginConfig)
```

- 复用现有 per-IP 限流 `authRL`；
- 不修改现有 `/auth/send-code`、`/auth/verify-code`、`/auth/google`、`/api/config`；
- 不改数据库表结构（在 email 映射方案下）；不加核心 middleware 改动。

## 5. 前端设计

### 5.1 `LoginPage` 扩展

在 `packages/views/auth/login-page.tsx` 增加可选 provider 接口，尽量不改变现有 Google 行为：

```ts
interface DingTalkAuthConfig {
  clientId: string;
  redirectUri: string;
  statePayload?: OAuthStateMetadata;
}

interface LoginPageProps {
  // ...现有 props
  dingtalk?: DingTalkAuthConfig;
  /** Desktop 等场景复用：由宿主决定如何打开浏览器登录 */
  onDingtalkLogin?: () => void;
}
```

- 渲染「使用钉钉登录」按钮（图标按 `.agents/skills/multica-icons/SKILL.md` 规范加入 `@multica/ui/icons`，或沿用 Google 按钮的内联品牌 SVG 方式）；
- 点击时调用 `onDingtalkLogin` 或构造钉钉授权 URL 跳转；
- 按钮只在 `dingtalk || onDingtalkLogin` 时显示（与 Google 相同逻辑）；
- 新增 i18n key `auth.signin.dingtalk` 及各语言翻译（`packages/views/locales/*/auth.json`）。

### 5.2 OAuth state 复用/泛化

现有 `google-oauth-state.ts` 的 state 生成、sessionStorage 存储、15 分钟过期、一次性消费、Desktop deep link 构造都适用。

建议选其一：
- **最小改动**：新增 `packages/views/auth/dingtalk-oauth-state.ts` 或直接复用导出的 `createGoogleOAuthState` 函数，并在 state 元数据中区分 `provider`；
- **更整洁**：抽成 `packages/views/auth/oauth-state.ts`（`OAuthStateProvider = "google" | "dingtalk"`），保留 `google-oauth-state.ts` 的导出作为兼容别名，旧调用方和测试不需要改。

需要保证：
- `state` 随机、不可预测，与 `sessionStorage` 绑定，一次性消费；
- 把 `next`、`cliCallback`、`cliState`、`platform=desktop`、`desktopNonce` 以及 `provider` 一起保存，跨 OAuth 往返不丢失；
- 回调页必须校验 state 与 provider 匹配，回调 URL 的 `state` 不是可信任身份来源。

### 5.3 Web 登录页与回调页

- `apps/web/app/(auth)/login/page.tsx`：
  - 通过 `api.getDingTalkLoginConfig()`（或单独 hook）获取 `{enabled, client_id, redirect_uri}`；
  - 若启用且有 `client_id`，传入 `dingtalk` prop；`redirectUri` 默认 `${window.location.origin}/auth/callback`（与 Google 共用回调路径，需在钉钉开放平台后台登记该回调域名/URL）；
  - 构造授权 URL：`https://login.dingtalk.com/oauth2/auth?...`。
- `apps/web/app/auth/callback/page.tsx`：
  - 从 state 元数据读取 `provider`（旧 state 默认 `"google"`，保持向后兼容）；
  - `provider === "dingtalk"` 时调用 `api.dingtalkLogin(code, redirectUri)` / `authStore.loginWithDingtalk(...)`，否则走现有 `googleLogin`；
  - 其余 web/CLI/Desktop/邀请/onboarding 逻辑保持不变（只抽一个 `exchangeCode` 分支）。
- `packages/core/api/client.ts`：新增：
  ```ts
  async dingtalkLogin(code: string, redirectUri: string): Promise<LoginResponse> {
    return this.fetch("/auth/dingtalk", { method: "POST", body: JSON.stringify({ code, redirect_uri: redirectUri }) });
  }
  async getDingTalkLoginConfig(): Promise<{ enabled: boolean; client_id: string; redirect_uri?: string }>
  ```
- `packages/core/auth/store.ts`：新增 `loginWithDingtalk(code, redirectUri)`（与 `loginWithGoogle` 完全同构），或在回调中复用 `loginWithToken` 的方案（需要保持 cookieAuth 模式一致；推荐新增同构方法避免额外 `/me` 请求）。
- 错误映射：`apps/web/app/auth/callback/callback-error.ts` 增加 `dingtalk_login_not_configured`、`dingtalk_account_no_email`、`dingtalk_corp_not_allowed` 等 code → `CallbackError`；`auth.json` 增加对应文案（未命中 code 时回退 raw/client message）。
- Desktop：`apps/desktop/src/renderer/src/pages/login.tsx` 传 `onDingtalkLogin={handleBrowserLogin}`（与 Google 共用 `startBrowserLogin`），是否显示取决于桌面端能否拿到 `getDingTalkLoginConfig()`；由于 desktop 登录页极简，可先仅在配置可用时显示按钮，或让桌面浏览器跳转后由 web 登录页按配置展示钉钉按钮。

### 5.4 跨端流程

复用现有机制即可：
- `next`：登录成功后回到原目标页；
- `cli_callback` / `cli_state`：回调页展示 `CliAuthorizeCard`，用户确认后把 token 回传 CLI；
- `platform=desktop` + `desktop_nonce`：回调页完成登录后通过 `multica://auth/callback?token=...&nonce=...` 返回桌面端；
- 首次登录、pending invitation、onboarding、workspace 列表拉取：沿用回调页现有逻辑，无需重写。

## 6. 账号映射与需要确认的问题

| # | 问题 | 推荐方案 | 影响/备选 |
| --- | --- | --- | --- |
| Q-01 | 钉钉应用能否拿到用户 `email`？需要开通哪个权限/scope？ | **已确认**：按 email 唯一识别；`/v1.0/contact/users/me` 未返回 email（或为空）直接报错 `dingtalk_account_no_email`，不创建/登录账号，不改表 | 调用前需在钉钉开发者后台为本应用开通「通讯录个人信息读权限」（Contact.User.Read），scope 必须包含 `Contact.User.Read` 与 `corpid`。`/v1.0/contact/users/me` 的个人邮箱仅当用户在钉钉客户端绑定邮箱时返回；企业邮箱通过兜底接口获取，需要额外开通「成员信息读权限」（`qyapi_get_member`）和「邮箱等个人信息」字段权限（`fieldEmail`）。兜底优先取 `org_email`，否则 `email` |
| Q-02 | 是否限制仅某个钉钉企业（corpId）可登录？ | **已确认并实现**：`DINGTALK_LOGIN_CORP_ID` 必填；token/userinfo 返回的 `corpId` 必须匹配该值，缺失或不匹配返回 403 `dingtalk_corp_not_allowed`；未配置 corpId 时钉钉登录保持禁用 | 不允许任意企业用户登录；部署时必须同时配置 client id、secret、corp id 三项 |
| Q-03 | 钉钉账号与已有 Multica 账号（邮箱验证码/Google 创建）如何关联？ | 按已验证企业邮箱自动关联；若担心冒用，要求登录时显式确认或后续做绑定管理 | 若不做自动关联：需增加身份绑定表与绑定/解绑流程 |
| Q-04 | 登录应用用哪套凭据？ | 新建/使用专用的钉钉企业内部应用 AppKey/AppSecret，放 `DINGTALK_LOGIN_CLIENT_ID/SECRET` | 不复用现有机器人 BYO 安装（每工作空间独立 app 且需要登录前 workspace 上下文，不适用） |
| Q-05 | 新钉钉用户是否允许自动注册？ | **已确认并实现**：允许自动创建新账号；复用 `findOrCreateUser` 的 `ALLOW_SIGNUP` / `ALLOWED_EMAILS` / `ALLOWED_EMAIL_DOMAINS` / 邀请规则 | 当前部署默认 `ALLOW_SIGNUP=true`；如需收紧，可配置域名白名单或邀请 |
| Q-06 | 昵称/头像是否覆盖已有用户？ | 与 Google 一致：仅新用户默认名或无头像时更新；不覆盖用户自定义名称/头像 | 可在设置页提供重新同步入口 |
| Q-07 | 本次是否包含 Desktop 和 CLI 登录？ | **已确认并实现**：本次范围为 Web 登录页入口；`apps/desktop` 登录页不新增钉钉按钮。回调页按 provider 分支支持现有 state metadata，因此沿用浏览器登录流程的 Desktop/CLI 场景可复用 | 后续如需桌面端专属按钮，再给 DesktopLoginPage 传 `onDingtalkLogin` |
| Q-08 | 是否允许旧版钉钉扫码登录（`oapi.dingtalk.com/connect/*`）？ | 推荐新版 OAuth2（`login.dingtalk.com/oauth2/auth` + `api.dingtalk.com/v1.0/oauth2/userAccessToken`），无需手写 HMAC 签名 | 旧接口需要 `sns/getuserinfo_bycode` 签名，维护成本更高，不建议 |

## 7. 改动清单（最小侵入）

### 新增

- `server/internal/dingtalklogin/client.go`、`client_test.go`
- `server/internal/handler/auth_dingtalk.go`、`auth_dingtalk_test.go`
- 前端可选：`packages/views/auth/oauth-state.ts`（或 `dingtalk-oauth-state.ts`）
- 可选图标添加：按 `.agents/skills/multica-icons/SKILL.md` 增加 DingTalk 图标

### 修改（尽量少）

- `server/cmd/server/router.go`：新增 2 条公开路由（`POST /auth/dingtalk`、`GET /api/auth/dingtalk/config`）
- `.env.example`：增加 `DINGTALK_LOGIN_CLIENT_ID`、`DINGTALK_LOGIN_CLIENT_SECRET`、`DINGTALK_LOGIN_REDIRECT_URI`、`DINGTALK_LOGIN_CORP_ID`、`DINGTALK_LOGIN_API_BASE` 说明
- `packages/views/auth/login-page.tsx`：增加可选钉钉按钮/props
- `apps/web/app/(auth)/login/page.tsx`：获取钉钉配置并构造授权跳转、传 state metadata
- `apps/web/app/auth/callback/page.tsx`：按 `provider` 分支交换 code（Google 逻辑保持不变）
- `packages/core/api/client.ts`、`packages/core/api/schemas.ts`、`packages/core/auth/store.ts`：增加 `dingtalkLogin` / `getDingTalkLoginConfig` / `loginWithDingTalk`
- `packages/views/locales/*/auth.json`：新增 `signin.dingtalk` 和钉钉错误码文案
- `apps/web/app/auth/callback/callback-error.ts`：新增错误 code 映射

### 明确不改

- `server/internal/handler/auth.go` 的邮箱验证码/Google 登录流程
- `server/internal/auth/*`（JWT/cookie/session 机制）
- `server/internal/handler/config.go`（使用独立配置端点）
- 数据库 `user` 表结构（email 映射方案下）；不修改核心迁移、Issue/Workspace 逻辑

## 8. 测试与验收

- 后端单测：
  - `dingtalklogin` 用 `httptest` 验证 token 交换请求/响应、userinfo 请求头、invalid_grant、超时/非 2xx、缺失 email、corpId 不匹配；
  - `handler.DingTalkLogin` 用现有 `testutil` 模式验证：未配置 403、正常登录返回 `LoginResponse` + 设置 cookie、现有邮箱用户自动复用、新用户按 `ALLOW_SIGNUP`/白名单/邀请创建、禁用账号/禁止注册/邮箱不允许错误码、头像/昵称更新条件；
  - Google 登录现有测试保持通过（证明旧流程未被改动）。
- 本次已实现并通过的验证：`go test ./internal/dingtalklogin`、`go test ./internal/handler -run 'DingTalk'`、`vitest run auth`（views/web/core）、`typecheck` 与 ESLint。
- 前端测试：
  - `LoginPage` 在配置启用时显示钉钉按钮、点击跳转 URL/state 正确、配置缺失时不显示；
  - callback 页按 provider 调用对应 API，Google 分支回归通过；
  - 错误 code 映射与文案测试；CLI/Desktop state metadata 透传测试。
- 手工联调：钉钉开发者后台配置企业内部应用、回调域名、登录权限；验证：新用户注册/登录、已有邮箱账号关联、被禁止注册/不在白名单/非企业 corpId、Desktop 浏览器登录回跳、CLI `multica login --remote` 流程。

## 9. 实施步骤

1. 确认 Q-01（钉钉应用是否能拿 email）和 Q-04（凭据/应用类型）；
2. 实现 `internal/dingtalklogin` + 单测；
3. 实现 `handler/auth_dingtalk.go` + 路由注册 + 单测；
4. 前端 LoginPage/callback/API client/auth store + 文案与测试；
5. 配置 `.env` 与钉钉回调地址，联调 Web → Desktop/CLI。
